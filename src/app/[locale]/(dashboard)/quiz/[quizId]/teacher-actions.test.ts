import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSupabase, type Call } from "@/test-utils/fakeSupabase";

const ctx = vi.hoisted(() => ({ client: null as any, profile: null as any }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ctx.client }));
vi.mock("@/lib/auth", () => ({ getCurrentProfile: async () => ctx.profile }));

import { gradeAttempt } from "./attempts/[attemptId]/grade-actions";
import { updateQuizStatus } from "../../rooms/[roomId]/quiz-actions";
import { deleteQuestion, updateQuestion, addQuestion, bulkInsertQuestions } from "./question-actions";

const teacher = { id: "t1", role: "teacher" };
beforeEach(() => { ctx.profile = teacher; });

function use(resolve: (c: Call) => any) {
  const f = fakeSupabase(resolve);
  ctx.client = f.client;
  return f.calls;
}

// ---------------------------------------------------------------- grading
describe("gradeAttempt", () => {
  const answers = [
    { id: "e1", is_correct: null, questions: { points: 10, question_type: "essay" } },
    { id: "m1", is_correct: true, questions: { points: 5, question_type: "multiple_choice" } },
    { id: "m2", is_correct: false, questions: { points: 5, question_type: "multiple_choice" } },
  ];
  const base = (over: Partial<Record<string, any>> = {}) => (c: Call) => {
    if (c.table === "attempts" && c.op === "select")
      return { data: { id: "a1", quiz_id: "z1", status: "submitted", quizzes: { rooms: { teacher_id: "t1" } }, ...over.attempt } };
    if (c.table === "answers" && c.op === "select") return { data: answers };
    if (c.table === "answers" && c.op === "update") return over.answerUpdate ?? { data: [{ id: c.filters[0][2] }] };
    if (c.table === "attempts" && c.op === "update") return { data: [{ id: "a1" }] };
  };
  const input = (e1: number) => ({ scores: { e1 }, answerFeedback: { e1: " nice " }, teacherFeedback: "ok" });
  const finalScore = (calls: Call[]) => calls.find((c) => c.table === "attempts" && c.op === "update")!.payload.score;

  it("clamps an essay grade to the question's points (no 999/20)", async () => {
    const calls = use(base());
    const r = await gradeAttempt("a1", "z1", input(999));
    expect(r.ok).toBe(true);
    expect(calls.find((c) => c.table === "answers" && c.op === "update")!.payload.points_awarded).toBe(10);
    expect(finalScore(calls)).toBe(15); // 10 essay + 5 correct MCQ
  });
  it("negative and NaN grades become 0", async () => {
    let calls = use(base()); await gradeAttempt("a1", "z1", input(-4)); expect(finalScore(calls)).toBe(5);
    calls = use(base()); await gradeAttempt("a1", "z1", input(NaN)); expect(finalScore(calls)).toBe(5);
  });
  it("trims feedback", async () => {
    const calls = use(base()); await gradeAttempt("a1", "z1", input(7));
    expect(calls.find((c) => c.table === "answers" && c.op === "update")!.payload.feedback).toBe("nice");
  });
  it("refuses attempts that are not 'submitted'", async () => {
    use(base({ attempt: { status: "in_progress" } }));
    expect((await gradeAttempt("a1", "z1", input(5))).error).toMatch(/submitted/i);
    use(base({ attempt: { status: "terminated" } }));
    expect((await gradeAttempt("a1", "z1", input(5))).error).toBeTruthy();
  });
  it("refuses another teacher's attempt", async () => {
    use(base({ attempt: { quizzes: { rooms: { teacher_id: "someone-else" } } } }));
    expect((await gradeAttempt("a1", "z1", input(5))).error).toBe("Forbidden");
  });
  it("does NOT mark the attempt graded if an answer failed to save", async () => {
    const calls = use(base({ answerUpdate: { error: { message: "boom" } } }));
    const r = await gradeAttempt("a1", "z1", input(5));
    expect(r.error).toBe("boom");
    expect(calls.some((c) => c.table === "attempts" && c.op === "update")).toBe(false);
  });
  it("does not log student answers", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    use(base()); await gradeAttempt("a1", "z1", input(5));
    expect(spy).not.toHaveBeenCalled(); spy.mockRestore();
  });
});

