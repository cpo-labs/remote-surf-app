// scripts/smoke-test-regions.ts
//
// Multi-Region End-to-End Smoke-Test fuer remote-surf:
//   - Erstellt einen Fake-User pro Region (the main test user bleibt unangetastet)
//   - Legt 3 Spots in der Region an mit differenzierten Profilen
//     (small-wave / exposed / big-wave)
//   - Triggered Discovery (mit auto-found surf-forecast-slug, Area-First)
//   - Setzt Windguru-IDs hartcoded pro Region (best-guess) — Provider failed
//     dann silent wenn die ID nicht passt; Surf-Forecast traegt weiter
//   - Triggered Forecast + Sun-Times Sync
//   - Match-Engine pro Spot mit dem spot-spezifischen Profil
//   - Baut Slots via `buildSlotsFromForecast` (DEFAULT_PRIORITIZED_TIME_WINDOWS)
//   - Berechnet effective-score pro Slot (raw × spot-priority × slot-priority)
//     und gruppiert die Top-Sessions pro Tag fuer eine Calendar-Preview
//
// Cleanup automatisch am Ende (fake-user + cascade).
//
// Cross-Region-Isolation wird am Ende geprueft: kein Fake-User sieht Spots
// eines anderen Fake-Users.
//
// Ausfuehren:
//   npx tsx --tsconfig tsconfig.json scripts/smoke-test-regions.ts
//
// LOCAL-ONLY. Touched nur fake-user, kein OAuth, kein Google-Calendar-Write.

import { config as dotenvConfig } from "dotenv";
dotenvConfig({ path: ".env.local" });

import { randomUUID } from "node:crypto";

import { eq, inArray, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  DEFAULT_PRIORITIZED_TIME_WINDOWS,
  TIME_SLOT_PRIORITY_MULTIPLIER,
  forecastSnapshot,
  spot,
  sunTime,
  user,
  type ConditionsProfileJSON,
  type Spot,
  type TimeSlotKey,
  type TimeSlotPriority,
} from "@/lib/db/schema";
import { syncForecastForSpot } from "@/lib/forecast/sync";
import { syncSunTimesForSpot } from "@/lib/forecast/sun-times";
import { matchPointAgainstProfile } from "@/lib/match/engine";
import { buildSlotsFromForecast, type SunTimeWindow } from "@/lib/match/slots";
import type { MatchInput } from "@/lib/match/types";
import { normalizeProfile } from "@/lib/profiles/defaults";
import {
  createProfileForSpot,
  getProfileForSpot,
  updateProfileForSpot,
} from "@/lib/profiles/repository";
import {
  createAreaAndLinkSpot,
  discoverAreaForSpot,
  linkSpotToArea,
} from "@/lib/spots/discovery";
import { createSpot, listSpotsForUser } from "@/lib/spots/repository";

// ─── Profile-Varianten ──────────────────────────────────────────────────────
//
// Drei realistische Conditions-Profile fuer typische Surf-Spot-Charaktere.
// Werte basieren auf den West-Europa-Defaults (siehe `DEFAULT_PROFILE` in
// `src/lib/profiles/defaults.ts`), differenziert nach Spot-Typ:
//
//   small      — Anfaenger-/Beach-Break-Conditions, kleine Wellen, mehr
//                Wind-Toleranz weil Wellen meist nicht so anspruchsvoll sind.
//                Tide eher mid/high (kleine Wellen brechen besser bei mehr
//                Wasser-Tiefe ueber der Sandbank).
//   exposed    — Allround-Spot. Identisch zu `DEFAULT_PROFILE` damit der Test
//                im Default-Pfad laeuft.
//   big-wave   — Reef/Point-Break mit echter Welle. Bigger Min-Swell-Heights,
//                laengerer Period-Range, engerer Swell-Direction-Sector (das
//                ist was Reefs/Points "funktionieren" laesst), niedrigere
//                onshore-Tolerance (Big-Wave bricht bei Onshore schnell zusammen).

type ProfileVariant = "small" | "exposed" | "big-wave";

