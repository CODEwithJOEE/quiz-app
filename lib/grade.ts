// Grade-level helpers. Students store grade as free text ("Grade 10", "grade 10", "10"),
// rooms only have a name ("Grade 10 - Archimedes"), so compare by a normalized key.

/** "Grade 10" / "grade10" / "G10" / "10" -> "10";  "Kinder" -> "kinder";  empty -> "" */
export function gradeKey(value?: string | null): string {
  const v = (value ?? "").trim().toLowerCase();
  if (!v) return "";
  const digits = v.match(/\d{1,2}/);
  return digits ? String(Number(digits[0])) : v.replace(/[^a-z0-9]/g, "");
}

/** Best-effort grade from a room name: "Grade 10 - Archimedes" -> "10". null if unclear. */
export function inferGradeFromName(name?: string | null): string | null {
  const n = (name ?? "").toLowerCase();
  const m =
    n.match(/\bgrade\s*[-.:]?\s*(\d{1,2})\b/) ??
    n.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*grade\b/) ??
    n.match(/\bgr\.?\s*(\d{1,2})\b/) ??
    n.match(/\bg(\d{1,2})\b/);
  if (!m) return null;
  const num = Number(m[1]);
  return num >= 1 && num <= 12 ? String(num) : null;
}

export function sameGrade(a?: string | null, b?: string | null): boolean {
  const ka = gradeKey(a);
  return ka !== "" && ka === gradeKey(b);
}

/** Sort grade keys numerically first ("7" < "10"), then alphabetically. */
export function compareGradeKeys(a: string, b: string): number {
  const na = /^\d+$/.test(a), nb = /^\d+$/.test(b);
  if (na && nb) return Number(a) - Number(b);
  if (na) return -1;
  if (nb) return 1;
  return a.localeCompare(b);
}
