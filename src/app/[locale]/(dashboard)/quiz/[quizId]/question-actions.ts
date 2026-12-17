"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";
import type { ParsedQuestion } from "@/lib/quiz/parseExcel";
import { validateQuestion, type NormalizedQuestion } from "@/lib/quiz/validateQuestion";

type Supabase = Awaited<ReturnType<typeof createClient>>;

const LOCKED_MSG =
  "May mga estudyante nang nagsimula sa quiz na ito, kaya hindi na pwedeng baguhin ang mga tanong o sagot. Text lang ang pwedeng i-edit.";

// ---------- helpers ----------
async function requireOwnedQuiz(supabase: Supabase, quizId: string, meId: string) {
  const { data: quiz } = await supabase
    .from("quizzes")
    .select("id, status, rooms ( teacher_id )")
    .eq("id", quizId)
    .single();
  if (!quiz) return { error: "Quiz not found" as const };
  if ((quiz as unknown as { rooms?: { teacher_id?: string } }).rooms?.teacher_id !== meId) return { error: "Forbidden" as const };
  return { quiz };
}

async function quizHasAttempts(supabase: Supabase, quizId: string) {
  const { count } = await supabase
    .from("attempts")
    .select("id", { count: "exact", head: true })
    .eq("quiz_id", quizId);
  return (count ?? 0) > 0;
}

async function nextOrderIndex(supabase: Supabase, quizId: string) {
  const { data } = await supabase
    .from("questions")
    .select("order_index")
    .eq("quiz_id", quizId)
    .order("order_index", { ascending: false })
    .limit(1);
  return data?.[0]?.order_index != null ? data[0].order_index + 1 : 0;
}

/** Insert a question + its options; if the options fail, remove the question again. */
async function insertQuestionWithOptions(
  supabase: Supabase,
  quizId: string,
  v: NormalizedQuestion,
  orderIndex: number,
): Promise<{ error: string } | { id: string }> {
  const { data: question, error } = await supabase
    .from("questions")
    .insert({
      quiz_id: quizId,
      question_text: v.text,
      question_type: v.type,
      points: v.points,
      order_index: orderIndex,
      word_limit_min: v.wordLimitMin,
      word_limit_max: v.wordLimitMax,
      rubric: v.rubric,
    })
    .select("id")
    .single();
  if (error || !question) return { error: error?.message ?? "Insert failed" };

  if (v.type === "multiple_choice") {
    const { error: optErr } = await supabase.from("options").insert(
      v.options.map((o, i) => ({
        question_id: question.id,
        option_text: o.text,
        is_correct: o.isCorrect,
        order_index: i,
      })),
    );
    if (optErr) {
      await supabase.from("questions").delete().eq("id", question.id);
      return { error: optErr.message };
    }
  }
  return { id: question.id as string };
}

// ---------- add ----------
export async function addQuestion(
  quizId: string,
  questionText: string,
  options: { text: string; isCorrect: boolean }[],
  points = 1,
  questionType: "multiple_choice" | "essay" = "multiple_choice",
  extras?: {
    wordLimitMin?: number | null;
    wordLimitMax?: number | null;
    rubric?: string | null;
  },
) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };

  const v = validateQuestion({
    text: questionText,
    type: questionType,
    points,
    options,
    wordLimitMin: extras?.wordLimitMin,
    wordLimitMax: extras?.wordLimitMax,
    rubric: extras?.rubric,
  });
  if (!v.ok) return { error: v.error };

  const supabase = await createClient();
  const owned = await requireOwnedQuiz(supabase, quizId, me.id);
  if ("error" in owned) return { error: owned.error };
  if (await quizHasAttempts(supabase, quizId)) return { error: LOCKED_MSG, code: "locked" };

  const res = await insertQuestionWithOptions(
    supabase,
    quizId,
    v.value,
    await nextOrderIndex(supabase, quizId),
  );
  if ("error" in res) return { error: res.error };

  revalidatePath(`/quiz/${quizId}`);
  return { ok: true };
}

