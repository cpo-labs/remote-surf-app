import {
  ALL_TIDE_SUB_STATES,
  type ConditionsProfileJSON,
  type TideSubState,
  type TimeWindowConfig,
  type TimeWindowKey,
  type WindMaxBySector,
} from "@/lib/db/schema";

// Deliberately permissive defaults so a fresh spot returns *some* matches
// out-of-the-box. User narrows things down via the sliders.
//
// This module is import-safe from client components — no DB / Node.js
// dependencies. The repository re-exports it for server-side callers.
export const DEFAULT_PROFILE: ConditionsProfileJSON = {
  // Calibrated against typical commercial surf forecast scales
  // (AROME 1.3km Wind). Bathymetrie-Korrektur liefert in der Regel
  // niedrigere Hoehen als rohe NWP-Modelle wie Open-Meteo Marine — der Range
  // ist deshalb weiter aufgespannt (0.8-3.0m statt 0.5-1.8m).
  swellHeight: { min: 0.8, max: 3.0, unit: "m" },
  swellDirection: { minDeg: 200, maxDeg: 360 },
  swellPeriod: { min: 9, max: 18 },
  // Energy = 25 * H² * T faellt mit Bathymetrie-korrigierten Hoehen oft
  // niedriger aus. Default-Max 2000 laesst auch groessere/langperiodische
  // Sessions durch; Min=0 hard-fails keine kleinen, sauberen Tage.
  swellEnergy: { min: 0, max: 2000, unit: "kJ/m²" },
  wind: {
    unit: "kts",
    // Sector-specific defaults nach Surfer-Standard: offshore haelt die
    // hoechste Toleranz (glaettet Welle), onshore die niedrigste (zerschiesst
    // sie). Sideshore symmetrisch bei 15kts. Legacy `maxSpeed` bleibt fuer
    // den alten Engine-Pfad.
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
    // West-Europa-Default: mittlere bis hohe Tide ist fuer die meisten
    // Beachbreaks am besten. Spots mit Riff/Sandbank vor der Kueste werden
    // sich auf low-mid einschwingen — User reduziert im Wizard nach echten
    // Sessions.
    preferredSubStates: ["mid", "mid-high", "high-high"],
    // Legacy fallback fuer aelteren Engine-Pfad (3-Stufen).
    preferredStates: ["mid", "high"],
    // Tide heights below 0 m almost never appear at our reference stations,
    // so 0 is the conservative lower bound for a fresh profile.
    preferredHeightRange: { min: 0, max: 3.0, unit: "m" },
  },
  timeWindows: [
    { window: "morning", startHour: 6, endHour: 11 },
    { window: "lunch", startHour: 11, endHour: 14 },
    { window: "afternoon", startHour: 14, endHour: 18 },
    { window: "evening", startHour: 18, endHour: 22 },
  ],
  sessionDurationMinutes: 120,
};

// ─── Backwards-compat normalization ─────────────────────────────────────────
//
// Older DB rows can have:
//   - `timeWindows: Array<string>` instead of `Array<TimeWindowConfig>`
//   - no `swellEnergy` field
//   - no `tide.preferredHeightRange`
// This shim brings any legacy blob into the current shape so the rest of the
// codebase can treat profile data as fully populated.

const LEGACY_WINDOW_HOURS: Record<TimeWindowKey, { startHour: number; endHour: number }> = {
  morning: { startHour: 6, endHour: 11 },
  lunch: { startHour: 11, endHour: 14 },
  afternoon: { startHour: 14, endHour: 18 },
  evening: { startHour: 18, endHour: 22 },
};

function isTimeWindowKey(value: unknown): value is TimeWindowKey {
  return (
    value === "morning" ||
    value === "lunch" ||
    value === "afternoon" ||
    value === "evening"
  );
}

function normalizeTimeWindows(input: unknown): TimeWindowConfig[] {
  if (!Array.isArray(input)) return DEFAULT_PROFILE.timeWindows;
  const result: TimeWindowConfig[] = [];
  for (const item of input) {
    if (typeof item === "string" && isTimeWindowKey(item)) {
      result.push({ window: item, ...LEGACY_WINDOW_HOURS[item] });
      continue;
    }
    if (
      item &&
      typeof item === "object" &&
      "window" in item &&
      isTimeWindowKey((item as { window: unknown }).window)
    ) {
      const obj = item as {
        window: TimeWindowKey;
        startHour?: unknown;
        endHour?: unknown;
      };
      const fallback = LEGACY_WINDOW_HOURS[obj.window];
      const startHour =
        typeof obj.startHour === "number" ? obj.startHour : fallback.startHour;
      const endHour =
        typeof obj.endHour === "number" ? obj.endHour : fallback.endHour;
      result.push({ window: obj.window, startHour, endHour });
    }
  }
  return result.length > 0 ? result : DEFAULT_PROFILE.timeWindows;
}

