import { describe, it, expect } from "vitest";
import { summarizeAttempts, type AttemptLike } from "./summary";

const a = (over: Partial<AttemptLike>): AttemptLike => ({ status: "submitted", score: 0, total_points: 20, grading_status: "auto", integrity_count: 0, ...over });

describe("summarizeAttempts", () => {
  it("counts statuses and violations", () => {
    const s = summarizeAttempts([a({}), a({ status: "terminated", integrity_count: 3 }), a({ status: "in_progress" })]);
    expect([s.total, s.submitted, s.terminated, s.inProgress, s.withViolations]).toEqual([3, 1, 1, 1, 1]);
  });
  it("pass mark is 60% of the total", () => {
    const s = summarizeAttempts([a({ score: 12 }), a({ score: 11 }), a({ score: 20 })]);
    expect(s.passed).toBe(2); expect(s.failed).toBe(1);
  });
  it("essays still waiting for the teacher are NOT counted as failed or averaged", () => {
    const s = summarizeAttempts([a({ score: 20 }), a({ score: 2, grading_status: "pending" }), a({ score: 2, grading_status: "pending" })]);
    expect(s.pendingGrading).toBe(2);
    expect(s.failed).toBe(0); expect(s.passed).toBe(1);
    expect(s.avgScore).toBe(20); // not dragged down by partial scores
  });
  it("average keeps one decimal instead of rounding to whole points", () => {
    expect(summarizeAttempts([a({ score: 7 }), a({ score: 8 })]).avgScore).toBe(7.5);
  });
  it("terminated attempts do not affect average / pass / fail", () => {
    const s = summarizeAttempts([a({ score: 20 }), a({ status: "terminated", score: 0 })]);
    expect(s.avgScore).toBe(20); expect(s.failed).toBe(0);
  });
  it("uses the largest total_points and handles empty / zero totals", () => {
    expect(summarizeAttempts([a({ total_points: 10, score: 10 }), a({ total_points: 20, score: 20 })]).totalPoints).toBe(20);
    expect(summarizeAttempts([])).toMatchObject({ total: 0, avgScore: 0, totalPoints: 0, passed: 0, failed: 0 });
    expect(summarizeAttempts([a({ total_points: 0, score: 0 })]).failed).toBe(1);
  });
});
