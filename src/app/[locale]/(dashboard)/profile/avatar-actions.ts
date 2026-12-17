"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";
import { detectImageKind } from "@/lib/avatarFile";

const MAX_FILE_SIZE = 2 * 1024 * 1024; // 2 MB

// =====================================================
// STUDENT/TEACHER: Upload avatar (students go to pending)
// =====================================================
export async function uploadAvatar(formData: FormData) {
  const me = await getCurrentProfile();
  if (!me) return { error: "Not signed in" };

  const file = formData.get("file") as File | null;
  if (!file) return { error: "Walang file na ni-upload" };

  if (file.size > MAX_FILE_SIZE) {
    return { error: "Sobra ang laki ng file. Max 2 MB lang." };
  }

  // Trust the file's CONTENT, not the name/type the browser reports.
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const kind = detectImageKind(head);
  if (!kind) {
    return { error: "Hindi supported ang file type. JPEG, PNG, o WebP lang." };
  }

  const supabase = await createClient();
  const fileName = `${me.id}/avatar-${Date.now()}.${kind.ext}`;

  // 1) Upload the NEW file first. The old photo is untouched until the
  //    new one is safely stored and the profile points to it.
  const { error: uploadError } = await supabase.storage
    .from("avatars")
    .upload(fileName, file, {
      contentType: kind.mime,
      cacheControl: "3600",
      upsert: false,
    });
  if (uploadError) return { error: uploadError.message };

  // Teachers and admins don't need approval
  const needsApproval = me.role === "student";

  // 2) Point the profile at the new file
  const { error: updateError } = await supabase
    .from("profiles")
    .update({
      avatar_url: fileName,
      avatar_pending: needsApproval,
      avatar_rejected_reason: null,
      avatar_uploaded_at: new Date().toISOString(),
    })
    .eq("id", me.id);

  if (updateError) {
    // Roll back only the new file; the previous avatar is still intact.
    await supabase.storage.from("avatars").remove([fileName]);
    return { error: updateError.message };
  }

  // 3) Only now remove the previous files (best effort)
  try {
    const { data: oldFiles } = await supabase.storage.from("avatars").list(me.id);
    const stale = (oldFiles ?? [])
      .map((f) => `${me.id}/${f.name}`)
      .filter((path) => path !== fileName);
    if (stale.length > 0) await supabase.storage.from("avatars").remove(stale);
  } catch {
    /* a leftover old file is harmless */
  }

  revalidatePath("/profile");
  revalidatePath("/pending-photos");
  return { ok: true, pending: needsApproval };
}

// =====================================================
// TEACHER: Approve avatar
// =====================================================
export async function approveAvatar(studentId: string) {
  const me = await getCurrentProfile();
  if (!me) return { error: "Not signed in" };
  if (me.role !== "teacher" && me.role !== "super_admin") {
    return { error: "Forbidden" };
  }

  const supabase = await createClient();

  // Verify ownership (teacher can only approve own students)
  const { data: student } = await supabase
    .from("profiles")
    .select("id, created_by, role")
    .eq("id", studentId)
    .single();

  if (!student) return { error: "Student not found" };

  if (me.role === "teacher" && student.created_by !== me.id) {
    return { error: "Hindi mo student ito" };
  }

  const { error } = await supabase
    .from("profiles")
    .update({
      avatar_pending: false,
      avatar_rejected_reason: null,
    })
    .eq("id", studentId);

  if (error) return { error: error.message };

  revalidatePath("/profile");
  revalidatePath("/students");
  revalidatePath("/pending-photos");
  return { ok: true };
}

// =====================================================
// TEACHER: Reject avatar
// =====================================================
export async function rejectAvatar(studentId: string, reason: string) {
  const me = await getCurrentProfile();
  if (!me) return { error: "Not signed in" };
  if (me.role !== "teacher" && me.role !== "super_admin") {
    return { error: "Forbidden" };
  }

  const supabase = await createClient();

  // Verify ownership
  const { data: student } = await supabase
    .from("profiles")
    .select("id, created_by, avatar_url")
    .eq("id", studentId)
    .single();

  if (!student) return { error: "Student not found" };

  if (me.role === "teacher" && student.created_by !== me.id) {
    return { error: "Hindi mo student ito" };
  }

  // Delete the file from storage
  if (student.avatar_url) {
    await supabase.storage.from("avatars").remove([student.avatar_url]);
  }

  // Clear avatar fields
  const { error } = await supabase
    .from("profiles")
    .update({
      avatar_url: null,
      avatar_pending: false,
      avatar_rejected_reason: reason || "Hindi approved ang photo.",
    })
    .eq("id", studentId);

  if (error) return { error: error.message };

  revalidatePath("/profile");
  revalidatePath("/students");
  revalidatePath("/pending-photos");
  return { ok: true };
}

// =====================================================
// Get signed URL for avatar (for private bucket)
// =====================================================
export async function getAvatarSignedUrl(path: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from("avatars")
    .createSignedUrl(path, 3600); // 1 hour

  if (error) return { error: error.message };
  return { url: data.signedUrl };
}
