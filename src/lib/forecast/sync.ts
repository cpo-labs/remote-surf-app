import { and, eq, lt, max, notInArray, or } from "drizzle-orm";

import { errorMessage } from "@/lib/action-result";
import { db } from "@/lib/db";
import { forecastSnapshot } from "@/lib/db/schema";

import { persistSnapshots } from "./persist";
import { activeProviders } from "./providers";
import type { ForecastProvider } from "./types";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * How far ahead sessions are planned. Open-Meteo offers wind for 16 days but
 * waves for only about 10, and without waves there is nothing to score.
 */
export const FORECAST_HORIZON_DAYS = 10;

/** Past days that are kept, so tide percentiles have something to work with. */
export const FORECAST_HISTORY_DAYS = 14;

export interface ForecastSyncResult {
  /** At least one source delivered, now or within its minimum interval. */
  isFresh: boolean;
  /** One entry per provider that failed. The others were still saved. */
  errors: string[];
}

// Start of the last fetch per source and spot. The stored rows alone would not
// notice two requests at the same time, or an answer without any data.
const lastAttempts = new Map<string, number>();

/** Runs `work` unless the source was asked about this spot just now. */
async function fetchWhenDue(
  provider: ForecastProvider,
  spotId: string,
  work: () => Promise<number>,
): Promise<boolean> {
  const key = `${provider.id}|${spotId}`;
  const now = Date.now();
  const isRecent = (time: number) =>
    now - time < provider.minIntervalMinutes * MINUTE_MS;
  if (isRecent(lastAttempts.get(key) ?? 0)) return true;
  lastAttempts.set(key, now);

  try {
    const [stored] = await db
      .select({ fetchedAt: max(forecastSnapshot.fetchedAt) })
      .from(forecastSnapshot)
      .where(
        and(
          eq(forecastSnapshot.spotId, spotId),
          eq(forecastSnapshot.source, provider.id),
        ),
      );
    if (isRecent(stored?.fetchedAt?.getTime() ?? 0)) return true;
    return (await work()) > 0;
  } catch (error: unknown) {
    // A failed request may be repeated right away.
    lastAttempts.delete(key);
    throw error;
  }
}

export async function syncForecastForSpot(spot: {
  id: string;
  lat: number;
  lng: number;
}): Promise<ForecastSyncResult> {
  const fromUtc = new Date();
  fromUtc.setUTCHours(0, 0, 0, 0);
  const toUtc = new Date(fromUtc.getTime() + FORECAST_HORIZON_DAYS * DAY_MS);

  const providers = activeProviders();
  const outcomes = await Promise.allSettled(
    providers.map((provider) =>
      fetchWhenDue(provider, spot.id, async () => {
        const points = await provider.fetch({
          lat: spot.lat,
          lng: spot.lng,
          fromUtc,
          toUtc,
        });
        await persistSnapshots({ spotId: spot.id, source: provider.id, points });
        return points.length;
      }),
    ),
  );

  await db.delete(forecastSnapshot).where(
    and(
      eq(forecastSnapshot.spotId, spot.id),
      or(
        lt(
          forecastSnapshot.validAt,
          new Date(fromUtc.getTime() - FORECAST_HISTORY_DAYS * DAY_MS),
        ),
        // Rows of a provider that was removed or switched off never refresh.
        notInArray(
          forecastSnapshot.source,
          providers.map((provider) => provider.id),
        ),
      ),
    ),
  );

  const result: ForecastSyncResult = { isFresh: false, errors: [] };
  outcomes.forEach((outcome, i) => {
    if (outcome.status === "fulfilled") {
      result.isFresh ||= outcome.value;
    } else {
      result.errors.push(`${providers[i]?.id}: ${errorMessage(outcome.reason)}`);
    }
  });
  return result;
}
