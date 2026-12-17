"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";

const MAX_FEEDBACK = 4000;

type AnswerRow = {
  id: string;
  is_correct: boolean | null;
  questions: { points: number; question_type: string } | null;
};

export async function gradeAttempt(
  attemptId: string,
  _quizId: string,
  data: {
    scores: Record<string, number>;
    answerFeedback: Record<string, string>;
    teacherFeedback: string;
  },
) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };

  const supabase = await createClient();

  // Verify the attempt belongs to one of this teacher's quizzes
  const { data: attempt } = await supabase
    .from("attempts")
    .select("id, quiz_id, status, quizzes ( rooms ( teacher_id ) )")
    .eq("id", attemptId)
    .single();

  if (!attempt) return { error: "Attempt not found" };
  if (
    (attempt as unknown as { quizzes?: { rooms?: { teacher_id?: string } } }).quizzes?.rooms
      ?.teacher_id !== me.id
  ) {
    return { error: "Forbidden" };
  }
  // In-progress attempts are still being answered; terminated ones are zeroed by design.
  if (attempt.status !== "submitted") {
    return { error: "Only submitted attempts can be graded." };
  }

  const { data: answers, error: answersErr } = await supabase
    .from("answers")
    .select("id, is_correct, questions ( points, question_type )")
    .eq("attempt_id", attemptId);

  if (answersErr) return { error: answersErr.message };
  if (!answers) return { error: "Walang answers" };
  const rows = answers as unknown as AnswerRow[];

  // 1) Save every essay grade, clamped to 0..question points. Stop on the
  //    first failure so we never mark an attempt "graded" half-saved.
  const essayPoints = new Map<string, number>();
  for (const a of rows) {
    if (a.questions?.question_type !== "essay") continue;

    const max = Number(a.questions?.points ?? 0);
    const raw = Number(data.scores?.[a.id] ?? 0);
    const points = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), max) : 0;
    const feedback = (data.answerFeedback?.[a.id] ?? "").trim().slice(0, MAX_FEEDBACK) || null;

    const { data: updated, error: updateErr } = await supabase
      .from("answers")
      .update({ points_awarded: points, feedback })
      .eq("id", a.id)
      .select("id");

    if (updateErr) {
      console.error("[gradeAttempt] answer update failed:", updateErr.message);
      return { error: updateErr.message };
    }
    if (!updated || updated.length === 0) {
      return { error: "Hindi na-save ang grade ng isang sagot (walang permiso)." };
    }
    essayPoints.set(a.id, points);
  }

  // 2) Total = correct MCQs (flag set when the student submitted) + essay grades
  let totalScore = 0;
  for (const a of rows) {
    const points = Number(a.questions?.points ?? 0);
    if (a.questions?.question_type === "essay") {
      totalScore += essayPoints.get(a.id) ?? 0;
    } else if (a.is_correct === true) {
      totalScore += points;
    }
  }

  const { data: updatedAttempt, error: attemptUpdateErr } = await supabase
    .from("attempts")
    .update({
      score: totalScore,
      grading_status: "graded",
      graded_at: new Date().toISOString(),
      graded_by: me.id,
      teacher_feedback: (data.teacherFeedback ?? "").trim().slice(0, MAX_FEEDBACK) || null,
    })
    .eq("id", attemptId)
    .select("id");

  if (attemptUpdateErr) return { error: attemptUpdateErr.message };
  if (!updatedAttempt || updatedAttempt.length === 0) {
    return { error: "Hindi na-update ang attempt (walang permiso)." };
  }

  revalidatePath(`/quiz/${attempt.quiz_id}/attempts`);
  revalidatePath(`/quiz/${attempt.quiz_id}/attempts/${attemptId}/grade`);
  return { ok: true, score: totalScore };
}
