import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSupabase, type Call } from "@/test-utils/fakeSupabase";

const ctx = vi.hoisted(() => ({ client: null as any, profile: null as any }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ctx.client }));
vi.mock("@/lib/auth", () => ({ getCurrentProfile: async () => ctx.profile }));
import { inviteStudents } from "./actions";

const stu = (id: string) => ({ id, role: "student", full_name: id, email: `${id}@x` });
function setup(members: { student_id: string; status: string }[], room: any = { id: "r1" }) {
  const f = fakeSupabase((c: Call) => {
    if (c.table === "rooms") return { data: room };
    if (c.table === "profiles") return { data: ["s1", "s2", "s3", "s4"].map(stu).filter((s) => (c.filters.find((x) => x[0] === "in")?.[2] as string[]).includes(s.id)) };
    if (c.table === "room_members" && c.op === "select") return { data: members };
  });
  ctx.client = f.client;
  return f.calls;
}
beforeEach(() => { ctx.profile = { id: "t1", role: "teacher" }; });

describe("inviteStudents", () => {
  it("invites new students with a plain insert", async () => {
    const calls = setup([]);
    const r: any = await inviteStudents("r1", ["s1", "s2"]);
    expect(r).toMatchObject({ ok: true, invited: 2, reinvited: 0, skipped: 0 });
    const ins = calls.find((c) => c.op === "insert")!;
    expect(ins.payload.map((p: any) => p.student_id)).toEqual(["s1", "s2"]);
    expect(ins.payload.every((p: any) => p.status === "pending")).toBe(true);
  });
  it("a student who DECLINED can be invited again (back to pending)", async () => {
    const calls = setup([{ student_id: "s1", status: "declined" }]);
    const r: any = await inviteStudents("r1", ["s1"]);
    expect(r).toMatchObject({ invited: 1, reinvited: 1, skipped: 0 });
    const upd = calls.find((c) => c.op === "update")!;
    expect(upd.payload).toEqual({ status: "pending", joined_at: null });
    expect(upd.filters).toContainEqual(["in", "student_id", ["s1"]]);
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });
  it("accurate count: already pending / accepted students are skipped, not counted", async () => {
    const calls = setup([{ student_id: "s1", status: "accepted" }, { student_id: "s2", status: "pending" }, { student_id: "s3", status: "declined" }]);
    const r: any = await inviteStudents("r1", ["s1", "s2", "s3", "s4"]);
    expect(r).toMatchObject({ invited: 2, reinvited: 1, skipped: 2 }); // s4 new + s3 re-invited
    expect(calls.find((c) => c.op === "insert")!.payload.map((p: any) => p.student_id)).toEqual(["s4"]);
    // accepted / pending rows are never overwritten
    expect(calls.find((c) => c.op === "update")!.filters).toContainEqual(["in", "student_id", ["s3"]]);
  });
  it("only the room's own teacher can invite", async () => {
    setup([], null);
    expect((await inviteStudents("r1", ["s1"])).error).toBe("Room not found");
    ctx.profile = { id: "s9", role: "student" };
    expect((await inviteStudents("r1", ["s1"])).error).toBe("Forbidden");
  });
});
