import { describe, expect, it } from "vitest";

import { localTimeAt } from "@/lib/match/local-time";
import { buildSlotsFromForecast } from "@/lib/match/slots";
import { DEFAULT_PROFILE } from "@/lib/profiles/defaults";
import type { PrioritizedTimeWindowConfig } from "@/lib/settings/time-windows";
import { limitPerDay, type ConflictCandidate } from "@/lib/sync/conflicts";
import { describeSession } from "@/lib/sync/describe";

import { makeHourlyForecast, makePerfectSwell } from "../fixtures/forecast";

function candidate(
  start: string,
  score: number,
  timeZone = "UTC",
): ConflictCandidate {
  const startUtc = new Date(start);
  return {
    spotId: start,
    spotName: "Spot",
    startUtc,
    endUtc: new Date(startUtc.getTime() + 2 * 60 * 60 * 1000),
    status: "green",
    score,
    priority: "favorite",
    timeZone,
  };
}

describe("limitPerDay", () => {
  it("keeps the best sessions of each day in order of time", () => {
    const kept = limitPerDay(
      [
        candidate("2026-05-20T06:00:00Z", 80),
        candidate("2026-05-20T11:00:00Z", 60),
        candidate("2026-05-20T15:00:00Z", 90),
        candidate("2026-05-21T06:00:00Z", 50),
      ],
      2,
    );
    expect(kept.map((c) => c.score)).toEqual([80, 90, 50]);
  });

  it("counts days on the clock at the spot", () => {
    // 07:00 and 23:00 on 20 May in Honolulu, two different days in UTC.
    const kept = limitPerDay(
      [
        candidate("2026-05-20T17:00:00Z", 80, "Pacific/Honolulu"),
        candidate("2026-05-21T09:00:00Z", 70, "Pacific/Honolulu"),
      ],
      1,
    );
    expect(kept.map((c) => c.score)).toEqual([80]);
  });
});

describe("local time", () => {
  it("knows day, hour and weekend at the spot", () => {
    const fridayNightInLisbon = new Date("2026-05-22T23:30:00Z");
    expect(localTimeAt(fridayNightInLisbon, "Europe/Lisbon")).toEqual({
      dayKey: "2026-05-23",
      hour: 0,
      isWeekend: true,
    });
    expect(localTimeAt(fridayNightInLisbon, "UTC").isWeekend).toBe(false);
  });

  it("applies time windows in local time", () => {
    const morning: PrioritizedTimeWindowConfig = {
      weekdays: [{ slot: "morning", startHour: 6, endHour: 8, priority: "favorite" }],
      weekends: [],
    };
    const [slot] = buildSlotsFromForecast({
      forecastByHour: makeHourlyForecast({
        date: new Date("2026-05-20T00:00:00Z"),
        point: () => makePerfectSwell(),
      }),
      profile: DEFAULT_PROFILE,
      prioritizedTimeWindows: morning,
      timezone: "Asia/Makassar",
    });
    // 06:00 in Bali.
    expect(slot?.start.toISOString()).toBe("2026-05-20T22:00:00.000Z");
  });
});

describe("describeSession", () => {
  const validAt = new Date();
  const points = [
    { validAt, swellHeightM: 1.4, swellPeriodS: 12, swellDirectionDeg: 350, windSpeedKts: 4, windDirectionDeg: 90, tideHeightM: 1 },
    { validAt, swellHeightM: 1.6, swellPeriodS: 12, swellDirectionDeg: 10, windSpeedKts: 6, windDirectionDeg: 90, tideHeightM: 1.5 },
  ];

  it("sums up the session", () => {
    expect(describeSession(points, "en").split("\n").slice(0, 3)).toEqual([
      "Swell: 1.5 m @ 12 s from 0° (N)",
      "Wind: 5 kts from 90° (E)",
      "Tide: 1.0 m, rising",
    ]);
  });

  it("speaks German too", () => {
    expect(describeSession(points, "de")).toContain("Tide: 1.0 m, steigend");
  });
});
