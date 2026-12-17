"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "@/i18n/navigation";
import {
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Send,
  CloudOff,
} from "lucide-react";
import { useAntiCheat } from "@/lib/quiz/useAntiCheat";
import {
  saveAnswer,
  saveEssayAnswer as saveEssayAnswerAction,
  logIntegrityEvent,
  submitAttempt,
  terminateAttempt,
} from "./attempt-actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Textarea } from "@/components/ui/Textarea";
import { cn } from "@/lib/cn";
import { useTranslations } from "next-intl";

type Option = { id: string; option_text: string; order_index: number };
type Question = {
  id: string;
  question_text: string;
  points: number;
  order_index: number;
  question_type: "multiple_choice" | "essay";
  word_limit_min: number | null;
  word_limit_max: number | null;
  rubric: string | null;
  options: Option[];
};
type SaveResult = { error?: string; code?: string } | undefined;
type SaveStatus = "idle" | "saving" | "saved" | "error";

const MAX_STRIKES = 3;
const ESSAY_DEBOUNCE_MS = 1200;
const SAVE_RETRY_DELAYS = [400, 1200, 3000];
// Server said "stop": retrying will never help.
const TERMINAL_CODES = new Set([
  "time_up",
  "closed",
  "not_member",
  "inactive",
  "invalid_answer",
  "too_long",
  "forbidden",
  "not_found",
]);
// ...and for these the attempt is effectively over -> go finalize.
const ATTEMPT_OVER_CODES = new Set(["time_up", "closed", "not_member", "inactive"]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function getWordCount(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0).length;
}