const PROFILE_VARIANTS: Record<ProfileVariant, ConditionsProfileJSON> = {
  small: {
    swellHeight: { min: 0.4, max: 1.5, unit: "m" },
    swellDirection: { minDeg: 200, maxDeg: 360 },
    swellPeriod: { min: 8, max: 14 },
    swellEnergy: { min: 0, max: 500, unit: "kJ/m²" },
    wind: {
      unit: "kts",
      maxBySector: {
        offshore: 20,
        sideshoreLeft: 12,
        sideshoreRight: 12,
        onshore: 10,
      },
      maxSpeed: 12,
      allowedDirections: [[0, 360]],
    },
    tide: {
      preferredSubStates: ["mid", "mid-high", "high-high"],
      preferredStates: ["mid", "high"],
      preferredHeightRange: { min: 0, max: 3.0, unit: "m" },
    },
    timeWindows: [
      { window: "morning", startHour: 6, endHour: 11 },
      { window: "lunch", startHour: 11, endHour: 14 },
      { window: "afternoon", startHour: 14, endHour: 18 },
      { window: "evening", startHour: 18, endHour: 22 },
    ],
    sessionDurationMinutes: 90,
  },
  exposed: {
    // identisch zu DEFAULT_PROFILE — der echte User-Erfahrungs-Pfad.
    swellHeight: { min: 0.8, max: 3.0, unit: "m" },
    swellDirection: { minDeg: 200, maxDeg: 360 },
    swellPeriod: { min: 9, max: 18 },
    swellEnergy: { min: 0, max: 2000, unit: "kJ/m²" },
    wind: {
      unit: "kts",
      maxBySector: {
        offshore: 25,
        sideshoreLeft: 15,
        sideshoreRight: 15,
        onshore: 8,
      },
      maxSpeed: 15,
      allowedDirections: [[0, 360]],
    },
    tide: {
      preferredSubStates: ["mid", "mid-high", "high-high"],
      preferredStates: ["mid", "high"],
      preferredHeightRange: { min: 0, max: 3.0, unit: "m" },
    },
    timeWindows: [
      { window: "morning", startHour: 6, endHour: 11 },
      { window: "lunch", startHour: 11, endHour: 14 },
      { window: "afternoon", startHour: 14, endHour: 18 },
      { window: "evening", startHour: 18, endHour: 22 },
    ],
    sessionDurationMinutes: 120,
  },
  "big-wave": {
    swellHeight: { min: 1.5, max: 4.0, unit: "m" },
    swellDirection: { minDeg: 220, maxDeg: 340 },
    swellPeriod: { min: 11, max: 22 },
    swellEnergy: { min: 0, max: 3000, unit: "kJ/m²" },
    wind: {
      unit: "kts",
      maxBySector: {
        offshore: 30,
        sideshoreLeft: 18,
        sideshoreRight: 18,
        onshore: 6,
      },
      maxSpeed: 18,
      allowedDirections: [[0, 360]],
    },
    tide: {
      preferredSubStates: ["low-mid", "mid"],
      preferredStates: ["low", "mid"],
      preferredHeightRange: { min: 0, max: 2.5, unit: "m" },
    },
    timeWindows: [
      { window: "morning", startHour: 6, endHour: 11 },
      { window: "lunch", startHour: 11, endHour: 14 },
      { window: "afternoon", startHour: 14, endHour: 18 },
      { window: "evening", startHour: 18, endHour: 22 },
    ],
    sessionDurationMinutes: 120,
  },
};

// ─── Test-Regionen ──────────────────────────────────────────────────────────

interface TestSpotConfig {
  name: string;
  lat: number;
  lng: number;
  profileVariant: ProfileVariant;
  /** Optional: hartcoded surf-forecast-slug falls discover falsch raet */
  surfForecastSlug?: string;
}

interface TestRegion {
  name: string;
  fakeUserEmail: string;
  /**
   * Best-guess Windguru-Spot-ID. Failed silent wenn die ID nicht zur Region
   * passt (Provider antwortet leer, kein Crash). Echte korrekte IDs sind
   * schwer ohne Pro-Account oder Map-Klick zu finden — der Smoke-Test
   * akzeptiert dass Windguru-Daten ggf. fehlen.
   */
  windguruSpotId: string;
  spots: TestSpotConfig[];
}

