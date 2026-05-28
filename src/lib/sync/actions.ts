"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { auth } from "@/lib/auth";
import { getGoogleAccessToken } from "@/lib/auth/google-token";
import { listCalendars } from "@/lib/calendar";
import { syncCalendarBlocks } from "@/lib/calendar/sync";
import { db } from "@/lib/db";
import {
  forecastSnapshot,
  sunTime,
  TIME_SLOT_PRIORITY_MULTIPLIER,
  type ConditionsProfileJSON,
  type ForecastSnapshot,
  type SpotPriority,
  type SunTime,
  type TimeSlotPriority,
} from "@/lib/db/schema";
import { syncForecastForSpot } from "@/lib/forecast/sync";
import { syncSunTimesForSpot } from "@/lib/forecast/sun-times";
import { type TideRange } from "@/lib/match/engine";
import {
  buildSlotsFromForecast,
  dayKeyForTimezone,
  type Slot,
  type SunTimeWindow,
} from "@/lib/match/slots";
import type { MatchInput } from "@/lib/match/types";
import { normalizeProfile } from "@/lib/profiles/defaults";
import { getOrCreateProfileForSpot } from "@/lib/profiles/repository";
import {
  effectivePrioritizedWindows,
  getOrCreateSettings,
} from "@/lib/settings/repository";
import {
  backfillSpotTimezone,
  listSpotsForUser,
} from "@/lib/spots/repository";
import type { ActionResult } from "@/lib/spots/actions";
import { enrichMergedWithInterpolatedTide } from "@/lib/sync/tide-interpolation";
import {
  type ConflictCandidate,
  effectiveScore,
  resolveSlotConflicts,
} from "@/lib/sync/conflicts";
import { and, asc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";

/**
 * Source-IDs die in der Vergangenheit aktiv waren, jetzt aber aus dem
 * aktiven Sync entfernt sind. Snapshots mit diesen sources bleiben nach
 * Provider-Deprecation in der DB stehen und werden nie aktualisiert — wir
 * loeschen sie einmal beim naechsten Sync, sonst veralten die DiagnosticRows
 * und gemischter SOURCE_RANK-Lookup laeuft auf Karteileichen.
 */
const DEPRECATED_SOURCES = [
  // open-meteo-marine ist der aktive Basis-Provider — NICHT hier listen, sonst
  // wuerden frische Snapshots sofort wieder geloescht.
  "stormglass",
  "worldtides",
  "surfline-pro",
  "windguru",
  "windguru-widget",
  "surf-forecast",
] as const;

async function requireUserId(): Promise<string> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) throw new Error("Not authenticated");
  return session.user.id;
}

export async function listGoogleCalendarsAction(): Promise<
  ActionResult<Array<{ id: string; summary: string; primary?: boolean }>>
> {
  try {
    const userId = await requireUserId();
    const token = await getGoogleAccessToken(userId);
    if (!token) return { ok: false, error: "Google not connected" };

    const calendars = await listCalendars(token);
    return {
      ok: true,
      data: calendars.map((c) => ({
        id: c.id,
        summary: c.summary,
        primary: c.primary,
      })),
    };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to list Google calendars",
    };
  }
}

export async function refreshAllForecastsAction(): Promise<
  ActionResult<{
    spotResults: Array<{ spotId: string; count: number; errors: string[] }>;
    deprecatedSourcesPruned: number;
  }>
> {
  try {
    const userId = await requireUserId();
    const settings = await getOrCreateSettings(userId);
    const allSpots = await listSpotsForUser(userId);

    // One-time cleanup pro Sync: snapshots aus deprecated sources loeschen.
    // Idempotent — schoenes No-op nachdem alle alten Reihen weg sind, weil
    // `inArray` mit leerem Match nichts trifft. Keine Tabelle fuer sunTime
    // weil die Schema-Spalte keinen `source` hat (kein Cleanup noetig).
    const pruned = await db
      .delete(forecastSnapshot)
      .where(inArray(forecastSnapshot.source, [...DEPRECATED_SOURCES]))
      .returning({ id: forecastSnapshot.id });

    // Forecast wird PRO Area gefetched, nicht pro Spot. Local-Spots in einer
    // Area teilen sich die Snapshots ihrer Parent-Area (gleicher Atlantik-
    // Swell trifft auf alle Spots in z.B. Ericeira). Standalones bleiben
    // wie bisher self-fetching.
    //
    // Ausnahme: Local-Spots mit eigenem `surfForecastSlug`-Override holen den
    // Surf-Forecast pro Spot. Damit kann ein User in einer Area unterschiedliche
    // spot-spezifische Bathymetrie-Werte fuer Praiado-Norte vs. Coxos bekommen
    // — sonst sind alle lokalen Spots identisch im Match-Score und
    // resolveSlotConflicts pickt immer den alphabetisch ersten.
    //
    type FetchTarget = {
      spot: (typeof allSpots)[number];
      /**
       * Sun-Times werden nur am Forecast-Source-Spot gepflegt.
       */
      syncSunTimes: boolean;
    };

    const fetchTargets: FetchTarget[] = [];
    for (const s of allSpots) {
      // Local-Spots erben den Forecast vom Area-Parent; Areas + Standalones
      // bekommen ihren eigenen Fetch.
      if (s.isArea || s.areaSpotId === null) {
        fetchTargets.push({
          spot: s,
          syncSunTimes: true,
        });
      }
    }

    const results = await Promise.all(
      fetchTargets.map(async ({ spot, syncSunTimes }) => {
        // Forecast + Sun-Times parallel — sun-calc ist deterministisch lokal,
        // schlaegt nur fehl bei extremen Polar-Breiten und soll den
        // Forecast-Refresh nicht versenken. Lokale Override-Spots skippen
        // Sun-Sync (siehe FetchTarget.syncSunTimes).
        const [forecastOutcome, sunOutcome] = await Promise.allSettled([
          syncForecastForSpot({
            spotId: spot.id,
            lat: spot.lat,
            lng: spot.lng,
            daysAhead: settings.forecastHorizonDays,
            timezone: spot.timezone ?? null,
          }),
          syncSunTimes
            ? syncSunTimesForSpot({
                spotId: spot.id,
                lat: spot.lat,
                lng: spot.lng,
                daysAhead: settings.forecastHorizonDays,
              })
            : Promise.resolve(),
        ]);

        const errors: string[] = [];
        let count = 0;

        if (forecastOutcome.status === "fulfilled") {
          count = forecastOutcome.value.snapshotCount;
          errors.push(...forecastOutcome.value.errors);
        } else {
          errors.push(`forecast: ${stringifyError(forecastOutcome.reason)}`);
        }

        if (sunOutcome.status === "rejected") {
          errors.push(`sun-times: ${stringifyError(sunOutcome.reason)}`);
        }

        return { spotId: spot.id, count, errors };
      }),
    );

    revalidatePath("/");
    return {
      ok: true,
      data: { spotResults: results, deprecatedSourcesPruned: pruned.length },
    };
  } catch (error: unknown) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Forecast refresh failed",
    };
  }
}

function stringifyError(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  if (typeof reason === "string") return reason;
  try {
    return JSON.stringify(reason);
  } catch {
    return String(reason);
  }
}

export type NoSlotsBuiltReason =
  | "no-snapshots"
  | "no-time-windows"
  | "all-filtered-by-sun-times";

/**
 * Pro-Provider-Zaehlung der non-null Snapshots im Sync-Horizont. Beantwortet
 * "Wieviele der ~336 Stunden (14 Tage) hat jeder Provider tatsaechlich mit
 * Daten gefuellt?" — laesst sofort sehen ob ein Provider bricht oder ein
 * externalIds-Slug am Spot fehlt.
 */
export type ProviderCounts = {
  /** Anzahl Stunden im Horizont fuer die wir je einen Snapshot von diesem
   *  Provider haben (mind. 1 Feld != null). */
  total: number;
  /** Anzahl mit non-null Swell-Hoehe. */
  withSwell: number;
  /** Anzahl mit non-null Wind-Speed. */
  withWind: number;
  /** Anzahl mit non-null Tide-Hoehe. */
  withTide: number;
};

/**
 * Pro Spot eine kurze Begruendung warum keine Slots gematched wurden, plus
 * die Top-3 Failed-Reasons aus der Match-Engine. Erlaubt dem User direkt
 * zu sehen warum z.B. ein Tag rot ist statt nur "missing essential swell".
 */
export type NoMatchSampleDay = {
  /** YYYY-MM-DD in UTC. */
  dateIsoUtc: string;
  /** Top-3 failed reasons fuer den Tag (deduped). */
  failedReasons: string[];
};