export default function QuizRunner({
  attemptId,
  quiz,
  questions,
  deadlineAt,
  initialSecondsLeft,
  initialSelected = {},
  initialEssays = {},
  initialStrikes = 0,
}: {
  attemptId: string;
  quiz: { id: string; title: string; time_limit_minutes: number | null };
  questions: Question[];
  /** local-clock epoch ms when time runs out (derived from server started_at) */
  deadlineAt: number | null;
  initialSecondsLeft: number | null;
  initialSelected?: Record<string, string>;
  initialEssays?: Record<string, string>;
  initialStrikes?: number;
}) {
  const router = useRouter();
  const t = useTranslations("QuizRunner");
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selected, setSelected] = useState<Record<string, string>>(initialSelected);
  const [essayAnswers, setEssayAnswers] = useState<Record<string, string>>(initialEssays);
  const [submitting, setSubmitting] = useState(false);
  const [terminated, setTerminated] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [warning, setWarning] = useState<{ type: string; count: number } | null>(
    initialStrikes > 0 ? { type: "resume", count: initialStrikes } : null,
  );
  const [timeLeft, setTimeLeft] = useState<number | null>(initialSecondsLeft);

  const terminatedRef = useRef(false);
  const finishingRef = useRef(false);
  const autoSubmitTriedRef = useRef(false);

  const current = questions[currentIdx];

  // Answered count = MCQs + non-empty essays
  const answeredCount =
    Object.keys(selected).length +
    Object.values(essayAnswers).filter((a) => a.trim().length > 0).length;

  // ---------- Saving (autosave + retry + visible status) ----------
  // key -> operation not yet confirmed by the server
  const pending = useRef(
    new Map<string, { fn: () => Promise<SaveResult>; failed: boolean }>(),
  );
  const versions = useRef<Record<string, number>>({});
  const inflight = useRef(new Set<Promise<unknown>>());
  const essayTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const dirtyEssays = useRef<Record<string, string>>({});

  const syncStatus = useCallback(() => {
    const ops = [...pending.current.values()];
    setSaveStatus(
      ops.length === 0 ? "saved" : ops.some((o) => o.failed) ? "error" : "saving",
    );
  }, []);

  const finalizeRef = useRef<(auto: boolean) => Promise<void>>(async () => {});

  const persist = useCallback(
    (key: string, fn: () => Promise<SaveResult>) => {
      const version = (versions.current[key] ?? 0) + 1;
      versions.current[key] = version;
      pending.current.set(key, { fn, failed: false });
      syncStatus();

      const run = (async () => {
        let ok = false;
        for (let i = 0; i <= SAVE_RETRY_DELAYS.length; i++) {
          if (versions.current[key] !== version) return true; // superseded
          try {
            const res = await fn();
            if (!res?.error) {
              ok = true;
              break;
            }
            if (res.code && TERMINAL_CODES.has(res.code)) {
              setSaveError(res.error ?? null);
              if (ATTEMPT_OVER_CODES.has(res.code)) void finalizeRef.current(true);
              break;
            }
          } catch {
            /* network error -> retry */
          }
          if (i < SAVE_RETRY_DELAYS.length) await sleep(SAVE_RETRY_DELAYS[i]);
        }
        if (versions.current[key] !== version) return true;
        if (ok) {
          pending.current.delete(key);
          setSaveError(null);
        } else {
          pending.current.set(key, { fn, failed: true });
        }
        syncStatus();
        return ok;
      })();

      inflight.current.add(run);
      void run.finally(() => inflight.current.delete(run));
      return run;
    },
    [syncStatus],
  );

  const saveEssayNow = useCallback(
    (qid: string) => {
      const timer = essayTimers.current[qid];
      if (timer) {
        clearTimeout(timer);
        delete essayTimers.current[qid];
      }
      const text = dirtyEssays.current[qid];
      if (text === undefined) return;
      void persist(`e:${qid}`, () => saveEssayAnswerAction(attemptId, qid, text)).then(
        (ok) => {
          if (ok && dirtyEssays.current[qid] === text) delete dirtyEssays.current[qid];
        },
      );
    },
    [attemptId, persist],
  );

  /** Push every pending/failed save and wait. Returns true if all confirmed. */
  const flushAll = useCallback(async (): Promise<boolean> => {
    Object.keys(dirtyEssays.current).forEach((qid) => saveEssayNow(qid));
    for (const [key, op] of [...pending.current.entries()]) {
      if (op.failed) void persist(key, op.fn);
    }
    while (inflight.current.size > 0) {
      await Promise.allSettled([...inflight.current]);
    }
    return pending.current.size === 0;
  }, [persist, saveEssayNow]);

  // ---------- Finish (submit) ----------
  const finalize = useCallback(
    async (auto: boolean) => {
      if (finishingRef.current || terminatedRef.current) return;
      finishingRef.current = true;
      setSubmitting(true);
      setSubmitError(null);
      setConfirmOpen(false);

      const saved = await flushAll();
      if (!saved && !auto) {
        // Do not let a student submit while answers are not on the server.
        finishingRef.current = false;
        setSubmitting(false);
        setSubmitError(t("saveFailedSubmit"));
        return;
      }

      for (let i = 0; i < 5; i++) {
        try {
          const res = await submitAttempt(attemptId, "submitted");
          if (!res?.error) {
            router.replace(`/quiz/${quiz.id}/result`);
            return;
          }
          if (res.code === "not_found" || res.code === "forbidden") break;
        } catch {
          /* retry */
        }
        await sleep(1000 * (i + 1));
      }
      finishingRef.current = false;
      setSubmitting(false);
      setSubmitError(t("submitFailed"));
    },
    [attemptId, quiz.id, router, flushAll, t],
  );

  useEffect(() => {
    finalizeRef.current = finalize;
  }, [finalize]);

  // ---------- Anti-cheat ----------
  const handleViolation = useCallback(
    async (type: string, count: number) => {
      setWarning({ type, count });
      try {
        await logIntegrityEvent(attemptId, type, { count });
      } catch {
        /* offline: the warning still shows */
      }
    },
    [attemptId],
  );

  const handleMaxStrikes = useCallback(
    async (type: string, count: number) => {
      if (terminatedRef.current) return;
      terminatedRef.current = true;
      setTerminated(true);

      try {
        await logIntegrityEvent(attemptId, "MAX_STRIKES_REACHED", { type, count });
      } catch {
        /* ignore */
      }
      for (let i = 0; i < 3; i++) {
        try {
          const res = await terminateAttempt(attemptId, `max_strikes:${type}`);
          if (!res?.error) break;
        } catch {
          /* retry */
        }
        await sleep(800 * (i + 1));
      }
      router.replace(`/quiz/${quiz.id}/result`);
    },
    [attemptId, quiz.id, router],
  );

  useAntiCheat({
    enabled: !submitting && !terminated,
    maxStrikes: MAX_STRIKES,
    initialStrikes,
    onViolation: handleViolation,
    onMaxStrikes: handleMaxStrikes,
  });

  // Strikes recorded before a refresh already hit the limit
  useEffect(() => {
    if (initialStrikes >= MAX_STRIKES) void handleMaxStrikes("resume", initialStrikes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- Timer (derived from the server deadline, not a counter) ----------
  useEffect(() => {
    if (deadlineAt === null) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadlineAt - Date.now()) / 1000));
      setTimeLeft(left);
      // auto-submit once; the Retry button handles a failed attempt
      if (left === 0 && !autoSubmitTriedRef.current) {
        autoSubmitTriedRef.current = true;
        void finalizeRef.current(true);
      }
    };
    tick();
    const id = setInterval(tick, 500);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [deadlineAt]);

  useEffect(() => {
    const timers = essayTimers.current;
    return () => Object.values(timers).forEach(clearTimeout);
  }, []);

  // ---------- Handlers ----------
  function pickOption(optionId: string) {
    if (!current || submitting) return;
    const qid = current.id;
    setSelected((prev) => ({ ...prev, [qid]: optionId }));
    void persist(`m:${qid}`, () => saveAnswer(attemptId, qid, optionId));
  }

  function changeEssay(qid: string, text: string) {
    if (submitting) return;
    setEssayAnswers((prev) => ({ ...prev, [qid]: text }));
    dirtyEssays.current[qid] = text;
    clearTimeout(essayTimers.current[qid]);
    essayTimers.current[qid] = setTimeout(() => saveEssayNow(qid), ESSAY_DEBOUNCE_MS);
  }

  if (!current) {
    return <p className="text-sm text-muted-foreground">{t("noQuestions")}</p>;
  }

  const isLast = currentIdx === questions.length - 1;
  const isFirst = currentIdx === 0;
  const progressPercent = (answeredCount / questions.length) * 100;

  const timerUrgent = timeLeft !== null && timeLeft < 60;
  const unanswered = questions.length - answeredCount;
  const mm =
    timeLeft !== null
      ? String(Math.floor(timeLeft / 60)).padStart(2, "0")
      : null;
  const ss = timeLeft !== null ? String(timeLeft % 60).padStart(2, "0") : null;

  return (
    <div className="space-y-4 select-none">
      {/* Sticky top bar */}
      <div className="sticky top-0 z-30 -mx-4 px-4 pt-4 pb-3 bg-background/95 backdrop-blur">
        <Card className="p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Badge variant="info">
                {t("questionOf", {
                  current: currentIdx + 1,
                  total: questions.length,
                })}
              </Badge>
              <span className="text-xs text-muted-foreground">
                {t("answered", { count: answeredCount })}
              </span>
              {saveStatus === "saving" && (
                <span className="text-[11px] text-muted-foreground">{t("saving")}</span>
              )}
              {saveStatus === "saved" && (
                <span className="text-[11px] text-green-600 dark:text-green-400">
                  ✓ {t("saved")}
                </span>
              )}
            </div>
            {timeLeft !== null && (
              <div
                className={`flex items-center gap-1.5 font-mono font-bold px-3 py-1 rounded-lg text-sm ${
                  timerUrgent
                    ? "bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 animate-pulse"
                    : "bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300"
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                {mm}:{ss}
              </div>
            )}
          </div>

          <div className="mt-2 h-1.5 bg-muted rounded-full overflow-hidden">
            <div
              className="h-full bg-brand transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </Card>
      </div>

      {/* Warning banner */}
      {warning && (
        <Card className="p-4 border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 animate-warning-pulse">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-bold text-sm text-red-800 dark:text-red-300">
                {t("violation", { count: warning.count, max: MAX_STRIKES })}
              </p>
              <p className="text-xs text-red-700 dark:text-red-400 mt-0.5">
                {t("violationWarning")}
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Save / submit problems */}
      {(saveStatus === "error" || saveError) && !submitting && (
        <Card className="p-3 border-amber-300 bg-amber-50 dark:bg-amber-950/40">
          <div className="flex items-center gap-2 text-sm text-amber-800 dark:text-amber-200">
            <CloudOff className="w-4 h-4 shrink-0" />
            <span className="flex-1">{saveError ?? t("saveError")}</span>
            <Button size="sm" variant="secondary" onClick={() => void flushAll()}>
              {t("retrySave")}
            </Button>
          </div>
        </Card>
      )}
      {timeLeft === 0 && submitting && (
        <Card className="p-3 text-sm font-medium">{t("timeUp")}</Card>
      )}
      {submitError && (
        <Card className="p-3 border-red-200 bg-red-50 dark:bg-red-950/40">
          <div className="flex items-center gap-2 text-sm text-red-800 dark:text-red-200">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="flex-1">{submitError}</span>
            <Button size="sm" variant="secondary" onClick={() => void finalize(timeLeft === 0)}>
              {t("retrySubmit")}
            </Button>
          </div>
        </Card>
      )}

      {/* Question card */}
      <Card className="p-5 space-y-4">
        {/* Question header */}
        <div className="flex items-start justify-between gap-3">
          <p className="font-semibold text-base leading-relaxed flex-1">
            {current.question_text}
          </p>
          <Badge>{current.points} pt(s)</Badge>
        </div>

        {/* Answer area — essay or MCQ */}
        {current.question_type === "essay" ? (
          <div className="space-y-3">
            {/* Word limit info */}
            {(current.word_limit_min || current.word_limit_max) && (
              <div className="text-xs text-muted-foreground bg-muted p-2 rounded-lg">
                {t("wordLimitLabel")}{" "}
                {current.word_limit_min
                  ? `${current.word_limit_min} ${t("min")}`
                  : ""}
                {current.word_limit_min && current.word_limit_max ? " • " : ""}
                {current.word_limit_max
                  ? `${current.word_limit_max} ${t("max")}`
                  : ""}
              </div>
            )}

            {/* Rubric */}
            {current.rubric && (
              <div className="text-xs bg-blue-50 dark:bg-blue-950 text-blue-800 dark:text-blue-200 p-2 rounded-lg">
                <b>{t("rubricPrefix")}</b> {current.rubric}
              </div>
            )}

            {/* Textarea */}
            <Textarea
              placeholder={t("essayPlaceholder")}
              rows={8}
              value={essayAnswers[current.id] ?? ""}
              onChange={(e) => changeEssay(current.id, e.target.value)}
              onBlur={() => saveEssayNow(current.id)}
              disabled={submitting}
            />

            {/* Word counter */}
            <div className="flex items-center justify-between text-xs">
              <span>
                {getWordCount(essayAnswers[current.id] ?? "")} {t("words")}
                {current.word_limit_min &&
                  ` / ${t("min")} ${current.word_limit_min}`}
                {current.word_limit_max &&
                  ` / ${t("max")} ${current.word_limit_max}`}
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {current.options.map((o, i) => {
              const isSelected = selected[current.id] === o.id;
              return (
                <button
                  key={o.id}
                  onClick={() => pickOption(o.id)}
                  className={`w-full text-left px-4 py-3.5 rounded-2xl border-2 transition-all flex items-center gap-3 active:scale-[0.99] ${
                    isSelected
                      ? "border-brand bg-blue-50 dark:bg-blue-950 text-brand"
                      : "border-border bg-card hover:border-muted-foreground/40"
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 transition-colors ${
                      isSelected
                        ? "bg-brand text-brand-foreground"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {isSelected ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : (
                      String.fromCharCode(65 + i)
                    )}
                  </div>
                  <span className="flex-1 text-sm font-medium">
                    {o.option_text}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {/* In-page confirmation (a native confirm() would blur the window = a strike) */}
      {confirmOpen && !submitting && (
        <Card className="p-4 space-y-3 border-brand">
          <p className="text-sm font-medium">
            {unanswered > 0
              ? t("submitConfirmUnanswered", { count: unanswered })
              : t("submitConfirmAnswered")}
          </p>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setConfirmOpen(false)}>
              {t("cancel")}
            </Button>
            <Button variant="success" className="flex-1" onClick={() => void finalize(false)}>
              {t("confirmSubmit")}
            </Button>
          </div>
        </Card>
      )}

      {/* Prev / Next */}
      <div className="flex gap-2">
        <Button
          variant="secondary"
          onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
          disabled={isFirst}
          className="flex-1"
        >
          <ChevronLeft className="w-4 h-4" />
          {t("prev")}
        </Button>
        {!isLast ? (
          <Button
            onClick={() => setCurrentIdx((i) => i + 1)}
            className="flex-1"
          >
            {t("next")}
            <ChevronRight className="w-4 h-4" />
          </Button>
        ) : (
          <Button
            variant="success"
            onClick={() => setConfirmOpen(true)}
            disabled={submitting}
            loading={submitting}
            className="flex-1"
          >
            {!submitting && <Send className="w-4 h-4" />}
            {submitting ? t("submitting") : t("submitQuiz")}
          </Button>
        )}
      </div>

      {/* Quick jump grid */}
      <Card className="p-3">
        <p className="text-xs text-muted-foreground mb-2 font-medium">
          {t("jumpTo")}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {questions.map((q, i) => {
            const isCurrent = i === currentIdx;
            const isAnswered =
              q.question_type === "essay"
                ? (essayAnswers[q.id] ?? "").trim().length > 0
                : !!selected[q.id];
            return (
              <button
                key={q.id}
                onClick={() => setCurrentIdx(i)}
                className={`w-9 h-9 rounded-lg text-xs font-bold transition-all ${
                  isCurrent
                    ? "bg-brand text-brand-foreground ring-2 ring-brand/30 scale-110"
                    : isAnswered
                      ? "bg-green-100 dark:bg-green-950 text-green-700 dark:text-green-300"
                      : "bg-muted text-muted-foreground hover:bg-border"
                }`}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
      </Card>

      <p className="text-xs text-center text-muted-foreground pb-2">
        {t("antiCheatWarning")}
      </p>
    </div>
  );
}
