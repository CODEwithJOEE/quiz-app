"use client";

import { useState, useTransition } from "react";
import { useRouter, Link } from "@/i18n/navigation";
import {
  Rocket,
  Lock,
  Unlock,
  Trash2,
  BarChart3,
  Plus,
  FileText,
  Upload,
  Check,
  X,
  ListChecks,
  Sparkles,
  Pencil,
  AlertTriangle,
} from "lucide-react";
import { addQuestion, deleteQuestion } from "./question-actions";
import {
  updateQuizStatus,
  deleteQuiz,
} from "@/src/app/[locale]/(dashboard)/rooms/[roomId]/quiz-actions";
import ExcelImport from "./ExcelImport";
import EditQuestionForm, { type EditableQuestion } from "./EditQuestionForm";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Textarea } from "@/components/ui/Textarea";
import { EmptyState } from "@/components/ui/EmptyState";
import QuizStatusBadge from "@/components/QuizStatusBadge";
import { useTranslations } from "next-intl";

type Question = EditableQuestion;

type Tab = "questions" | "import";

export default function QuizEditor({ quiz }: { quiz: any; isOwner: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("questions");
  const t = useTranslations("QuizEditor");
  // Students already started -> structure is frozen (see question-actions.ts)
  const locked: boolean = !!quiz.hasAttempts;
  // Form state
  const [qText, setQText] = useState("");
  const [opts, setOpts] = useState([
    { text: "", isCorrect: true },
    { text: "", isCorrect: false },
    { text: "", isCorrect: false },
    { text: "", isCorrect: false },
  ]);
  const [points, setPoints] = useState(1);

  const totalPoints = quiz.questions.reduce(
    (s: number, q: Question) => s + q.points,
    0,
  );
  // Sa taas ng form state, idagdag:
  const [questionType, setQuestionType] = useState<"multiple_choice" | "essay">(
    "multiple_choice",
  );
  const [wordLimitMin, setWordLimitMin] = useState<string>("");
  const [wordLimitMax, setWordLimitMax] = useState<string>("");
  const [rubric, setRubric] = useState<string>("");

  // Sa handleAddQuestion, i-update:
  function handleAddQuestion() {
    setError(null);

    if (questionType === "multiple_choice") {
      const cleaned = opts.filter((o) => o.text.trim() !== "");
      if (cleaned.length < 2) {
        setError(t("errorMinOptions"));
        return;
      }
      startTransition(async () => {
        const res = await addQuestion(
          quiz.id,
          qText,
          cleaned,
          points,
          "multiple_choice",
        );
        if (res?.error) {
          setError(res.error);
          return;
        }
        resetForm();
        router.refresh();
      });
    } else {
      // Essay
      startTransition(async () => {
        const res = await addQuestion(quiz.id, qText, [], points, "essay", {
          wordLimitMin: wordLimitMin ? Number(wordLimitMin) : null,
          wordLimitMax: wordLimitMax ? Number(wordLimitMax) : null,
          rubric: rubric || null,
        });
        if (res?.error) {
          setError(res.error);
          return;
        }
        resetForm();
        router.refresh();
      });
    }
  }

  // Reset form update:
  function resetForm() {
    setQText("");
    setOpts([
      { text: "", isCorrect: true },
      { text: "", isCorrect: false },
      { text: "", isCorrect: false },
      { text: "", isCorrect: false },
    ]);
    setPoints(1);
    setQuestionType("multiple_choice");
    setWordLimitMin("");
    setWordLimitMax("");
    setRubric("");
  }

  function toggleCorrect(idx: number) {
    setOpts((prev) => prev.map((o, i) => ({ ...o, isCorrect: i === idx })));
  }

  function handleStatus(status: "draft" | "published" | "closed") {
    startTransition(async () => {
      const res = await updateQuizStatus(quiz.id, status);
      if (res?.error) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  function handleDelete() {
    if (!confirm(t("deleteConfirm"))) return;
    startTransition(async () => {
      await deleteQuiz(quiz.id);
      router.push(`/rooms/${quiz.room_id}`);
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      {/* Header card */}
      <Card className="p-5">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-bold truncate">{quiz.title}</h1>
            {quiz.description && (
              <p className="text-sm text-muted-foreground mt-0.5 line-clamp-2">
                {quiz.description}
              </p>
            )}
          </div>
          <QuizStatusBadge status={quiz.status} />
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-2 gap-2 mb-4">
          <div className="bg-muted rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ListChecks className="w-3 h-3" />
              {t("questions")}
            </div>
            <p className="text-lg font-bold mt-1">{quiz.questions.length}</p>
          </div>
          <div className="bg-muted rounded-xl p-3">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Sparkles className="w-3 h-3" />
              {t("totalPoints")}
            </div>
            <p className="text-lg font-bold mt-1">{totalPoints}</p>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap gap-2">
          <Link href={`/quiz/${quiz.id}/attempts`}>
            <Button variant="secondary" size="sm">
              <BarChart3 className="w-3.5 h-3.5" />
              {t("attempts")}
            </Button>
          </Link>

          {quiz.status !== "published" && (
            <Button
              variant="success"
              size="sm"
              onClick={() => handleStatus("published")}
              disabled={pending || quiz.questions.length === 0}
              loading={pending}
            >
              {!pending && <Rocket className="w-3.5 h-3.5" />}
              {t("publish")}
            </Button>
          )}

          {quiz.status === "published" && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleStatus("closed")}
              disabled={pending}
            >
              <Lock className="w-3.5 h-3.5" />
              {t("close")}
            </Button>
          )}

          {quiz.status === "closed" && (
            <Button
              variant="success"
              size="sm"
              onClick={() => handleStatus("published")}
              disabled={pending}
            >
              <Unlock className="w-3.5 h-3.5" />
              {t("reopen")}
            </Button>
          )}

          <Button
            variant="ghost"
            size="sm"
            onClick={handleDelete}
            disabled={pending}
            className="text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t("delete")}
          </Button>
        </div>
      </Card>

      {/* Tabs */}
      <div className="flex gap-1 p-1 bg-muted rounded-2xl">
        <button
          onClick={() => setTab("questions")}
          className={`flex-1 flex items-center justify-center gap-2 h-9 rounded-xl text-sm font-medium transition-all ${
            tab === "questions"
              ? "bg-card shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <ListChecks className="w-4 h-4" />
          {t("tabQuestions")}
        </button>
        <button
          onClick={() => setTab("import")}
          className={`flex-1 flex items-center justify-center gap-2 h-9 rounded-xl text-sm font-medium transition-all ${
            tab === "import"
              ? "bg-card shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Upload className="w-4 h-4" />
          {t("tabImport")}
        </button>
      </div>

      {error && (
        <div className="bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300 p-3 rounded-xl text-sm">
          {error}
        </div>
      )}

      {locked && (
        <div className="flex items-start gap-2 bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200 p-3 rounded-xl text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{t("lockedBanner")}</span>
        </div>
      )}

      {/* Tab: Questions */}
      {tab === "questions" && (
        <div className="space-y-4">
          {/* Add question form */}

          <Card className="p-5 space-y-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-brand text-brand-foreground flex items-center justify-center">
                <Plus className="w-4 h-4" />
              </div>
              <h2 className="font-semibold text-sm">{t("addQuestion")}</h2>
            </div>

            {/* Question Type Selector */}
            <div className="flex gap-1 p-1 bg-muted rounded-xl">
              <button
                type="button"
                onClick={() => setQuestionType("multiple_choice")}
                className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  questionType === "multiple_choice"
                    ? "bg-card shadow-sm text-foreground"
                    : "text-muted-foreground"
                }`}
              >
                {t("questionTypeMcq")}
              </button>
              <button
                type="button"
                onClick={() => setQuestionType("essay")}
                className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  questionType === "essay"
                    ? "bg-card shadow-sm text-foreground"
                    : "text-muted-foreground"
                }`}
              >
                {t("questionTypeEssay")}
              </button>
            </div>

            {error && (
              <p className="text-sm text-red-600 bg-red-50 p-2 rounded">
                {error}
              </p>
            )}

            <Textarea
              placeholder={
                questionType === "essay"
                  ? t("questionPlaceholderEssay")
                  : t("questionPlaceholderMcq")
              }
              rows={3}
              value={qText}
              onChange={(e) => setQText(e.target.value)}
            />

            {/* MCQ options */}
            {questionType === "multiple_choice" && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground font-medium">
                  {t("optionsLabel")}
                </p>
                {opts.map((o, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleCorrect(i)}
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                        o.isCorrect
                          ? "bg-green-600 text-white"
                          : "bg-muted text-muted-foreground hover:bg-border"
                      }`}
                    >
                      {o.isCorrect ? (
                        <Check className="w-4 h-4" />
                      ) : (
                        <span className="text-xs font-bold">
                          {String.fromCharCode(65 + i)}
                        </span>
                      )}
                    </button>
                    <input
                      placeholder={`${t("option")} ${String.fromCharCode(65 + i)}`}
                      value={o.text}
                      onChange={(e) =>
                        setOpts((prev) =>
                          prev.map((p, idx) =>
                            idx === i ? { ...p, text: e.target.value } : p,
                          ),
                        )
                      }
                      className="flex-1 h-11 px-3.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand/40"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Essay fields */}
            {questionType === "essay" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-medium text-muted-foreground">
                      {t("minWords")}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={wordLimitMin}
                      onChange={(e) => setWordLimitMin(e.target.value)}
                      placeholder={t("optional")}
                      className="w-full h-10 mt-1 px-3 rounded-xl border border-border bg-background text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-muted-foreground">
                      {t("maxWords")}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={wordLimitMax}
                      onChange={(e) => setWordLimitMax(e.target.value)}
                      placeholder={t("optional")}
                      className="w-full h-10 mt-1 px-3 rounded-xl border border-border bg-background text-sm"
                    />
                  </div>
                </div>

                <Textarea
                  label={t("rubricLabel")}
                  placeholder={t("rubricPlaceholder")}
                  rows={2}
                  value={rubric}
                  onChange={(e) => setRubric(e.target.value)}
                />
              </div>
            )}

            {/* Points */}
            <div className="flex items-center gap-3">
              <label className="text-sm font-medium shrink-0">
                {t("points")}
              </label>
              <input
                type="number"
                min={1}
                value={points}
                onChange={(e) => setPoints(Number(e.target.value) || 1)}
                className="w-20 h-10 px-3 rounded-xl border border-border bg-background text-sm"
              />
            </div>

            <Button
              onClick={handleAddQuestion}
              disabled={pending}
              loading={pending}
              className="w-full"
            >
              {!pending && <Plus className="w-4 h-4" />}
              {pending ? t("adding") : t("addButton")}
            </Button>
          </Card>
          {/* Questions list */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <ListChecks className="w-4 h-4 text-brand" />
              <h2 className="font-semibold">{t("questions")}</h2>
              <Badge>{quiz.questions.length}</Badge>
            </div>

            {quiz.questions.length === 0 ? (
              <EmptyState
                icon={FileText}
                title={t("noQuestions")}
                description={t("noQuestionsDesc")}
              />
            ) : (
              <ul className="space-y-3">
                {quiz.questions.map((q: Question, qi: number) => (
                  <QuestionCard
                    key={q.id}
                    question={q}
                    index={qi}
                    locked={locked}
                    onDelete={() => {
                      if (!confirm(t("deleteQuestionConfirm"))) return;
                      setError(null);
                      startTransition(async () => {
                        const res = await deleteQuestion(q.id, quiz.id);
                        if (res?.error) {
                          setError(res.error);
                          return;
                        }
                        router.refresh();
                      });
                    }}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Tab: Import */}
      {tab === "import" && <ExcelImport quizId={quiz.id} />}
    </div>
  );
}

// =====================================================
// Question Card
// =====================================================
function QuestionCard({
  question,
  index,
  locked,
  onDelete,
}: {
  question: EditableQuestion;
  index: number;
  locked: boolean;
  onDelete: () => void;
}) {
  const t = useTranslations("QuizEditor");
  const [editing, setEditing] = useState(false);
  const isEssay = question.question_type === "essay";

  return (
    <li className="bg-card rounded-2xl border border-border shadow-sm p-4 space-y-3">
      <div className="flex justify-between items-start gap-2">
        <div className="flex items-start gap-2 flex-1 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-brand text-brand-foreground text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
            {index + 1}
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-medium text-sm">{question.question_text}</p>
            {isEssay && (
              <Badge variant="info" className="mt-1">
                <FileText className="w-3 h-3" />
                {t("essay")}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => setEditing((v) => !v)}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            aria-label={t("edit")}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          {!locked && (
            <button
              onClick={onDelete}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-red-50 dark:hover:bg-red-950 hover:text-red-600 transition-colors"
              aria-label="Delete question"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {editing && (
        <EditQuestionForm question={question} locked={locked} onDone={() => setEditing(false)} />
      )}

      {/* MCQ options */}
      {!isEssay && !editing && (
        <ul className="space-y-1.5">
          {(question.options ?? []).map((o, oi) => (
            <li
              key={o.id}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm ${
                o.is_correct
                  ? "bg-green-50 dark:bg-green-950 text-green-800 dark:text-green-300 font-medium"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              <span className="text-xs font-bold w-4">
                {String.fromCharCode(65 + oi)}
              </span>
              <span className="flex-1 truncate">{o.option_text}</span>
              {o.is_correct && <Check className="w-3.5 h-3.5 shrink-0" />}
            </li>
          ))}
        </ul>
      )}

      {/* Essay info */}
      {isEssay && !editing && (
        <div className="text-xs text-muted-foreground space-y-1">
          {(question.word_limit_min || question.word_limit_max) && (
            <p>
              {t("wordLimit")}{" "}
              {question.word_limit_min ? `${question.word_limit_min} - ` : ""}
              {question.word_limit_max ? `${question.word_limit_max}` : ""}{" "}
              {t("words")}
            </p>
          )}
          {question.rubric && (
            <p className="italic">
              <b>{t("rubricPrefix")}</b> {question.rubric}
            </p>
          )}
          <p className="text-amber-600 dark:text-amber-400">
            {t("manualGrading")}
          </p>
        </div>
      )}

      <Badge variant="info">
        {question.points} {t("pointsShort")}
      </Badge>
    </li>
  );
}
