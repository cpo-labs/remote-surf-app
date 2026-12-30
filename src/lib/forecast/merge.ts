import type { ForecastSnapshot } from "@/lib/db/schema";

import type { FieldGroup, ForecastPoint, ForecastProvider } from "./types";

const HOUR_MS = 60 * 60 * 1000;

const FIELD_GROUPS = {
  swellHeightM: "swell",
  swellPeriodS: "swell",
  swellDirectionDeg: "swell",
  swellEnergyKjm2: "swell",
  windSpeedKts: "wind",
  windDirectionDeg: "wind",
  tideHeightM: "tide",
  tideState: "tide",
} as const satisfies Record<string, FieldGroup>;

type Field = keyof typeof FIELD_GROUPS;
const FIELDS = Object.keys(FIELD_GROUPS) as Field[];

/**
 * Combines the rows of all sources into one point per hour. For each value
 * the highest ranked source that has one wins, so a weaker source fills the
 * gaps of a better one.
 */
export function mergeSnapshotsByHour(
  snapshots: readonly ForecastSnapshot[],
  providers: ReadonlyArray<Pick<ForecastProvider, "id" | "rank">>,
): ForecastPoint[] {
  const rankOf = new Map(providers.map((p) => [p.id, p.rank]));
  const hours = new Map<
    number,
    { point: ForecastPoint; ranks: Partial<Record<Field, number>> }
  >();

  for (const snapshot of snapshots) {
    const ms = snapshot.validAt.getTime();
    const hourMs = ms - (ms % HOUR_MS);
    let hour = hours.get(hourMs);
    if (!hour) {
      hour = { point: { validAt: new Date(hourMs) }, ranks: {} };
      hours.set(hourMs, hour);
    }
    for (const field of FIELDS) {
      const value = snapshot[field];
      if (value === null) continue;
      const rank = rankOf.get(snapshot.source)?.[FIELD_GROUPS[field]] ?? 0;
      if (rank > (hour.ranks[field] ?? -1)) {
        Object.assign(hour.point, { [field]: value });
        hour.ranks[field] = rank;
      }
    }
  }

  return [...hours.values()]
    .map((hour) => hour.point)
    .sort((a, b) => a.validAt.getTime() - b.validAt.getTime());
}
