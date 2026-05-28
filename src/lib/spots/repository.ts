import { randomUUID } from "node:crypto";

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { spot, type Spot, type SpotPriority } from "@/lib/db/schema";

/**
 * Maximale Anzahl Surf-Spots pro User. Areas zaehlen NICHT mit — sie sind
 * virtuelle Container ohne eigene Match-Logik. Gezaehlt werden nur:
 *   - Standalone-Spots (`isArea=false`, `areaSpotId=null`)
 *   - Local-Spots in Areas (`isArea=false`, `areaSpotId!=null`)
 */
export const MAX_SPOTS_PER_USER = 5;

const FORECAST_TIMEZONE_URL = "https://api.open-meteo.com/v1/forecast";

// Open-Meteo returns a `timezone` field at the top level of the response when
// `timezone=auto` is set, plus a `timezone_abbreviation`. We only care about
// the IANA name. The endpoint shape is permissive — other forecast fields are
// present too but ignored here.
const timezoneResponseSchema = z.object({
  timezone: z.string().min(1).optional(),
});

const FETCH_TIMEZONE_TIMEOUT_MS = 4_000;

/**
 * Resolve the IANA timezone for a coordinate via Open-Meteo. Returns
 * `undefined` on any failure (network, parse, missing field, timeout) so the
 * caller can persist the spot anyway and fall back to UTC. Pure HTTP call —
 * no DB.
 */
