import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";

const replace = vi.fn();
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, vals?: Record<string, unknown>) =>
    vals ? `${key}:${JSON.stringify(vals)}` : key,
}));
vi.mock("@/lib/quiz/useAntiCheat", () => ({ useAntiCheat: vi.fn() }));

const actions = vi.hoisted(() => ({
  saveAnswer: vi.fn(),
  saveEssayAnswer: vi.fn(),
  logIntegrityEvent: vi.fn(),
  submitAttempt: vi.fn(),
  terminateAttempt: vi.fn(),
}));
vi.mock("./attempt-actions", () => actions);

import QuizRunner from "./QuizRunner";

const questions = [
  { id: "q1", question_text: "2+2?", points: 5, order_index: 0, question_type: "multiple_choice" as const,
    word_limit_min: null, word_limit_max: null, rubric: null,
    options: [{ id: "o1", option_text: "three", order_index: 0 }, { id: "o2", option_text: "four", order_index: 1 }] },
  { id: "q2", question_text: "Essay", points: 10, order_index: 1, question_type: "essay" as const,
    word_limit_min: null, word_limit_max: null, rubric: null, options: [] },
];
const quiz = { id: "quiz1", title: "T", time_limit_minutes: 30 };

function mount(over: Partial<React.ComponentProps<typeof QuizRunner>> = {}) {
  const deadlineAt = Date.now() + 90_000;
  return render(
    <QuizRunner attemptId="a1" quiz={quiz} questions={questions}
      deadlineAt={deadlineAt} initialSecondsLeft={90} {...over} />,
  );
}
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers();
  replace.mockReset();
  Object.values(actions).forEach((f) => f.mockReset());
  actions.saveAnswer.mockResolvedValue({ ok: true });
  actions.saveEssayAnswer.mockResolvedValue({ ok: true });
  actions.logIntegrityEvent.mockResolvedValue({ ok: true });
  actions.submitAttempt.mockResolvedValue({ ok: true });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("QuizRunner", () => {
  it("timer follows the server deadline, not the full limit (refresh cannot reset it)", async () => {
    mount();
    await flush(0);
    expect(screen.getByText(/01:2\d|01:30/)).toBeTruthy(); // ~1:30 left, NOT 30:00
    expect(screen.queryByText(/30:00/)).toBeNull();
  });

  it("restores already-saved answers on resume", () => {
    mount({ initialSelected: { q1: "o2" }, initialEssays: { q2: "hello" } });
    expect(screen.getByText(/"count":2/)).toBeTruthy(); // 2 answered
  });

  it("shows a warning banner when strikes were recorded before a refresh", () => {
    mount({ initialStrikes: 2 });
    expect(screen.getByText(/"count":2,"max":3/)).toBeTruthy();
  });

  it("saves an MCQ pick through the server action", async () => {
    mount();
    fireEvent.click(screen.getByText("four"));
    await flush(0);
    expect(actions.saveAnswer).toHaveBeenCalledWith("a1", "q1", "o2");
  });

  it("retries a failed save, then surfaces a visible error", async () => {
    actions.saveAnswer.mockRejectedValue(new Error("offline"));
    mount();
    fireEvent.click(screen.getByText("four"));
    await flush(6000); // 400 + 1200 + 3000 backoff
    expect(actions.saveAnswer).toHaveBeenCalledTimes(4);
    expect(screen.getAllByText("saveError").length).toBeGreaterThan(0);
  });

  it("autosaves essay text after a pause (no blur needed)", async () => {
    mount();
    fireEvent.click(screen.getByText("2")); // jump to question 2
    const box = screen.getByPlaceholderText("essayPlaceholder");
    fireEvent.change(box, { target: { value: "my essay" } });
    await flush(1300);
    expect(actions.saveEssayAnswer).toHaveBeenCalledWith("a1", "q2", "my essay");
  });

  it("time up: flushes the unsaved essay BEFORE submitting", async () => {
    const order: string[] = [];
    actions.saveEssayAnswer.mockImplementation(async () => { order.push("save"); return { ok: true }; });
    actions.submitAttempt.mockImplementation(async () => { order.push("submit"); return { ok: true }; });
    mount({ deadlineAt: Date.now() + 2000, initialSecondsLeft: 2 });
    fireEvent.click(screen.getByText("2"));
    await flush(1500);
    // typed 0.5s before time is up: the 1.2s debounce would NOT have fired yet
    fireEvent.change(screen.getByPlaceholderText("essayPlaceholder"), { target: { value: "last words" } });
    await flush(1500);
    expect(order).toEqual(["save", "submit"]);
    expect(replace).toHaveBeenCalledWith("/quiz/quiz1/result");
  });

  it("already past the deadline on load: auto-submits exactly once", async () => {
    mount({ deadlineAt: Date.now() - 5000, initialSecondsLeft: 0 });
    await flush(3000);
    expect(actions.submitAttempt).toHaveBeenCalledTimes(1);
  });

  it("manual submit is blocked while answers are unsaved", async () => {
    actions.saveAnswer.mockRejectedValue(new Error("offline"));
    mount();
    fireEvent.click(screen.getByText("four"));
    fireEvent.click(screen.getByText("2")); // go to last question
    fireEvent.click(screen.getByText("submitQuiz"));
    fireEvent.click(screen.getByText("confirmSubmit"));
    await flush(8000);
    expect(actions.submitAttempt).not.toHaveBeenCalled();
    expect(screen.getByText("saveFailedSubmit")).toBeTruthy();
  });

  it("failed submit shows an error + retry and does NOT navigate to results", async () => {
    actions.submitAttempt.mockResolvedValue({ error: "boom", code: "rpc_error" });
    mount();
    fireEvent.click(screen.getByText("2"));
    fireEvent.click(screen.getByText("submitQuiz"));
    fireEvent.click(screen.getByText("confirmSubmit"));
    await flush(20_000);
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByText("submitFailed")).toBeTruthy();
    actions.submitAttempt.mockResolvedValue({ ok: true });
    fireEvent.click(screen.getByText("retrySubmit"));
    await flush(10);
    expect(replace).toHaveBeenCalledWith("/quiz/quiz1/result");
  });

  it("server says time_up: stops retrying and finalizes", async () => {
    actions.saveAnswer.mockResolvedValue({ error: "Tapos na ang oras.", code: "time_up" });
    mount();
    fireEvent.click(screen.getByText("four"));
    await flush(500);
    expect(actions.saveAnswer).toHaveBeenCalledTimes(1); // no retry storm
    expect(actions.submitAttempt).toHaveBeenCalled();
  });

  it("teacher removed the student mid-quiz (not_member): stops retrying and submits what was saved", async () => {
    actions.saveAnswer.mockResolvedValue({ error: "Wala ka na sa room na ito.", code: "not_member" });
    mount();
    fireEvent.click(screen.getByText("four"));
    await flush(500);
    expect(actions.saveAnswer).toHaveBeenCalledTimes(1); // no retry storm
    expect(actions.submitAttempt).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/quiz/quiz1/result");
  });
});
