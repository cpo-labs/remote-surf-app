// Sunrise / Sunset Provider + Persistenz.
//
// Berechnung lokal via `suncalc` package — kein Netzwerk-Call, keine
// Abhaengigkeit von Open-Meteo. SunCalc nimmt (date, lat, lng) und liefert
// sunrise/sunset deterministisch als echte UTC-Date-Objekte zurueck.
// Mathematisches Modell (basiert auf NOAA Solar Calculator) ist innerhalb
// weniger Sekunden vom realen Wert.
//
// Persistenz-Schicht (DB) bleibt unveraendert: `(spotId, date)` als Upsert-
// Key, sunriseUtc/sunsetUtc als echte UTC-Zeitstempel.

import { randomUUID } from "node:crypto";

import { and, eq, gte, lte } from "drizzle-orm";
import SunCalc from "suncalc";

import { withMaybeTransaction } from "@/lib/db";
import { sunTime } from "@/lib/db/schema";

// ─── Public types ───────────────────────────────────────────────────────────

export interface SunTimeFetchArgs {
  lat: number;
  lng: number;
  fromDate: Date;
  toDate: Date;
}

export interface SunTimeEntry {
  /** Start-of-day in UTC. */
  date: Date;
  sunriseUtc: Date;
  sunsetUtc: Date;
}

export interface PersistSunTimesArgs {
  spotId: string;
  entries: SunTimeEntry[];
}

export interface SyncSunTimesArgs {
  spotId: string;
  lat: number;
  lng: number;
  daysAhead?: number;
}

export interface SyncSunTimesResult {
  count: number;
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Berechnet Sunrise + Sunset (als echte UTC-Date-Objekte) fuer jeden Tag im
 * angegebenen `[fromDate, toDate]`-Range. Beide Grenzen inklusiv, Tagesgranular.
 *
 * `from`/`to` werden auf UTC-Tagesgrenzen normalisiert (sind also typischerweise
 * `startOfUtcDay`-Werte). SunCalc braucht aber einen Referenz-Zeitpunkt der
 * WAEHREND des lokalen Zieltages liegt — sonst gibt es bei westlichen
 * Laengengraden den sunrise/sunset des Vortages zurueck (00:00 UTC ist an
 * einem -9° West-Spot wie Ericeira noch ~23:00 lokaler Vortag). Wir uebergeben
 * deshalb noon UTC als Referenz, das liegt in jedem bewohnten Surf-Breiten-
 * bereich klar im Zieltag.
 *
 * Edge-Cases die SunCalc abdeckt:
 *   - Polartag: sunrise === sunset === Mitte des Tages (oder NaN bei extremen
 *     Breiten). Wir filtern NaN raus, ueberlassen aber das Verhalten in
 *     ueblichen Surf-Breiten (-66..66) der Sun-Times-Lookup-Logik.
 */
export function fetchSunTimesNear(args: SunTimeFetchArgs): SunTimeEntry[] {
  const entries: SunTimeEntry[] = [];
  const fromMs = startOfUtcDayMs(args.fromDate);
  const toMs = startOfUtcDayMs(args.toDate);
  const DAY_MS = 24 * 60 * 60 * 1000;
  if (toMs < fromMs) return [];

  for (let ms = fromMs; ms <= toMs; ms += DAY_MS) {
    const date = new Date(ms);
    // SunCalc.getTimes braucht einen Referenz-Zeitpunkt der WAEHREND des
    // gewuenschten lokalen Tages liegt — sonst gibt es bei westlichen
    // Laengengraden den sunrise/sunset des Vortages zurueck (00:00 UTC ist
    // an einem -9° West-Spot wie Ericeira noch 23:00 lokaler Vortag).
    // Noon UTC liegt in jedem Surf-relevanten Lat/Lng-Bereich klar im
    // Zieltag. Wir registrieren den Eintrag aber unter `date` (start-of-day),
    // damit der DB-Key konsistent bleibt.
    const noonOfDay = new Date(ms + 12 * 60 * 60 * 1000);
    const times = SunCalc.getTimes(noonOfDay, args.lat, args.lng);
    if (
      !(times.sunrise instanceof Date) ||
      !(times.sunset instanceof Date) ||
      Number.isNaN(times.sunrise.getTime()) ||
      Number.isNaN(times.sunset.getTime())
    ) {
      // Skip — polartag/polarnacht oder ungueltige Koordinate. Slot-Filter
      // in slots.ts faellt fuer diese Tage auf "kein Filter" zurueck und
      // laesst alle Slots passieren.
      continue;
    }
    entries.push({
      date,
      sunriseUtc: times.sunrise,
      sunsetUtc: times.sunset,
    });
  }
  return entries;
}

export async function persistSunTimes(args: PersistSunTimesArgs): Promise<void> {
  const { spotId, entries } = args;
  if (entries.length === 0) return;

  // Driver-aware Transaction-Wrapper, siehe persist.ts.
  await withMaybeTransaction(async (tx) => {
    const dates = entries.map((e) => e.date);
    const minDate = new Date(
      Math.min(...dates.map((d) => d.getTime())),
    );
    const maxDate = new Date(
      Math.max(...dates.map((d) => d.getTime())),
    );

    const existing = await tx
      .select({
        id: sunTime.id,
        date: sunTime.date,
      })
      .from(sunTime)
      .where(
        and(
          eq(sunTime.spotId, spotId),
          gte(sunTime.date, minDate),
          lte(sunTime.date, maxDate),
        ),
      )
      .all();

    const existingByDate = new Map<number, string>();
    for (const row of existing) {
      existingByDate.set(row.date.getTime(), row.id);
    }

    for (const entry of entries) {
      const id = existingByDate.get(entry.date.getTime());
      const row = {
        spotId,
        date: entry.date,
        sunriseUtc: entry.sunriseUtc,
        sunsetUtc: entry.sunsetUtc,
        fetchedAt: new Date(),
      };
      if (id) {
        await tx.update(sunTime).set(row).where(eq(sunTime.id, id)).run();
      } else {
        await tx.insert(sunTime).values({ ...row, id: randomUUID() }).run();
      }
    }
  });
}

export async function syncSunTimesForSpot(
  args: SyncSunTimesArgs,
): Promise<SyncSunTimesResult> {
  const daysAhead = args.daysAhead ?? 14;
  if (daysAhead <= 0) {
    throw new Error(`daysAhead must be > 0 (got ${daysAhead})`);
  }

  const fromDate = startOfUtcDay(new Date());
  const toDate = new Date(
    fromDate.getTime() + (daysAhead - 1) * 24 * 60 * 60 * 1000,
  );

  const entries = fetchSunTimesNear({
    lat: args.lat,
    lng: args.lng,
    fromDate,
    toDate,
  });

  if (entries.length === 0) {
    return { count: 0 };
  }

  await persistSunTimes({ spotId: args.spotId, entries });
  return { count: entries.length };
}

// ─── Internals ──────────────────────────────────────────────────────────────

function startOfUtcDay(date: Date): Date {
  const utc = new Date(date);
  utc.setUTCHours(0, 0, 0, 0);
  return utc;
}

function startOfUtcDayMs(date: Date): number {
  return startOfUtcDay(date).getTime();
}
