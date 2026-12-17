"use client";

import { useState, useTransition, useMemo } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { UserPlus, Check, Search } from "lucide-react";
import { gradeKey, inferGradeFromName, compareGradeKeys } from "@/lib/grade";
import { inviteStudents } from "../actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import Avatar from "@/components/Avatar";

type Student = {
  id: string;
  full_name: string;
  email: string;
  grade_level?: string | null;
  section?: string | null;
  created_by?: string;
  avatar_url?: string | null;
  avatar_pending?: boolean | null;
  signedAvatarUrl?: string | null;
  /** set when this student already declined an invitation to this room */
  inviteStatus?: "declined";
};

const NO_GRADE = "__none__";
const selectClass =
  "w-full h-10 px-3 rounded-xl border border-border bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-brand/40";

export default function InviteStudentsPanel({
  roomId,
  roomName,
  availableStudents,
  allStudents,
  currentUserId,
}: {
  roomId: string;
  roomName: string;
  availableStudents: Student[];
  allStudents: Student[];
  currentUserId: string;
}) {
  const t = useTranslations("InvitePanel");
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sectionFilter, setSectionFilter] = useState<string>("");
  const [tab, setTab] = useState<"my" | "all">("my");

  // A room called "Grade 10 - Archimedes" starts on Grade 10 (all its sections),
  // so students of other levels are not mixed in by accident. The teacher can
  // still pick another grade or "All grades".
  const [gradeFilter, setGradeFilter] = useState<string>(() => {
    const inferred = inferGradeFromName(roomName);
    if (!inferred) return "";
    const exists = [...availableStudents, ...allStudents].some(
      (s) => gradeKey(s.grade_level) === inferred,
    );
    return exists ? inferred : "";
  });

  const source = tab === "my" ? availableStudents : allStudents;
  const keyOf = (s: Student) => gradeKey(s.grade_level) || NO_GRADE;

  const gradeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of source) {
      const k = keyOf(s);
      if (!map.has(k)) map.set(k, s.grade_level?.trim() || t("noGrade"));
    }
    if (gradeFilter && !map.has(gradeFilter)) map.set(gradeFilter, `Grade ${gradeFilter}`);
    return [...map.entries()].sort(([a], [b]) =>
      a === NO_GRADE ? 1 : b === NO_GRADE ? -1 : compareGradeKeys(a, b),
    );
  }, [source, gradeFilter, t]);

  const inGrade = useMemo(
    () => source.filter((s) => !gradeFilter || keyOf(s) === gradeFilter),
    [source, gradeFilter],
  );

  // Sections offered = only those that exist in the chosen grade
  const sectionOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of inGrade) {
      const label = s.section?.trim();
      if (label && !map.has(label.toLowerCase())) map.set(label.toLowerCase(), label);
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b));
  }, [inGrade]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inGrade.filter((s) => {
      const matchesSearch =
        !q || s.full_name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q);
      const matchesSection =
        !sectionFilter || (s.section ?? "").trim().toLowerCase() === sectionFilter.toLowerCase();
      return matchesSearch && matchesSection;
    });
  }, [inGrade, search, sectionFilter]);

  const hiddenByGrade = source.length - inGrade.length;

  function toggle(id: string) {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function toggleAll() {
    const filteredIds = filtered.map((s) => s.id);
    const allSelected = filteredIds.every((id) => selected.includes(id));

    if (allSelected) {
      setSelected((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelected((prev) => {
        const set = new Set([...prev, ...filteredIds]);
        return Array.from(set);
      });
    }
  }

  function handleInvite() {
    if (selected.length === 0) return;
    setMessage(null);
    setError(null);

    startTransition(async () => {
      const res = await inviteStudents(roomId, selected);
      if (res?.error) {
        setError(res.error);
        return;
      }
      setMessage(
        (res.skipped ?? 0) > 0
          ? t("invitedSkipped", { count: res.invited ?? 0, skipped: res.skipped ?? 0 })
          : t("invited", { count: res.invited ?? 0 }),
      );
      setSelected([]);
      router.refresh();
    });
  }

  const totalAvailable =
    tab === "my" ? availableStudents.length : allStudents.length;

  return (
    <Card className="p-4 space-y-3">
      {/* Header */}
      <div className="flex items-center gap-2">
        <UserPlus className="w-4 h-4 text-brand" />
        <h2 className="font-semibold">{t("title")}</h2>
        <Badge>{totalAvailable}</Badge>
      </div>

      {/* Message */}
      {message && (
        <div className="bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 p-2 rounded-lg text-sm">
          {message}
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300 p-2 rounded-lg text-sm">
          {error}
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 p-1 bg-muted rounded-xl">
        <button
          onClick={() => setTab("my")}
          className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors ${
            tab === "my"
              ? "bg-card shadow-sm text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {t("myStudents", { count: availableStudents.length })}
        </button>
        <button
          onClick={() => setTab("all")}
          className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors ${
            tab === "all"
              ? "bg-card shadow-sm text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {t("allStudents", { count: allStudents.length })}
        </button>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
        <input
          type="text"
          placeholder={t("searchPlaceholder")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full h-10 pl-9 pr-3 rounded-xl border border-border bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-brand/40"
        />
      </div>

      {/* Grade + Section */}
      <div className="grid grid-cols-2 gap-2">
        <select
          aria-label={t("grade")}
          value={gradeFilter}
          onChange={(e) => {
            setGradeFilter(e.target.value);
            setSectionFilter("");
          }}
          className={selectClass}
        >
          <option value="">{t("allGrades")}</option>
          {gradeOptions.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label={t("section")}
          value={sectionFilter}
          onChange={(e) => setSectionFilter(e.target.value)}
          disabled={sectionOptions.length === 0}
          className={`${selectClass} disabled:opacity-50`}
        >
          <option value="">{t("allSections")}</option>
          {sectionOptions.map((sec) => (
            <option key={sec} value={sec}>
              {sec}
            </option>
          ))}
        </select>
      </div>

      {hiddenByGrade > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("otherGradesHidden", { count: hiddenByGrade })}{" "}
          <button
            type="button"
            onClick={() => {
              setGradeFilter("");
              setSectionFilter("");
            }}
            className="text-brand hover:underline font-medium"
          >
            {t("allGrades")}
          </button>
        </p>
      )}

      {/* Toolbar */}
      {filtered.length > 0 && (
        <div className="flex items-center justify-between text-xs">
          <button
            onClick={toggleAll}
            className="text-brand hover:underline font-medium"
          >
            {filtered.every((s) => selected.includes(s.id))
              ? t("deselectAll")
              : t("selectAll", { count: filtered.length })}
          </button>
          <p className="text-muted-foreground">
            {filtered.length} {t("of")} {totalAvailable}
          </p>
        </div>
      )}

      {/* List */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={UserPlus}
          title={
            totalAvailable === 0
              ? tab === "my"
                ? t("noOwnStudents")
                : t("noSystemStudents")
              : t("noMatch")
          }
          description={
            totalAvailable === 0
              ? tab === "my"
                ? t("noOwnStudentsDesc")
                : t("noSystemStudentsDesc")
              : t("noMatchDesc")
          }
        />
      ) : (
        <ul className="max-h-64 overflow-y-auto divide-y divide-border border border-border rounded-xl">
          {filtered.map((s) => {
            const isSelected = selected.includes(s.id);
            const isOwn = s.created_by === currentUserId;
            const initials = s.full_name
              .split(" ")
              .map((w) => w[0])
              .join("")
              .slice(0, 2)
              .toUpperCase();

            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => toggle(s.id)}
                  className={`w-full flex items-center gap-3 p-3 text-left transition-colors ${
                    isSelected
                      ? "bg-blue-50 dark:bg-blue-950/40"
                      : "hover:bg-muted/50"
                  }`}
                >
                  <div className="relative shrink-0">
                    <Avatar
                      url={s.signedAvatarUrl}
                      initials={initials}
                      size="sm"
                      pending={s.avatar_pending ?? false}
                    />
                    {isSelected && (
                      <div className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center ring-2 ring-card">
                        <Check className="w-2.5 h-2.5" />
                      </div>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <p
                      className={`text-sm font-medium truncate transition-colors ${
                        isSelected
                          ? "text-blue-900 dark:text-blue-100"
                          : "text-foreground"
                      }`}
                    >
                      {s.full_name}
                    </p>
                    <p
                      className={`text-xs truncate transition-colors ${
                        isSelected
                          ? "text-blue-700 dark:text-blue-200"
                          : "text-muted-foreground"
                      }`}
                    >
                      {s.email}
                    </p>
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      {s.grade_level && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300">
                          {s.grade_level}
                        </span>
                      )}
                      {s.section && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300">
                          {s.section}
                        </span>
                      )}
                      {s.inviteStatus === "declined" && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300">
                          {t("declinedBefore")}
                        </span>
                      )}
                      {!isOwn && tab === "all" && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300">
                          {t("fromOtherTeacher")}
                        </span>
                      )}
                    </div>
                  </div>

                  <div
                    className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
                      isSelected
                        ? "bg-blue-600 border-blue-600 text-white"
                        : "border-border"
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Invite button */}
      <Button
        onClick={handleInvite}
        disabled={selected.length === 0 || pending}
        loading={pending}
        className="w-full"
      >
        {pending
          ? t("inviting")
          : t("inviteSelected", { count: selected.length })}
      </Button>
    </Card>
  );
}
