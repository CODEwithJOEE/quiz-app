import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, render, cleanup } from "@testing-library/react";

const rt = vi.hoisted(() => ({
  handlers: [] as Array<() => void>,
  configs: [] as any[],
  statusCb: null as null | ((s: string) => void),
  removeChannel: vi.fn(),
  channelNames: [] as string[],
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const ch: any = {
      on: (_t: string, cfg: any, cb: () => void) => { rt.configs.push(cfg); rt.handlers.push(cb); return ch; },
      subscribe: (cb: (s: string) => void) => { rt.statusCb = cb; return ch; },
    };
    return { channel: (n: string) => { rt.channelNames.push(n); return ch; }, removeChannel: rt.removeChannel };
  },
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { useLiveChanges } from "./useLiveChanges";
import LiveRefresh from "@/components/LiveRefresh";

const tables = [{ table: "room_members" }];
const setup = (extra: Partial<Parameters<typeof useLiveChanges>[0]> = {}) => {
  const onChange = vi.fn();
  const hook = renderHook(() => useLiveChanges({ channel: "c1", tables, onChange, ...extra }));
  return { onChange, ...hook };
};
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const status = (s: string) => act(() => { rt.statusCb!(s); });
const setVisibility = (v: "visible" | "hidden") => Object.defineProperty(document, "visibilityState", { value: v, configurable: true });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(rt, { handlers: [], configs: [], statusCb: null, channelNames: [] });
  rt.removeChannel.mockReset(); refresh.mockReset();
  setVisibility("visible");
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("useLiveChanges", () => {
  it("subscribes to the requested table with postgres_changes", () => {
    setup();
    expect(rt.channelNames).toEqual(["c1"]);
    expect(rt.configs).toEqual([{ event: "*", schema: "public", table: "room_members" }]);
  });

  it("a burst of events becomes ONE refresh (debounced)", async () => {
    const { onChange } = setup();
    status("SUBSCRIBED");
    rt.handlers[0](); await advance(100); rt.handlers[0](); await advance(100); rt.handlers[0]();
    expect(onChange).not.toHaveBeenCalled();
    await advance(500);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("Realtime not available -> falls back to polling every 15 s", async () => {
    const { onChange } = setup(); // never SUBSCRIBED
    await advance(15_000 + 500); expect(onChange).toHaveBeenCalledTimes(1);
    await advance(15_000); expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("Realtime healthy -> no 15 s polling, only a 60 s safety re-check", async () => {
    const { onChange } = setup();
    status("SUBSCRIBED");
    await advance(45_500); expect(onChange).not.toHaveBeenCalled();
    await advance(15_000); expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("connection drop switches back to polling; reconnect triggers one catch-up refresh", async () => {
    const { onChange } = setup();
    status("SUBSCRIBED");
    status("CHANNEL_ERROR");
    await advance(15_500); expect(onChange).toHaveBeenCalledTimes(1); // polling again
    onChange.mockClear();
    status("SUBSCRIBED"); // reconnect
    await advance(500); expect(onChange).toHaveBeenCalledTimes(1); // missed-change catch-up
  });

  it("the FIRST successful subscribe does not cause an extra refresh", async () => {
    const { onChange } = setup();
    status("SUBSCRIBED"); await advance(1000);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("refreshes when the tab regains focus (unless disabled)", async () => {
    const a = setup();
    act(() => { window.dispatchEvent(new Event("focus")); }); await advance(500);
    expect(a.onChange).toHaveBeenCalledTimes(1);
    cleanup();
    const b = setup({ refreshOnFocus: false });
    act(() => { window.dispatchEvent(new Event("focus")); }); await advance(500);
    expect(b.onChange).not.toHaveBeenCalled();
  });

  it("does not poll while the tab is hidden", async () => {
    const { onChange } = setup();
    setVisibility("hidden");
    await advance(60_000);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("cleanup removes the channel and stops all timers", async () => {
    const { onChange, unmount } = setup();
    unmount();
    expect(rt.removeChannel).toHaveBeenCalledTimes(1);
    await advance(120_000);
    act(() => { window.dispatchEvent(new Event("focus")); }); await advance(1000);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("enabled=false creates no channel at all", () => {
    setup({ enabled: false });
    expect(rt.channelNames).toEqual([]);
  });

  it("always calls the LATEST onChange (no stale closure)", async () => {
    const first = vi.fn(), second = vi.fn();
    const { rerender } = renderHook(({ cb }) => useLiveChanges({ channel: "c", tables, onChange: cb }), { initialProps: { cb: first } });
    rerender({ cb: second });
    status("SUBSCRIBED"); rt.handlers[0](); await advance(500);
    expect(first).not.toHaveBeenCalled(); expect(second).toHaveBeenCalledTimes(1);
  });
});

describe("<LiveRefresh />", () => {
  it("re-fetches the page in place when the table changes", async () => {
    render(<LiveRefresh channel="room-1" tables={tables} />);
    status("SUBSCRIBED");
    rt.handlers[0](); await advance(500);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
