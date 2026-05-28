import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  calendarBlock,
  forecastSnapshot,
  type CalendarBlock,
  type Spot,
} from "@/lib/db/schema";

export type SpotStatus =
  | { kind: "needs-forecast"; spot: Spot }
  | {
      kind: "no-match";
      spot: Spot;
      reason: string;
      lastSyncedAt: Date;
    }
  | {
      kind: "match";
      spot: Spot;
      nextBlock: CalendarBlock;
      upcomingBlocks: CalendarBlock[];
    };

export async function getSpotStatuses(args: {
  spots: Spot[];
  horizonDays: number;
}): Promise<SpotStatus[]> {
  if (args.spots.length === 0) return [];

  const nowMs = Date.now();
  const horizonMs = nowMs + args.horizonDays * 24 * 60 * 60 * 1000;
  const now = new Date(nowMs);
  const horizon = new Date(horizonMs);

  // Area-Lookup fuer transitive Forecast-Quellen. Local-Spots haben selbst
  // keine Snapshots — sie erben sie vom Area-Parent (siehe sync/actions.ts).
  const areaSpotIdLookup = new Map<string, Spot>();
  for (const s of args.spots) {
    if (s.isArea) areaSpotIdLookup.set(s.id, s);
  }

  // Caller liefert manchmal nur eine Teilliste (z.B. nur die echten Spots,
  // nicht die Areas selbst). Areas die als Parent referenziert werden aber
  // nicht in `args.spots` drinstecken, koennen wir hier nicht aufloesen —
  // dann fallen wir auf die spot.id zurueck und der needs-forecast-Path
  // greift (kein crash, nur "no data" statt der echten Parent-Daten).
  const result: SpotStatus[] = [];

  for (const spot of args.spots) {
    // Areas selbst haben keinen UI-Status — sie sind virtuelle Container.
    // Caller sollte sie eigentlich vorher rausfiltern, defensive skip hier.
    if (spot.isArea) continue;

    const blocks = await db
      .select()
      .from(calendarBlock)
      .where(
        and(
          eq(calendarBlock.spotId, spot.id),
          gte(calendarBlock.startTime, now),
          lte(calendarBlock.startTime, horizon),
        ),
      )
      .orderBy(asc(calendarBlock.startTime));

    if (blocks.length > 0) {
      result.push({
        kind: "match",
        spot,
        nextBlock: blocks[0],
        upcomingBlocks: blocks,
      });
      continue;
    }

    // Forecast-Quelle: Area-Parent für Local-Spots, self für Standalones.
    const forecastSourceSpotIds: string[] = [];
    if (spot.areaSpotId && areaSpotIdLookup.has(spot.areaSpotId)) {
      forecastSourceSpotIds.push(spot.areaSpotId);
    } else {
      forecastSourceSpotIds.push(spot.id);
    }

    const snapshots = await db
      .select({ id: forecastSnapshot.id, fetchedAt: forecastSnapshot.fetchedAt })
      .from(forecastSnapshot)
      .where(
        and(
          inArray(forecastSnapshot.spotId, forecastSourceSpotIds),
          gte(forecastSnapshot.validAt, now),
        ),
      )
      .orderBy(asc(forecastSnapshot.fetchedAt));

    if (snapshots.length === 0) {
      result.push({ kind: "needs-forecast", spot });
      continue;
    }

    const latestFetch = snapshots
      .map((s) => s.fetchedAt.getTime())
      .reduce((a, b) => Math.max(a, b), 0);

    result.push({
      kind: "no-match",
      spot,
      reason: "Keine passenden Conditions im aktuellen Forecast.",
      lastSyncedAt: new Date(latestFetch),
    });
  }

  return result;
}