/**
 * Pro Spot ein einzelner repraesentativer Snapshot, gemerged aus allen
 * aktiven Providern. Wird vom Sync immer mitgegeben (auch wenn slots>0),
 * damit der Operator schnell pruefen kann, was die APIs tatsaechlich liefern.
 *
 * `nullFields` listet die Felder, die der **primary provider** fuer die
 * gewaehlte Sample-Stunde NULL geliefert hat. Format:
 * `"<fieldName> (<providerId>)"`.
 *
 * `providerCounts` aggregiert die letzten 14 Tage Snapshots — zeigt welcher
 * Provider an diesem Spot tatsaechlich nutzbare Daten liefert. Bewusst nur die
 * zwei externalIds-Provider (windguruWidget, surfForecast): das Diagnose-Panel
 * zeigt, ob der vom User gesetzte Slug / die Windguru-ID greift. `open-meteo-
 * marine` ist zwar ebenfalls aktiv (keyless Basis-Layer), braucht aber keine
 * Konfiguration → kein eigener Diagnose-Bucket. Deprecated-Sources werden beim
 * Sync vorher geprunt.
 */
export type DiagnosticSample = {
  spotId: string;
  spotName: string;
  validAtIso: string;
  swellHeightM: number | null;
  swellPeriodS: number | null;
  swellDirectionDeg: number | null;
  swellEnergyKjm2: number | null;
  windSpeedKts: number | null;
  windDirectionDeg: number | null;
  tideHeightM: number | null;
  tideState: "low" | "mid" | "high" | null;
  /** Felder die der primary provider fuer diese Sample-Stunde NULL liefert. */
  nullFields: string[];
  /**
   * Legacy provider count buckets. Not populated in the public release —
   * the only active provider is Open-Meteo Marine, whose presence is
   * implicit in the snapshot count itself.
   */
  providerCounts: {
    windguruWidget: ProviderCounts;
    surfForecast: ProviderCounts;
  };
  /**
   * Pro Tag im Horizont die Top-Reasons warum Slots nicht gematched wurden.
   * Maximal 3 Tage, jeweils maximal 3 reasons — sonst wird das Panel
   * unleserlich. `undefined` heisst: gar keine red slots an dem Spot, oder
   * keine slots evaluiert (siehe `noSlotsBuiltReason`).
   */
  noMatchSampleDays?: NoMatchSampleDay[];
};

/**
 * Pro (spotId, validAt, field) ein Eintrag, wenn die zwei externalIds-Provider
 * (windguru-widget + surf-forecast) fuer den gleichen Slot deutlich
 * abweichende Werte liefern. `open-meteo-marine` ist hier bewusst nicht dabei
 * — die Divergenz-Warnung vergleicht nur die zwei spot-spezifischen Quellen.
 * Schwelle: relativer Unterschied > 50 %
 * gegenueber `windguru-widget` (Default-Referenz). Surfaced in der UI,
 * damit der Operator sieht, wo die Modelle auseinanderlaufen.
 */
export type DivergenceWarning = {
  spotId: string;
  spotName: string;
  validAtIso: string;
  field: "swellHeightM" | "swellPeriodS" | "windSpeedKts";
  windguruWidget: number;
  surfForecast: number;
};

const DIVERGENCE_THRESHOLD = 0.5;
const DIVERGENCE_FIELDS: ReadonlyArray<DivergenceWarning["field"]> = [
  "swellHeightM",
  "swellPeriodS",
  "windSpeedKts",
];
const MAX_DIVERGENCE_WARNINGS_PER_SPOT = 24;

/**
 * Pro Tag im Horizont, wenn der `maxSessionsPerDay`-Cap Sessions verworfen
 * hat. UI rendert das in der Diagnose, damit der User sieht "Tag X: 4
 * verfuegbar, top 2 gepickt — den Rest haben wir bewusst weggelassen".
 *
 * `dateKey` ist im UTC-Format YYYY-MM-DD (entspricht der Day-Bucket-Logik
 * in `capSlotsPerDay`).
 */
export type CappedDaySummary = {
  dateKey: string;
  available: number;
  kept: number;
};

type SyncStats = {
  created: number;
  updated: number;
  deleted: number;
  errors: string[];
  slotCounts: { green: number; yellow: number; red: number };
  topRedReasons: Array<{ reason: string; count: number }>;
  spotSummaries: Array<{
    spotName: string;
    green: number;
    yellow: number;
    red: number;
  }>;
  /**
   * Pro Tag der vom Cap betroffenen Diagnose-Eintraege. Leere Liste = kein Tag
   * wurde gecappt (entweder weil ueberall <= Cap oder weil der Cap >= aller
   * Tagesangebote war).
   */
  cappedDays: CappedDaySummary[];
  /** Hartes Tageslimit das diesem Sync zugrunde lag (User-Setting Snapshot). */
  maxSessionsPerDay: number;
  /**
   * Why no slots ended up being built. `undefined` means at least one slot
   * was produced (regardless of its color). Set whenever
   * `slotCounts.green + yellow + red === 0`, so the UI can show a precise
   * cause instead of "did you add spots?".
   */
  noSlotsBuiltReason?: NoSlotsBuiltReason;
  /**
   * Ein gemergeter Snapshot pro Spot (erste Stunde im Sync-Horizont mit
   * mindestens einem Wert). Erlaubt die UI / dem Operator zu sehen, was die
   * Forecast-APIs aktuell wirklich liefern. Nicht-betroffene Spots werden
   * trotzdem aufgefuehrt mit allen Feldern `null`.
   */
  diagnosticSamples: DiagnosticSample[];
  /**
   * Pro Slot/Spot, wenn Open-Meteo und Stormglass deutlich divergieren
   * (>50 % relativer Unterschied). Caped pro Spot — wir wollen die Liste
   * nicht zumuellen, aber das Signal soll sichtbar bleiben.
   */
  divergenceWarnings: DivergenceWarning[];
};