// ─── Wind sector backfill ──────────────────────────────────────────────────
//
// Translation rule when migrating an old `wind.maxSpeed: 15` to the new
// sector model:
//   offshore       = max(maxSpeed, 20)       — at least 20 in declared unit
//   sideshoreLeft  = max(maxSpeed * 0.7, 10)
//   sideshoreRight = max(maxSpeed * 0.7, 10)
//   onshore        = max(maxSpeed * 0.5, 6)
//
// Numbers are in the *unit declared on the wind profile* — we don't try to
// convert here, the engine handles unit-conversion downstream.

function backfillWindSectors(
  maxSpeed: number | undefined,
): WindMaxBySector {
  if (typeof maxSpeed !== "number" || !Number.isFinite(maxSpeed)) {
    // No legacy value to derive from — use canonical defaults (in kts).
    return DEFAULT_PROFILE.wind.maxBySector ?? {
      offshore: 25,
      sideshoreLeft: 12,
      sideshoreRight: 12,
      onshore: 8,
    };
  }
  const side = Math.max(maxSpeed * 0.7, 10);
  return {
    offshore: Math.max(maxSpeed, 20),
    sideshoreLeft: side,
    sideshoreRight: side,
    onshore: Math.max(maxSpeed * 0.5, 6),
  };
}

/**
 * Old shape pre-2026-05 hatte nur `sideshore: number` (kein left/right
 * Split). Spiegeln auf sideshoreLeft = sideshoreRight, damit ein Migration-
 * Pass den User nicht zur Wahl zwingt. Sobald der User den Wizard das
 * naechste Mal durchgeht, kann er die Werte unabhaengig setzen.
 */
function liftLegacySideshore(input: Record<string, unknown>): WindMaxBySector | null {
  const offshore = input.offshore;
  const onshore = input.onshore;
  const legacySide = input.sideshore;
  if (
    typeof offshore !== "number" ||
    typeof onshore !== "number" ||
    typeof legacySide !== "number"
  ) {
    return null;
  }
  return {
    offshore,
    sideshoreLeft: legacySide,
    sideshoreRight: legacySide,
    onshore,
  };
}

function isTideSubState(value: unknown): value is TideSubState {
  return (
    value === "low-low" ||
    value === "low-mid" ||
    value === "mid" ||
    value === "mid-high" ||
    value === "high-high"
  );
}

/** Legacy 3-state → 5-state lift. Conservative: only the named state is
 *  promoted (we don't expand "low" into "low-low"+"low-mid" — the user
 *  picked a narrow window for a reason). */
function liftLegacyTideStates(
  preferredStates: Array<"low" | "mid" | "high"> | undefined,
): TideSubState[] {
  if (!preferredStates || preferredStates.length === 0) {
    return [...ALL_TIDE_SUB_STATES];
  }
  const lifted: TideSubState[] = [];
  for (const s of preferredStates) {
    if (s === "low" && !lifted.includes("low-low")) lifted.push("low-low");
    if (s === "low" && !lifted.includes("low-mid")) lifted.push("low-mid");
    if (s === "mid" && !lifted.includes("mid")) lifted.push("mid");
    if (s === "high" && !lifted.includes("mid-high")) lifted.push("mid-high");
    if (s === "high" && !lifted.includes("high-high")) lifted.push("high-high");
  }
  // Defensive: empty result fallback — never strand a user with zero options.
  return lifted.length > 0 ? lifted : [...ALL_TIDE_SUB_STATES];
}