const TEST_REGIONS: TestRegion[] = [
  {
    name: "Ericeira (PT)",
    fakeUserEmail: "smoke-ericeira@remote-surf.local",
    // Verifiziert via iapi.php?q=forecast_spot&id_spot=9472 → "Ericeira Portugal"
    windguruSpotId: "9472",
    spots: [
      {
        name: "Praia do Norte",
        lat: 38.972,
        lng: -9.42,
        profileVariant: "exposed",
        surfForecastSlug: "Praiado-Norte",
      },
      {
        name: "Foz do Lizandro",
        lat: 38.9437,
        lng: -9.4192,
        profileVariant: "small",
        surfForecastSlug: "Fozdo-Lizandro",
      },
      {
        name: "Praia de Sul",
        lat: 38.9585,
        lng: -9.4171,
        profileVariant: "big-wave",
        surfForecastSlug: "Praia-do-Sul-1",
      },
    ],
  },
  {
    name: "Hossegor (FR)",
    fakeUserEmail: "smoke-hossegor@remote-surf.local",
    // Best-guess: 48 → tatsaechlich Kralova/SK laut iapi. Windguru-Provider
    // failed silent fuer Hossegor; Surf-Forecast traegt die Region.
    windguruSpotId: "48",
    spots: [
      {
        name: "La Graviere",
        lat: 43.672,
        lng: -1.4373,
        profileVariant: "exposed",
        surfForecastSlug: "La-Graviere",
      },
      {
        name: "Les Bourdaines",
        lat: 43.66,
        lng: -1.44,
        profileVariant: "small",
        surfForecastSlug: "Les-Bourdaines",
      },
      {
        name: "La Nord",
        lat: 43.681,
        lng: -1.436,
        profileVariant: "big-wave",
        surfForecastSlug: "La-Nord",
      },
    ],
  },
  {
    name: "Taghazout (MA)",
    fakeUserEmail: "smoke-taghazout@remote-surf.local",
    // Best-guess: 12 → Dahab/Egypt laut iapi. Marokko-Spots haben fuer Windguru
    // sowieso reduzierte Modell-Coverage; Surf-Forecast traegt die Region.
    windguruSpotId: "12",
    spots: [
      {
        name: "Boilers",
        lat: 30.539,
        lng: -9.711,
        profileVariant: "small",
        surfForecastSlug: "Boilers",
      },
      {
        name: "Anchor Point",
        lat: 30.543,
        lng: -9.717,
        profileVariant: "exposed",
        // Surf-Forecast nutzt fuer Anchor Point den Slug La-Pointedes-Ancres
        // (verifizierte 200er-Response auf /breaks/La-Pointedes-Ancres/...).
        surfForecastSlug: "La-Pointedes-Ancres",
      },
      {
        name: "Killer Point",
        lat: 30.566,
        lng: -9.706,
        profileVariant: "big-wave",
        surfForecastSlug: "Killer-Point",
      },
    ],
  },
  {
    name: "Sylt (DE)",
    fakeUserEmail: "smoke-sylt@remote-surf.local",
    // Best-guess fuer Nord-Deutschland — Windguru-Search ohne Login schwer
    // ohne Map-Klick. Provider failed dann silent, Surf-Forecast traegt.
    windguruSpotId: "510",
    spots: [
      {
        name: "Westerland",
        lat: 54.9079,
        lng: 8.3068,
        profileVariant: "exposed",
        // Slug verifiziert via catch?query=Westerland → 302 → Brandenburg-Westerland
        surfForecastSlug: "Brandenburg-Westerland",
      },
      {
        name: "Rantum",
        lat: 54.8537,
        lng: 8.3252,
        profileVariant: "small",
        // Slug verifiziert via Liste /countries/Germany/breaks → Sansibar-Rantum
        surfForecastSlug: "Sansibar-Rantum",
      },
      {
        name: "Kampen",
        lat: 54.9551,
        lng: 8.3306,
        profileVariant: "big-wave",
        // Slug verifiziert via catch?query=Kampen → 302 → Buhne-Kampen
        surfForecastSlug: "Buhne-Kampen",
      },
    ],
  },
];

// ─── Logging ────────────────────────────────────────────────────────────────

function log(msg: string): void {
  console.log(msg);
}
function logH1(t: string): void {
  console.log("\n" + "=".repeat(70));
  console.log(`  ${t}`);
  console.log("=".repeat(70));
}
function logH2(t: string): void {
  console.log("\n" + "-".repeat(60));
  console.log(`  ${t}`);
  console.log("-".repeat(60));
}

// ─── Fake-User-Helpers ──────────────────────────────────────────────────────

async function getOrCreateFakeUser(email: string): Promise<string> {
  const [existing] = await db
    .select()
    .from(user)
    .where(eq(user.email, email))
    .limit(1);
  if (existing) return existing.id;
  const id = randomUUID();
  await db.insert(user).values({
    id,
    email,
    name: `Smoke Test ${email}`,
  });
  return id;
}

async function wipeFakeUserData(userId: string): Promise<void> {
  const spots = await listSpotsForUser(userId);
  const spotIds = spots.map((s) => s.id);
  if (spotIds.length > 0) {
    await db
      .delete(forecastSnapshot)
      .where(inArray(forecastSnapshot.spotId, spotIds));
    await db.delete(sunTime).where(inArray(sunTime.spotId, spotIds));
  }
  for (const s of spots) {
    await db.delete(spot).where(eq(spot.id, s.id));
  }
}

async function deleteFakeUser(userId: string): Promise<void> {
  await wipeFakeUserData(userId);
  await db.delete(user).where(eq(user.id, userId));
}