export async function syncCalendarAction(): Promise<ActionResult<SyncStats>> {
  try {
    const userId = await requireUserId();
    const settings = await getOrCreateSettings(userId);
    if (!settings.defaultCalendarId) {
      return { ok: false, error: "Pick a calendar first" };
    }

    const token = await getGoogleAccessToken(userId);
    if (!token) return { ok: false, error: "Google not connected" };

    const allSpots = await listSpotsForUser(userId);
    // Areas selbst werden nicht "gematched" — sie sind reine Forecast-
    // Container. Match-Logik laeuft pro Local-Spot (eigenes Profile) und
    // pro Standalone-Spot.
    const spots = allSpots.filter((s) => !s.isArea);
    if (spots.length === 0) {
      return { ok: false, error: "Add at least one spot first" };
    }

    // Lookup-Tabelle area-spotId -> Area-Spot. Local-Spots lesen ihre
    // Forecast-Snapshots vom Parent; alle anderen Spot-Eigenschaften (Profile,
    // Wind-Sektor, Tide-Praeferenz, coastFacing) bleiben PRO Local-Spot.
    const areaSpotsById = new Map<string, (typeof allSpots)[number]>();
    for (const s of allSpots) {
      if (s.isArea) areaSpotsById.set(s.id, s);
    }

    const nowMs = Date.now();
    const horizonMs = nowMs + settings.forecastHorizonDays * 24 * 60 * 60 * 1000;

    type Candidate = {
      spotName: string;
      startUtc: Date;
      endUtc: Date;
      status: "green" | "yellow";
      score: number;
      /**
       * Tier-Label des Spots — gehoert hier rein damit der pure
       * `resolveSlotConflicts`-Step den Multiplier ohne DB-Roundtrip rechnen
       * kann. Wird beim Candidate-Push aus dem Spot uebernommen.
       */
      priority: SpotPriority;
      /**
       * Tier-Label des Time-Slots (morning/lunch/afternoon/evening), wenn der
       * Slot-Builder es geliefert hat. `undefined` heisst "Legacy-Pfad ohne
       * Time-Slot-Priority", der Conflict-Resolver behandelt das wie
       * `"favorite"` (neutral, kein Discount).
       */
      timeSlotPriority?: Exclude<TimeSlotPriority, "off">;
      spotId: string;
      forecastSummary?: string;
      /** IANA timezone of the spot; written into the Google event so it
       * renders at the spot's wall-clock time. */
      timeZone?: string;
    };
    const candidates: Candidate[] = [];
    const slotCounts = { green: 0, yellow: 0, red: 0 };
    const redReasonTally = new Map<string, number>();
    const spotSummaries: SyncStats["spotSummaries"] = [];
    const diagnosticSamples: DiagnosticSample[] = [];
    const divergenceWarnings: DivergenceWarning[] = [];

    // Diagnostic counters across all spots — used to produce
    // `noSlotsBuiltReason` when slotCounts stays at 0/0/0.
    let totalSnapshots = 0;
    let totalSlotsBeforeSunFilter = 0;

    // `totalTimeWindows` einmalig EINMAL pro Sync berechnen (user-weite Config,
    // pro Spot identisch). Frueher wurde der Counter in der Spot-Loop addiert
    // → bei N Spots × M aktiven Slots ergab das N×M statt M. Fuer die
    // diagnose-Logik (`no-time-windows`) reichte das, weil >0 bleibt >0, aber
    // sobald wir den Wert UI-seitig anzeigen oder fuer Aggregationen nutzen,
    // wuerde die Verzerrung beissen. Aktive Slots = priority != "off". Die
    // User-Time-Windows sind global, also `effectivePrioritizedWindows`
    // ausserhalb der Loop einmal aufloesen.
    const prioritizedTimeWindowsUserScope =
      effectivePrioritizedWindows(settings);
    const allUserSlots = [
      ...prioritizedTimeWindowsUserScope.weekdays,
      ...prioritizedTimeWindowsUserScope.weekends,
    ];
    const totalTimeWindows = allUserSlots.filter(
      (s) => s.priority !== "off",
    ).length;

    // Alle Spots PARALLEL verarbeiten: jeder Spot liest unabhaengig aus der DB
    // (Profile, Snapshots, Sun-Times, historische Tide) und berechnet seine
    // Candidates + DiagnosticSample. Geteilte Writes gibt es in diesem Block
    // nicht — candidates/spotSummaries/diagnosticSamples werden unten pro Spot
    // gesammelt und danach zusammengefuehrt. Calendar-Writes folgen erst nach
    // resolveSlotConflicts, also sicher ausserhalb dieser parallelen Phase.
    type SpotResult = {
      candidates: Candidate[];
      perSpot: (typeof spotSummaries)[number];
      diagnosticSample: DiagnosticSample;
      divergences: DivergenceWarning[];
      snapshotCount: number;
      slotsBeforeSunFilter: number;
      /** Vollstaendiger Reason-Tally aller red Slots dieses Spots — fuer topRedReasons. */
      failedReasonsByDay: Map<string, Map<string, number>>;
    };

    const spotResults = await Promise.all(
      spots.map(async (spot): Promise<SpotResult> => {
      const profile = await getOrCreateProfileForSpot(userId, spot.id);
      // Forecast-Source-Strategie:
      //  - Standalone: der Spot selbst (klassischer Pfad).
      //  - Local-Spot ohne eigenen Slug: voll vom Area-Parent.
      //  - Local-Spot mit eigenem `surfForecastSlug`: mergen wir BEIDE
      //    Quellen — Area liefert weiter Windguru (Wind + grobe Wave-Daten),
      //    der Local-Spot ueberschreibt den Surf-Forecast-Anteil mit eigenen
      // Forecast-Quelle: Area-Parent für Local-Spots, self für Standalones.
      const areaParent = spot.areaSpotId
        ? areaSpotsById.get(spot.areaSpotId) ?? null
        : null;
      const forecastSourceSpotIds: string[] = [areaParent?.id ?? spot.id];
      // Sun-Times haengen weiter am Forecast-Source-Parent (Local-Override-
      // Spots haben keine eigenen Sun-Rows, der Sync skipped das).
      const sunTimesSpotId = areaParent?.id ?? spot.id;

      // Die drei unabhaengigen DB-Reads pro Spot parallel abfeuern — alle drei
      // lesen unterschiedliche Tabellenzeilen und haben keinen gemeinsamen
      // Schreibzugriff. Zusammen machen sie den groessten sequenziellen Anteil
      // des alten `for`-Loops aus (~3x round-trip-Zeit auf Turso).
      const fourteenDaysAgoMs = nowMs - 14 * 24 * 60 * 60 * 1000;
      const [snapshots, sunRows, historicalTideSnapshots] = await Promise.all([
        db
          .select()
          .from(forecastSnapshot)
          .where(
            and(
              inArray(forecastSnapshot.spotId, forecastSourceSpotIds),
              gte(forecastSnapshot.validAt, new Date(nowMs)),
              lte(forecastSnapshot.validAt, new Date(horizonMs)),
            ),
          )
          .orderBy(asc(forecastSnapshot.validAt)),
        db
          .select()
          .from(sunTime)
          .where(
            and(
              // Sun-Times im Horizont laden. Fehlt die Tabelle (z.B. db nicht
              // migriert oder Sun-Sync hat noch nie gelaufen): kein Filter,
              // Map bleibt leer, alle Slots passieren. Sun-Times haengen
              // genauso am Forecast-Source-Spot — bei einer Area sind
              // Sunrise/Sunset auf die Area-Koordinate berechnet, was fuer
              // alle Local-Spots in derselben Area praktisch identisch ist
              // (Sub-Sekunden-Unterschied).
              eq(sunTime.spotId, sunTimesSpotId),
              gte(sunTime.date, startOfUtcDay(new Date(nowMs))),
              lte(sunTime.date, new Date(horizonMs)),
            ),
          ),
        db
          .select({ tideHeightM: forecastSnapshot.tideHeightM })
          .from(forecastSnapshot)
          .where(
            and(
              // Historische Tide-Snapshots der letzten 14 Tage holen, um eine
              // spot-spezifische Tide-Bandbreite (low/mid/high) zu approximieren.
              // Quelle ist jetzt jeder Provider der `tideHeightM` schreibt (aktuell
              // surf-forecast — high/low pro Tag). Fallback ist die statische
              // Konstante in der Match-Engine — siehe engine.ts:TIDE_STATE_APPROX_M.
              // Wenn ein Local-Spot einen eigenen Surf-Forecast-Slug hat, beziehen
              // wir die Tide-History ebenfalls aus beiden Quellen — die spot-eigenen
              // Heights sind praeziser, aber Area-Heights fuellen Luecken.
              inArray(forecastSnapshot.spotId, forecastSourceSpotIds),
              isNotNull(forecastSnapshot.tideHeightM),
              gte(forecastSnapshot.validAt, new Date(fourteenDaysAgoMs)),
              lte(forecastSnapshot.validAt, new Date(nowMs)),
            ),
          ),
      ]);

      const sunTimes = buildSunTimeMap(sunRows);
      const tideRange = computeTideRangeFromHistory(historicalTideSnapshots);

      const { merged: rawMerged, comparisons } = mergeSnapshotsByHour(snapshots);
      // Tide-Interpolation: ohne diesen Step hat fast jede hourly Reihe
      // `tideHeightM=null`, weil surf-forecast Tide nur als ~4 diskrete
      // high/low-Events pro Tag liefert. Folge: Match-Engine wuerde
      // `checkTideSubState` ueberspringen und Spots mit unterschiedlichen
      // tide-Praeferenzen identische Resultate geben.
      const merged = enrichMergedWithInterpolatedTide(rawMerged, snapshots);
      const spotDivergences = extractDivergenceWarnings(
        spot.id,
        spot.name,
        comparisons,
      );
      const spotDivergenceIndex = indexDivergencesByHour(spotDivergences);
      // divergenceWarnings wird NICHT mehr hier gepusht — der parallele Block
      // darf den shared Array nicht mutieren. Stattdessen liefert spotDivergences
      // als Teil von SpotResult zurueck; die Aggregation findet unten statt.
      // Session-Dauer ist seit 2026-05 ein globaler User-Wert
      // (`user_settings.sessionDurationMinutes`) — der pro-Spot-Wert im
      // Conditions-Profile ist deprecated. Wir ueberschreiben ihn hier, damit
      // der Slot-Builder die globale Dauer fuer jeden Spot nutzt.
      const normalizedProfile = {
        ...normalizeProfile(profile.data),
        sessionDurationMinutes: settings.sessionDurationMinutes,
      };
      // Prioritized Time-Windows (pro User in `user_settings.timeWindows`)
      // ueberschreiben seit 2026-05 die Pro-Spot-Werte aus dem Conditions-
      // Profile. Der Slot-Builder konsumiert das 2-Bucket-Format
      // (weekdays/weekends), die Slot-Priority bekommt der Conflict-Resolver
      // als Multiplier-Quelle (zusaetzlich zur Spot-Priority).
      //
      // Wir referenzieren die einmalig resolvete `prioritizedTimeWindowsUserScope`
      // — das Setting ist global pro User und aendert sich nicht pro Spot.
      const prioritizedTimeWindows = prioritizedTimeWindowsUserScope;

      // totalSnapshots wird NICHT mehr hier summiert — kein Shared-Counter
      // in parallelen Closures. Aggregation findet nach Promise.all statt.
      // Note: `totalTimeWindows` wird ausserhalb der Loop einmalig berechnet
      // (siehe oben) — frueher pro Spot N-fach addiert, was bei 3 Spots × 8
      // Slots zu einer Zaehlung von 24 statt 8 fuehrte.

      // Spot-local timezone (IANA) drives both window-hour interpretation,
      // the day-key for sun-times, and the bucket-lookup
      // (weekdays/weekends) in `prioritizedTimeWindows`. Spots created
      // before dem Timezone-Backfill
      // haben `spot.timezone === null` → wir loesen opportunistic beim
      // ersten Sync auf und fallen auf UTC zurueck wenn die Geocoding-Quelle
      // nicht antwortet, damit der Sync nie steckt.
      let spotTimezone = spot.timezone ?? undefined;
      if (!spotTimezone) {
        spotTimezone = await backfillSpotTimezone(spot.id, userId);
      }
      const effectiveTimezone = spotTimezone ?? "UTC";
      // Coast-facing direction lets the match engine resolve the wind
      // sector (offshore / sideshoreLeft / sideshoreRight / onshore). Spots
      // created before the coastFacingDeg-backfill have NULL → match engine
      // uses its built-in 270° default.
      const spotCoastFacing = spot.coastFacingDeg ?? undefined;

      const slots = buildSlotsFromForecast({
        forecastByHour: merged,
        profile: normalizedProfile,
        prioritizedTimeWindows,
        sunTimes,
        tideRange,
        timezone: effectiveTimezone,
        coastFacingDeg: spotCoastFacing,
      });

      // Sub-cause attribution: wenn der sun-times-Filter Slots geschluckt
      // hat, brauchen wir den "ohne Sun"-Probe-Count. Nur laufen lassen wenn
      // der Filter ueberhaupt etwas tun konnte (sunTimes present + 0 slots
      // emitted) — billig genug fuer den Mini-MVP.
      let slotsBeforeSunFilter: number;
      if (slots.length === 0 && sunTimes.size > 0) {
        const slotsWithoutSun = buildSlotsFromForecast({
          forecastByHour: merged,
          profile: normalizedProfile,
          prioritizedTimeWindows,
          tideRange,
          timezone: effectiveTimezone,
          coastFacingDeg: spotCoastFacing,
        });
        slotsBeforeSunFilter = slotsWithoutSun.length;
      } else {
        slotsBeforeSunFilter = slots.length;
      }

      const perSpot = { spotName: spot.name, green: 0, yellow: 0, red: 0 };
      // Pro Spot-Tag Failed-Reasons sammeln, fuer DiagnosticSample.
      const failedReasonsByDay = new Map<string, Map<string, number>>();
      // Spot-lokale Candidates: werden nach dem parallelen Block zusammengefuehrt.
      const spotCandidates: Candidate[] = [];

      for (const slot of slots) {
        perSpot[slot.matchResult.status]++;

        if (slot.matchResult.status === "red") {
          // Pro Tag (Spot-Local) den Reason mitzaehlen — fuer noMatchSampleDays.
          const dayKey = dayKeyForTimezone(slot.start, effectiveTimezone);
          let bucket = failedReasonsByDay.get(dayKey);
          if (!bucket) {
            bucket = new Map<string, number>();
            failedReasonsByDay.set(dayKey, bucket);
          }
          for (const reason of slot.matchResult.reasoning.failed) {
            bucket.set(reason, (bucket.get(reason) ?? 0) + 1);
          }
          continue;
        }

        // Defense-in-Depth: prueft post-hoc, ob ein als yellow/green
        // markierter Slot ein hartes Wind-Limit verletzt. Wenn ja, wird das
        // hier als console.error geloggt, damit beim naechsten Sync
        // sichtbar wird, was wirklich passiert (User-Report: yellow Block
        // mit 34kts trotz max 11kts).
        warnIfSlotShouldHaveFailedHardWindCheck(slot, normalizedProfile, spot.name);

        const slotDivergences = findDivergencesForSlot(
          spot.id,
          slot.start,
          slot.end,
          spotDivergenceIndex,
        );
        spotCandidates.push({
          spotName: spot.name,
          startUtc: slot.start,
          endUtc: slot.end,
          status: slot.matchResult.status,
          score: slot.matchResult.score,
          priority: spot.priority,
          timeSlotPriority: slot.timeSlotPriority,
          spotId: spot.id,
          forecastSummary: buildRichDescription(
            slot,
            tideRange,
            slotDivergences,
          ),
          timeZone: spotTimezone,
        });
      }

      // Diagnose-Sample bauen — jetzt am Ende, damit wir `failedReasonsByDay`
      // einfliessen lassen koennen. Wenn `merged` leer ist (kein Forecast),
      // landet trotzdem ein Null-Eintrag in der UI.
      const diagnosticSample = buildDiagnosticSample(
        spot.id,
        spot.name,
        merged,
        snapshots,
        failedReasonsByDay,
      );

      return {
        candidates: spotCandidates,
        perSpot,
        diagnosticSample,
        divergences: spotDivergences,
        snapshotCount: snapshots.length,
        slotsBeforeSunFilter,
        failedReasonsByDay,
      };
    }),
    );

    // Parallele Ergebnisse in die gemeinsamen Akkumulatoren zusammenfuehren.
    // Reihenfolge entspricht `spots`-Array — deterministisch und stabil fuer
    // `resolveSlotConflicts` + Diagnose-Panel.
    for (const result of spotResults) {
      candidates.push(...result.candidates);
      spotSummaries.push(result.perSpot);
      diagnosticSamples.push(result.diagnosticSample);
      divergenceWarnings.push(...result.divergences);
      totalSnapshots += result.snapshotCount;
      totalSlotsBeforeSunFilter += result.slotsBeforeSunFilter;
      slotCounts.green += result.perSpot.green;
      slotCounts.yellow += result.perSpot.yellow;
      slotCounts.red += result.perSpot.red;
      // redReasonTally vollstaendig aus dem per-Spot failedReasonsByDay aufbauen
      // (nicht nur Top-3 — der volle Map kommt mit zurueck und garantiert
      // identische topRedReasons wie im alten sequenziellen Pfad).
      for (const reasonCounts of result.failedReasonsByDay.values()) {
        for (const [reason, count] of reasonCounts) {
          redReasonTally.set(reason, (redReasonTally.get(reason) ?? 0) + count);
        }
      }
    }

    const topRedReasons = Array.from(redReasonTally.entries())
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);

    const totalSlotsEvaluated = slotCounts.green + slotCounts.yellow + slotCounts.red;
    const noSlotsBuiltReason: NoSlotsBuiltReason | undefined =
      totalSlotsEvaluated > 0
        ? undefined
        : totalSnapshots === 0
        ? "no-snapshots"
        : totalTimeWindows === 0
        ? "no-time-windows"
        : totalSlotsBeforeSunFilter > 0
        ? "all-filtered-by-sun-times"
        : "no-time-windows";

    // Resolve overlapping slots (multiple spots green at the same time).
    // Domain invariant: max 1 block per overlapping time window — best score
    // wins, ties broken by green > yellow then earlier spot creation.
    const deOverlapped = resolveSlotConflicts(candidates);

    // Hartes Tageslimit anwenden: pro Kalender-Tag (UTC-Bucket) maximal
    // `maxSessionsPerDay` Sessions in den Kalender schreiben. Sessions werden
    // nach Score absteigend gepickt; bei Gleichstand gewinnt green vor yellow
    // dann der frueheste Start. Verworfene Sessions tauchen NICHT im Kalender
    // auf — sie bleiben aber als CappedDaySummary in der Diagnose stehen.
    const { kept: cappedCandidates, cappedDays } = capSlotsPerDay(
      deOverlapped,
      settings.maxSessionsPerDay,
    );

    const blocks = cappedCandidates.map((candidate) => ({
      spotName: candidate.spotName,
      startUtc: candidate.startUtc,
      endUtc: candidate.endUtc,
      status: candidate.status,
      spotId: candidate.spotId,
      forecastSummary: candidate.forecastSummary,
      timeZone: candidate.timeZone,
    }));

    const result = await syncCalendarBlocks({
      accessToken: token,
      userId,
      calendarId: settings.defaultCalendarId,
      blocks,
    });

    revalidatePath("/");
    return {
      ok: true,
      data: {
        ...result,
        slotCounts,
        topRedReasons,
        spotSummaries,
        noSlotsBuiltReason,
        diagnosticSamples,
        divergenceWarnings,
        cappedDays,
        maxSessionsPerDay: settings.maxSessionsPerDay,
      },
    };
  } catch (error: unknown) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Calendar sync failed",
    };
  }
}

