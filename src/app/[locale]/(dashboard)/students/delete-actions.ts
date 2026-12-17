"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentProfile } from "@/lib/auth";
import { purgeExpiredAccounts } from "@/lib/purge";

const RETENTION_DAYS = 7;

// =====================================================
// SCHEDULE DELETE — mark account for deletion in 7 days
// =====================================================
export async function scheduleDelete(studentId: string, reason?: string) {
  const me = await getCurrentProfile();
  if (!me) return { error: "Not signed in" };

  if (me.role !== "teacher" && me.role !== "super_admin") {
    return { error: "Forbidden" };
  }

  const supabase = await createClient();

  const { data: student } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, created_by, deletion_scheduled_for")
    .eq("id", studentId)
    .single();

  if (!student) return { error: "Student not found" };
  if (student.role !== "student") {
    return { error: "Students lang ang pwedeng i-delete" };
  }
  if (student.deletion_scheduled_for) {
    return { error: "Naka-schedule na ang deletion nito" };
  }

  // Teacher can only delete own students
  if (me.role === "teacher" && student.created_by !== me.id) {
    return { error: "Hindi mo student ito" };
  }

  // Compute deletion date
  const now = new Date();
  const deleteAt = new Date(
    now.getTime() + RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );

  const { data: updated, error: updateError } = await supabase
    .from("profiles")
    .update({
      deleted_at: now.toISOString(),
      deletion_scheduled_for: deleteAt.toISOString(),
      deleted_by: me.id,
      deletion_reason: reason?.trim() || null,
    })
    .eq("id", studentId)
    .select("id");

  if (updateError) return { error: updateError.message };
  if (!updated || updated.length === 0) {
    return { error: "Hindi na-update. Possible RLS issue." };
  }

  // Ban user sa auth. If this fails, undo the schedule so the account is
  // never left "deleted" in the app but still able to sign in.
  const admin = createAdminClient();
  const { error: banError } = await admin.auth.admin.updateUserById(studentId, {
    ban_duration: "876000h",
  });
  if (banError) {
    await supabase
      .from("profiles")
      .update({
        deleted_at: null,
        deletion_scheduled_for: null,
        deleted_by: null,
        deletion_reason: null,
      })
      .eq("id", studentId);
    return { error: `Hindi na-ban ang account: ${banError.message}` };
  }

  revalidatePath("/students");
  revalidatePath("/admin/users");

  return {
    ok: true,
    email: student.email,
    name: student.full_name,
    scheduledFor: deleteAt.toISOString(),
  };
}

// =====================================================
// RESTORE — cancel scheduled deletion
// =====================================================
export async function restoreStudent(studentId: string) {
  const me = await getCurrentProfile();
  if (!me) return { error: "Not signed in" };

  if (me.role !== "teacher" && me.role !== "super_admin") {
    return { error: "Forbidden" };
  }

  const supabase = await createClient();

  const { data: student } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, created_by, deletion_scheduled_for")
    .eq("id", studentId)
    .single();

  if (!student) return { error: "Student not found" };
  if (!student.deletion_scheduled_for) {
    return { error: "Hindi naka-schedule for deletion" };
  }

  if (me.role === "teacher" && student.created_by !== me.id) {
    return { error: "Hindi mo student ito" };
  }

  const { data: updated, error: updateError } = await supabase
    .from("profiles")
    .update({
      deleted_at: null,
      deletion_scheduled_for: null,
      deleted_by: null,
      deletion_reason: null,
    })
    .eq("id", studentId)
    .select("id");

  if (updateError) return { error: updateError.message };
  if (!updated || updated.length === 0) {
    return { error: "Hindi na-update. Possible RLS issue." };
  }

  // Unban (a failure here must be visible, or the student stays locked out)
  const admin = createAdminClient();
  const { error: unbanError } = await admin.auth.admin.updateUserById(studentId, {
    ban_duration: "none",
  });
  if (unbanError) {
    return {
      error: `Na-restore sa app pero hindi na-unban ang account: ${unbanError.message}. Subukan ulit.`,
    };
  }

  revalidatePath("/students");
  revalidatePath("/admin/users");

  return {
    ok: true,
    email: student.email,
    name: student.full_name,
  };
}

// =====================================================
// PURGE expired deletions (manual run by an admin).
// The daily cron (/api/cron/purge-deletions) calls the same code.
// =====================================================
export async function purgeExpiredDeletions() {
  const me = await getCurrentProfile();
  if (!me || me.role !== "super_admin") {
    return { error: "Forbidden" };
  }

  const result = await purgeExpiredAccounts();
  if (!result.ok) return { error: result.error };

  revalidatePath("/students");
  revalidatePath("/admin/users");
  return result;
}