// ─── Test-Phasen ────────────────────────────────────────────────────────────

interface SetupResult {
  /** Map<spotId, {spot, variant}>. Variant brauchen wir spaeter fuer den Report. */
  spotsBySpotId: Map<string, { spot: Spot; variant: ProfileVariant }>;
  areaSpotId: string | null;
}

async function setupRegion(
  userId: string,
  region: TestRegion,
): Promise<SetupResult> {
  const spotsBySpotId = new Map<string, { spot: Spot; variant: ProfileVariant }>();
  let areaSpotId: string | null = null;

  for (let i = 0; i < region.spots.length; i++) {
    const cfg = region.spots[i]!;
    const created = await createSpot({
      userId,
      name: cfg.name,
      lat: cfg.lat,
      lng: cfg.lng,
    });
    spotsBySpotId.set(created.id, { spot: created, variant: cfg.profileVariant });

    // Profile pro Spot mit der spot-spezifischen Variante schreiben.
    await createProfileForSpot({ userId, spotId: created.id });
    await updateProfileForSpot({
      userId,
      spotId: created.id,
      data: PROFILE_VARIANTS[cfg.profileVariant],
    });

    const discovery = await discoverAreaForSpot({
      userId,
      spotLat: created.lat,
      spotLng: created.lng,
      spotName: created.name,
    });
    log(
      `  ${cfg.name.padEnd(20)} [${cfg.profileVariant.padEnd(9)}] → ${discovery.status}` +
        (discovery.suggestedSurfForecastSlug
          ? ` (auto-slug "${discovery.suggestedSurfForecastSlug}")`
          : ""),
    );

    if (
      discovery.status === "matched-existing-area" &&
      discovery.areaSpotId !== undefined
    ) {
      await linkSpotToArea({
        userId,
        spotId: created.id,
        areaSpotId: discovery.areaSpotId,
      });
      areaSpotId = discovery.areaSpotId;
    } else if (discovery.status === "needs-manual-input" && i === 0) {
      // Erste Anlage → Area-Spot mit dem konfigurierten Surf-Forecast-Slug
      // (auto-Slug aus catch ist ggf. Mist fuer abgelegene Regions, der
      // konfigurierte aus TEST_REGIONS gewinnt).
      const slug =
        cfg.surfForecastSlug ?? discovery.suggestedSurfForecastSlug;
      const areaResult = await createAreaAndLinkSpot({
        userId,
        spotId: created.id,
        regionName: discovery.suggestedRegionName || region.name,
        windguruSpotId: region.windguruSpotId,
        surfForecastSlug: slug,
      });
      areaSpotId = areaResult.areaSpotId;
      log(`    Area angelegt: ${areaResult.areaSpotId}`);
    } else {
      log(
        `    WARN ${cfg.name} blieb unverlinkt (status=${discovery.status}, i=${i}) — laeuft als Standalone ohne externalIds`,
      );
    }
  }
  return { spotsBySpotId, areaSpotId };
}

interface SyncStats {
  source: string;
  count: number;
}

interface SyncRunResult {
  stats: SyncStats[];
  syncErrors: string[];
}

