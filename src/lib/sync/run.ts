import { calendarClientFor } from "@/lib/calendar/client";
import { syncCalendarBlocks, type CalendarSyncResult } from "@/lib/calendar/sync";
import { FORECAST_HORIZON_DAYS, syncForecastForSpot } from "@/lib/forecast/sync";
import { listProfilesBySpot } from "@/lib/profiles/repository";
import { getOrCreateSettings, updateSettings } from "@/lib/settings/repository";
import { ensureTimezone, listSpotsForUser } from "@/lib/spots/repository";

import {
  limitPerDay,
  resolveSlotConflicts,
  type ConflictCandidate,
} from "./conflicts";
import { describeSession } from "./describe";
import { evaluateSpot } from "./evaluate";

// These functions take a user id and trust it. Server actions in actions.ts
// read the id from the session, the cron route from the database.

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ForecastRefreshResult {
  /** Spots without any new data. */
  failedSpots: string[];
  errors: string[];
}

/** Fetches a fresh forecast for all spots. One failing spot stops nothing. */
export async function refreshForecastsForUser(
  userId: string,
): Promise<ForecastRefreshResult> {
  const result: ForecastRefreshResult = { failedSpots: [], errors: [] };
  await Promise.all(
    (await listSpotsForUser(userId)).map(async (spot) => {
      const [{ isFresh, errors }] = await Promise.all([
        syncForecastForSpot(spot),
        ensureTimezone(spot),
      ]);
      if (!isFresh) result.failedSpots.push(spot.name);
      result.errors.push(...errors.map((error) => `${spot.name}: ${error}`));
    }),
  );
  return result;
}

export interface CalendarRunResult extends CalendarSyncResult {
  /** Sessions that are planned after this run. */
  planned: number;
  hasForecast: boolean;
}

// Clicking twice or a cron job during a manual sync would create every event
// twice. A second caller gets the result of the run that is under way.
const runs = new Map<string, Promise<CalendarRunResult>>();

/** Rates the stored forecast and writes the best sessions to the calendar. */
export function syncCalendarForUser(userId: string): Promise<CalendarRunResult> {
  const running = runs.get(userId);
  if (running) return running;
  const run = runCalendarSync(userId).finally(() => runs.delete(userId));
  runs.set(userId, run);
  return run;
}

async function runCalendarSync(userId: string): Promise<CalendarRunResult> {
  const [settings, spots, profiles] = await Promise.all([
    getOrCreateSettings(userId),
    listSpotsForUser(userId),
    listProfilesBySpot(userId),
  ]);
  if (!settings.defaultCalendarId) throw new Error("No calendar selected");
  const client = await calendarClientFor(userId);

  const now = new Date();
  const evaluations = await Promise.all(
    spots.map((spot) =>
      evaluateSpot({ spot, profile: profiles.get(spot.id), settings, now }),
    ),
  );

  const candidates = evaluations.flatMap(({ spot, slots, timezone }) =>
    slots.flatMap((slot): ConflictCandidate[] => {
      const { status, score } = slot.matchResult;
      if (status === "red") return [];
      return [
        {
          spotId: spot.id,
          spotName: spot.name,
          startUtc: slot.start,
          endUtc: slot.end,
          status,
          score,
          priority: spot.priority,
          timeSlotPriority: slot.timeSlotPriority,
          forecastSummary: describeSession(slot.forecastPoints, settings.locale),
          timeZone: timezone,
        },
      ];
    }),
  );
  const planned = limitPerDay(
    resolveSlotConflicts(candidates),
    settings.maxSessionsPerDay,
  );

  const result = await syncCalendarBlocks({
    client,
    userId,
    calendarId: settings.defaultCalendarId,
    sessions: planned.map((session) => ({
      spotId: session.spotId,
      title: `Surf: ${session.spotName}`,
      description: session.forecastSummary ?? "",
      startUtc: session.startUtc,
      endUtc: session.endUtc,
      status: session.status,
      timeZone: session.timeZone ?? "UTC",
    })),
    now,
    until: new Date(now.getTime() + (FORECAST_HORIZON_DAYS + 1) * DAY_MS),
    keepSpotIds: new Set(
      evaluations.filter((e) => e.forecast.length === 0).map((e) => e.spot.id),
    ),
  });
  await updateSettings(userId, { lastAutoSyncAt: now });

  return {
    ...result,
    planned: planned.length,
    hasForecast: evaluations.some((e) => e.forecast.length > 0),
  };
}
