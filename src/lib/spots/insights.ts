import { and, asc, eq, gt } from "drizzle-orm";

import { db } from "@/lib/db";
import { calendarBlock, type Spot, type UserSettings } from "@/lib/db/schema";
import type { ForecastPoint } from "@/lib/forecast/types";
import type { ConditionsProfileJSON } from "@/lib/profiles/types";
import { evaluateSpot } from "@/lib/sync/evaluate";

import {
  summarizeForecast,
  summarizeSlots,
  type ForecastSummary,
  type SlotInsights,
} from "./insight-core";

export interface PlannedSession {
  spotId: string;
  startMs: number;
  endMs: number;
  status: "green" | "yellow";
  /** Averages over the session, null when the forecast does not reach it. */
  swellM: number | null;
  periodS: number | null;
  windKts: number | null;
}

export interface SpotInsight extends SlotInsights {
  spotId: string;
  timezone: string;
  /** Null until the first forecast was fetched. */
  forecast: ForecastSummary | null;
  sessions: PlannedSession[];
}

/** Everything the dashboard shows about the user's spots, in list order. */
export async function getSpotInsights(args: {
  userId: string;
  spots: readonly Spot[];
  profiles: ReadonlyMap<string, ConditionsProfileJSON>;
  settings: UserSettings;
}): Promise<SpotInsight[]> {
  const now = new Date();
  const [blocks, evaluations] = await Promise.all([
    db
      .select()
      .from(calendarBlock)
      .where(
        and(eq(calendarBlock.userId, args.userId), gt(calendarBlock.endTime, now)),
      )
      .orderBy(asc(calendarBlock.startTime)),
    Promise.all(
      args.spots.map((spot) =>
        evaluateSpot({
          spot,
          profile: args.profiles.get(spot.id),
          settings: args.settings,
          now,
        }),
      ),
    ),
  ]);

  return evaluations.map(({ spot, timezone, forecast, slots }) => ({
    spotId: spot.id,
    timezone,
    forecast: summarizeForecast(forecast),
    ...summarizeSlots(slots, timezone),
    sessions: blocks
      .filter((block) => block.spotId === spot.id)
      .map((block) => {
        const points = forecast.filter(
          (p) => p.validAt >= block.startTime && p.validAt < block.endTime,
        );
        return {
          spotId: spot.id,
          startMs: block.startTime.getTime(),
          endMs: block.endTime.getTime(),
          status: block.status,
          swellM: average(points, "swellHeightM"),
          periodS: average(points, "swellPeriodS"),
          windKts: average(points, "windSpeedKts"),
        };
      }),
  }));
}

function average(
  points: readonly ForecastPoint[],
  key: "swellHeightM" | "swellPeriodS" | "windSpeedKts",
): number | null {
  const values = points
    .map((point) => point[key])
    .filter((value): value is number => value !== undefined);
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