/**
 * Hartes Tageslimit pro User. Pro Kalender-Tag werden maximal `maxPerDay`
 * Sessions behalten — die mit dem hoechsten Score. Bei Gleichstand gewinnt
 * green vor yellow und der frueheste Start.
 *
 * Tages-Bucket = Spot-Local-Datum des Start-Zeitpunkts (IANA-TZ). Frueher war
 * der Bucket-Key der UTC-Day, was ausserhalb von UTC±1 in die falsche Bucket
 * fiel (z.B. Honolulu 23:30 lokal = 09:30 UTC am Folgetag → User sah
 * "Cap aktiv: Donnerstag 1/2" obwohl er es lokal als Mittwoch wahrnahm).
 * Spot-Local entspricht dem User-Erlebnis: "wie viele Sessions hatte ich an
 * dem Tag, an dem ich aufgewacht bin?". Faellt `candidate.timeZone` aus
 * (Legacy-Path), behalten wir UTC als Fallback.
 *
 * Pure Funktion — keine IO, deterministisch. Idealer Unit-Test-Kandidat
 * (kommt nach erstem End-to-End-Run, siehe open-threads.md). NICHT exportiert
 * weil `"use server"`-Files nur async exports haben duerfen — fuer Tests in
 * ein separates Modul extrahieren.
 */
