/**
 * Five tide phases a surfer can pick from. The match engine maps them to
 * heights, using the percentiles measured at the spot when tide data exists.
 */
export type TideSubState =
  | "low-low"
  | "low-mid"
  | "mid"
  | "mid-high"
  | "high-high";

export const ALL_TIDE_SUB_STATES: readonly TideSubState[] = [
  "low-low",
  "low-mid",
  "mid",
  "mid-high",
  "high-high",
];

/**
 * Wind direction relative to the beach. Left and right are separate because
 * many spots, point breaks above all, cope with one side but not the other.
 */
export type WindSector =
  | "offshore"
  | "sideshoreLeft"
  | "sideshoreRight"
  | "onshore";

export type WindUnit = "kts" | "kmh" | "m/s" | "bft";

/** The conditions someone wants to surf at one spot. Stored as JSON. */
export type ConditionsProfileJSON = {
  swellHeight: { min: number; max: number; unit: "m" | "ft" };
  /** Direction the swell comes from. `min > max` wraps around north. */
  swellDirection: { minDeg: number; maxDeg: number };
  swellPeriod: { min: number; max: number };
  /** Rough punch of the wave on the scale surfers know, see forecast/energy.ts. */
  swellEnergy: { min: number; max: number; unit: "kJ/m²" };
  wind: { unit: WindUnit; maxBySector: Record<WindSector, number> };
  tide: { preferredSubStates: TideSubState[] };
  /** Overridden by the user-wide setting during a sync. */
  sessionDurationMinutes: number;
};
