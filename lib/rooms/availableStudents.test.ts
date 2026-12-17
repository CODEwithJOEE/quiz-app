import { describe, it, expect } from "vitest";
import { splitAvailable } from "./availableStudents";

const stu = (id: string) => ({ id, full_name: id });
const mem = (id: string, status: string) => ({ status, profiles: { id } });

describe("splitAvailable", () => {
  it("keeps students who are not in the room", () => {
    expect(splitAvailable([stu("a"), stu("b")], []).map((s) => s.id)).toEqual(["a", "b"]);
  });
  it("hides pending and accepted members", () => {
    const r = splitAvailable([stu("a"), stu("b"), stu("c")], [mem("a", "pending"), mem("b", "accepted")]);
    expect(r.map((s) => s.id)).toEqual(["c"]);
  });
  it("a student who DECLINED stays in the list, tagged so the UI can say so", () => {
    const r = splitAvailable([stu("a"), stu("b")], [mem("a", "declined")]);
    expect(r.map((s) => s.id)).toEqual(["a", "b"]);
    expect(r[0].inviteStatus).toBe("declined");
    expect(r[1].inviteStatus).toBeUndefined();
  });
  it("works when the joined profile arrives as a one-item array", () => {
    const r = splitAvailable([stu("a"), stu("b")], [{ status: "accepted", profiles: [{ id: "a" }] }, { status: "declined", profiles: [{ id: "b" }] }]);
    expect(r.map((s) => [s.id, s.inviteStatus])).toEqual([["b", "declined"]]);
  });
  it("ignores members whose profile could not be read", () => {
    expect(splitAvailable([stu("a")], [{ status: "accepted", profiles: null }]).map((s) => s.id)).toEqual(["a"]);
  });
});