function capSlotsPerDay(
  candidates: ConflictCandidate[],
  maxPerDay: number,
): { kept: ConflictCandidate[]; cappedDays: CappedDaySummary[] } {
  if (maxPerDay <= 0) {
    // Defensive — Zod garantiert >=1, aber wir wollen niemals einen leeren
    // Sync silently zulassen wenn jemand das Setting per DB-Patch nullt.
    return { kept: [], cappedDays: [] };
  }
  if (candidates.length === 0) {
    return { kept: [], cappedDays: [] };
  }

  // Gruppieren nach Spot-Local-Tag (IANA-TZ). Spots ohne aufgeloeste Timezone
  // fallen auf UTC zurueck — das ist das Legacy-Verhalten.
  const byDay = new Map<string, ConflictCandidate[]>();
  for (const candidate of candidates) {
    const key = dayKeyForTimezone(
      candidate.startUtc,
      candidate.timeZone ?? "UTC",
    );
    const bucket = byDay.get(key) ?? [];
    bucket.push(candidate);
    byDay.set(key, bucket);
  }

  const kept: ConflictCandidate[] = [];
  const cappedDays: CappedDaySummary[] = [];

  for (const [dateKey, dayCandidates] of byDay) {
    const ranked = [...dayCandidates].sort((a, b) => {
      // Konsistenz mit resolveSlotConflicts: pro Tag-Cap auch nach Priority-
      // multiplied score sortieren, sonst pickt der Cap einen Fallback-Spot
      // (raw 90) vor einem Favorit (raw 75 → effective 93.75) und kippt das
      // Priority-System wieder.
      const aEff = effectiveScore(a);
      const bEff = effectiveScore(b);
      if (aEff !== bEff) return bEff - aEff;
      if (a.status !== b.status) return a.status === "green" ? -1 : 1;
      return a.startUtc.getTime() - b.startUtc.getTime();
    });
    const dayKept = ranked.slice(0, maxPerDay);
    kept.push(...dayKept);
    if (dayCandidates.length > dayKept.length) {
      cappedDays.push({
        dateKey,
        available: dayCandidates.length,
        kept: dayKept.length,
      });
    }
  }

  // Stable chronological order fuer den Caller (Calendar-Write erwartet keine
  // Sortierung, aber UI und Tests werden es danken).
  kept.sort((a, b) => a.startUtc.getTime() - b.startUtc.getTime());
  cappedDays.sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  return { kept, cappedDays };
}

// Per-field source precedence: welcher Provider gewinnt bei gleichen
// (spotId, validAt) wenn beide einen Wert liefern.
//
//   - swell: surf-forecast > windguru-widget > open-meteo-marine.
//     Surf-Forecast macht spot-spezifische Bathymetrie-Korrektur (kleinere
//     Hoehen, aber naeher an der gefuehlten Welle). Windguru-Widget liefert
//     rohes ICON-Wave / WW3. Open-Meteo ist die keyless Basis — gewinnt nur,
//     wo die anderen nichts liefern (Spot ohne externalIds).
//   - wind:  surf-forecast > windguru-widget > open-meteo-marine. Surf-
//     Forecast macht spot-spezifische Topologie-Korrektur (z.B. Sul ist
//     durch Klippe abgeschattet → 5 kts, Norte als exposed Point → 8 kts).
//     AROME 1.3km ist zwar global feiner, aber NICHT spot-spezifisch — alle
//     drei Ericeira-Spots wuerden denselben Area-Windguru-Wert sehen, was den
//     per-Spot-Slug aus der "best-of-3 Spot"-Logik kaputtmachen wuerde.
//   - tide:  nur surf-forecast (high/low pro Tag). Open-Meteo liefert bewusst
//     KEINE Tide (sea_level_height_msl != Chart-Datum, siehe
//     open-meteo-marine.ts) — Tide bleibt allein bei surf-forecast.
type SourceCategory = "swell" | "wind" | "tide";

const SOURCE_RANK: Record<SourceCategory, Record<string, number>> = {
  swell: {
    "surf-forecast": 3,
    "windguru-widget": 2,
    "open-meteo-marine": 1,
  },
  wind: {
    "surf-forecast": 3,
    "windguru-widget": 2,
    "open-meteo-marine": 1,
  },
  tide: {
    "surf-forecast": 1,
  },
};

function rankFor(category: SourceCategory, source: string): number {
  return SOURCE_RANK[category][source] ?? 0;
}

function pickByRank<T>(
  category: SourceCategory,
  current: { value: T | undefined; source: string | null },
  candidate: { value: T | undefined; source: string },
): { value: T | undefined; source: string | null } {
  // NULL-Fallback-Garantie: wenn der niedriger gerankte Provider Werte hat
  // und der hoeher gerankte (z.B. Open-Meteo Marine an einem Land-Pixel-
  // Spot) NULL liefert, gewinnt der niedriger gerankte. Wir skippen den
  // NULL-Kandidaten komplett — dadurch ueberschreibt eine NULL niemals
  // einen vorhandenen Wert, auch wenn die Provider-Reihenfolge anders
  // einlaeuft. Das ist die Basis fuer den Stormglass-Fallback wenn
  // Open-Meteo am Spot keine Swell-Daten hat (siehe Bug-Report Spot "Sul").
  if (candidate.value === undefined || candidate.value === null) return current;
  if (current.value === undefined || current.value === null) {
    return { value: candidate.value, source: candidate.source };
  }
  return rankFor(category, candidate.source) > rankFor(category, current.source ?? "")
    ? { value: candidate.value, source: candidate.source }
    : current;
}

function floorToHourMs(date: Date): number {
  // Buckets timestamps to the start of their UTC hour. Damit Provider mit
  // sub-hour cadence (z.B. surf-forecast Tide-Cells an HH:MM-Genauigkeit)
  // im gleichen Bucket wie die Stundenpunkte landen — sonst entstehen
  // Extra-Map-Keys an HH:MM und `groupConsecutive` in slots.ts verliert
  // den Hour-Match.
  const ms = date.getTime();
  return ms - (ms % (60 * 60 * 1000));
}

/**
 * Pro Stunde + Feld die Rohwerte der zwei aktiven Provider. Wird neben dem
 * gemergten Output von `mergeSnapshotsByHour` zurueckgegeben, damit die
 * Divergenz-Erkennung post-merge laufen kann ohne die Snapshots erneut zu
 * iterieren.
 */
type DivergenceField = "swellHeightM" | "swellPeriodS" | "windSpeedKts";
type PerHourComparison = {
  validAt: Date;
  byField: Map<
    DivergenceField,
    { windguruWidget?: number; surfForecast?: number }
  >;
};

interface MergedHours {
  merged: Array<{ validAt: Date } & MatchInput>;
  comparisons: PerHourComparison[];
}

