"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { errorMessage } from "@/lib/action-result";
import { isGoogleNotConnectedError } from "@/lib/calendar/errors";
import { useT } from "@/lib/i18n/provider";
import { refreshForecastsAction, syncCalendarAction } from "@/lib/sync/actions";

const MINUTE_MS = 60_000;

type SyncMessage = {
  tone: "info" | "error";
  text: string;
  /** Show a button that signs in with Google again. */
  reconnect?: boolean;
};

export interface SyncState {
  run: () => void;
  isRunning: boolean;
  message: SyncMessage | null;
}

/**
 * Fetches the forecast, then updates the calendar. With `intervalHours` set
 * it also does so by itself while the page is open. Syncing with the page
 * closed is the job of /api/cron/sync.
 */
export function useSync({
  days,
  lastSyncAt,
  intervalHours,
  hasNewSpot,
}: {
  days: number;
  lastSyncAt: number | null;
  intervalHours: number | null;
  /** A spot without a forecast starts a sync right away. */
  hasNewSpot: boolean;
}): SyncState {
  const t = useT();
  const [isRunning, setIsRunning] = useState(false);
  const [message, setMessage] = useState<SyncMessage | null>(null);
  const lastAttemptAt = useRef(0);

  // Plain state instead of a transition: a transition would hold back the
  // progress messages until everything is done.
  async function run(): Promise<void> {
    if (isRunning) return;
    setIsRunning(true);
    try {
      setMessage({ tone: "info", text: t("sync.fetching") });
      const forecast = await refreshForecastsAction();
      setMessage({ tone: "info", text: t("sync.planning") });
      setMessage(describe(forecast, await syncCalendarAction()));
    } catch (error: unknown) {
      // The server itself could not be reached.
      setMessage({
        tone: "error",
        text: t("common.error", { error: errorMessage(error) }),
      });
    } finally {
      setIsRunning(false);
    }
  }

  function describe(
    forecast: Awaited<ReturnType<typeof refreshForecastsAction>>,
    calendar: Awaited<ReturnType<typeof syncCalendarAction>>,
  ): SyncMessage {
    if (!calendar.ok) {
      return isGoogleNotConnectedError(calendar.error)
        ? { tone: "error", text: t("common.googleNotConnected"), reconnect: true }
        : {
            tone: "error",
            text: t("sync.forecastOkCalendarFailed", { error: calendar.error }),
          };
    }
    const { planned, hasForecast, errors } = calendar.data;
    if (!hasForecast) return { tone: "error", text: t("sync.noForecast") };
    if (errors[0]) {
      return {
        tone: "error",
        text: t("sync.eventErrors", { count: errors.length, error: errors[0] }),
      };
    }
    if (!forecast.ok) {
      return { tone: "error", text: t("common.error", { error: forecast.error }) };
    }
    if (forecast.data.failedSpots.length > 0) {
      return {
        tone: "error",
        text: t("sync.partialForecast", {
          spots: forecast.data.failedSpots.join(", "),
        }),
      };
    }
    if (planned === 0) return { tone: "info", text: t("sync.doneNone", { days }) };
    return {
      tone: "info",
      text:
        planned === 1
          ? t("sync.doneOne", { days })
          : t("sync.done", { count: planned, days }),
    };
  }

  const runWhenDue = useEffectEvent((everyHours: number) => {
    const now = Date.now();
    // Counting attempts, not successes, keeps a failing sync from retrying
    // every minute.
    const last = Math.max(lastSyncAt ?? 0, lastAttemptAt.current);
    if (now - last < everyHours * 60 * MINUTE_MS) return;
    lastAttemptAt.current = now;
    void run();
  });

  useEffect(() => {
    if (intervalHours === null) return;
    // Checking every minute also catches up after the laptop was asleep.
    const timer = setInterval(() => runWhenDue(intervalHours), MINUTE_MS);
    return () => clearInterval(timer);
  }, [intervalHours]);

  const runForNewSpot = useEffectEvent(() => void run());

  useEffect(() => {
    if (!hasNewSpot) return;
    const timer = setTimeout(() => runForNewSpot());
    return () => clearTimeout(timer);
  }, [hasNewSpot]);

  return { run: () => void run(), isRunning, message };
}