// ---------- update (edit) ----------
export async function updateQuestion(
  questionId: string,
  input: {
    questionText: string;
    points: number;
    options?: { id?: string; text: string; isCorrect: boolean }[];
    wordLimitMin?: number | null;
    wordLimitMax?: number | null;
    rubric?: string | null;
  },
) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };

  const supabase = await createClient();
  const { data: q } = await supabase
    .from("questions")
    .select("id, quiz_id, question_type, points, options ( id )")
    .eq("id", questionId)
    .single();
  if (!q) return { error: "Question not found" };

  const owned = await requireOwnedQuiz(supabase, q.quiz_id, me.id);
  if ("error" in owned) return { error: owned.error };

  const locked = await quizHasAttempts(supabase, q.quiz_id);
  const existingIds = new Set<string>(
    ((q as unknown as { options?: { id: string }[] }).options ?? []).map((o) => o.id),
  );

  if (locked) {
    // Typos only: text, rubric and option wording. Never points, correctness,
    // option count, or word limits (that would change students' scores).
    const text = (input.questionText ?? "").trim();
    if (!text) return { error: "Question text required" };
    const { error } = await supabase
      .from("questions")
      .update({
        question_text: text,
        ...(q.question_type === "essay" ? { rubric: (input.rubric ?? "").trim() || null } : {}),
      })
      .eq("id", questionId);
    if (error) return { error: error.message };

    for (const o of input.options ?? []) {
      if (!o.id || !existingIds.has(o.id)) continue;
      const optText = (o.text ?? "").trim();
      if (!optText) return { error: "Options cannot be empty" };
      const { error: oErr } = await supabase
        .from("options")
        .update({ option_text: optText })
        .eq("id", o.id);
      if (oErr) return { error: oErr.message };
    }
    revalidatePath(`/quiz/${q.quiz_id}`);
    return { ok: true, lockedEdit: true };
  }

  const v = validateQuestion({
    text: input.questionText,
    type: q.question_type,
    points: input.points,
    options: input.options,
    wordLimitMin: input.wordLimitMin,
    wordLimitMax: input.wordLimitMax,
    rubric: input.rubric,
  });
  if (!v.ok) return { error: v.error };
  const n = v.value;

  const { error } = await supabase
    .from("questions")
    .update({
      question_text: n.text,
      points: n.points,
      word_limit_min: n.wordLimitMin,
      word_limit_max: n.wordLimitMax,
      rubric: n.rubric,
    })
    .eq("id", questionId);
  if (error) return { error: error.message };

  if (n.type === "multiple_choice") {
    const keep = new Set<string>();
    for (let i = 0; i < n.options.length; i++) {
      const o = n.options[i];
      if (o.id && existingIds.has(o.id)) {
        keep.add(o.id);
        const { error: uErr } = await supabase
          .from("options")
          .update({ option_text: o.text, is_correct: o.isCorrect, order_index: i })
          .eq("id", o.id);
        if (uErr) return { error: uErr.message };
      } else {
        const { error: iErr } = await supabase.from("options").insert({
          question_id: questionId,
          option_text: o.text,
          is_correct: o.isCorrect,
          order_index: i,
        });
        if (iErr) return { error: iErr.message };
      }
    }
    const removed = [...existingIds].filter((id) => !keep.has(id));
    if (removed.length > 0) {
      const { error: dErr } = await supabase.from("options").delete().in("id", removed);
      if (dErr) return { error: dErr.message };
    }
  }

  revalidatePath(`/quiz/${q.quiz_id}`);
  return { ok: true };
}

// ---------- delete ----------
export async function deleteQuestion(questionId: string, _quizId?: string) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };

  const supabase = await createClient();
  const { data: q } = await supabase
    .from("questions")
    .select("id, quiz_id")
    .eq("id", questionId)
    .single();
  if (!q) return { error: "Question not found" };

  const owned = await requireOwnedQuiz(supabase, q.quiz_id, me.id);
  if ("error" in owned) return { error: owned.error };
  if (await quizHasAttempts(supabase, q.quiz_id)) return { error: LOCKED_MSG, code: "locked" };

  const { error } = await supabase.from("questions").delete().eq("id", questionId);
  if (error) return { error: error.message };

  revalidatePath(`/quiz/${q.quiz_id}`);
  return { ok: true };
}

// ---------- bulk (Excel) ----------
export async function bulkInsertQuestions(quizId: string, parsed: ParsedQuestion[]) {
  const me = await getCurrentProfile();
  if (!me || me.role !== "teacher") return { error: "Forbidden" };
  if (!Array.isArray(parsed) || parsed.length === 0) return { error: "No questions to import" };
  if (parsed.length > 500) return { error: "Too many questions (max 500 per import)" };

  const supabase = await createClient();
  const owned = await requireOwnedQuiz(supabase, quizId, me.id);
  if ("error" in owned) return { error: owned.error };
  if (await quizHasAttempts(supabase, quizId)) return { error: LOCKED_MSG, code: "locked" };

  let nextOrder = await nextOrderIndex(supabase, quizId);
  let inserted = 0;
  const failed: { row: number; reason: string }[] = [];

  for (let i = 0; i < parsed.length; i++) {
    const q = parsed[i];
    const v = validateQuestion({
      text: q.question_text,
      type: q.question_type ?? "multiple_choice",
      points: q.points,
      options: (q.options ?? []).map((o) => ({ text: o.option_text, isCorrect: o.is_correct })),
      wordLimitMin: q.word_limit_min,
      wordLimitMax: q.word_limit_max,
      rubric: q.rubric,
    });
    if (!v.ok) {
      failed.push({ row: i + 1, reason: v.error });
      continue;
    }
    const res = await insertQuestionWithOptions(supabase, quizId, v.value, nextOrder);
    if ("error" in res) {
      failed.push({ row: i + 1, reason: res.error });
      continue;
    }
    nextOrder++;
    inserted++;
  }

  revalidatePath(`/quiz/${quizId}`);
  return { ok: true, inserted, failed };
}