function mergeSnapshotsByHour(snapshots: ForecastSnapshot[]): MergedHours {
  type Cell<T> = { value: T | undefined; source: string | null };
  type Accumulator = {
    validAt: Date;
    swellHeightM: Cell<number>;
    swellPeriodS: Cell<number>;
    swellDirectionDeg: Cell<number>;
    swellEnergyKjm2: Cell<number>;
    windSpeedKts: Cell<number>;
    windDirectionDeg: Cell<number>;
    tideHeightM: Cell<number>;
    tideState: Cell<"low" | "mid" | "high">;
  };

  const empty = <T>(): Cell<T> => ({ value: undefined, source: null });
  const byHour = new Map<number, Accumulator>();
  const compareByHour = new Map<number, PerHourComparison>();

  function recordRaw(
    key: number,
    field: DivergenceField,
    source: string,
    value: number | null | undefined,
  ): void {
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    if (source !== "windguru-widget" && source !== "surf-forecast") return;
    const comp =
      compareByHour.get(key) ??
      {
        validAt: new Date(key),
        byField: new Map<
          DivergenceField,
          { windguruWidget?: number; surfForecast?: number }
        >(),
      };
    const cell = comp.byField.get(field) ?? {};
    if (source === "windguru-widget") cell.windguruWidget = value;
    else cell.surfForecast = value;
    comp.byField.set(field, cell);
    compareByHour.set(key, comp);
  }

  for (const snap of snapshots) {
    const key = floorToHourMs(snap.validAt);
    const acc: Accumulator = byHour.get(key) ?? {
      validAt: new Date(key),
      swellHeightM: empty(),
      swellPeriodS: empty(),
      swellDirectionDeg: empty(),
      swellEnergyKjm2: empty(),
      windSpeedKts: empty(),
      windDirectionDeg: empty(),
      tideHeightM: empty(),
      tideState: empty(),
    };

    acc.swellHeightM = pickByRank("swell", acc.swellHeightM, {
      value: snap.swellHeightM ?? undefined,
      source: snap.source,
    });
    acc.swellPeriodS = pickByRank("swell", acc.swellPeriodS, {
      value: snap.swellPeriodS ?? undefined,
      source: snap.source,
    });
    acc.swellDirectionDeg = pickByRank("swell", acc.swellDirectionDeg, {
      value: snap.swellDirectionDeg ?? undefined,
      source: snap.source,
    });
    acc.swellEnergyKjm2 = pickByRank("swell", acc.swellEnergyKjm2, {
      value: snap.swellEnergyKjm2 ?? undefined,
      source: snap.source,
    });
    acc.windSpeedKts = pickByRank("wind", acc.windSpeedKts, {
      value: snap.windSpeedKts ?? undefined,
      source: snap.source,
    });
    acc.windDirectionDeg = pickByRank("wind", acc.windDirectionDeg, {
      value: snap.windDirectionDeg ?? undefined,
      source: snap.source,
    });
    acc.tideHeightM = pickByRank("tide", acc.tideHeightM, {
      value: snap.tideHeightM ?? undefined,
      source: snap.source,
    });
    acc.tideState = pickByRank("tide", acc.tideState, {
      value: snap.tideState ?? undefined,
      source: snap.source,
    });

    byHour.set(key, acc);

    // Per-source raw value tracking — nur fuer die Divergenz-Felder, die wir
    // tatsaechlich vergleichen wollen.
    recordRaw(key, "swellHeightM", snap.source, snap.swellHeightM);
    recordRaw(key, "swellPeriodS", snap.source, snap.swellPeriodS);
    recordRaw(key, "windSpeedKts", snap.source, snap.windSpeedKts);
  }

  const merged = Array.from(byHour.values())
    .map((acc) => ({
      validAt: acc.validAt,
      swellHeightM: acc.swellHeightM.value,
      swellPeriodS: acc.swellPeriodS.value,
      swellDirectionDeg: acc.swellDirectionDeg.value,
      swellEnergyKjm2: acc.swellEnergyKjm2.value,
      windSpeedKts: acc.windSpeedKts.value,
      windDirectionDeg: acc.windDirectionDeg.value,
      tideHeightM: acc.tideHeightM.value,
      tideState: acc.tideState.value,
    }))
    .sort((a, b) => a.validAt.getTime() - b.validAt.getTime());

  const comparisons = Array.from(compareByHour.values()).sort(
    (a, b) => a.validAt.getTime() - b.validAt.getTime(),
  );

  return { merged, comparisons };
}

/**
 * Aus den Per-Hour-Source-Comparisons pro Spot eine Liste von Divergenz-
 * Warnungen extrahieren. Wir loggen pro (Spot, Stunde, Field) maximal einmal
 * und cappen pro Spot, damit die Liste in der UI lesbar bleibt.
 */
function extractDivergenceWarnings(
  spotId: string,
  spotName: string,
  comparisons: PerHourComparison[],
): DivergenceWarning[] {
  const warnings: DivergenceWarning[] = [];
  for (const comp of comparisons) {
    for (const field of DIVERGENCE_FIELDS) {
      const cell = comp.byField.get(field);
      if (
        !cell ||
        cell.windguruWidget === undefined ||
        cell.surfForecast === undefined
      ) {
        continue;
      }
      const base = Math.abs(cell.windguruWidget);
      // Division durch 0 absichern: wenn windguru ~0 ist und surf-forecast
      // einen echten Wert hat, ist das de-facto schon divergent — Eintrag.
      const ratio =
        base > 1e-6
          ? Math.abs(cell.windguruWidget - cell.surfForecast) / base
          : Math.abs(cell.surfForecast) > 0.1
          ? Number.POSITIVE_INFINITY
          : 0;
      if (ratio > DIVERGENCE_THRESHOLD) {
        warnings.push({
          spotId,
          spotName,
          validAtIso: comp.validAt.toISOString(),
          field,
          windguruWidget: cell.windguruWidget,
          surfForecast: cell.surfForecast,
        });
        if (warnings.length >= MAX_DIVERGENCE_WARNINGS_PER_SPOT) {
          return warnings;
        }
      }
    }
  }
  return warnings;
}

/**
 * Index Divergenzen nach (spotId, validAtHourMs) fuer schnellen Lookup beim
 * Description-Bau. Ein Slot kann mehrere Stunden abdecken — wir matchen alle
 * Stunden im Slot-Intervall.
 */
function indexDivergencesByHour(
  warnings: DivergenceWarning[],
): Map<string, DivergenceWarning[]> {
  const map = new Map<string, DivergenceWarning[]>();
  for (const w of warnings) {
    const ts = new Date(w.validAtIso).getTime();
    const hourKey = ts - (ts % (60 * 60 * 1000));
    const key = `${w.spotId}|${hourKey}`;
    const list = map.get(key) ?? [];
    list.push(w);
    map.set(key, list);
  }
  return map;
}

function findDivergencesForSlot(
  spotId: string,
  start: Date,
  end: Date,
  index: Map<string, DivergenceWarning[]>,
): DivergenceWarning[] {
  const hourMs = 60 * 60 * 1000;
  const startHour = start.getTime() - (start.getTime() % hourMs);
  const endHour = end.getTime() - (end.getTime() % hourMs);
  const result: DivergenceWarning[] = [];
  for (let t = startHour; t <= endHour; t += hourMs) {
    const hit = index.get(`${spotId}|${t}`);
    if (hit) result.push(...hit);
  }
  return result;
}

function buildSunTimeMap(rows: SunTime[]): Map<string, SunTimeWindow> {
  // Key = YYYY-MM-DD UTC. Slot-Builder erwartet exakt dieses Format.
  const map = new Map<string, SunTimeWindow>();
  for (const row of rows) {
    const key = row.date.toISOString().slice(0, 10);
    map.set(key, {
      sunriseUtc: row.sunriseUtc,
      sunsetUtc: row.sunsetUtc,
    });
  }
  return map;
}

// ─── Diagnostics ────────────────────────────────────────────────────────────

/**
 * Defense-in-Depth-Logger: prueft post-hoc, ob ein als yellow/green
 * eingestufter Slot in Wirklichkeit ein hartes Limit (Wind) verletzt. Falls
 * ja, geht eine `console.error` raus mit allen relevanten Werten — damit
 * beim naechsten Sync klar wird, wie der Bug entstanden ist. Loggen statt
 * Throwen, damit der Sync nicht haengt; spaeter wieder entfernen sobald
 * der User-Report reproduzierbar geklaert ist.
 */
function warnIfSlotShouldHaveFailedHardWindCheck(
  slot: Slot,
  profile: ConditionsProfileJSON,
  spotName: string,
): void {
  const points = slot.forecastPoints;
  // Bestimme einen konservativen Max-Wert in der deklarierten Unit. Wenn
  // das Profil Sektor-Limits hat, nehmen wir den HOECHSTEN sektor-Wert
  // (offshore) als Schwelle: alles darueber wuerde *jeden* Sektor
  // verletzen. Sonst legacy maxSpeed. Wenn beides fehlt → kein post-hoc
  // check moeglich, return.
  const maxBySector = profile.wind.maxBySector;
  const legacyMax = profile.wind.maxSpeed;
  let probeMax: number | undefined;
  let probeLabel: string;
  if (maxBySector) {
    probeMax = Math.max(
      maxBySector.offshore,
      maxBySector.sideshoreLeft,
      maxBySector.sideshoreRight,
      maxBySector.onshore,
    );
    probeLabel = `maxBySector(highest=${probeMax} ${profile.wind.unit})`;
  } else if (legacyMax !== undefined) {
    probeMax = legacyMax;
    probeLabel = `maxSpeed=${legacyMax} ${profile.wind.unit}`;
  } else {
    return;
  }
  const maxKts = convertWindSpeedToKts(probeMax, profile.wind.unit);
  if (!Number.isFinite(maxKts)) return;
  for (const p of points) {
    if (p.windSpeedKts === undefined) continue;
    if (!Number.isFinite(p.windSpeedKts)) continue;
    if (p.windSpeedKts > maxKts) {
      console.error(
        `[remote-surf:diagnose] Slot for "${spotName}" at ${slot.start.toISOString()} ` +
          `was marked ${slot.matchResult.status} but windSpeedKts=${p.windSpeedKts.toFixed(1)} > ` +
          `maxKts=${maxKts.toFixed(1)} (profile: ${probeLabel}). ` +
          `Reasoning failed=${JSON.stringify(slot.matchResult.reasoning.failed)} warnings=${JSON.stringify(slot.matchResult.reasoning.warnings)}`,
      );
      return; // pro Slot nur einmal loggen
    }
  }
}