// ---------------------------------------------------------------- quiz status
describe("updateQuizStatus", () => {
  const quiz = (over = {}) => ({ id: "z1", room_id: "r1", status: "draft", published_at: null, rooms: { teacher_id: "t1" }, ...over });
  const mk = (o: { quiz?: any; questions?: any[]; attempts?: number }) => (c: Call) => {
    if (c.table === "quizzes" && c.op === "select") return { data: quiz(o.quiz) };
    if (c.table === "questions") return { data: o.questions ?? [] };
    if (c.table === "attempts") return { count: o.attempts ?? 0 };
    if (c.table === "quizzes" && c.op === "update") return {};
  };
  const mcq = (opts: boolean[]) => ({ id: "q", question_type: "multiple_choice", options: opts.map((x, i) => ({ id: `o${i}`, is_correct: x })) });

  it("cannot publish a quiz with no questions", async () => {
    use(mk({ questions: [] })); expect((await updateQuizStatus("z1", "published")).error).toMatch(/questions/i);
  });
  it("cannot publish an MCQ without a correct answer or with <2 options", async () => {
    use(mk({ questions: [mcq([false, false])] })); expect((await updateQuizStatus("z1", "published")).error).toMatch(/#1/);
    use(mk({ questions: [mcq([true])] })); expect((await updateQuizStatus("z1", "published")).error).toMatch(/#1/);
  });
  it("publishes a valid quiz (essays need no options) and sets published_at once", async () => {
    const calls = use(mk({ questions: [mcq([true, false]), { id: "e", question_type: "essay", options: [] }] }));
    expect((await updateQuizStatus("z1", "published")).ok).toBe(true);
    expect(calls.find((c) => c.table === "quizzes" && c.op === "update")!.payload.published_at).toBeTruthy();
  });
  it("closing KEEPS the original published_at", async () => {
    const calls = use(mk({ quiz: { status: "published", published_at: "2026-01-01T00:00:00Z" } }));
    await updateQuizStatus("z1", "closed");
    const p = calls.find((c) => c.table === "quizzes" && c.op === "update")!.payload;
    expect(p).toEqual({ status: "closed", published_at: "2026-01-01T00:00:00Z" });
  });
  it("reopening a closed quiz keeps published_at too", async () => {
    const calls = use(mk({ quiz: { status: "closed", published_at: "2026-01-01T00:00:00Z" }, questions: [mcq([true, false])] }));
    await updateQuizStatus("z1", "published");
    expect(calls.find((c) => c.table === "quizzes" && c.op === "update")!.payload.published_at).toBe("2026-01-01T00:00:00Z");
  });
  it("cannot go back to draft once students have attempts", async () => {
    use(mk({ quiz: { status: "published" }, attempts: 3 }));
    expect((await updateQuizStatus("z1", "draft")).error).toMatch(/nagsimula/i);
  });
  it("rejects someone else's quiz and invalid status", async () => {
    use(mk({ quiz: { rooms: { teacher_id: "x" } } })); expect((await updateQuizStatus("z1", "closed")).error).toBe("Forbidden");
    // @ts-expect-error invalid on purpose
    expect((await updateQuizStatus("z1", "archived")).error).toBe("Invalid status");
  });
});

// ---------------------------------------------------------------- questions
describe("question actions", () => {
  const owned = { id: "z1", status: "published", rooms: { teacher_id: "t1" } };
  const mk = (o: { attempts: number; question?: any }) => (c: Call) => {
    if (c.table === "quizzes" && c.op === "select") return { data: owned };
    if (c.table === "attempts") return { count: o.attempts };
    if (c.table === "questions" && c.op === "select")
      return { data: o.question ?? { id: "q1", quiz_id: "z1", question_type: "multiple_choice", options: [{ id: "o1" }, { id: "o2" }] } };
  };

  it("deleteQuestion is blocked once students have attempts (scores would change)", async () => {
    const calls = use(mk({ attempts: 2 }));
    const r = await deleteQuestion("q1");
    expect(r.code).toBe("locked");
    expect(calls.some((c) => c.op === "delete")).toBe(false);
  });
  it("deleteQuestion works before any attempt and uses the DB's quiz id, not the client's", async () => {
    const calls = use(mk({ attempts: 0 }));
    expect((await deleteQuestion("q1", "attacker-supplied")).ok).toBe(true);
    expect(calls.some((c) => c.op === "delete" && c.table === "questions")).toBe(true);
  });
  it("deleteQuestion refuses another teacher's quiz", async () => {
    use((c) => (c.table === "quizzes" ? { data: { ...owned, rooms: { teacher_id: "x" } } } : mk({ attempts: 0 })(c)));
    expect((await deleteQuestion("q1")).error).toBe("Forbidden");
  });
  it("addQuestion is blocked after attempts and validates points", async () => {
    use(mk({ attempts: 1 }));
    const opts = [{ text: "a", isCorrect: true }, { text: "b", isCorrect: false }];
    expect((await addQuestion("z1", "Q?", opts, 1)).code).toBe("locked");
    expect((await addQuestion("z1", "Q?", opts, -5)).error).toMatch(/points/i);
    expect((await addQuestion("z1", "Q?", opts, NaN)).error).toMatch(/points/i);
  });
  it("addQuestion cleans up the question if its options fail to save", async () => {
    const calls = use((c) => {
      if (c.table === "options" && c.op === "insert") return { error: { message: "opt fail" } };
      if (c.table === "questions" && c.op === "insert") return { data: { id: "new-q" } };
      return mk({ attempts: 0 })(c);
    });
    const r = await addQuestion("z1", "Q?", [{ text: "a", isCorrect: true }, { text: "b", isCorrect: false }], 1);
    expect(r.error).toBe("opt fail");
    expect(calls.some((c) => c.table === "questions" && c.op === "delete" && c.filters[0][2] === "new-q")).toBe(true);
  });
  it("updateQuestion on a LOCKED quiz changes wording only (never points or correctness)", async () => {
    const calls = use(mk({ attempts: 4 }));
    const r = await updateQuestion("q1", {
      questionText: "Fixed typo", points: 999,
      options: [{ id: "o1", text: "fixed", isCorrect: false }, { id: "o2", text: "b", isCorrect: true }, { text: "sneaky new", isCorrect: true }],
    });
    expect(r.lockedEdit).toBe(true);
    const qUpd = calls.find((c) => c.table === "questions" && c.op === "update")!.payload;
    expect(qUpd).toEqual({ question_text: "Fixed typo" });
    const optUpds = calls.filter((c) => c.table === "options" && c.op === "update").map((c) => c.payload);
    expect(optUpds).toEqual([{ option_text: "fixed" }, { option_text: "b" }]);
    expect(calls.some((c) => c.table === "options" && (c.op === "insert" || c.op === "delete"))).toBe(false);
  });
  it("updateQuestion on an UNLOCKED quiz can change points, add and remove options", async () => {
    const calls = use(mk({ attempts: 0 }));
    const r = await updateQuestion("q1", {
      questionText: "New", points: 3,
      options: [{ id: "o1", text: "a", isCorrect: true }, { text: "c", isCorrect: false }],
    });
    expect(r.ok).toBe(true);
    expect(calls.find((c) => c.table === "questions" && c.op === "update")!.payload.points).toBe(3);
    expect(calls.some((c) => c.table === "options" && c.op === "insert")).toBe(true);
    const del = calls.find((c) => c.table === "options" && c.op === "delete")!;
    expect(del.filters[0]).toEqual(["in", "id", ["o2"]]); // o2 was dropped
  });
  it("updateQuestion rejects a question with no correct option", async () => {
    use(mk({ attempts: 0 }));
    const r = await updateQuestion("q1", { questionText: "x", points: 1, options: [{ id: "o1", text: "a", isCorrect: false }, { id: "o2", text: "b", isCorrect: false }] });
    expect(r.error).toMatch(/correct/i);
  });
  it("bulk import: reports bad rows instead of silently skipping, and keeps good ones", async () => {
    const calls = use((c) => {
      if (c.table === "questions" && c.op === "insert") return { data: { id: "n" } };
      return mk({ attempts: 0 })(c);
    });
    const good = { question_text: "ok", question_type: "multiple_choice" as const, points: 1, options: [
      { option_text: "a", is_correct: true, order_index: 0 }, { option_text: "b", is_correct: false, order_index: 1 }] };
    const bad = { ...good, question_text: "bad", points: -5 };
    const noCorrect = { ...good, question_text: "nc", options: good.options.map((o) => ({ ...o, is_correct: false })) };
    const r: any = await bulkInsertQuestions("z1", [good, bad, noCorrect]);
    expect(r.inserted).toBe(1);
    expect(r.failed.map((f: any) => f.row)).toEqual([2, 3]);
    expect(calls.filter((c) => c.table === "questions" && c.op === "insert")).toHaveLength(1);
  });
});
