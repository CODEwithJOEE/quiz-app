// Pure statistics for a quiz's attempts (kept separate so it is easy to test).
export const PASS_PERCENT = 60;

export type AttemptLike = {
  status: string;
  score: number;
  total_points: number;
  grading_status: string | null;
  integrity_count: number;
};

export function summarizeAttempts(attempts: AttemptLike[]) {
  const submitted = attempts.filter((a) => a.status === "submitted");
  const terminated = attempts.filter((a) => a.status === "terminated");
  const inProgress = attempts.filter((a) => a.status === "in_progress");

  // An essay quiz that still waits for the teacher only has a PARTIAL score:
  // leave it out of average / pass / fail until it is graded.
  const pendingGrading = submitted.filter((a) => a.grading_status === "pending");
  const final = submitted.filter((a) => a.grading_status !== "pending");

  const pct = (a: AttemptLike) => (a.total_points > 0 ? (a.score / a.total_points) * 100 : 0);
  const totalPoints = attempts.reduce((m, a) => Math.max(m, a.total_points ?? 0), 0);
  const avgPct = final.length > 0 ? final.reduce((s, a) => s + pct(a), 0) / final.length : 0;
  const avgScore = Math.round(((avgPct / 100) * totalPoints) * 10) / 10;
  const passed = final.filter((a) => pct(a) >= PASS_PERCENT).length;

  return {
    total: attempts.length,
    submitted: submitted.length,
    terminated: terminated.length,
    inProgress: inProgress.length,
    pendingGrading: pendingGrading.length,
    passed,
    failed: final.length - passed,
    passPercent: PASS_PERCENT,
    avgScore,
    totalPoints,
    withViolations: attempts.filter((a) => a.integrity_count > 0).length,
  };
}
