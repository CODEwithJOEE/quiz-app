import { describe, it, expect } from "vitest";
import { validateQuestion } from "./validateQuestion";

const mcq = (over = {}) => ({
  text: "2+2?", type: "multiple_choice" as const, points: 1,
  options: [{ text: "3", isCorrect: false }, { text: "4", isCorrect: true }], ...over,
});

describe("validateQuestion", () => {
  it("accepts a normal MCQ and trims text", () => {
    const r = validateQuestion(mcq({ text: "  2+2?  " }));
    expect(r.ok && r.value.text).toBe("2+2?");
  });
  it.each([[0], [-5], [NaN], [Infinity], [1001]])("rejects points = %s", (points) => {
    expect(validateQuestion(mcq({ points })).ok).toBe(false);
  });
  it("rejects empty text, <2 options, blank option, no correct option", () => {
    expect(validateQuestion(mcq({ text: "   " })).ok).toBe(false);
    expect(validateQuestion(mcq({ options: [{ text: "a", isCorrect: true }] })).ok).toBe(false);
    expect(validateQuestion(mcq({ options: [{ text: "a", isCorrect: true }, { text: " ", isCorrect: false }] })).ok).toBe(false);
    expect(validateQuestion(mcq({ options: [{ text: "a", isCorrect: false }, { text: "b", isCorrect: false }] })).ok).toBe(false);
  });
  it("rejects more than 10 options", () => {
    const options = Array.from({ length: 11 }, (_, i) => ({ text: `o${i}`, isCorrect: i === 0 }));
    expect(validateQuestion(mcq({ options })).ok).toBe(false);
  });
  it("essay: ignores options, validates word limits", () => {
    const ok = validateQuestion({ text: "Explain", type: "essay", points: 10, wordLimitMin: 50, wordLimitMax: 200, rubric: " r " });
    expect(ok.ok && ok.value.wordLimitMax).toBe(200);
    expect(ok.ok && ok.value.rubric).toBe("r");
    expect(validateQuestion({ text: "x", type: "essay", points: 1, wordLimitMin: 300, wordLimitMax: 100 }).ok).toBe(false);
    expect(validateQuestion({ text: "x", type: "essay", points: 1, wordLimitMin: -1 }).ok).toBe(false);
    expect(validateQuestion({ text: "x", type: "essay", points: 1, wordLimitMax: 1.5 }).ok).toBe(false);
  });
  it("rejects unknown question type", () => {
    // @ts-expect-error deliberately invalid
    expect(validateQuestion({ text: "x", type: "oral", points: 1 }).ok).toBe(false);
  });
});
