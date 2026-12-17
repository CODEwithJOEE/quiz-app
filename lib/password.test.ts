import { describe, it, expect, vi, afterEach } from "vitest";
import { generatePassword, PASSWORD_ALPHABET } from "./password";

afterEach(() => vi.restoreAllMocks());

describe("generatePassword", () => {
  it("has the requested length and only readable characters", () => {
    for (const len of [8, 10, 16]) {
      const pw = generatePassword(len);
      expect(pw).toHaveLength(len);
      expect([...pw].every((c) => PASSWORD_ALPHABET.includes(c))).toBe(true);
    }
    expect(PASSWORD_ALPHABET).not.toMatch(/[0O1lI]/);
  });
  it("never touches Math.random (predictable)", () => {
    const spy = vi.spyOn(Math, "random").mockImplementation(() => { throw new Error("Math.random used"); });
    expect(() => generatePassword(12)).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });
  it("draws from crypto.getRandomValues", () => {
    const spy = vi.spyOn(globalThis.crypto, "getRandomValues");
    generatePassword(8);
    expect(spy).toHaveBeenCalled();
  });
  it("is not constant and every alphabet character can appear (no modulo-bias dead zones)", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) generatePassword(16).split("").forEach((c) => seen.add(c));
    expect(seen.size).toBe(PASSWORD_ALPHABET.length);
    expect(new Set(Array.from({ length: 50 }, () => generatePassword(8))).size).toBeGreaterThan(45);
  });
  it("rejects out-of-range random draws instead of folding them (unbiased)", () => {
    // 54 does not divide 2^32; draws >= limit must be thrown away
    const limit = Math.floor(0x100000000 / 54) * 54;
    const draws = [0xffffffff, limit, 5]; // first two rejected, third -> index 5
    vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(((a: Uint32Array) => { a[0] = draws.shift()!; return a; }) as never);
    expect(generatePassword(1)).toBe(PASSWORD_ALPHABET[5]);
  });
});