function normalizeWindProfile(
  input: ConditionsProfileJSON["wind"] | undefined,
): ConditionsProfileJSON["wind"] {
  if (!input) return DEFAULT_PROFILE.wind;
  // Two legacy shapes muessen wir tragen:
  //   a) `maxBySector` fehlt komplett → backfill aus `maxSpeed`.
  //   b) `maxBySector` hat alte 3-Sektor-Form `{offshore, sideshore, onshore}` →
  //      auf sideshoreLeft = sideshoreRight = sideshore liften.
  //   c) `maxBySector` hat schon die neue 4-Sektor-Form → unveraendert
  //      uebernehmen.
  // Wir lesen ueber `Record<string, unknown>` weil das TS-Type bereits die
  // neue Form vorgibt und alte JSON-Blobs nur strukturell passen.
  const rawMax = input.maxBySector as unknown;
  if (rawMax && typeof rawMax === "object") {
    const obj = rawMax as Record<string, unknown>;
    // Neue Form?
    if (
      typeof obj.offshore === "number" &&
      typeof obj.onshore === "number" &&
      typeof obj.sideshoreLeft === "number" &&
      typeof obj.sideshoreRight === "number"
    ) {
      return {
        unit: input.unit,
        maxBySector: {
          offshore: obj.offshore,
          sideshoreLeft: obj.sideshoreLeft,
          sideshoreRight: obj.sideshoreRight,
          onshore: obj.onshore,
        },
        maxSpeed: input.maxSpeed,
        allowedDirections: input.allowedDirections,
      };
    }
    // Alte 3-Sektor-Form?
    const lifted = liftLegacySideshore(obj);
    if (lifted) {
      return {
        unit: input.unit,
        maxBySector: lifted,
        maxSpeed: input.maxSpeed,
        allowedDirections: input.allowedDirections,
      };
    }
  }
  // Legacy profile ganz ohne maxBySector — backfill aus maxSpeed.
  return {
    unit: input.unit,
    maxBySector: backfillWindSectors(input.maxSpeed),
    maxSpeed: input.maxSpeed,
    allowedDirections: input.allowedDirections,
  };
}

function normalizeTideProfile(
  input: Partial<ConditionsProfileJSON["tide"]> | undefined,
): ConditionsProfileJSON["tide"] {
  const preferredStates =
    input?.preferredStates ?? DEFAULT_PROFILE.tide.preferredStates;
  // 1. If preferredSubStates is already there, validate + keep.
  const rawSub = input?.preferredSubStates;
  const validatedSub = Array.isArray(rawSub)
    ? rawSub.filter(isTideSubState)
    : null;
  const preferredSubStates =
    validatedSub && validatedSub.length > 0
      ? validatedSub
      : liftLegacyTideStates(preferredStates);
  return {
    preferredSubStates,
    preferredStates,
    preferredHeightRange:
      input?.preferredHeightRange ?? DEFAULT_PROFILE.tide.preferredHeightRange,
  };
}

/**
 * Normalize a possibly-legacy profile blob into the current shape. Pure,
 * client-safe, no I/O. Use this whenever a profile is read from the DB or
 * received from an untrusted (non-validated) source.
 *
 * Migration rules:
 *  - `wind.maxSpeed` (legacy single number) → `wind.maxBySector`
 *    (4-sector offshore/sideshoreLeft/sideshoreRight/onshore).
 *  - `wind.maxBySector` with old 3-sector `{offshore, sideshore, onshore}`
 *    → liften auf sideshoreLeft = sideshoreRight = sideshore.
 *  - Legacy fields (`maxSpeed`, `allowedDirections`) bleiben erhalten so
 *    dass aelterer Code, der noch nicht migriert ist, weiter arbeitet.
 *  - `tide.preferredStates: ["mid"]` → `tide.preferredSubStates: ["mid"]`.
 *    `["low"]` → `["low-low", "low-mid"]`. `["high"]` → `["mid-high",
 *    "high-high"]`. Empty / missing → all 5 sub-states.
 */
export function normalizeProfile(input: unknown): ConditionsProfileJSON {
  const base = (input ?? {}) as Partial<ConditionsProfileJSON> & {
    tide?: Partial<ConditionsProfileJSON["tide"]>;
  };
  return {
    swellHeight: base.swellHeight ?? DEFAULT_PROFILE.swellHeight,
    swellDirection: base.swellDirection ?? DEFAULT_PROFILE.swellDirection,
    swellPeriod: base.swellPeriod ?? DEFAULT_PROFILE.swellPeriod,
    swellEnergy: base.swellEnergy ?? DEFAULT_PROFILE.swellEnergy,
    wind: normalizeWindProfile(base.wind),
    tide: normalizeTideProfile(base.tide),
    timeWindows: normalizeTimeWindows(base.timeWindows),
    sessionDurationMinutes:
      typeof base.sessionDurationMinutes === "number"
        ? base.sessionDurationMinutes
        : DEFAULT_PROFILE.sessionDurationMinutes,
  };
}
