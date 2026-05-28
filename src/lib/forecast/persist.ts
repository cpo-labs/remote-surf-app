// Persistence layer for forecast snapshots.
//
// Wichtig: das Schema hat KEINEN UNIQUE-Constraint auf (spotId, validAt, source)
// — wir duerfen das Schema in diesem Modul nicht aendern. Darum manueller
// Upsert in einer Transaktion: SELECT bestehender Zeilen pro (spotId, source)
// im Zeitbereich, dann UPDATE vorhandene + INSERT neue.

import { randomUUID } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";

import { withMaybeTransaction } from "@/lib/db";
import { forecastSnapshot } from "@/lib/db/schema";

import type { ForecastPoint } from "./types";

export interface PersistArgs {
  spotId: string;
  source: string;
  points: ForecastPoint[];
  rawPayload?: unknown;
}

export async function persistSnapshots(args: PersistArgs): Promise<void> {
  const { spotId, source, points, rawPayload } = args;

  if (points.length === 0) {
    return;
  }

  // Validierung an der Grenze: keine NaN / invalid Dates durchlassen.
  const cleaned = points.filter(
    (p) => p.validAt instanceof Date && !Number.isNaN(p.validAt.getTime()),
  );
  if (cleaned.length === 0) {
    return;
  }

  // `withMaybeTransaction` switcht intern auf den richtigen Pfad:
  //   - Turso/libsql: echte Transaktion mit async-Callback (sonst werden
  //     Writes silent verworfen).
  //   - better-sqlite3: kein Tx-Wrap, weil der Driver async-Callbacks mit
  //     `TypeError: Transaction function cannot return a promise` ablehnt.
  //     Atomicity-Verlust ist im Single-User-MVP tolerierbar (siehe
  //     internal design notes).
  await withMaybeTransaction(async (tx) => {
    const validAts = cleaned.map((p) => p.validAt);

    const existing = await tx
      .select({
        id: forecastSnapshot.id,
        validAt: forecastSnapshot.validAt,
      })
      .from(forecastSnapshot)
      .where(
        and(
          eq(forecastSnapshot.spotId, spotId),
          eq(forecastSnapshot.source, source),
          inArray(forecastSnapshot.validAt, validAts),
        ),
      )
      .all();

    const existingByTimestamp = new Map<number, string>();
    for (const row of existing) {
      existingByTimestamp.set(row.validAt.getTime(), row.id);
    }

    for (const point of cleaned) {
      const ts = point.validAt.getTime();
      const existingId = existingByTimestamp.get(ts);
      const row = buildRow(spotId, source, point, rawPayload);

      if (existingId) {
        await tx
          .update(forecastSnapshot)
          .set(row)
          .where(eq(forecastSnapshot.id, existingId))
          .run();
      } else {
        await tx
          .insert(forecastSnapshot)
          .values({ ...row, id: randomUUID() })
          .run();
      }
    }
  });
}

// ─── Internals ──────────────────────────────────────────────────────────────

type SnapshotInsert = typeof forecastSnapshot.$inferInsert;

function buildRow(
  spotId: string,
  source: string,
  point: ForecastPoint,
  rawPayload: unknown,
): Omit<SnapshotInsert, "id"> {
  return {
    spotId,
    source,
    validAt: point.validAt,
    swellHeightM: point.swellHeightM ?? null,
    swellPeriodS: point.swellPeriodS ?? null,
    swellDirectionDeg: point.swellDirectionDeg ?? null,
    windWaveHeightM: point.windWaveHeightM ?? null,
    windSpeedKts: point.windSpeedKts ?? null,
    windDirectionDeg: point.windDirectionDeg ?? null,
    tideHeightM: point.tideHeightM ?? null,
    tideState: point.tideState ?? null,
    swellEnergyKjm2: point.swellEnergyKjm2 ?? null,
    rawPayload: rawPayload ?? null,
    fetchedAt: new Date(),
  };
}
