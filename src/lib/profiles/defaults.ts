import { conditionsSchema } from "./schema";
import type { ConditionsProfileJSON } from "./types";

/**
 * Wide on purpose: a new spot should show a few sessions right away, and the
 * owner narrows the ranges down from there.
 */
export const DEFAULT_PROFILE: ConditionsProfileJSON = {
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
  },
  tide: { preferredSubStates: ["mid", "mid-high", "high-high"] },
  sessionDurationMinutes: 120,
};

/**
 * Brings a stored profile into the current shape. Sections that are missing
 * or invalid fall back to their default, valid ones are kept.
 */
export function normalizeProfile(input: unknown): ConditionsProfileJSON {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<
    string,
    unknown
  >;
  const { shape } = conditionsSchema;
  const section = <K extends keyof ConditionsProfileJSON>(
    key: K,
  ): ConditionsProfileJSON[K] => {
    const parsed = shape[key].safeParse(raw[key]);
    return parsed.success
      ? (parsed.data as ConditionsProfileJSON[K])
      : DEFAULT_PROFILE[key];
  };
  return {
    swellHeight: section("swellHeight"),
    swellDirection: section("swellDirection"),
    swellPeriod: section("swellPeriod"),
    swellEnergy: section("swellEnergy"),
    wind: section("wind"),
    tide: section("tide"),
    sessionDurationMinutes: section("sessionDurationMinutes"),
  };
}
