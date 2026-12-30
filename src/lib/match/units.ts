import type { WindUnit } from "@/lib/profiles/types";

const FEET_TO_M = 0.3048;
const KMH_TO_KTS = 0.539957;
const MS_TO_KTS = 1.943844;

/** Upper end of each Beaufort step in knots. "Up to Bft 4" allows 16 kts. */
const BEAUFORT_MAX_KTS: readonly number[] = [
  0, 3, 6, 10, 16, 21, 27, 33, 40, 47, 55, 63, 64,
];

export function toMeters(value: number, unit: "m" | "ft"): number {
  return unit === "ft" ? value * FEET_TO_M : value;
}

export function convertWindSpeed(
  value: number,
  from: WindUnit,
  to: WindUnit,
): number {
  if (from === to) return value;
  return fromKnots(toKnots(value, from), to);
}

function toKnots(value: number, unit: WindUnit): number {
  switch (unit) {
    case "kmh":
      return value * KMH_TO_KTS;
    case "m/s":
      return value * MS_TO_KTS;
    case "bft":
      return BEAUFORT_MAX_KTS[Math.min(12, Math.max(0, Math.round(value)))] ?? value;
    default:
      // Also catches unknown units in stored data. Reading them as knots keeps
      // the limit working, NaN would switch it off.
      return value;
  }
}

function fromKnots(kts: number, unit: WindUnit): number {
  switch (unit) {
    case "kmh":
      return kts / KMH_TO_KTS;
    case "m/s":
      return kts / MS_TO_KTS;
    case "bft": {
      const step = BEAUFORT_MAX_KTS.findIndex((max) => kts <= max);
      return step === -1 ? 12 : step;
    }
    default:
      return kts;
  }
}
