import { describe, it, expect } from "vitest";
import { gradeKey, inferGradeFromName, sameGrade, compareGradeKeys } from "./grade";

describe("gradeKey / sameGrade", () => {
  it.each([["Grade 10", "10"], ["grade10", "10"], [" G10 ", "10"], ["10", "10"], ["Grade 07", "7"], ["Kinder", "kinder"], ["", ""], [null, ""]])("%s -> %s", (i, o) => expect(gradeKey(i as string)).toBe(o));
  it("treats different spellings as the same grade, and never matches empty", () => {
    expect(sameGrade("Grade 10", "grade 10")).toBe(true);
    expect(sameGrade("Grade 10", "10")).toBe(true);
    expect(sameGrade("Grade 10", "Grade 9")).toBe(false);
    expect(sameGrade("", "")).toBe(false);
    expect(sameGrade(null, "Grade 10")).toBe(false);
  });
});
describe("inferGradeFromName", () => {
  it.each([
    ["Grade 10 - Archimedes", "10"], ["GRADE 8 Science", "8"], ["Math (Grade-9)", "9"], ["10th grade Biology", "10"],
    ["Gr. 7 Hydrogen", "7"], ["G12 STEM", "12"],
  ])("%s -> %s", (n, g) => expect(inferGradeFromName(n)).toBe(g));
  it("returns null when the name has no clear grade (no false positives)", () => {
    for (const n of ["Science Club", "Room 101", "Physics 2026", "Grade 13", "Section 5", "", null]) expect(inferGradeFromName(n as string)).toBeNull();
  });
});
describe("compareGradeKeys", () => {
  it("sorts numerically, numbers before words", () => {
    expect(["10", "7", "kinder", "9"].sort(compareGradeKeys)).toEqual(["7", "9", "10", "kinder"]);
  });
});
