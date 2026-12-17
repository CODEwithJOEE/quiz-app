import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSupabase } from "@/test-utils/fakeSupabase";

const ctx = vi.hoisted(() => ({ admin: null as any }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ctx.admin }));
import { purgeExpiredAccounts } from "./purge";

const remove = vi.fn();
const deleteUser = vi.fn();
function setup(expired: any[]) {
  const f = fakeSupabase((c) => (c.table === "profiles" ? { data: expired } : undefined));
  ctx.admin = {
    ...f.client,
    storage: { from: () => ({ list: async () => ({ data: [{ name: "a.jpg" }] }), remove }) },
    auth: { admin: { deleteUser } },
  };
  return f.calls;
}
beforeEach(() => { remove.mockReset(); deleteUser.mockReset().mockResolvedValue({ error: null }); });

describe("purgeExpiredAccounts", () => {
  it("only ever targets students whose retention date has passed", async () => {
    const calls = setup([{ id: "s1", email: "s1@x" }]);
    await purgeExpiredAccounts(new Date("2026-02-01T00:00:00Z"));
    const f = calls[0].filters;
    expect(f).toContainEqual(["eq", "role", "student"]);
    expect(f).toContainEqual(["lt", "deletion_scheduled_for", "2026-02-01T00:00:00.000Z"]);
  });
  it("deletes the photo files and the auth user", async () => {
    setup([{ id: "s1", email: "s1@x" }]);
    const r: any = await purgeExpiredAccounts();
    expect(remove).toHaveBeenCalledWith(["s1/a.jpg"]);
    expect(deleteUser).toHaveBeenCalledWith("s1");
    expect(r).toMatchObject({ ok: true, purged: 1, failed: 0 });
  });
  it("keeps going when one account fails and reports it", async () => {
    setup([{ id: "s1", email: "s1@x" }, { id: "s2", email: "s2@x" }]);
    deleteUser.mockResolvedValueOnce({ error: { message: "nope" } });
    const r: any = await purgeExpiredAccounts();
    expect(r.purged).toBe(1); expect(r.failed).toBe(1); expect(r.errors[0]).toMatch(/s1@x/);
  });
  it("nothing expired = no work", async () => {
    setup([]);
    expect(await purgeExpiredAccounts()).toMatchObject({ ok: true, purged: 0 });
    expect(deleteUser).not.toHaveBeenCalled();
  });
});
