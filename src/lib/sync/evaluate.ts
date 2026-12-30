import { and, eq, gte } from "drizzle-orm";

import { db } from "@/lib/db";
import { forecastSnapshot, type Spot, type UserSettings } from "@/lib/db/schema";
import { mergeSnapshotsByHour } from "@/lib/forecast/merge";
import { activeProviders } from "@/lib/forecast/providers";
import { sunTimesByDay } from "@/lib/forecast/sun-times";
import {
  FORECAST_HISTORY_DAYS,
  FORECAST_HORIZON_DAYS,
} from "@/lib/forecast/sync";
import type { ForecastPoint } from "@/lib/forecast/types";
import { localTimeAt } from "@/lib/match/local-time";
import { buildSlotsFromForecast, type Slot } from "@/lib/match/slots";
import { tideRangeOf } from "@/lib/match/tide-range";
import { DEFAULT_PROFILE } from "@/lib/profiles/defaults";
import type { ConditionsProfileJSON } from "@/lib/profiles/types";
import { timeWindowsOf } from "@/lib/settings/repository";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SpotEvaluation {
  spot: Spot;
  timezone: string;
  /** Upcoming hours. Empty when no forecast was fetched yet. */
  forecast: ForecastPoint[];
  /** Every possible session that has not started yet, red ones included. */
  slots: Slot[];
  fetchedAt: Date | null;
}

/**
 * Rates the stored forecast of one spot. The calendar sync and the spot cards
 * both use this, so a card always explains what the sync actually did.
 */
export async function evaluateSpot(args: {
  spot: Spot;
  profile: ConditionsProfileJSON | undefined;
  settings: UserSettings;
  now: Date;
}): Promise<SpotEvaluation> {
  const { spot, settings, now } = args;
  const timezone = spot.timezone ?? "UTC";

  const snapshots = await db
    .select()
    .from(forecastSnapshot)
    .where(
      and(
        eq(forecastSnapshot.spotId, spot.id),
        gte(
          forecastSnapshot.validAt,
          new Date(now.getTime() - FORECAST_HISTORY_DAYS * DAY_MS),
        ),
      ),
    );

  // Sessions are cut from the start of the day, not from now. Otherwise the
  // boundaries would shift with every sync and events would jump around.
  const { dayKey: today } = localTimeAt(now, timezone);
  const points = mergeSnapshotsByHour(snapshots, activeProviders()).filter(
    (point) => localTimeAt(point.validAt, timezone).dayKey >= today,
  );

  const slots = buildSlotsFromForecast({
    forecastByHour: points,
    profile: {
      ...(args.profile ?? DEFAULT_PROFILE),
      sessionDurationMinutes: settings.sessionDurationMinutes,
    },
    prioritizedTimeWindows: timeWindowsOf(settings),
    sunTimes: sunTimesByDay({
      lat: spot.lat,
      lng: spot.lng,
      from: now,
      days: FORECAST_HORIZON_DAYS,
    }),
    tideRange: tideRangeOf(snapshots.map((s) => s.tideHeightM)),
    timezone,
    coastFacingDeg: spot.coastFacingDeg ?? undefined,
  });

  return {
    spot,
    timezone,
    forecast: points.filter((point) => point.validAt >= now),
    slots: slots.filter((slot) => slot.start > now),
    fetchedAt: snapshots.reduce<Date | null>(
      (latest, { fetchedAt }) =>
        latest && latest > fetchedAt ? latest : fetchedAt,
      null,
    ),
  };
}
