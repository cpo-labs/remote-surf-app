import type { TideRange } from "./types";

/** Fewer values than this say more about the hour than about the spot. */
const MIN_SAMPLES = 8;

/** Percentiles of the known tide heights, or undefined with too little data. */
export function tideRangeOf(
  heights: ReadonlyArray<number | null | undefined>,
): TideRange | undefined {
  const sorted = heights
    .filter((h): h is number => typeof h === "number" && Number.isFinite(h))
    .sort((a, b) => a - b);
  if (sorted.length < MIN_SAMPLES) return undefined;
  const percentile = (p: number): number => {
    const position = (sorted.length - 1) * p;
    const lower = sorted[Math.floor(position)] ?? 0;
    const upper = sorted[Math.ceil(position)] ?? lower;
    return lower + (upper - lower) * (position % 1);
  };
  return {
    p10: percentile(0.1),
    p30: percentile(0.3),
    p50: percentile(0.5),
    p70: percentile(0.7),
    p90: percentile(0.9),
  };
}
