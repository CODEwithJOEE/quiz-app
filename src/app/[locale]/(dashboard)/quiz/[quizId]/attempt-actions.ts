"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";

// =====================================================
// Student writes go through SECURITY DEFINER database functions
// (supabase/migrations/20261214000000_harden_rls.sql). Students have
// no direct INSERT/UPDATE rights on attempts/answers, so scoring,
// ownership, time-limit and option<->question checks live in the DB.
// =====================================================
type RpcResult = { ok?: boolean; error?: string; code?: string; [k: string]: any };

const RPC_MESSAGES: Record<string, string> = {
  forbidden: "Forbidden",
  not_found: "Attempt not found",
  inactive: "Attempt is no longer active",
  closed: "Sarado na ang quiz na ito.",
  not_member: "Wala ka na sa room na ito.",
  time_up: "Tapos na ang oras.",
  invalid_answer: "Invalid answer",
  too_long: "Masyadong mahaba ang sagot.",
  not_available: "Hindi pa available ang quiz na ito.",
  already_done: "Tapos na ang attempt mo para sa quiz na ito.",
  no_questions: "Walang questions ang quiz na ito.",
};

async function callRpc(
  fn: string,
  args: Record<string, unknown>,
  overrides: Record<string, string> = {},
): Promise<RpcResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { error: error.message, code: "rpc_error" };
  const res = (data ?? {}) as RpcResult;
  if (res.error) {
    return {
      error: overrides[res.error] ?? RPC_MESSAGES[res.error] ?? res.error,
      code: res.error,
    };
  }
  return res;
}

// =====================================================
// START OR RESUME an attempt
// =====================================================
export async function startAttempt(quizId: string) {
  return callRpc("start_attempt", { p_quiz_id: quizId }, { not_found: "Quiz not found" });
}

// =====================================================
// SAVE a single answer (autosave)
// =====================================================
export async function saveAnswer(
  attemptId: string,
  questionId: string,
  selectedOptionId: string,
) {
  return callRpc("save_answer", {
    p_attempt_id: attemptId,
    p_question_id: questionId,
    p_option_id: selectedOptionId,
  });
}

// =====================================================
// LOAD saved state of an attempt (resume after refresh)
// Gives the client what it needs to rebuild the runner:
// answers already saved, strikes already logged, and the
// server clock so the countdown is based on started_at.
// =====================================================
export async function getAttemptState(attemptId: string) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "student") return { error: "Forbidden" };

  const supabase = await createClient();
  const { data: attempt } = await supabase
    .from("attempts")
    .select("id, status, started_at")
    .eq("id", attemptId)
    .eq("student_id", me.id)
    .single();
  if (!attempt) return { error: "Attempt not found" };

  const [{ data: answers }, { count: strikes }] = await Promise.all([
    supabase
      .from("answers")
      .select("question_id, selected_option_id, answer_text")
      .eq("attempt_id", attemptId),
    supabase
      .from("integrity_events")
      .select("id", { count: "exact", head: true })
      .eq("attempt_id", attemptId)
      .neq("event_type", "MAX_STRIKES_REACHED"),
  ]);

  const selected: Record<string, string> = {};
  const essays: Record<string, string> = {};
  for (const a of answers ?? []) {
    if (a.selected_option_id) selected[a.question_id] = a.selected_option_id;
    if (a.answer_text) essays[a.question_id] = a.answer_text;
  }

  return {
    ok: true as const,
    status: attempt.status as string,
    startedAt: attempt.started_at as string,
    serverNow: new Date().toISOString(),
    selected,
    essays,
    strikes: strikes ?? 0,
  };
}

// =====================================================
// LOG an integrity event
// =====================================================
export async function logIntegrityEvent(
  attemptId: string,
  eventType: string,
  metadata?: Record<string, any>,
) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "student") return { error: "Forbidden" };

  const supabase = await createClient();

  // Confirm ownership
  const { data: attempt } = await supabase
    .from("attempts")
    .select("id, status")
    .eq("id", attemptId)
    .eq("student_id", me.id)
    .single();

  if (!attempt || attempt.status !== "in_progress") return { error: "Invalid" };

  const { error } = await supabase.from("integrity_events").insert({
    attempt_id: attemptId,
    event_type: eventType,
    metadata: metadata ?? null,
  });

  if (error) return { error: error.message };
  return { ok: true };
}

// =====================================================
// SUBMIT an attempt (scored inside the database)
// =====================================================
export async function submitAttempt(
  attemptId: string,
  reason: "submitted" | "terminated" = "submitted",
) {
  if (reason === "terminated") return terminateAttempt(attemptId, "terminated");
  const res = await callRpc("submit_attempt", { p_attempt_id: attemptId });
  if (res.error) return res;
  return {
    ok: true,
    alreadyDone: res.alreadyDone,
    score: res.score,
    total: res.total,
    gradingStatus: res.gradingStatus,
  };
}

