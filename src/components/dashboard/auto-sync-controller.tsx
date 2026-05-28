"use client";

import { useEffect, useRef } from "react";

import { markAutoSyncRunAction } from "@/lib/settings/actions";
import {
  refreshAllForecastsAction,
  syncCalendarAction,
} from "@/lib/sync/actions";

type Props = {
  enabled: boolean;
  intervalHours: number;
  /**
   * Local-state callback so the SyncBar can update its "Zuletzt: vor Xh"
   * subtext without waiting for a server round-trip / page reload.
   */
  onSyncCompleted: (timestampMs: number) => void;
  /**
   * Set true while a sync (manual or auto) is in flight. Used to skip the
   * interval tick if a manual sync is already running — avoids stomping on
   * each other and double-writing the calendar.
   */
  isSyncing: boolean;
};

const HOUR_MS = 60 * 60 * 1000;

/**
 * Invisible mount-point that owns the auto-sync `setInterval`. The actual
 * toggle/select UI lives in the SyncBar above this component — keep it that
 * way so the surface here is purely effectful and the visible bar stays a
 * pure rendering concern.
 *
 * Lifecycle:
 *   - mount/enable        → arm interval at `intervalHours`
 *   - tick                → forecast → calendar → markAutoSyncRunAction
 *   - disable/unmount     → clear interval
 *   - intervalHours flip  → clear + re-arm (handled via effect deps)
 */
export function AutoSyncController({
  enabled,
  intervalHours,
  onSyncCompleted,
  isSyncing,
}: Props) {
  // Stable ref for `isSyncing` so the interval body always sees the latest
  // value without re-arming the timer on every render.
  const isSyncingRef = useRef(isSyncing);
  useEffect(() => {
    isSyncingRef.current = isSyncing;
  }, [isSyncing]);

  const onSyncCompletedRef = useRef(onSyncCompleted);
  useEffect(() => {
    onSyncCompletedRef.current = onSyncCompleted;
  }, [onSyncCompleted]);

  useEffect(() => {
    if (!enabled) return;
    if (intervalHours < 1) return;

    let cancelled = false;

    async function runAutoSync(): Promise<void> {
      if (isSyncingRef.current) return;
      const forecast = await refreshAllForecastsAction();
      if (cancelled || !forecast.ok) {
        if (!forecast.ok) {
          console.error("[auto-sync] forecast failed:", forecast.error);
        }
        return;
      }
      const sync = await syncCalendarAction();
      if (cancelled || !sync.ok) {
        if (!sync.ok) {
          console.error("[auto-sync] calendar sync failed:", sync.error);
        }
        return;
      }
      const stamp = await markAutoSyncRunAction();
      if (cancelled) return;
      if (!stamp.ok) {
        // Sync itself succeeded but timestamp bookkeeping failed — UI label
        // "Zuletzt: vor Xh" will freeze. Surface so it's not silent.
        console.error("[auto-sync] mark-run failed:", stamp.error);
      }
      onSyncCompletedRef.current(Date.now());
    }

    const intervalMs = intervalHours * HOUR_MS;
    const timerId = setInterval(() => {
      void runAutoSync();
    }, intervalMs);

    return () => {
      cancelled = true;
      clearInterval(timerId);
    };
  }, [enabled, intervalHours]);

  return null;
}