async function syncRegion(userId: string): Promise<SyncRunResult> {
  const spots = await listSpotsForUser(userId);
  const targets = spots.filter((s) => s.isArea || s.areaSpotId === null);
  const syncErrors: string[] = [];
  for (const t of targets) {
    try {
      const r = await syncForecastForSpot({
        spotId: t.id,
        lat: t.lat,
        lng: t.lng,
        externalIds: t.externalIds ?? null,
        timezone: t.timezone ?? null,
      });
      log(
        `  ${t.name.padEnd(20)} sync: ${r.snapshotCount} snapshots (${r.sources.join(", ") || "(none)"})${r.errors.length ? " errors=" + r.errors.length : ""}`,
      );
      if (r.errors.length > 0) {
        for (const e of r.errors) {
          log(`    ! ${e}`);
          syncErrors.push(`${t.name}: ${e}`);
        }
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      log(`  ${t.name} sync THREW: ${msg}`);
      syncErrors.push(`${t.name} (threw): ${msg}`);
    }
    try {
      await syncSunTimesForSpot({ spotId: t.id, lat: t.lat, lng: t.lng });
    } catch (e: unknown) {
      log(`    sun_times failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // Aggregate snapshots per source
  const spotIds = spots.map((s) => s.id);
  const snaps =
    spotIds.length === 0
      ? []
      : await db
          .select()
          .from(forecastSnapshot)
          .where(inArray(forecastSnapshot.spotId, spotIds));
  const bySource = new Map<string, number>();
  for (const s of snaps) {
    bySource.set(s.source, (bySource.get(s.source) ?? 0) + 1);
  }
  const stats = [...bySource.entries()].map(([source, count]) => ({
    source,
    count,
  }));
  return { stats, syncErrors };
}

interface SessionPreview {
  /** Date.toISOString().slice(0, 10) — group key fuer Tag-Aggregation. */
  dayKey: string;
  startUtc: Date;
  endUtc: Date;
  spotName: string;
  variant: ProfileVariant;
  rawScore: number;
  effectiveScore: number;
  status: "green" | "yellow";
  timeSlot: TimeSlotKey | undefined;
  timeSlotPriority: Exclude<TimeSlotPriority, "off"> | undefined;
}

interface SlotReport {
  spotName: string;
  variant: ProfileVariant;
  totalDays: number;
  greenSlots: number;
  yellowSlots: number;
  redSlots: number;
  topGreen: SessionPreview[];
  /** Top-3 fail-reasons aus per-Hour-Match — Diagnose, warum Slots scheitern. */
  topFailReasons: Array<{ reason: string; count: number }>;
}

interface RegionReport {
  reports: SlotReport[];
  /**
   * Alle green-Sessions ueber alle Spots, sortiert nach effective-score.
   * Wird gruppiert nach Tag fuer die Calendar-Preview.
   */
  allGreenSessions: SessionPreview[];
}

async function runSlotsForRegion(
  userId: string,
  setup: SetupResult,
): Promise<RegionReport> {
  const spots = await listSpotsForUser(userId);
  const reports: SlotReport[] = [];
  const allGreenSessions: SessionPreview[] = [];

  for (const ls of spots.filter((s) => !s.isArea)) {
    const meta = setup.spotsBySpotId.get(ls.id);
    if (!meta) continue;
    const variant = meta.variant;
    const profileRow = await getProfileForSpot(userId, ls.id);
    if (!profileRow) continue;
    const norm = normalizeProfile(profileRow.data as ConditionsProfileJSON);

    const sourceSpotId = ls.areaSpotId ?? ls.id;
    const snaps = await db
      .select()
      .from(forecastSnapshot)
      .where(eq(forecastSnapshot.spotId, sourceSpotId));

    // Per-hour merge (Windguru + Surf-Forecast first-non-null wins).
    const byHour = new Map<number, MatchInput & { validAt: Date }>();
    for (const s of snaps) {
      const validAt =
        s.validAt instanceof Date ? s.validAt : new Date(s.validAt);
      const t = validAt.getTime();
      const incoming: MatchInput & { validAt: Date } = {
        validAt,
        swellHeightM: s.swellHeightM ?? undefined,
        swellPeriodS: s.swellPeriodS ?? undefined,
        swellDirectionDeg: s.swellDirectionDeg ?? undefined,
        windSpeedKts: s.windSpeedKts ?? undefined,
        windDirectionDeg: s.windDirectionDeg ?? undefined,
        tideHeightM: s.tideHeightM ?? undefined,
        swellEnergyKjm2: s.swellEnergyKjm2 ?? undefined,
        coastFacingDeg: ls.coastFacingDeg ?? 270,
      };
      const prev = byHour.get(t);
      if (!prev) {
        byHour.set(t, incoming);
      } else {
        byHour.set(t, {
          validAt: prev.validAt,
          swellHeightM: prev.swellHeightM ?? incoming.swellHeightM,
          swellPeriodS: prev.swellPeriodS ?? incoming.swellPeriodS,
          swellDirectionDeg:
            prev.swellDirectionDeg ?? incoming.swellDirectionDeg,
          windSpeedKts: prev.windSpeedKts ?? incoming.windSpeedKts,
          windDirectionDeg: prev.windDirectionDeg ?? incoming.windDirectionDeg,
          tideHeightM: prev.tideHeightM ?? incoming.tideHeightM,
          swellEnergyKjm2: prev.swellEnergyKjm2 ?? incoming.swellEnergyKjm2,
          coastFacingDeg: prev.coastFacingDeg ?? incoming.coastFacingDeg,
        });
      }
    }

    // Sun-Times als Map<YYYY-MM-DD, SunTimeWindow>
    const sunRows = await db
      .select()
      .from(sunTime)
      .where(eq(sunTime.spotId, sourceSpotId));
    const sunMap = new Map<string, SunTimeWindow>();
    for (const sr of sunRows) {
      const date = sr.date instanceof Date ? sr.date : new Date(sr.date);
      const dayKey = date.toISOString().slice(0, 10);
      const sunrise =
        sr.sunriseUtc instanceof Date
          ? sr.sunriseUtc
          : new Date(sr.sunriseUtc);
      const sunset =
        sr.sunsetUtc instanceof Date ? sr.sunsetUtc : new Date(sr.sunsetUtc);
      sunMap.set(dayKey, { sunriseUtc: sunrise, sunsetUtc: sunset });
    }

    // Diagnose: per-hour match-counts + Top-Fail-Reasons.
    const hourPoints = [...byHour.values()];
    let hourGreen = 0;
    let hourYellow = 0;
    let hourRed = 0;
    const failReasons: Record<string, number> = {};
    for (const hp of hourPoints) {
      const r = matchPointAgainstProfile(hp, norm);
      if (r.status === "green") hourGreen++;
      else if (r.status === "yellow") hourYellow++;
      else hourRed++;
      for (const f of r.reasoning.failed) {
        failReasons[f] = (failReasons[f] ?? 0) + 1;
      }
    }
    const topFailReasons = Object.entries(failReasons)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([reason, count]) => ({ reason, count }));

    log(
      `    [hour-match] ${ls.name.padEnd(20)} green=${hourGreen.toString().padStart(3)} yellow=${hourYellow.toString().padStart(3)} red=${hourRed.toString().padStart(3)}`,
    );

    // Slot-Builder mit der neuen Prioritized-Form (Default beim ersten User).
    const slots = buildSlotsFromForecast({
      forecastByHour: hourPoints,
      profile: norm,
      prioritizedTimeWindows: DEFAULT_PRIORITIZED_TIME_WINDOWS,
      sunTimes: sunMap,
      timezone: ls.timezone ?? "UTC",
      coastFacingDeg: ls.coastFacingDeg ?? 270,
    });

    const green = slots.filter((s) => s.matchResult.status === "green");
    const yellow = slots.filter((s) => s.matchResult.status === "yellow");
    const red = slots.filter((s) => s.matchResult.status === "red");

    // Tage-Coverage = Anzahl distinct UTC-Days der Slot-Liste.
    const distinctDays = new Set(
      slots.map((s) => s.start.toISOString().slice(0, 10)),
    );

    // SessionPreviews fuer alle green-Slots dieses Spots berechnen.
    // Spot-Priority = "favorite" (Default beim createSpot), Time-Slot-Priority
    // kommt aus dem Slot-Output direkt. Effective-Score-Formel identisch zur
    // Sync-Action (siehe `effectiveScore` in src/lib/sync/actions.ts).
    const SPOT_PRIORITY_MULT = 1.25; // favorite — Default beim createSpot
    const previewsForSpot: SessionPreview[] = green.map((s) => {
      const slotMult = s.timeSlotPriority
        ? TIME_SLOT_PRIORITY_MULTIPLIER[s.timeSlotPriority]
        : 1;
      const effectiveScore = Math.round(
        s.matchResult.score * SPOT_PRIORITY_MULT * slotMult,
      );
      return {
        dayKey: s.start.toISOString().slice(0, 10),
        startUtc: s.start,
        endUtc: s.end,
        spotName: ls.name,
        variant,
        rawScore: s.matchResult.score,
        effectiveScore,
        status: "green" as const,
        timeSlot: s.timeSlot,
        timeSlotPriority: s.timeSlotPriority,
      };
    });

    const topGreen = [...previewsForSpot]
      .sort((a, b) => b.effectiveScore - a.effectiveScore)
      .slice(0, 5);

    reports.push({
      spotName: ls.name,
      variant,
      totalDays: distinctDays.size,
      greenSlots: green.length,
      yellowSlots: yellow.length,
      redSlots: red.length,
      topGreen,
      topFailReasons,
    });

    allGreenSessions.push(...previewsForSpot);
  }

  return { reports, allGreenSessions };
}

function printRegionReport(
  region: TestRegion,
  setup: SetupResult,
  syncResult: SyncRunResult,
  regionReport: RegionReport,
): void {
  // Spot-Setup-Zusammenfassung.
  const spotCount = setup.spotsBySpotId.size;
  log(`\nSetup: ${spotCount} Spots, Area: ${setup.areaSpotId ?? "(keine)"}`);

  // Snapshot-Counts pro Quelle.
  log(`\nSnapshot-Counts:`);
  if (syncResult.stats.length === 0) {
    log(`  (keine Snapshots)`);
  } else {
    for (const s of syncResult.stats) {
      log(`  ${s.source.padEnd(20)} ${s.count.toString().padStart(4)} snapshots`);
    }
  }

  // Pro-Spot Slot-Statistik.
  log(`\nMatch + Slots:`);
  for (const r of regionReport.reports) {
    log(
      `  ${r.spotName.padEnd(20)} [${r.variant.padEnd(9)}] ${r.totalDays.toString().padStart(2)} days, ${r.greenSlots.toString().padStart(2)} green, ${r.yellowSlots.toString().padStart(2)} yellow, ${r.redSlots.toString().padStart(2)} red`,
    );
  }

  // Calendar-Preview: Top-Sessions gruppiert nach Tag.
  printCalendarPreview(regionReport.allGreenSessions);

  // Sync-Errors-Zusammenfassung.
  if (syncResult.syncErrors.length > 0) {
    log(`\nSync-Errors: ${syncResult.syncErrors.length}`);
    for (const e of syncResult.syncErrors.slice(0, 5)) {
      log(`  ! ${e}`);
    }
    if (syncResult.syncErrors.length > 5) {
      log(`  ... +${syncResult.syncErrors.length - 5} weitere`);
    }
  }

  // Region-Fail-Reasons-Aggregation (Top-3 ueber alle Spots).
  const aggReasons: Record<string, number> = {};
  for (const r of regionReport.reports) {
    for (const fr of r.topFailReasons) {
      aggReasons[fr.reason] = (aggReasons[fr.reason] ?? 0) + fr.count;
    }
  }
  const topAggReasons = Object.entries(aggReasons)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  if (topAggReasons.length > 0) {
    log(`\nTop-3 Fail-Reasons (alle Spots):`);
    for (const [reason, count] of topAggReasons) {
      log(`  ${count.toString().padStart(4)}× ${reason}`);
    }
  }
}

function printCalendarPreview(allGreenSessions: SessionPreview[]): void {
  if (allGreenSessions.length === 0) {
    log(`\nCalendar-Preview: keine green-Sessions verfuegbar`);
    return;
  }
  // Gruppiere nach Tag, sortiere innerhalb des Tages nach effective-score.
  const byDay = new Map<string, SessionPreview[]>();
  for (const s of allGreenSessions) {
    const arr = byDay.get(s.dayKey) ?? [];
    arr.push(s);
    byDay.set(s.dayKey, arr);
  }
  const sortedDays = [...byDay.keys()].sort();

  log(`\nCalendar-Preview (Top-Sessions pro Tag, sortiert nach effective-score):`);
  // Begrenze auf die ersten 7 Tage mit green-Slots, damit der Output handlich
  // bleibt. Pro Tag maximal die 3 hoechsten effective-scores.
  for (const day of sortedDays.slice(0, 7)) {
    const sessions = byDay.get(day) ?? [];
    sessions.sort((a, b) => b.effectiveScore - a.effectiveScore);
    log(`  ${day}:`);
    for (const s of sessions.slice(0, 3)) {
      const startH = s.startUtc.toISOString().slice(11, 16);
      const endH = s.endUtc.toISOString().slice(11, 16);
      const slotLabel = s.timeSlot ?? "?";
      const slotPrio = s.timeSlotPriority ?? "fav";
      log(
        `    ${startH}-${endH} UTC  ${s.spotName.padEnd(18)} ${s.variant.padEnd(9)} eff=${s.effectiveScore.toString().padStart(3)} (raw ${s.rawScore.toString().padStart(3)} × fav 1.25 × ${slotLabel}/${slotPrio})`,
      );
    }
  }
  if (sortedDays.length > 7) {
    log(`  ... +${sortedDays.length - 7} weitere Tage mit green-Sessions`);
  }
}

// ─── Cross-Region-Isolation-Check ──────────────────────────────────────────

interface IsolationCheckResult {
  ok: boolean;
  message: string;
}

/**
 * Pruefe dass beim aktuell aktiven Fake-User KEIN Spot eines anderen
 * Smoke-Test-Users sichtbar wird. Mit anderen Worten: `listSpotsForUser`
 * darf nie cross-user leaken — selbst wenn parallele Region-Laeufe noch
 * Daten in der DB stehen haben.
 *
 * Greift in dem Moment, in dem ein Region-Lauf laeuft (vor Cleanup). Wenn
 * der vorherige Region-Lauf schon korrekt aufgeraeumt hat, gibt es zwar
 * keine fremden Spots — aber wir testen trotzdem die Query-Isolation
 * indirekt: jeder Fake-User darf NUR seine eigenen Spots sehen.
 */
async function verifyCrossUserIsolation(
  activeUserId: string,
  activeRegionName: string,
): Promise<IsolationCheckResult> {
  // Hole alle Spots, die NICHT diesem User gehoeren — egal von welchem User.
  const otherUsersSpots = await db
    .select({ id: spot.id, userId: spot.userId, name: spot.name })
    .from(spot)
    .where(ne(spot.userId, activeUserId));

  // Spots des aktiven Users (sollte alle Region-Spots enthalten).
  const ownSpots = await listSpotsForUser(activeUserId);

  // Verifiziere: kein Spot von ownSpots gehoert einem anderen User (Sanity).
  for (const s of ownSpots) {
    if (s.userId !== activeUserId) {
      return {
        ok: false,
        message: `[${activeRegionName}] Spot ${s.id} ('${s.name}') hat userId=${s.userId} statt erwartetem ${activeUserId}`,
      };
    }
  }

  // Verifiziere: kein Spot von "anderen Users" taucht in ownSpots auf.
  const ownIds = new Set(ownSpots.map((s) => s.id));
  for (const o of otherUsersSpots) {
    if (ownIds.has(o.id)) {
      return {
        ok: false,
        message: `[${activeRegionName}] Cross-User-Leak: Spot ${o.id} von User ${o.userId} taucht in listSpotsForUser(${activeUserId}) auf`,
      };
    }
  }

  return {
    ok: true,
    message: `[${activeRegionName}] Isolation OK — ${ownSpots.length} eigene Spots, ${otherUsersSpots.length} fremde Spots korrekt getrennt`,
  };
}

// ─── Main ───────────────────────────────────────────────────────────────────

interface RegionRunOutcome {
  region: string;
  ok: boolean;
  message?: string;
  isolation?: IsolationCheckResult;
}

async function runRegion(region: TestRegion): Promise<RegionRunOutcome> {
  logH1(`REGION: ${region.name}`);
  const userId = await getOrCreateFakeUser(region.fakeUserEmail);
  log(`Fake-User: ${region.fakeUserEmail} (${userId})`);
  await wipeFakeUserData(userId);
  log(`Wiped previous test data.`);

  let setup: SetupResult;
  try {
    logH2("Setup");
    setup = await setupRegion(userId, region);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    log(`\n✗ SETUP FAILED: ${msg}`);
    await deleteFakeUser(userId);
    return { region: region.name, ok: false, message: `setup: ${msg}` };
  }

  let syncResult: SyncRunResult;
  try {
    logH2("Sync");
    syncResult = await syncRegion(userId);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    log(`\n✗ SYNC FAILED: ${msg}`);
    await deleteFakeUser(userId);
    return { region: region.name, ok: false, message: `sync: ${msg}` };
  }

  let regionReport: RegionReport;
  try {
    logH2("Match + Slots");
    regionReport = await runSlotsForRegion(userId, setup);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    log(`\n✗ MATCH FAILED: ${msg}`);
    await deleteFakeUser(userId);
    return { region: region.name, ok: false, message: `match: ${msg}` };
  }

  printRegionReport(region, setup, syncResult, regionReport);

  // Cross-User-Isolation-Check VOR dem Cleanup (sonst gibt es ja keine
  // anderen Users mehr).
  const isolation = await verifyCrossUserIsolation(userId, region.name);
  log(`\n[isolation] ${isolation.ok ? "OK" : "FAIL"}: ${isolation.message}`);

  // Cleanup: User + Daten loeschen.
  await deleteFakeUser(userId);
  log(`\nCleanup: fake-user geloescht.`);

  return { region: region.name, ok: true, isolation };
}

async function main(): Promise<void> {
  log("remote-surf multi-region smoke test");
  log(`Started: ${new Date().toISOString()}`);

  const outcomes: RegionRunOutcome[] = [];
  for (const region of TEST_REGIONS) {
    try {
      const outcome = await runRegion(region);
      outcomes.push(outcome);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      log(`\n✗ REGION CRASHED: ${msg}`);
      outcomes.push({ region: region.name, ok: false, message: msg });
    }
  }

  logH1("ZUSAMMENFASSUNG");
  const passed = outcomes.filter((o) => o.ok);
  const failed = outcomes.filter((o) => !o.ok);
  log(`${passed.length}/${outcomes.length} Regionen erfolgreich.`);
  if (failed.length > 0) {
    log(`Fehlgeschlagen:`);
    for (const f of failed) {
      log(`  - ${f.region}: ${f.message ?? "unknown"}`);
    }
  }
  const isolationFails = outcomes.filter(
    (o) => o.isolation && !o.isolation.ok,
  );
  if (isolationFails.length > 0) {
    log(`\nIsolation-Verstoesse: ${isolationFails.length}`);
    for (const f of isolationFails) {
      log(`  - ${f.region}: ${f.isolation?.message ?? "unknown"}`);
    }
  } else {
    log(`Cross-User-Isolation: alle Regionen sauber getrennt.`);
  }

  log(`\nDone: ${new Date().toISOString()}`);
}

main()
  .then(() => process.exit(0))
  .catch((e: unknown) => {
    console.error("\nFATAL:", e);
    process.exit(1);
  });
