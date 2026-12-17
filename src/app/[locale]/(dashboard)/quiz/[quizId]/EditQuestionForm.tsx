"use client";

import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { Check, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";
import { updateQuestion } from "./question-actions";

type Opt = { id?: string; text: string; isCorrect: boolean };
export type EditableQuestion = {
  id: string;
  question_text: string;
  question_type: string;
  points: number;
  options?: { id: string; option_text: string; is_correct: boolean }[];
  word_limit_min?: number | null;
  word_limit_max?: number | null;
  rubric?: string | null;
};
const MAX_OPTIONS = 10;

/**
 * Inline editor for one question.
 * `locked` = students already started: only wording can change
 * (text, rubric, option text). Points, correct answer, option count and
 * word limits stay frozen so existing scores can never shift.
 */
export default function EditQuestionForm({
  question,
  locked,
  onDone,
}: {
  question: EditableQuestion;
  locked: boolean;
  onDone: () => void;
}) {
  const t = useTranslations("QuizEditor");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const isEssay = question.question_type === "essay";

  const [text, setText] = useState<string>(question.question_text ?? "");
  const [points, setPoints] = useState<string>(String(question.points ?? 1));
  const [opts, setOpts] = useState<Opt[]>(
    (question.options ?? []).map((o) => ({
      id: o.id,
      text: o.option_text,
      isCorrect: !!o.is_correct,
    })),
  );
  const [wordMin, setWordMin] = useState<string>(question.word_limit_min ? String(question.word_limit_min) : "");
  const [wordMax, setWordMax] = useState<string>(question.word_limit_max ? String(question.word_limit_max) : "");
  const [rubric, setRubric] = useState<string>(question.rubric ?? "");
  const [error, setError] = useState<string | null>(null);

  function save() {
    setError(null);
    startTransition(async () => {
      const res = await updateQuestion(question.id, {
        questionText: text,
        points: Number(points),
        options: isEssay ? undefined : opts,
        wordLimitMin: wordMin ? Number(wordMin) : null,
        wordLimitMax: wordMax ? Number(wordMax) : null,
        rubric: rubric || null,
      });
      if (res?.error) {
        setError(res.error);
        return;
      }
      router.refresh();
      onDone();
    });
  }

  const input =
    "h-10 px-3 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand/40 disabled:opacity-50";

  return (
    <div className="space-y-3 border-t border-border pt-3">
      {error && (
        <p className="text-sm text-red-600 bg-red-50 dark:bg-red-950 p-2 rounded">{error}</p>
      )}

      <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />

      {!isEssay && (
        <div className="space-y-2">
          {opts.map((o, i) => (
            <div key={o.id ?? `new-${i}`} className="flex items-center gap-2">
              <button
                type="button"
                disabled={locked}
                onClick={() => setOpts((p) => p.map((x, idx) => ({ ...x, isCorrect: idx === i })))}
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors disabled:cursor-not-allowed ${
                  o.isCorrect ? "bg-green-600 text-white" : "bg-muted text-muted-foreground hover:bg-border"
                }`}
                aria-label="Mark as correct"
              >
                {o.isCorrect ? <Check className="w-4 h-4" /> : <span className="text-xs font-bold">{String.fromCharCode(65 + i)}</span>}
              </button>
              <input
                value={o.text}
                onChange={(e) => setOpts((p) => p.map((x, idx) => (idx === i ? { ...x, text: e.target.value } : x)))}
                className={`flex-1 ${input}`}
              />
              {!locked && opts.length > 2 && (
                <button
                  type="button"
                  onClick={() =>
                    setOpts((p) => {
                      const next = p.filter((_, idx) => idx !== i);
                      // keep exactly one correct answer after removing the correct option
                      return next.some((x) => x.isCorrect) ? next : next.map((x, idx) => ({ ...x, isCorrect: idx === 0 }));
                    })
                  }
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-red-50 dark:hover:bg-red-950 hover:text-red-600 shrink-0"
                  aria-label={t("removeOption")}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
          {!locked && opts.length < MAX_OPTIONS && (
            <Button type="button" variant="secondary" size="sm" onClick={() => setOpts((p) => [...p, { text: "", isCorrect: false }])}>
              <Plus className="w-3.5 h-3.5" />
              {t("addOption")}
            </Button>
          )}
        </div>
      )}

      {isEssay && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-medium text-muted-foreground">{t("minWords")}</label>
              <input type="number" min={0} disabled={locked} value={wordMin} onChange={(e) => setWordMin(e.target.value)} className={`w-full mt-1 ${input}`} />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">{t("maxWords")}</label>
              <input type="number" min={0} disabled={locked} value={wordMax} onChange={(e) => setWordMax(e.target.value)} className={`w-full mt-1 ${input}`} />
            </div>
          </div>
          <Textarea label={t("rubricLabel")} rows={2} value={rubric} onChange={(e) => setRubric(e.target.value)} />
        </div>
      )}

      <div className="flex items-center gap-3">
        <label className="text-sm font-medium shrink-0">{t("points")}</label>
        <input type="number" min={1} disabled={locked} value={points} onChange={(e) => setPoints(e.target.value)} className={`w-20 ${input}`} />
      </div>

      <div className="flex gap-2">
        <Button variant="secondary" size="sm" className="flex-1" onClick={onDone} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button size="sm" className="flex-1" onClick={save} disabled={pending} loading={pending}>
          {pending ? t("saving") : t("save")}
        </Button>
      </div>
    </div>
  );
}
