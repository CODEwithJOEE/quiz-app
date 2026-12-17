"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";

export async function createRoom(formData: FormData) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") {
    return { error: "Only teachers can create rooms" };
  }

  const name = String(formData.get("name") ?? "").trim();
  const subject = String(formData.get("subject") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();

  if (!name) return { error: "Room name is required" };

  const supabase = await createClient();
  const { error } = await supabase.from("rooms").insert({
    teacher_id: me.id,
    name,
    subject: subject || null,
    description: description || null,
  });

  if (error) return { error: error.message };

  revalidatePath("/rooms");
  return { ok: true };
}

export async function deleteRoom(roomId: string) {
  const me = await getCurrentProfile();
  if (!me) return { error: "Not signed in" };

  const supabase = await createClient();
  const { error } = await supabase
    .from("rooms")
    .delete()
    .eq("id", roomId)
    .eq("teacher_id", me.id); // safety: only own rooms

  if (error) return { error: error.message };

  revalidatePath("/rooms");
  return { ok: true };
}

export async function inviteStudents(roomId: string, studentIds: string[]) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };
  if (studentIds.length === 0) return { error: "No students selected" };

  const supabase = await createClient();

  // Verify room belongs to this teacher
  const { data: room } = await supabase
    .from("rooms")
    .select("id")
    .eq("id", roomId)
    .eq("teacher_id", me.id)
    .single();

  if (!room) return { error: "Room not found" };

  // Verify lahat ng studentIds ay valid students
  const { data: students } = await supabase
    .from("profiles")
    .select("id, role, full_name, email")
    .in("id", studentIds)
    .eq("role", "student");

  if (!students || students.length === 0) {
    return { error: "Walang valid students sa selection" };
  }

  // Who is already in this room, and in what state?
  const { data: existing, error: existingErr } = await supabase
    .from("room_members")
    .select("student_id, status")
    .eq("room_id", roomId)
    .in(
      "student_id",
      students.map((s) => s.id),
    );
  if (existingErr) return { error: existingErr.message };

  const statusById = new Map<string, string>(
    (existing ?? []).map((e) => [e.student_id as string, e.status as string]),
  );
  const toInvite = students.filter((s) => !statusById.has(s.id));
  // A student who declined can be invited again; pending/accepted are left alone.
  const toReinvite = students.filter((s) => statusById.get(s.id) === "declined");

  if (toInvite.length > 0) {
    const { error } = await supabase.from("room_members").insert(
      toInvite.map((s) => ({
        room_id: roomId,
        student_id: s.id,
        status: "pending" as const,
      })),
    );
    if (error) return { error: error.message };
  }

  if (toReinvite.length > 0) {
    const { error } = await supabase
      .from("room_members")
      .update({ status: "pending", joined_at: null })
      .eq("room_id", roomId)
      .in(
        "student_id",
        toReinvite.map((s) => s.id),
      );
    if (error) return { error: error.message };
  }

  const invited = toInvite.length + toReinvite.length;
  const skipped = students.length - invited;

  revalidatePath(`/rooms/${roomId}`);
  return { ok: true, invited, reinvited: toReinvite.length, skipped };
}
