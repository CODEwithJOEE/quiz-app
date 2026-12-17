import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";

const db = vi.hoisted(() => ({
  pending: 1,
  handlers: [] as Array<() => void>,
  statusCb: null as null | ((s: string) => void),
  channels: [] as string[],
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const builder: any = {};
    for (const f of ["select", "eq", "in", "not", "is"]) builder[f] = () => builder;
    builder.then = (res: any) => Promise.resolve({ count: db.pending, data: [{ id: "r1" }] }).then(res);
    const ch: any = {
      on: (_t: string, _c: any, cb: () => void) => { db.handlers.push(cb); return ch; },
      subscribe: (cb: (s: string) => void) => { db.statusCb = cb; return ch; },
    };
    return {
      auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
      from: () => builder,
      channel: (n: string) => { db.channels.push(n); return ch; },
      removeChannel: vi.fn(),
    };
  },
}));
import { useBadgeCounts } from "./useBadgeCounts";

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => { vi.useFakeTimers(); Object.assign(db, { pending: 1, handlers: [], statusCb: null, channels: [] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("useBadgeCounts (live)", () => {
  it("student: the invitation badge updates by itself when a room_members row changes", async () => {
    const { result } = renderHook(() => useBadgeCounts("student"));
    await advance(10);
    expect(result.current.home).toBe(1);
    act(() => { db.statusCb?.("SUBSCRIBED"); });

    db.pending = 3;            // teacher invited two more rooms
    db.handlers[0]();          // realtime event
    await advance(600);
    expect(result.current.home).toBe(3);
  });

  it("teacher: the Rooms badge (pending invitations) updates live too", async () => {
    const { result } = renderHook(() => useBadgeCounts("teacher"));
    await advance(10);
    expect(result.current.rooms).toBe(1);
    act(() => { db.statusCb?.("SUBSCRIBED"); });
    db.pending = 0;            // the student accepted -> no longer pending
    db.handlers[0]();
    await advance(600);
    expect(result.current.rooms).toBe(0);
  });

  it("falls back to polling when Realtime is unavailable", async () => {
    const { result } = renderHook(() => useBadgeCounts("teacher"));
    await advance(10);
    db.pending = 5;            // no realtime event arrives
    await advance(16_000);
    expect(result.current.rooms).toBe(5);
  });

  it("admins do not open a realtime channel", async () => {
    renderHook(() => useBadgeCounts("super_admin"));
    await advance(10);
    expect(db.channels).toEqual([]);
  });
});