function convertWindSpeedToKts(value: number, unit: string): number {
  switch (unit) {
    case "kts":
      return value;
    case "kmh":
      return value * 0.539957;
    case "m/s":
      return value * 1.943844;
    case "bft": {
      // Konservativer Oberrand der Stufe (vgl. engine.ts:BEAUFORT_MAX_KTS).
      const table = [0, 3, 6, 10, 16, 21, 27, 33, 40, 47, 55, 63, 64];
      const idx = Math.max(0, Math.min(12, Math.round(value)));
      return table[idx] ?? value;
    }
    default:
      return value;
  }
}

/**
 * Liste der Felder die wir pro Provider als "data" zaehlen. Beide aktiven
 * Provider liefern Swell + Wind; surf-forecast zusaetzlich Tide (high/low).
 */
const PROVIDER_DATA_FIELDS: ReadonlyArray<
  keyof Pick<
    ForecastSnapshot,
    "swellHeightM" | "swellPeriodS" | "windSpeedKts" | "tideHeightM"
  >
> = ["swellHeightM", "swellPeriodS", "windSpeedKts", "tideHeightM"];

function emptyProviderCounts(): ProviderCounts {
  return { total: 0, withSwell: 0, withWind: 0, withTide: 0 };
}

/**
 * Aggregiert raw snapshots pro Provider zu non-null Zaehlungen. Deprecated
 * sources (open-meteo, stormglass, etc.) werden ignoriert — falls noch alte
 * Karteileichen in der DB sind, zaehlen sie hier nicht. Der eigentliche
 * Prune-Step im refreshAllForecastsAction haendelt das.
 */
function computeProviderCounts(
  snapshots: ForecastSnapshot[],
): DiagnosticSample["providerCounts"] {
  const counts = {
    windguruWidget: emptyProviderCounts(),
    surfForecast: emptyProviderCounts(),
  };
  for (const snap of snapshots) {
    const bucket =
      snap.source === "windguru-widget"
        ? counts.windguruWidget
        : snap.source === "surf-forecast"
        ? counts.surfForecast
        : null;
    if (!bucket) continue;
    const hasAnyData = PROVIDER_DATA_FIELDS.some((f) => {
      const v = snap[f];
      return typeof v === "number" && Number.isFinite(v);
    });
    if (hasAnyData) bucket.total += 1;
    if (typeof snap.swellHeightM === "number" && Number.isFinite(snap.swellHeightM)) {
      bucket.withSwell += 1;
    }
    if (typeof snap.windSpeedKts === "number" && Number.isFinite(snap.windSpeedKts)) {
      bucket.withWind += 1;
    }
    if (typeof snap.tideHeightM === "number" && Number.isFinite(snap.tideHeightM)) {
      bucket.withTide += 1;
    }
  }
  return counts;
}

/**
 * Welcher Provider hat fuer eine konkrete Stunde was geliefert? Liest die
 * raw snapshots fuer (spotId, validAt) und gibt pro Feld einen Eintrag fuer
 * den primary provider (= hoechster Rang) — mit dem Hinweis ob er hier NULL
 * geliefert hat.
 */
function buildNullFieldsForHour(
  snapshots: ForecastSnapshot[],
  validAt: Date,
): string[] {
  // Snapshots gleichen Stunde nehmen wir per floor-to-hour, damit Provider mit
  // sub-hour cadence (WorldTides 30min) korrekt landen.
  const hourMs = validAt.getTime() - (validAt.getTime() % (60 * 60 * 1000));
  const inHour = snapshots.filter((s) => {
    const sHour = s.validAt.getTime() - (s.validAt.getTime() % (60 * 60 * 1000));
    return sHour === hourMs;
  });
  if (inHour.length === 0) return [];

  type FieldName = "swellHeightM" | "swellPeriodS" | "windSpeedKts" | "tideHeightM";
  const fieldCategory: Record<FieldName, SourceCategory> = {
    swellHeightM: "swell",
    swellPeriodS: "swell",
    windSpeedKts: "wind",
    tideHeightM: "tide",
  };
  const result: string[] = [];

  for (const field of Object.keys(fieldCategory) as FieldName[]) {
    const category = fieldCategory[field];
    // Bestimme primary provider = hoechster Rang unter den vorhandenen
    // Snapshots der Stunde (auch wenn der dort NULL geliefert hat).
    let primary: { snap: ForecastSnapshot; rank: number } | undefined;
    for (const s of inHour) {
      const r = rankFor(category, s.source);
      if (!primary || r > primary.rank) {
        primary = { snap: s, rank: r };
      }
    }
    if (!primary) continue;
    const value = primary.snap[field];
    const isNull = !(typeof value === "number" && Number.isFinite(value));
    if (isNull) {
      result.push(`${field} (${primary.snap.source})`);
    }
  }

  return result;
}

function buildDiagnosticSample(
  spotId: string,
  spotName: string,
  merged: Array<{ validAt: Date } & MatchInput>,
  snapshots: ForecastSnapshot[],
  failedReasonsByDay: Map<string, Map<string, number>>,
): DiagnosticSample {
  const providerCounts = computeProviderCounts(snapshots);
  const noMatchSampleDays = buildNoMatchSampleDays(failedReasonsByDay);

  // Erster Eintrag mit mind. einem Wert — sortiert ist `merged` schon nach
  // validAt aufsteigend. Wenn nichts da ist, geben wir einen Null-Sample
  // zurueck.
  const first = merged.find(
    (m) =>
      m.swellHeightM !== undefined ||
      m.swellPeriodS !== undefined ||
      m.windSpeedKts !== undefined ||
      m.tideHeightM !== undefined ||
      m.tideState !== undefined,
  );
  if (!first) {
    return {
      spotId,
      spotName,
      validAtIso: "",
      swellHeightM: null,
      swellPeriodS: null,
      swellDirectionDeg: null,
      swellEnergyKjm2: null,
      windSpeedKts: null,
      windDirectionDeg: null,
      tideHeightM: null,
      tideState: null,
      nullFields: [],
      providerCounts,
      noMatchSampleDays,
    };
  }
  return {
    spotId,
    spotName,
    validAtIso: first.validAt.toISOString(),
    swellHeightM: first.swellHeightM ?? null,
    swellPeriodS: first.swellPeriodS ?? null,
    swellDirectionDeg: first.swellDirectionDeg ?? null,
    swellEnergyKjm2: first.swellEnergyKjm2 ?? null,
    windSpeedKts: first.windSpeedKts ?? null,
    windDirectionDeg: first.windDirectionDeg ?? null,
    tideHeightM: first.tideHeightM ?? null,
    tideState: first.tideState ?? null,
    nullFields: buildNullFieldsForHour(snapshots, first.validAt),
    providerCounts,
    noMatchSampleDays,
  };
}

/**
 * Aus der per-Tag-Zaehlung der Failed-Reasons baut eine kompakte Liste der
 * top-3 Tage mit jeweils top-3 reasons. Tage werden chronologisch sortiert.
 * `undefined` zurueck wenn keine rot-Tage existieren — UI rendert dann
 * keinen Block.
 */
function buildNoMatchSampleDays(
  failedReasonsByDay: Map<string, Map<string, number>>,
): NoMatchSampleDay[] | undefined {
  if (failedReasonsByDay.size === 0) return undefined;
  const result: NoMatchSampleDay[] = [];
  const sortedDays = Array.from(failedReasonsByDay.entries()).sort((a, b) =>
    a[0].localeCompare(b[0]),
  );
  for (const [dateIsoUtc, reasonCounts] of sortedDays.slice(0, 3)) {
    const failedReasons = Array.from(reasonCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([reason]) => reason);
    if (failedReasons.length > 0) {
      result.push({ dateIsoUtc, failedReasons });
    }
  }
  return result.length > 0 ? result : undefined;
}

