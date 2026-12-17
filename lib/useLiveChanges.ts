"use client";

import { useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";

export type LiveTable = { table: string; filter?: string };

type Options = {
  /** unique channel name */
  channel: string;
  tables: LiveTable[];
  /** called (debounced) whenever something may have changed */
  onChange: () => void;
  enabled?: boolean;
  debounceMs?: number;
  /** polling interval while the tab is visible */
  pollMs?: number;
  /** when realtime is healthy, still re-check every N polls (safety net) */
  safetyEvery?: number;
  /** also refresh when the tab regains focus / becomes visible */
  refreshOnFocus?: boolean;
};

/**
 * "Live" data without a manual page refresh.
 *  1. Supabase Realtime: any change on the given tables -> onChange (debounced).
 *  2. Fallback: if Realtime is not available (table not in the publication,
 *     network drop, ...) it polls every `pollMs` while the tab is visible.
 *  3. Even when Realtime is healthy it re-checks every pollMs*safetyEvery,
 *     because Realtime can miss events (e.g. filtered deletes).
 *  4. Re-checks when the tab regains focus, and after a reconnect.
 */
export function useLiveChanges({
  channel,
  tables,
  onChange,
  enabled = true,
  debounceMs = 400,
  pollMs = 15_000,
  safetyEvery = 4,
  refreshOnFocus = true,
}: Options) {
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  });

  const tablesKey = JSON.stringify(tables);

  useEffect(() => {
    if (!enabled) return;

    const supabase = createClient();
    let connected = false;
    let everConnected = false;
    let ticks = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const fire = () => {
      clearTimeout(timer);
      timer = setTimeout(() => callback.current(), debounceMs);
    };

    let ch = supabase.channel(channel);
    for (const t of JSON.parse(tablesKey) as LiveTable[]) {
      ch = ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: t.table, ...(t.filter ? { filter: t.filter } : {}) },
        fire,
      );
    }
    ch.subscribe((status: string) => {
      const wasConnected = connected;
      connected = status === "SUBSCRIBED";
      // Came back after a drop: we may have missed changes.
      if (connected && everConnected && !wasConnected) fire();
      if (connected) everConnected = true;
    });

    const poll = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      ticks++;
      if (!connected || ticks % safetyEvery === 0) fire();
    }, pollMs);

    const onFocus = () => fire();
    const onVisible = () => {
      if (document.visibilityState === "visible") fire();
    };
    if (refreshOnFocus) {
      window.addEventListener("focus", onFocus);
      document.addEventListener("visibilitychange", onVisible);
    }

    return () => {
      clearTimeout(timer);
      clearInterval(poll);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(ch);
    };
  }, [channel, tablesKey, enabled, debounceMs, pollMs, safetyEvery, refreshOnFocus]);
}
