import { describe, expect, it } from "vitest";

import type { ForecastSnapshot } from "@/lib/db/schema";
import { generateDemoForecast } from "@/lib/demo/forecast";
import { mergeSnapshotsByHour } from "@/lib/forecast/merge";
import { sunTimesByDay } from "@/lib/forecast/sun-times";
import { tideRangeOf } from "@/lib/match/tide-range";

const HOUR = new Date("2026-05-20T06:00:00Z");

function snapshot(values: Partial<ForecastSnapshot>): ForecastSnapshot {
  return {
    id: "id",
    spotId: "spot",
    source: "weak",
    validAt: HOUR,
    swellHeightM: null,
    swellPeriodS: null,
    swellDirectionDeg: null,
    swellEnergyKjm2: null,
    windSpeedKts: null,
    windDirectionDeg: null,
    tideHeightM: null,
    tideState: null,
    fetchedAt: HOUR,
    ...values,
  };
}

describe("mergeSnapshotsByHour", () => {
  const providers = [
    { id: "weak", rank: { swell: 1, wind: 1 } },
    { id: "strong", rank: { swell: 2 } },
  ];

  it("prefers the higher rank per group and fills gaps", () => {
    const rows = [
      snapshot({ source: "strong", swellHeightM: 2 }),
      snapshot({ source: "weak", swellHeightM: 1, swellPeriodS: 9, windSpeedKts: 5 }),
      snapshot({ source: "strong", windSpeedKts: 20 }),
    ];
    const expected = [
      { validAt: HOUR, swellHeightM: 2, swellPeriodS: 9, windSpeedKts: 5 },
    ];
    expect(mergeSnapshotsByHour(rows, providers)).toEqual(expected);
    expect(mergeSnapshotsByHour(rows.reverse(), providers)).toEqual(expected);
  });

  it("puts half hours into the same hour and sorts by time", () => {
    const merged = mergeSnapshotsByHour(
      [
        snapshot({ validAt: new Date("2026-05-20T07:00:00Z"), swellHeightM: 1 }),
        snapshot({ source: "tide", tideHeightM: 1.2 }),
        snapshot({
          source: "tide",
          validAt: new Date("2026-05-20T06:30:00Z"),
          tideHeightM: 1.5,
        }),
      ],
      providers,
    );
    expect(merged.map((p) => p.validAt.getUTCHours())).toEqual([6, 7]);
    expect(merged[0]?.tideHeightM).toBe(1.2);
  });
});

describe("sunTimesByDay", () => {
  const onDay = (lat: number, lng: number) =>
    sunTimesByDay({ lat, lng, from: HOUR, days: 1 }).get("2026-05-20");

  it("knows sunrise in Ericeira", () => {
    // Around 06:20 local time, one hour ahead of UTC.
    const expected = Date.parse("2026-05-20T05:20:00Z");
    const sunrise = onDay(38.95, -9.42)?.sunriseUtc.getTime() ?? 0;
    expect(Math.abs(sunrise - expected)).toBeLessThan(5 * 60 * 1000);
  });

  it("stays on the local day close to the date line", () => {
    // Raglan, New Zealand (UTC+12) and Honolulu (UTC-10).
    expect(onDay(-37.8, 174.8)?.sunriseUtc.toISOString()).toMatch(/^2026-05-19T19/);
    expect(onDay(21.3, -157.9)?.sunsetUtc.toISOString()).toMatch(/^2026-05-21T05/);
  });

  it("leaves out days without a sunset", () => {
    const june = new Date("2026-06-20T00:00:00Z");
    expect(sunTimesByDay({ lat: 75, lng: 20, from: june, days: 1 }).size).toBe(0);
  });
});

describe("tideRangeOf", () => {
  it("needs enough samples", () => {
    expect(tideRangeOf([1, 2, 3, null])).toBeUndefined();
  });

  it("returns percentiles", () => {
    const range = tideRangeOf(Array.from({ length: 11 }, (_, i) => i));
    expect(range).toEqual({ p10: 1, p30: 3, p50: 5, p70: 7, p90: 9 });
  });
});

describe("generateDemoForecast", () => {
  it("is the same every time and stays realistic", () => {
    const args = {
      lat: 38.988,
      lng: -9.4197,
      fromUtc: HOUR,
      toUtc: new Date(HOUR.getTime() + 10 * 24 * 60 * 60 * 1000),
    };
    const points = generateDemoForecast(args);
    expect(points).toHaveLength(241);
    expect(points).toEqual(generateDemoForecast(args));
    for (const point of points) {
      expect(point.swellHeightM).toBeGreaterThan(0.3);
      expect(point.swellHeightM).toBeLessThan(3);
      expect(point.windSpeedKts).toBeLessThan(40);
    }
  });
});