function startOfUtcDay(date: Date): Date {
  const utc = new Date(date);
  utc.setUTCHours(0, 0, 0, 0);
  return utc;
}

// ConflictCandidate + resolveSlotConflicts leben in `./conflicts.ts` —
// `"use server"`-Files duerfen nur async Functions/Types exportieren, deshalb
// die Pure-Function-Auslagerung.

// ─── Tide range from history ────────────────────────────────────────────────

/**
 * Approximiert die spot-spezifische Tide-Bandbreite aus den letzten ~14 Tagen
 * WorldTides-Snapshots. Liefert `undefined` wenn keine ausreichende Datenbasis
 * existiert (Caller faellt dann zurueck auf die globalen Default-Werte in der
 * Match-Engine).
 *
 * Legacy 3-state (low/mid/high):
 *   low  = 15. Perzentil
 *   mid  = 50. Perzentil (Median)
 *   high = 85. Perzentil
 *
 * Neue 5-state (low-low / low-mid / mid / mid-high / high-high) — alle
 * optional, gefuellt wenn genug Daten existieren:
 *   lowLow   = 10. Perzentil
 *   lowMid   = 30. Perzentil
 *   midHigh  = 70. Perzentil
 *   highHigh = 90. Perzentil
 *
 * Mindestens 8 Messwerte werden verlangt, sonst sind die Perzentile zu
 * rauschig — der statische Default ist dann praeziser als der Schaetzer.
 */
function computeTideRangeFromHistory(
  rows: Array<{ tideHeightM: number | null }>,
): TideRange | undefined {
  const values = rows
    .map((r) => r.tideHeightM)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (values.length < 8) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    low: quantile(sorted, 0.15),
    mid: quantile(sorted, 0.5),
    high: quantile(sorted, 0.85),
    lowLow: quantile(sorted, 0.1),
    lowMid: quantile(sorted, 0.3),
    midHigh: quantile(sorted, 0.7),
    highHigh: quantile(sorted, 0.9),
  };
}

function quantile(sortedValues: number[], q: number): number {
  if (sortedValues.length === 0) return 0;
  if (sortedValues.length === 1) return sortedValues[0]!;
  const pos = (sortedValues.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sortedValues[base + 1];
  if (next === undefined) return sortedValues[base]!;
  return sortedValues[base]! + rest * (next - sortedValues[base]!);
}

// ─── Description formatter ──────────────────────────────────────────────────

const COMPASS_LABELS: ReadonlyArray<{ deg: number; label: string }> = [
  { deg: 0, label: "N" },
  { deg: 45, label: "NE" },
  { deg: 90, label: "E" },
  { deg: 135, label: "SE" },
  { deg: 180, label: "S" },
  { deg: 225, label: "SW" },
  { deg: 270, label: "W" },
  { deg: 315, label: "NW" },
  { deg: 360, label: "N" },
];

function degreesToCompass(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  let best = COMPASS_LABELS[0]!;
  let bestDist = 360;
  for (const entry of COMPASS_LABELS) {
    const dist = Math.abs(entry.deg - norm);
    if (dist < bestDist) {
      bestDist = dist;
      best = entry;
    }
  }
  return best.label;
}

function avgPoint(points: MatchInput[], key: keyof MatchInput): number | undefined {
  const values = points
    .map((p) => p[key])
    .filter((v): v is number => typeof v === "number");
  if (values.length === 0) return undefined;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function tideStateLabel(state: "low" | "mid" | "high"): string {
  switch (state) {
    case "low":
      return "low";
    case "mid":
      return "mid";
    case "high":
      return "high";
  }
}

function tideTrendLabel(points: MatchInput[]): string | undefined {
  const heights = points
    .map((p) => p.tideHeightM)
    .filter((v): v is number => typeof v === "number");
  if (heights.length < 2) return undefined;
  const delta = heights[heights.length - 1]! - heights[0]!;
  if (Math.abs(delta) < 0.1) return "steady";
  return delta > 0 ? "rising" : "falling";
}

/**
 * Reichhaltige Multi-Line-Description fuer Calendar-Events.
 * Google Calendar rendert Newlines in der Description; Markdown wird nicht
 * voll unterstuetzt, aber Emojis + Plain-Text geben einen sauberen Look.
 */
function buildRichDescription(
  slot: Slot,
  tideRange: TideRange | undefined,
  divergences: DivergenceWarning[] = [],
): string {
  const points = slot.forecastPoints;
  if (points.length === 0) return "";

  const swellHeight = avgPoint(points, "swellHeightM");
  const swellPeriod = avgPoint(points, "swellPeriodS");
  const swellDir = avgPoint(points, "swellDirectionDeg");
  const windSpeed = avgPoint(points, "windSpeedKts");
  const windDir = avgPoint(points, "windDirectionDeg");
  const tideHeight = avgPoint(points, "tideHeightM");

  const lines: string[] = [];

  // Swell
  if (swellHeight !== undefined || swellPeriod !== undefined || swellDir !== undefined) {
    const parts: string[] = [];
    if (swellHeight !== undefined) {
      const periodSegment = swellPeriod !== undefined ? ` @ ${swellPeriod.toFixed(0)}s` : "";
      parts.push(`${swellHeight.toFixed(1)}m${periodSegment}`);
    } else if (swellPeriod !== undefined) {
      parts.push(`${swellPeriod.toFixed(0)}s`);
    }
    if (swellDir !== undefined) {
      parts.push(`aus ${Math.round(swellDir)}° (${degreesToCompass(swellDir)})`);
    }
    lines.push(`\u{1F30A} Swell: ${parts.join(" ")}`);
  }

  // Wind
  if (windSpeed !== undefined || windDir !== undefined) {
    const parts: string[] = [];
    if (windSpeed !== undefined) parts.push(`${windSpeed.toFixed(0)} kts`);
    if (windDir !== undefined) {
      parts.push(`aus ${Math.round(windDir)}° (${degreesToCompass(windDir)})`);
    }
    lines.push(`\u{1F4A8} Wind: ${parts.join(" ")}`);
  }

  // Tide — bevorzugt echte Hoehe, sonst State + spot-Range-Annaeherung.
  const tideTrend = tideTrendLabel(points);
  if (tideHeight !== undefined) {
    const trendSegment = tideTrend ? ` (${tideTrend})` : "";
    lines.push(`\u{1F30A} Tide: ${tideHeight.toFixed(1)}m${trendSegment}`);
  } else {
    const tideState = points.find((p) => p.tideState !== undefined)?.tideState;
    if (tideState !== undefined) {
      const approx = tideRange ? tideRange[tideState] : undefined;
      const approxSegment = approx !== undefined ? ` ~${approx.toFixed(1)}m` : "";
      lines.push(`\u{1F30A} Tide: ${tideStateLabel(tideState)}${approxSegment}`);
    }
  }

  // Divergenzen aggregieren: pro Feld den max(rel.) Unterschied im Slot.
  // Wir zeigen nur die schaerfste Diskrepanz pro Feld, sonst wird die
  // Description unleserlich lang bei mehrstuendigen Slots.
  if (divergences.length > 0) {
    const perField = new Map<DivergenceWarning["field"], DivergenceWarning>();
    for (const d of divergences) {
      const existing = perField.get(d.field);
      if (!existing) {
        perField.set(d.field, d);
        continue;
      }
      const existingDelta = Math.abs(
        existing.windguruWidget - existing.surfForecast,
      );
      const candidateDelta = Math.abs(d.windguruWidget - d.surfForecast);
      if (candidateDelta > existingDelta) perField.set(d.field, d);
    }
    const fragments: string[] = [];
    for (const [field, w] of perField) {
      fragments.push(formatDivergenceFragment(field, w));
    }
    if (fragments.length > 0) {
      lines.push(`\u{26A0} Forecast-Divergenz: ${fragments.join(" · ")}`);
    }
  }

  if (lines.length === 0) return "";

  // Hinweis: Der "— managed by remote-surf"-Footer wird in calendar/sync.ts
  // beim Event-Build angehaengt — hier nicht dupliziert reinschreiben.
  return lines.join("\n");
}

function formatDivergenceFragment(
  field: DivergenceWarning["field"],
  w: DivergenceWarning,
): string {
  switch (field) {
    case "swellHeightM":
      return `Swell Windguru ${w.windguruWidget.toFixed(1)}m vs Surf-Forecast ${w.surfForecast.toFixed(1)}m`;
    case "swellPeriodS":
      return `Period Windguru ${w.windguruWidget.toFixed(0)}s vs Surf-Forecast ${w.surfForecast.toFixed(0)}s`;
    case "windSpeedKts":
      return `Wind Windguru ${w.windguruWidget.toFixed(0)}kts vs Surf-Forecast ${w.surfForecast.toFixed(0)}kts`;
  }
}
