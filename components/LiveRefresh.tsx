"use client";

import { useCallback } from "react";
import { useRouter } from "@/i18n/navigation";
import { useLiveChanges, type LiveTable } from "@/lib/useLiveChanges";

/**
 * Drop into any server-rendered page: when the listed tables change
 * (or the tab regains focus) the page's data is re-fetched in place.
 * Local UI state (open dialogs, selections, typed text) is preserved.
 */
export default function LiveRefresh({
  channel,
  tables,
}: {
  channel: string;
  tables: LiveTable[];
}) {
  const router = useRouter();
  const onChange = useCallback(() => router.refresh(), [router]);
  useLiveChanges({ channel, tables, onChange });
  return null;
}
