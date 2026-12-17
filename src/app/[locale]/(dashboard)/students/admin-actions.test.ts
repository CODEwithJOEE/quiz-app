import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSupabase, type Call } from "@/test-utils/fakeSupabase";

const ctx = vi.hoisted(() => ({
  client: null as any,
  profile: null as any,
  admin: { auth: { admin: { updateUserById: vi.fn(), deleteUser: vi.fn() } }, storage: {} } as any,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ctx.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ctx.admin }));
vi.mock("@/lib/auth", () => ({ getCurrentProfile: async () => ctx.profile }));

import { resetStudentPassword } from "./actions";
import { scheduleDelete, restoreStudent } from "./delete-actions";

const target = (over = {}) => ({ id: "u2", email: "u2@x", full_name: "U Two", role: "student", created_by: "t1", deletion_scheduled_for: null, ...over });
function use(profileRow: any, extra?: (c: Call) => any) {
  const f = fakeSupabase((c) => extra?.(c) ?? (c.table === "profiles" && c.op === "select" ? { data: profileRow } : c.op === "update" ? { data: [{ id: "u2" }] } : undefined));
  ctx.client = f.client;
  return f.calls;
}
beforeEach(() => {
  ctx.admin.auth.admin.updateUserById.mockReset().mockResolvedValue({ error: null });
  ctx.admin.auth.admin.deleteUser.mockReset();
});

describe("resetStudentPassword", () => {
  it("teacher resets their own student", async () => {
    ctx.profile = { id: "t1", role: "teacher" }; use(target());
    expect((await resetStudentPassword("u2", "secret123")).ok).toBe(true);
    expect(ctx.admin.auth.admin.updateUserById).toHaveBeenCalledWith("u2", { password: "secret123" });
  });
  it("teacher cannot reset another teacher's student", async () => {
    ctx.profile = { id: "t9", role: "teacher" }; use(target());
    expect((await resetStudentPassword("u2", "secret123")).error).toBeTruthy();
    expect(ctx.admin.auth.admin.updateUserById).not.toHaveBeenCalled();
  });
  it("teacher can NEVER reset a teacher", async () => {
    ctx.profile = { id: "t1", role: "teacher" }; use(target({ role: "teacher", created_by: "t1" }));
    expect((await resetStudentPassword("u2", "secret123")).error).toBeTruthy();
    expect(ctx.admin.auth.admin.updateUserById).not.toHaveBeenCalled();
  });
  it("super_admin CAN reset a teacher (fixes the always-failing admin button)", async () => {
    ctx.profile = { id: "a1", role: "super_admin" }; use(target({ role: "teacher", created_by: null }));
    expect((await resetStudentPassword("u2", "secret123")).ok).toBe(true);
  });
  it("nobody can reset a super_admin, and you cannot reset yourself here", async () => {
    ctx.profile = { id: "a1", role: "super_admin" }; use(target({ role: "super_admin" }));
    expect((await resetStudentPassword("u2", "secret123")).error).toBeTruthy();
    use(target({ id: "a1", role: "teacher" }));
    expect((await resetStudentPassword("a1", "secret123")).error).toBeTruthy();
    expect(ctx.admin.auth.admin.updateUserById).not.toHaveBeenCalled();
  });
  it("students cannot reset anything; weak passwords are rejected", async () => {
    ctx.profile = { id: "s1", role: "student" }; use(target());
    expect((await resetStudentPassword("u2", "secret123")).error).toBe("Forbidden");
    ctx.profile = { id: "t1", role: "teacher" };
    expect((await resetStudentPassword("u2", "123")).error).toMatch(/6/);
  });
});

describe("scheduleDelete / restoreStudent", () => {
  it("rolls the schedule back if the account could not be banned", async () => {
    ctx.profile = { id: "t1", role: "teacher" };
    ctx.admin.auth.admin.updateUserById.mockResolvedValue({ error: { message: "ban failed" } });
    const calls = use(target());
    const r = await scheduleDelete("u2");
    expect(r.error).toMatch(/ban failed/);
    const updates = calls.filter((c) => c.table === "profiles" && c.op === "update");
    expect(updates).toHaveLength(2);
    expect(updates[1].payload).toEqual({ deleted_at: null, deletion_scheduled_for: null, deleted_by: null, deletion_reason: null });
  });
  it("schedules and bans on success; refuses to delete a teacher", async () => {
    ctx.profile = { id: "t1", role: "teacher" };
    use(target());
    const ok = await scheduleDelete("u2");
    expect(ok.ok).toBe(true);
    expect(ctx.admin.auth.admin.updateUserById).toHaveBeenCalledWith("u2", { ban_duration: "876000h" });
    ctx.profile = { id: "a1", role: "super_admin" }; use(target({ role: "teacher" }));
    expect((await scheduleDelete("u2")).error).toBeTruthy();
  });
  it("restore reports an unban failure instead of pretending it worked", async () => {
    ctx.profile = { id: "t1", role: "teacher" };
    ctx.admin.auth.admin.updateUserById.mockResolvedValue({ error: { message: "unban failed" } });
    use(target({ deletion_scheduled_for: "2026-01-01T00:00:00Z" }));
    expect((await restoreStudent("u2")).error).toMatch(/unban failed/);
  });
});
