// Single source of truth for what a valid question looks like.
// Used by addQuestion, updateQuestion and bulkInsertQuestions (server side).

export type QuestionType = "multiple_choice" | "essay";

export type QuestionInput = {
  text: string;
  type: QuestionType;
  points: number;
  options?: { id?: string; text: string; isCorrect: boolean }[];
  wordLimitMin?: number | null;
  wordLimitMax?: number | null;
  rubric?: string | null;
};

export type NormalizedQuestion = {
  text: string;
  type: QuestionType;
  points: number;
  options: { id?: string; text: string; isCorrect: boolean }[];
  wordLimitMin: number | null;
  wordLimitMax: number | null;
  rubric: string | null;
};

export const LIMITS = {
  text: 2000,
  option: 500,
  rubric: 2000,
  maxPoints: 1000,
  minOptions: 2,
  maxOptions: 10,
  maxWords: 10000,
};

function cleanLimit(v: unknown, label: string): { v: number | null; error?: string } {
  if (v === null || v === undefined || v === "") return { v: null };
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > LIMITS.maxWords) {
    return { v: null, error: `${label} must be a whole number between 0 and ${LIMITS.maxWords}` };
  }
  return { v: n === 0 ? null : n };
}

export function validateQuestion(
  input: QuestionInput,
): { ok: true; value: NormalizedQuestion } | { ok: false; error: string } {
  const text = (input.text ?? "").trim();
  if (!text) return { ok: false, error: "Question text required" };
  if (text.length > LIMITS.text) {
    return { ok: false, error: `Question text is too long (max ${LIMITS.text})` };
  }

  const pts = Number(input.points);
  if (!Number.isFinite(pts) || pts <= 0 || pts > LIMITS.maxPoints) {
    return { ok: false, error: `Points must be more than 0 and at most ${LIMITS.maxPoints}` };
  }
  const points = Math.round(pts * 100) / 100;

  if (input.type !== "multiple_choice" && input.type !== "essay") {
    return { ok: false, error: "Invalid question type" };
  }

  if (input.type === "essay") {
    const min = cleanLimit(input.wordLimitMin, "Minimum words");
    if (min.error) return { ok: false, error: min.error };
    const max = cleanLimit(input.wordLimitMax, "Maximum words");
    if (max.error) return { ok: false, error: max.error };
    if (min.v !== null && max.v !== null && min.v > max.v) {
      return { ok: false, error: "Minimum words cannot be more than maximum words" };
    }
    const rubric = (input.rubric ?? "").trim();
    if (rubric.length > LIMITS.rubric) {
      return { ok: false, error: `Rubric is too long (max ${LIMITS.rubric})` };
    }
    return {
      ok: true,
      value: { text, type: "essay", points, options: [], wordLimitMin: min.v, wordLimitMax: max.v, rubric: rubric || null },
    };
  }

  const options = (input.options ?? []).map((o) => ({
    id: o.id,
    text: (o.text ?? "").trim(),
    isCorrect: !!o.isCorrect,
  }));
  if (options.some((o) => o.text === "")) {
    return { ok: false, error: "Options cannot be empty" };
  }
  if (options.length < LIMITS.minOptions) return { ok: false, error: "At least 2 options required" };
  if (options.length > LIMITS.maxOptions) {
    return { ok: false, error: `At most ${LIMITS.maxOptions} options allowed` };
  }
  if (options.some((o) => o.text.length > LIMITS.option)) {
    return { ok: false, error: `An option is too long (max ${LIMITS.option})` };
  }
  if (!options.some((o) => o.isCorrect)) return { ok: false, error: "Mark one option as correct" };

  return {
    ok: true,
    value: { text, type: "multiple_choice", points, options, wordLimitMin: null, wordLimitMax: null, rubric: null },
  };
}
