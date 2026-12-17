import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within, act } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, vals?: Record<string, unknown>) => (vals ? `${key}:${JSON.stringify(vals)}` : key),
}));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/Avatar", () => ({ default: () => null }));
const invite = vi.hoisted(() => vi.fn());
vi.mock("../actions", () => ({ inviteStudents: invite }));

import InviteStudentsPanel from "./InviteStudentsPanel";

const s = (id: string, grade: string | null, section: string | null, extra = {}) => ({
  id, full_name: `Name ${id}`, email: `${id}@x.com`, grade_level: grade, section, created_by: "t1", ...extra,
});
const students = [
  s("a1", "Grade 10", "Archimedes"),
  s("a2", "grade 10", "Aristotle"),
  s("h1", "Grade 8", "Hydrogen"),
  s("u1", "Grade 9", "Uranium"),
];
const mount = (roomName: string, list: any[] = students, all: any[] = students) =>
  render(<InviteStudentsPanel roomId="r1" roomName={roomName} availableStudents={list} allStudents={all} currentUserId="t1" />);
const names = () => screen.queryAllByText(/^Name /).map((e) => e.textContent);

beforeEach(() => invite.mockReset().mockResolvedValue({ ok: true, invited: 2, skipped: 0 }));
afterEach(cleanup);

describe("InviteStudentsPanel", () => {
  it("a 'Grade 10' room starts on Grade 10: both sections shown, other grades hidden", () => {
    mount("Grade 10 - Archimedes");
    expect(names()).toEqual(["Name a1", "Name a2"]); // Archimedes AND Aristotle
    expect(screen.getByText(/otherGradesHidden:\{"count":2\}/)).toBeTruthy();
    expect((screen.getByLabelText("grade") as HTMLSelectElement).value).toBe("10");
  });
  it("'All grades' brings the other levels back", () => {
    mount("Grade 10 - Archimedes");
    fireEvent.change(screen.getByLabelText("grade"), { target: { value: "" } });
    expect(names()).toHaveLength(4);
    expect(screen.queryByText(/otherGradesHidden/)).toBeNull();
  });
  it("section choices belong to the chosen grade only", () => {
    mount("Grade 10 - Archimedes");
    const section = screen.getByLabelText("section");
    const opts = within(section).getAllByRole("option").map((o) => o.textContent);
    expect(opts).toEqual(["allSections", "Archimedes", "Aristotle"]); // no Hydrogen / Uranium
    fireEvent.change(section, { target: { value: "Aristotle" } });
    expect(names()).toEqual(["Name a2"]);
  });
  it("switching grade resets the section filter", () => {
    mount("Grade 10 - Archimedes");
    fireEvent.change(screen.getByLabelText("section"), { target: { value: "Aristotle" } });
    fireEvent.change(screen.getByLabelText("grade"), { target: { value: "8" } });
    expect((screen.getByLabelText("section") as HTMLSelectElement).value).toBe("");
    expect(names()).toEqual(["Name h1"]);
  });
  it("a room name without a grade (or a grade nobody has) shows everyone", () => {
    mount("Science Club");
    expect(names()).toHaveLength(4);
    cleanup();
    mount("Grade 12 - STEM");
    expect(names()).toHaveLength(4);
  });
  it("a student who declined earlier is listed again with a badge", () => {
    mount("Grade 10 - Archimedes", [{ ...students[0], inviteStatus: "declined" as const }, students[1]], students);
    expect(screen.getByText("declinedBefore")).toBeTruthy();
    expect(names()).toContain("Name a1");
  });
  it("'select all' + Invite sends only the students that are visible", async () => {
    mount("Grade 10 - Archimedes");
    fireEvent.click(screen.getByText(/selectAll/));
    await act(async () => { fireEvent.click(screen.getByText(/inviteSelected/)); });
    expect(invite).toHaveBeenCalledWith("r1", ["a1", "a2"]);
  });
  it("search still works inside the grade scope", () => {
    mount("Grade 10 - Archimedes");
    fireEvent.change(screen.getByPlaceholderText("searchPlaceholder"), { target: { value: "a2@" } });
    expect(names()).toEqual(["Name a2"]);
  });
});