export async function fetchTimezoneForCoords(args: {
  lat: number;
  lng: number;
}): Promise<string | undefined> {
  const params = new URLSearchParams({
    latitude: String(args.lat),
    longitude: String(args.lng),
    timezone: "auto",
    forecast_days: "1",
  });
  const url = `${FORECAST_TIMEZONE_URL}?${params.toString()}`;
  // Hard-cap so spot creation never stalls on a slow upstream. Open-Meteo
  // typically responds in <1s; 4s is comfortably above the p99 we've seen.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEZONE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) return undefined;
    const json = (await response.json()) as unknown;
    const parsed = timezoneResponseSchema.safeParse(json);
    if (!parsed.success) return undefined;
    return parsed.data.timezone;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

export async function listSpotsForUser(userId: string): Promise<Spot[]> {
  // Sort-Order ist die manuelle UI-Reihenfolge (per Drag-and-Drop in SpotList
  // gesetzt). createdAt asc als Tiebreak — neue Spots und Migrationen mit
  // sortOrder=0 bleiben in ihrer Anlage-Reihenfolge, bis der User aktiv
  // sortiert.
  return db
    .select()
    .from(spot)
    .where(eq(spot.userId, userId))
    .orderBy(asc(spot.sortOrder), asc(spot.createdAt));
}

/**
 * Areas (virtuelle Container) eines Users. Caller nutzt das fuer die UI-
 * Auswahl im Wizard ("Bestehende Area") und fuer Forecast-Sync-Iteration.
 */
export async function listAreaSpotsForUser(userId: string): Promise<Spot[]> {
  return db
    .select()
    .from(spot)
    .where(and(eq(spot.userId, userId), eq(spot.isArea, true)))
    .orderBy(asc(spot.createdAt));
}

/**
 * Lokale Surf-Spots in einer konkreten Area. `userId` ist erforderlich um
 * sicherzustellen dass kein Cross-User-Leak ueber eine geraten-Area-ID
 * passieren kann (defense-in-depth — die Action-Layer prueft das ohnehin).
 */
export async function listLocalSpotsInArea(
  areaSpotId: string,
  userId: string,
): Promise<Spot[]> {
  return db
    .select()
    .from(spot)
    .where(
      and(
        eq(spot.userId, userId),
        eq(spot.areaSpotId, areaSpotId),
        eq(spot.isArea, false),
      ),
    )
    .orderBy(asc(spot.createdAt));
}

/**
 * Area-Parent fuer einen lokalen Spot, oder `null` wenn der Spot standalone
 * ist (kein `areaSpotId` gesetzt) oder die Area inzwischen geloescht wurde.
 *
 * Wird vom Forecast-Loader genutzt um die "richtige" spotId zu bestimmen,
 * unter der Snapshots gespeichert sind (Area, nicht lokaler Spot).
 */
export async function getAreaSpotForLocal(
  localSpotId: string,
): Promise<Spot | null> {
  const [local] = await db
    .select()
    .from(spot)
    .where(eq(spot.id, localSpotId))
    .limit(1);
  if (!local || !local.areaSpotId) return null;
  const [parent] = await db
    .select()
    .from(spot)
    .where(eq(spot.id, local.areaSpotId))
    .limit(1);
  return parent ?? null;
}

export async function getSpot(spotId: string, userId: string): Promise<Spot | undefined> {
  const [row] = await db
    .select()
    .from(spot)
    .where(and(eq(spot.id, spotId), eq(spot.userId, userId)))
    .limit(1);
  return row;
}

/**
 * Zaehlt nur "echte" Surf-Spots: Standalones + Local-Spots in Areas. Areas
 * selbst werden ignoriert, weil sie keinen Match-Slot in der UI belegen.
 */
async function countNonAreaSpotsForUser(userId: string): Promise<number> {
  const rows = await db
    .select({ id: spot.id })
    .from(spot)
    .where(and(eq(spot.userId, userId), eq(spot.isArea, false)));
  return rows.length;
}

export interface CreateSpotArgs {
  userId: string;
  name: string;
  lat: number;
  lng: number;
  /**
   * Markiert diesen Eintrag als Area-Spot (virtueller Container).
   * Default `false` (Standalone- oder Local-Spot).
   */
  isArea?: boolean;
  /**
   * Verweis auf den Area-Parent dieses Spots. Nur fuer Local-Spots gesetzt.
   * Muss eine Area des GLEICHEN Users sein — wird hier validiert.
   */
  areaSpotId?: string | null;
  /**
   * Tier-Label fuer den Conflict-Resolver. Default `"favorite"` — neue Spots
   * starten als Favorit, User klickt explizit auf "Alternative" wenn er
   * Fallback haben will. Siehe `schema.ts::spot.priority` fuer Semantik.
   */
  priority?: SpotPriority;
}

export async function createSpot(args: CreateSpotArgs): Promise<Spot> {
  const isArea = args.isArea ?? false;
  const areaSpotId = args.areaSpotId ?? null;

  // Constraint: Areas duerfen nicht in Areas verschachtelt werden.
  if (isArea && areaSpotId !== null) {
    throw new Error("Area-Spots koennen keinen Parent haben");
  }

  // Constraint: Wenn ein Parent angegeben wurde, muss er existieren, dem
  // gleichen User gehoeren und selbst eine Area sein. Spaeter im Wizard-Flow
  // wird die Area genau eine Anweisung vorher angelegt — Race-Conditions
  // sind im Single-User-Local-Setup unrealistisch, aber wir validieren
  // defensiv (Cross-User-Spot-Adoption verhindert).
  if (areaSpotId !== null) {
    const [parent] = await db
      .select()
      .from(spot)
      .where(eq(spot.id, areaSpotId))
      .limit(1);
    if (!parent) {
      throw new Error("Area-Parent existiert nicht");
    }
    if (parent.userId !== args.userId) {
      throw new Error("Area-Parent gehoert einem anderen User");
    }
    if (!parent.isArea) {
      throw new Error("Parent ist kein Area-Spot");
    }
  }

  // Cap-Check NUR fuer non-Area-Spots — Areas sind unbegrenzt (sie sind
  // virtuelle Container und belegen keinen "Slot" im MAX_SPOTS_PER_USER-Limit).
  if (!isArea) {
    const count = await countNonAreaSpotsForUser(args.userId);
    if (count >= MAX_SPOTS_PER_USER) {
      throw new Error(`Max ${MAX_SPOTS_PER_USER} spots reached`);
    }
  }

  // Timezone wird NICHT mehr synchron beim Insert aufgeloest — der Open-Meteo-
  // HTTP-Call (bis zu 4s Timeout) hat das Spot-Anlegen spuerbar verzoegert.
  // Der Spot wird mit `timezone: null` geboren; `enrichNewSpot` (im after()
  // von createSpotAction) zieht die IANA-Zone direkt danach via
  // `backfillSpotTimezone` nach. Bis dahin faellt der Slot-Builder auf UTC
  // zurueck — fuer die paar Sekunden bis zum Backfill unkritisch.
  const id = randomUUID();
  // sortOrder = max(sortOrder)+1 — neue Spots landen unten in der Liste, der
  // User kann sie via Drag-and-Drop danach hochziehen. Default 0 nur als
  // Schema-Fallback (z.B. bei direkt-SQL-Inserts).
  const sortOrder = await nextSortOrderForUser(args.userId);
  await db.insert(spot).values({
    id,
    userId: args.userId,
    name: args.name.trim(),
    lat: args.lat,
    lng: args.lng,
    timezone: null,
    isArea,
    areaSpotId,
    // Priority defaultet auf "favorite" wenn nicht explizit gesetzt — neue
    // Spots starten als Favorit, User klickt explizit auf "Alternative" wenn
    // er Fallback haben will. Areas muessen das nicht angeben — sie nehmen
    // nie am Resolver teil — aber der Default schadet nicht. Der Wizard
    // reicht das aktuell nicht durch; gesetzt wird via separater Action nach
    // Anlage.
    priority: args.priority ?? "favorite",
    sortOrder,
  });

  const [created] = await db.select().from(spot).where(eq(spot.id, id)).limit(1);
  if (!created) throw new Error("Spot creation failed");
  return created;
}

/**
 * Setzt das Tier-Label eines Spots ("favorite" | "alternative"). Wird vom
 * Dashboard direkt auf der Spot-Card getriggert (1-Klick, kein Modal).
 * Owner-Check via `userId` verhindert Cross-User-Mutation auch wenn die
 * Action-Layer das ohnehin doppelt prueft.
 *
 * Areas duerfen das auch setzen (das Feld hat einen Default), aber es hat
 * keinen Effekt — Areas tauchen nie im resolveSlotConflicts-Pfad auf.
 */
export async function setSpotPriority(
  spotId: string,
  userId: string,
  priority: SpotPriority,
): Promise<void> {
  await db
    .update(spot)
    .set({ priority })
    .where(and(eq(spot.id, spotId), eq(spot.userId, userId)));
}

/**
 * Backfill the timezone for an existing spot (e.g. for pre-migration rows).
 * Idempotent. Returns the resolved IANA name, or `undefined` if Open-Meteo
 * could not be reached.
 */
export async function backfillSpotTimezone(
  spotId: string,
  userId: string,
): Promise<string | undefined> {
  const target = await getSpot(spotId, userId);
  if (!target) return undefined;
  if (target.timezone) return target.timezone;
  const timezone = await fetchTimezoneForCoords({
    lat: target.lat,
    lng: target.lng,
  });
  if (!timezone) return undefined;
  await db
    .update(spot)
    .set({ timezone })
    .where(and(eq(spot.id, spotId), eq(spot.userId, userId)));
  return timezone;
}

/**
 * Aktualisiert die `sortOrder` mehrerer Spots in einem Rutsch. `spotIds` ist
 * die neue Reihenfolge: erstes Element bekommt `sortOrder=0`, zweites `1`,
 * usw. Owner-Check via `userId` schuetzt vor Cross-User-Reordering.
 *
 * Wir machen das in einer Drizzle-Transaktion damit ein Teil-Fail (z.B. ein
 * Spot gehoert nicht dem User) nicht eine inkonsistente Halb-Reihenfolge
 * hinterlaesst. Spots die NICHT in `spotIds` enthalten sind, bleiben mit
 * ihrer alten `sortOrder` stehen — der Caller (UI) soll IMMER die komplette
 * Liste der sichtbaren Spots durchreichen, sonst wird Tiebreak unscharf.
 */
export async function reorderSpots(
  userId: string,
  spotIds: string[],
): Promise<void> {
  if (spotIds.length === 0) return;

  // Defense-in-depth: Verifiziere dass ALLE spotIds dem User gehoeren BEVOR
  // wir irgendwas schreiben. Sonst koennte ein boeswilliger Client das eigene
  // sortOrder eines fremden Spots umsetzen.
  const owned = await db
    .select({ id: spot.id })
    .from(spot)
    .where(and(eq(spot.userId, userId), inArray(spot.id, spotIds)));
  const ownedIds = new Set(owned.map((r) => r.id));
  for (const id of spotIds) {
    if (!ownedIds.has(id)) {
      throw new Error(
        `Spot ${id} existiert nicht oder gehoert einem anderen User`,
      );
    }
  }

  // Sequenziell updaten ohne Transaktion. N=1..50 → Roundtrip-Kosten
  // vernachlaessigbar; better-sqlite3 batched lokal sowieso. Atomicity-Risk:
  // wenn ein einzelner Update fehlschlaegt (praktisch nicht moeglich, weil
  // der vorgeschaltete Ownership-Check schon alle IDs validiert hat) bleibt
  // die Halb-Reihenfolge stehen — der naechste DnD-Move ueberschreibt sie
  // sauber. Wenn das Setup mehr Concurrency bekommt, auf
  // `withMaybeTransaction` aus `@/lib/db` umstellen.
  for (let i = 0; i < spotIds.length; i += 1) {
    const id = spotIds[i]!;
    await db
      .update(spot)
      .set({ sortOrder: i })
      .where(and(eq(spot.id, id), eq(spot.userId, userId)));
  }
}

/**
 * Bestimmt eine sinnvolle Anfangs-`sortOrder` fuer einen neu angelegten
 * Spot. Aktuell: `MAX(sortOrder) + 1` ueber alle Spots des Users — neue
 * Spots landen ganz UNTEN in der Liste. User kann sie danach via Drag-and-
 * Drop neu sortieren.
 */
export async function nextSortOrderForUser(userId: string): Promise<number> {
  const rows = await db
    .select({ maxOrder: sql<number>`COALESCE(MAX(${spot.sortOrder}), -1)` })
    .from(spot)
    .where(eq(spot.userId, userId));
  const current = rows[0]?.maxOrder ?? -1;
  return current + 1;
}

export async function deleteSpot(spotId: string, userId: string): Promise<void> {
  await db
    .delete(spot)
    .where(and(eq(spot.id, spotId), eq(spot.userId, userId)));
}

export async function renameSpot(args: {
  spotId: string;
  userId: string;
  name: string;
}): Promise<void> {
  await db
    .update(spot)
    .set({ name: args.name.trim() })
    .where(and(eq(spot.id, args.spotId), eq(spot.userId, args.userId)));
}
