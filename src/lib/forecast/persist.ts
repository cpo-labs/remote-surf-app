import { randomUUID } from "node:crypto";

import { db, runBatch } from "@/lib/db";
import { forecastSnapshot } from "@/lib/db/schema";

import type { ForecastPoint } from "./types";

/** Saves forecast points. Hours that already exist are overwritten. */
export async function persistSnapshots(args: {
  spotId: string;
  source: string;
  points: ForecastPoint[];
}): Promise<void> {
  const fetchedAt = new Date();
  await runBatch(
    args.points
      .filter((point) => !Number.isNaN(point.validAt.getTime()))
      .map((point) => {
        const values = {
          swellHeightM: point.swellHeightM ?? null,
          swellPeriodS: point.swellPeriodS ?? null,
          swellDirectionDeg: point.swellDirectionDeg ?? null,
          swellEnergyKjm2: point.swellEnergyKjm2 ?? null,
          windSpeedKts: point.windSpeedKts ?? null,
          windDirectionDeg: point.windDirectionDeg ?? null,
          tideHeightM: point.tideHeightM ?? null,
          tideState: point.tideState ?? null,
          fetchedAt,
        };
        return db
          .insert(forecastSnapshot)
          .values({
            id: randomUUID(),
            spotId: args.spotId,
            source: args.source,
            validAt: point.validAt,
            ...values,
          })
          .onConflictDoUpdate({
            target: [
              forecastSnapshot.spotId,
              forecastSnapshot.source,
              forecastSnapshot.validAt,
            ],
            set: values,
          });
      }),
  );
}
