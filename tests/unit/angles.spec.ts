import { describe, expect, it } from "vitest";

import {
  angleDistance,
  compassLabel,
  distanceToRange,
  meanDirection,
  rangeMidpoint,
} from "@/lib/match/angles";

describe("angles", () => {
  it("measures across north", () => {
    expect(angleDistance(350, 10)).toBe(20);
    expect(angleDistance(0, 180)).toBe(180);
  });

  it("finds the distance to a range", () => {
    expect(distanceToRange(5, { minDeg: 350, maxDeg: 10 })).toBe(0);
    expect(distanceToRange(30, { minDeg: 350, maxDeg: 10 })).toBe(20);
    expect(distanceToRange(123, { minDeg: 0, maxDeg: 360 })).toBe(0);
  });

  it("finds the middle of a range", () => {
    expect(rangeMidpoint({ minDeg: 200, maxDeg: 360 })).toBe(280);
    expect(rangeMidpoint({ minDeg: 350, maxDeg: 50 })).toBe(20);
  });

  it("averages around north", () => {
    expect(angleDistance(meanDirection([350, 10]) ?? 180, 0)).toBeCloseTo(0);
    expect(meanDirection([])).toBeUndefined();
  });

  it("names directions", () => {
    expect([0, 44, 225, 359].map(compassLabel)).toEqual(["N", "NE", "SW", "N"]);
  });
});
