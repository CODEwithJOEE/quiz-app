// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const purge = vi.hoisted(() => vi.fn());
vi.mock("@/lib/purge", () => ({ purgeExpiredAccounts: purge }));
import { GET } from "./route";

const req = (auth?: string) => new Request("http://x/api/cron/purge-deletions", { headers: auth ? { authorization: auth } : {} });
beforeEach(() => purge.mockReset().mockResolvedValue({ ok: true, purged: 2, failed: 0 }));
afterEach(() => { delete process.env.CRON_SECRET; });

describe("purge cron route", () => {
  it("fails closed when CRON_SECRET is not configured", async () => {
    expect((await GET(req("Bearer anything"))).status).toBe(503);
    expect(purge).not.toHaveBeenCalled();
  });
  it("rejects missing or wrong secrets", async () => {
    process.env.CRON_SECRET = "s3cret";
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req("Bearer wrong"))).status).toBe(401);
    expect(purge).not.toHaveBeenCalled();
  });
  it("runs the purge with the right secret", async () => {
    process.env.CRON_SECRET = "s3cret";
    const res = await GET(req("Bearer s3cret"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ purged: 2 });
  });
  it("returns 500 when the purge itself errors", async () => {
    process.env.CRON_SECRET = "s3cret"; purge.mockResolvedValue({ ok: false, error: "db down" });
    expect((await GET(req("Bearer s3cret"))).status).toBe(500);
  });
});
