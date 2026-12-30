/** Maps any angle to 0 (inclusive) to 360 (exclusive). */
export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Smallest angle between two directions, 0 to 180. */
export function angleDistance(a: number, b: number): number {
  const diff = Math.abs(normalizeDeg(a) - normalizeDeg(b));
  return Math.min(diff, 360 - diff);
}

/**
 * Width of a direction range, clockwise from `minDeg`. A range with
 * `min > max` runs across north, 0 to 360 is the full circle.
 */
export function rangeWidth({ minDeg, maxDeg }: DirectionRange): number {
  return maxDeg >= minDeg ? maxDeg - minDeg : maxDeg - minDeg + 360;
}

export interface DirectionRange {
  minDeg: number;
  maxDeg: number;
}

/** 0 inside the range, otherwise the angle to its closer edge. */
export function distanceToRange(deg: number, range: DirectionRange): number {
  if (normalizeDeg(deg - range.minDeg) <= rangeWidth(range)) return 0;
  return Math.min(
    angleDistance(deg, range.minDeg),
    angleDistance(deg, range.maxDeg),
  );
}

export function rangeMidpoint(range: DirectionRange): number {
  return normalizeDeg(range.minDeg + rangeWidth(range) / 2);
}

/** Average direction. A plain mean of 350 and 10 would point south. */
export function meanDirection(directions: readonly number[]): number | undefined {
  if (directions.length === 0) return undefined;
  let x = 0;
  let y = 0;
  for (const deg of directions) {
    x += Math.cos((deg * Math.PI) / 180);
    y += Math.sin((deg * Math.PI) / 180);
  }
  return normalizeDeg((Math.atan2(y, x) * 180) / Math.PI);
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

export function compassLabel(deg: number): string {
  return COMPASS[Math.round(normalizeDeg(deg) / 45) % 8] ?? "N";
}
