"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";

// =====================================================
// CREATE QUIZ
// =====================================================
export async function createQuiz(formData: FormData) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };

  const roomId = String(formData.get("room_id") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const timeLimitRaw = formData.get("time_limit_minutes");
  const timeLimit = timeLimitRaw ? Number(timeLimitRaw) : null;

  // ✅ Kunin ang shuffle settings
  const shuffleQuestions = formData.get("shuffle_questions") === "true";
  const shuffleOptions = formData.get("shuffle_options") === "true";

  if (!roomId || !title) return { error: "Title is required" };

  const supabase = await createClient();

  // Verify room ownership
  const { data: room } = await supabase
    .from("rooms")
    .select("id")
    .eq("id", roomId)
    .eq("teacher_id", me.id)
    .single();

  if (!room) return { error: "Room not found" };

  const { data: quiz, error } = await supabase
    .from("quizzes")
    .insert({
      room_id: roomId,
      title,
      description: description || null,
      time_limit_minutes: timeLimit,
      status: "draft",
      shuffle_questions: shuffleQuestions,
      shuffle_options: shuffleOptions,
    })
    .select("id")
    .single();

  if (error) return { error: error.message };

  revalidatePath(`/rooms/${roomId}`);
  return { ok: true, quizId: quiz.id };
}

// =====================================================
// UPDATE QUIZ STATUS (draft / published / closed)
// =====================================================
export async function updateQuizStatus(
  quizId: string,
  status: "draft" | "published" | "closed",
) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };
  if (!["draft", "published", "closed"].includes(status)) {
    return { error: "Invalid status" };
  }

  const supabase = await createClient();

  // Verify ownership via room
  const { data: quiz } = await supabase
    .from("quizzes")
    .select("id, room_id, status, published_at, rooms ( teacher_id )")
    .eq("id", quizId)
    .single();

  if (!quiz) return { error: "Quiz not found" };
  if ((quiz as unknown as { rooms?: { teacher_id?: string } }).rooms?.teacher_id !== me.id) {
    return { error: "Forbidden" };
  }
  if (quiz.status === status) return { ok: true };

  if (status === "published") {
    // A quiz students cannot actually take must not go live.
    const { data: questions } = await supabase
      .from("questions")
      .select("id, question_type, order_index, options ( id, is_correct )")
      .eq("quiz_id", quizId)
      .order("order_index", { ascending: true });

    if (!questions || questions.length === 0) {
      return { error: "Hindi pwedeng i-publish: wala pang questions ang quiz." };
    }
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i] as unknown as {
        question_type: string;
        options?: { is_correct: boolean }[];
      };
      if (q.question_type === "essay") continue;
      const opts = q.options ?? [];
      if (opts.length < 2 || !opts.some((o) => o.is_correct)) {
        return {
          error: `Hindi pwedeng i-publish: Question #${i + 1} ay kulang ang options o walang tamang sagot.`,
        };
      }
    }
  }

  if (status === "draft") {
    // Going back to draft would hide the quiz from students who already started.
    const { count } = await supabase
      .from("attempts")
      .select("id", { count: "exact", head: true })
      .eq("quiz_id", quizId);
    if ((count ?? 0) > 0) {
      return {
        error: "May mga estudyante nang nagsimula, kaya hindi na pwedeng ibalik sa draft. I-close na lang ang quiz.",
      };
    }
  }

  const { error } = await supabase
    .from("quizzes")
    .update({
      status,
      // published_at = when it FIRST went live. Closing/reopening keeps it;
      // only a never-attempted draft rollback clears it.
      published_at:
        status === "draft"
          ? null
          : (quiz.published_at ?? new Date().toISOString()),
    })
    .eq("id", quizId);

  if (error) return { error: error.message };

  revalidatePath("/rooms");
  revalidatePath(`/rooms/${quiz.room_id}`);
  revalidatePath(`/quiz/${quizId}`);
  return { ok: true };
}

// =====================================================
// DELETE QUIZ
// =====================================================
export async function deleteQuiz(quizId: string) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };

  const supabase = await createClient();

  // Verify ownership
  const { data: quiz } = await supabase
    .from("quizzes")
    .select("id, room_id, rooms ( teacher_id )")
    .eq("id", quizId)
    .single();

  if (!quiz) return { error: "Quiz not found" };
  if ((quiz as any).rooms?.teacher_id !== me.id) {
    return { error: "Forbidden" };
  }

  const { error } = await supabase.from("quizzes").delete().eq("id", quizId);

  if (error) return { error: error.message };

  revalidatePath("/rooms");
  revalidatePath(`/rooms/${quiz.room_id}`);
  return { ok: true };
}
