// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSupabase, type Call } from "@/test-utils/fakeSupabase";

const ctx = vi.hoisted(() => ({ client: null as any, profile: null as any }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ctx.client }));
vi.mock("@/lib/auth", () => ({ getCurrentProfile: async () => ctx.profile }));
import { uploadAvatar } from "./avatar-actions";

const events: string[] = [];
const storage = {
  upload: vi.fn(), list: vi.fn(), remove: vi.fn(),
};
function setup(o: { uploadError?: string; profileError?: string } = {}) {
  events.length = 0;
  storage.upload.mockReset().mockImplementation(async (name: string) => { events.push(`upload:${name}`); return { error: o.uploadError ? { message: o.uploadError } : null }; });
  storage.list.mockReset().mockImplementation(async () => { events.push("list"); return { data: [{ name: "avatar-old.jpg" }, { name: "avatar-1.png" }] }; });
  storage.remove.mockReset().mockImplementation(async (paths: string[]) => { events.push(`remove:${paths.join(",")}`); return {}; });
  const f = fakeSupabase((c: Call) => { if (c.table === "profiles" && c.op === "update") { events.push("profile-update"); return o.profileError ? { error: { message: o.profileError } } : {}; } });
  ctx.client = { ...f.client, storage: { from: () => storage } };
  return f.calls;
}
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const form = (bytes: Uint8Array, name = "me.jpg", type = "image/jpeg") => { const fd = new FormData(); fd.set("file", new File([bytes as unknown as BlobPart], name, { type })); return fd; };

beforeEach(() => { ctx.profile = { id: "u1", role: "student" }; });

describe("uploadAvatar", () => {
  it("rejects a non-image disguised as image/jpeg (.jpg)", async () => {
    setup();
    const r = await uploadAvatar(form(new TextEncoder().encode("<html><script>alert(1)</script></html>")));
    expect(r.error).toMatch(/JPEG, PNG/);
    expect(storage.upload).not.toHaveBeenCalled();
  });
  it("rejects files over 2 MB", async () => {
    setup();
    expect((await uploadAvatar(form(new Uint8Array(2 * 1024 * 1024 + 1).fill(0xff)))).error).toMatch(/2 MB/);
  });
  it("takes extension and content-type from the bytes, not from the filename", async () => {
    setup();
    await uploadAvatar(form(png, "evil.exe", "application/x-msdownload"));
    const [name, , opts] = storage.upload.mock.calls[0];
    expect(name).toMatch(/^u1\/avatar-\d+\.png$/);
    expect(opts.contentType).toBe("image/png");
    expect(opts.upsert).toBe(false);
  });
  it("uploads FIRST, updates the profile, and only then removes old files (never the new one)", async () => {
    setup();
    const r = await uploadAvatar(form(jpeg));
    expect(r.ok).toBe(true);
    expect(events[0]).toMatch(/^upload:u1\/avatar-\d+\.jpg$/);
    expect(events[1]).toBe("profile-update");
    expect(events[2]).toBe("list");
    const newName = events[0].replace("upload:", "");
    expect(events[3]).toBe("remove:u1/avatar-old.jpg,u1/avatar-1.png");
    expect(events[3]).not.toContain(newName);
  });
  it("if the profile update fails, only the NEW file is removed; the old photo survives", async () => {
    setup({ profileError: "rls" });
    const r = await uploadAvatar(form(jpeg));
    expect(r.error).toBe("rls");
    expect(storage.list).not.toHaveBeenCalled();
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove.mock.calls[0][0]).toEqual([events[0].replace("upload:", "")]);
  });
  it("if the upload fails, nothing else is touched", async () => {
    const calls = setup({ uploadError: "storage down" });
    expect((await uploadAvatar(form(jpeg))).error).toBe("storage down");
    expect(calls).toHaveLength(0);
    expect(storage.remove).not.toHaveBeenCalled();
  });
  it("students need approval, teachers do not (and the result says so)", async () => {
    let calls = setup();
    let r: any = await uploadAvatar(form(jpeg));
    expect(r.pending).toBe(true);
    expect(calls.find((c) => c.op === "update")!.payload.avatar_pending).toBe(true);
    ctx.profile = { id: "t1", role: "teacher" };
    calls = setup();
    r = await uploadAvatar(form(jpeg));
    expect(r.pending).toBe(false);
    expect(calls.find((c) => c.op === "update")!.payload.avatar_pending).toBe(false);
  });
});