// =====================================================
// TERMINATE (called by client when max strikes hit)
// =====================================================
export async function terminateAttempt(attemptId: string, reason: string) {
  return callRpc("terminate_attempt", { p_attempt_id: attemptId, p_reason: reason });
}

export async function teacherTerminateAttempt(
  attemptId: string,
  reason: string,
) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };

  const supabase = await createClient();

  // Verify attempt belongs to teacher's quiz
  const { data: attempt } = await supabase
    .from("attempts")
    .select(
      `
      id, status, quiz_id,
      quizzes ( room_id, rooms ( teacher_id ) )
    `,
    )
    .eq("id", attemptId)
    .single();

  if (!attempt) return { error: "Attempt not found" };

  const teacherId = (attempt as any).quizzes?.rooms?.teacher_id;
  if (teacherId !== me.id) return { error: "Forbidden" };

  if (attempt.status !== "in_progress") return { ok: true, alreadyDone: true };

  const { error } = await supabase
    .from("attempts")
    .update({
      status: "terminated",
      score: 0,
      submitted_at: new Date().toISOString(),
      termination_reason: `teacher:${reason}`,
    })
    .eq("id", attemptId);

  if (error) return { error: error.message };

  revalidatePath(`/quiz/${attempt.quiz_id}/attempts`);
  return { ok: true };
}

// =====================================================
// TEACHER: manually override a student's score
// =====================================================
export async function teacherOverrideScore(
  attemptId: string,
  newScore: number,
) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };

  const supabase = await createClient();

  const { data: attempt } = await supabase
    .from("attempts")
    .select(
      `
      id, total_points, quiz_id,
      quizzes ( room_id, rooms ( teacher_id ) )
    `,
    )
    .eq("id", attemptId)
    .single();

  if (!attempt) return { error: "Attempt not found" };

  const teacherId = (attempt as any).quizzes?.rooms?.teacher_id;
  if (teacherId !== me.id) return { error: "Forbidden" };

  if (typeof newScore !== "number" || !Number.isFinite(newScore)) {
    return { error: "Score must be a number" };
  }
  if (newScore < 0 || newScore > attempt.total_points) {
    return { error: `Score must be between 0 and ${attempt.total_points}` };
  }

  const { error } = await supabase
    .from("attempts")
    .update({ score: newScore })
    .eq("id", attemptId);

  if (error) return { error: error.message };

  revalidatePath(`/quiz/${attempt.quiz_id}/attempts`);
  return { ok: true };
}
// =====================================================
// TEACHER: bulk terminate multiple attempts
// =====================================================
export async function teacherBulkTerminate(attemptIds: string[]) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };
  if (attemptIds.length === 0) return { error: "No attempts selected" };

  const supabase = await createClient();

  // Verify all attempts belong to teacher's quizzes
  const { data: attempts, error: fetchError } = await supabase
    .from("attempts")
    .select(
      `
      id, status, quiz_id,
      quizzes ( room_id, rooms ( teacher_id ) )
    `,
    )
    .in("id", attemptIds);

  if (fetchError) return { error: fetchError.message };
  if (!attempts || attempts.length === 0) {
    return { error: "No attempts found" };
  }

  // Filter to own attempts only
  const ownAttempts = attempts.filter(
    (a: any) => a.quizzes?.rooms?.teacher_id === me.id,
  );

  if (ownAttempts.length === 0) {
    return { error: "Walang attempts na pwede mong i-terminate" };
  }

  // Only terminate in_progress ones
  const toTerminate = ownAttempts
    .filter((a: any) => a.status === "in_progress")
    .map((a: any) => a.id);

  if (toTerminate.length === 0) {
    return {
      error: "Walang in_progress attempts sa selection",
      alreadyDone: true,
    };
  }

  const { error } = await supabase
    .from("attempts")
    .update({
      status: "terminated",
      score: 0,
      submitted_at: new Date().toISOString(),
      termination_reason: "teacher:bulk_terminate",
    })
    .in("id", toTerminate);

  if (error) return { error: error.message };

  revalidatePath(`/quiz/${attempts[0].quiz_id}/attempts`);
  return { ok: true, terminated: toTerminate.length };
}
// =====================================================
// SAVE essay answer (autosave)
// =====================================================
export async function saveEssayAnswer(
  attemptId: string,
  questionId: string,
  answerText: string,
) {
  return callRpc("save_essay_answer", {
    p_attempt_id: attemptId,
    p_question_id: questionId,
    p_text: answerText,
  });
}
