import { describe, expect, it } from "vitest";

import { DEFAULT_PROFILE } from "@/lib/profiles/defaults";
import { buildSlotsFromForecast } from "@/lib/match/slots";
import type { ConditionsProfileJSON } from "@/lib/profiles/types";
import type { PrioritizedTimeWindowConfig } from "@/lib/settings/time-windows";

import { makeFlat, makeHourlyForecast, makePerfectSwell } from "../fixtures/forecast";

const FULL_WINDOWS: PrioritizedTimeWindowConfig = {
  weekdays: [
    { slot: "morning", startHour: 6, endHour: 11, priority: "favorite" },
    { slot: "lunch", startHour: 11, endHour: 14, priority: "favorite" },
    { slot: "afternoon", startHour: 14, endHour: 18, priority: "favorite" },
    { slot: "evening", startHour: 18, endHour: 22, priority: "favorite" },
  ],
  weekends: [
    { slot: "morning", startHour: 6, endHour: 11, priority: "favorite" },
    { slot: "lunch", startHour: 11, endHour: 14, priority: "favorite" },
    { slot: "afternoon", startHour: 14, endHour: 18, priority: "favorite" },
    { slot: "evening", startHour: 18, endHour: 22, priority: "favorite" },
  ],
};

const MORNING_ONLY: PrioritizedTimeWindowConfig = {
  weekdays: [
    { slot: "morning", startHour: 6, endHour: 11, priority: "favorite" },
    { slot: "lunch", startHour: 11, endHour: 14, priority: "off" },
    { slot: "afternoon", startHour: 14, endHour: 18, priority: "off" },
    { slot: "evening", startHour: 18, endHour: 22, priority: "off" },
  ],
  weekends: [
    { slot: "morning", startHour: 6, endHour: 11, priority: "favorite" },
    { slot: "lunch", startHour: 11, endHour: 14, priority: "off" },
    { slot: "afternoon", startHour: 14, endHour: 18, priority: "off" },
    { slot: "evening", startHour: 18, endHour: 22, priority: "off" },
  ],
};

describe("buildSlotsFromForecast: time windows", () => {
  it("no forecast, no slots", () => {
    const slots = buildSlotsFromForecast({
      forecastByHour: [],
      profile: DEFAULT_PROFILE,
      prioritizedTimeWindows: FULL_WINDOWS,
    });
    expect(slots).toEqual([]);
  });

  it("a perfect day fills every window", () => {
    const date = new Date("2026-05-20T00:00:00Z"); // Wednesday
    const forecast = makeHourlyForecast({
      date,
      hours: 24,
      point: () => makePerfectSwell(270),
    });
    const slots = buildSlotsFromForecast({
      forecastByHour: forecast,
      profile: DEFAULT_PROFILE,
      prioritizedTimeWindows: FULL_WINDOWS,
    });
    expect(slots.length).toBeGreaterThanOrEqual(4);
    expect(slots.every((s) => s.matchResult.status === "green")).toBe(true);
  });

  it("windows that are off produce nothing", () => {
    const date = new Date("2026-05-20T00:00:00Z");
    const forecast = makeHourlyForecast({
      date,
      hours: 24,
      point: () => makePerfectSwell(270),
    });
    const slots = buildSlotsFromForecast({
      forecastByHour: forecast,
      profile: DEFAULT_PROFILE,
      prioritizedTimeWindows: MORNING_ONLY,
    });
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      expect(slot.timeSlot).toBe("morning");
      const hour = slot.start.getUTCHours();
      expect(hour).toBeGreaterThanOrEqual(6);
      expect(hour).toBeLessThan(11);
    }
  });
});

describe("buildSlotsFromForecast: session length", () => {
  it("no slot is longer than wanted", () => {
    const date = new Date("2026-05-20T00:00:00Z");
    const forecast = makeHourlyForecast({
      date,
      hours: 24,
      point: () => makePerfectSwell(270),
    });
    const profile: ConditionsProfileJSON = {
      ...DEFAULT_PROFILE,
      sessionDurationMinutes: 90,
    };
    const slots = buildSlotsFromForecast({
      forecastByHour: forecast,
      profile,
      prioritizedTimeWindows: FULL_WINDOWS,
    });
    for (const slot of slots) {
      const durationMin = (slot.end.getTime() - slot.start.getTime()) / 60000;
      expect(durationMin).toBeLessThanOrEqual(90);
    }
  });

  it("three hours fit into a five hour window", () => {
    const date = new Date("2026-05-20T00:00:00Z");
    const forecast = makeHourlyForecast({
      date,
      hours: 24,
      point: () => makePerfectSwell(270),
    });
    const profile: ConditionsProfileJSON = {
      ...DEFAULT_PROFILE,
      sessionDurationMinutes: 180,
    };
    const slots = buildSlotsFromForecast({
      forecastByHour: forecast,
      profile,
      prioritizedTimeWindows: MORNING_ONLY,
    });
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      const durationMin = (slot.end.getTime() - slot.start.getTime()) / 60000;
      expect(durationMin).toBeLessThanOrEqual(180);
    }
  });
});

describe("buildSlotsFromForecast: coarse forecasts", () => {
  it("works with one point every three hours", () => {
    const date = new Date("2026-05-20T00:00:00Z");
    const base = new Date(date);
    base.setUTCHours(0, 0, 0, 0);
    const points = Array.from({ length: 8 }, (_, i) => ({
      ...makePerfectSwell(270),
      validAt: new Date(base.getTime() + i * 3 * 60 * 60 * 1000),
    }));
    const slots = buildSlotsFromForecast({
      forecastByHour: points,
      profile: DEFAULT_PROFILE,
      prioritizedTimeWindows: FULL_WINDOWS,
    });
    expect(slots.length).toBeGreaterThan(0);
  });
});

describe("buildSlotsFromForecast: bad conditions", () => {
  it("returns red slots instead of dropping them", () => {
    const date = new Date("2026-05-20T00:00:00Z");
    const forecast = makeHourlyForecast({
      date,
      hours: 24,
      point: () => makeFlat(270),
    });
    const slots = buildSlotsFromForecast({
      forecastByHour: forecast,
      profile: DEFAULT_PROFILE,
      prioritizedTimeWindows: FULL_WINDOWS,
    });
    // Callers need them to explain why a day does not work.
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((s) => s.matchResult.status === "red")).toBe(true);
  });
});

describe("buildSlotsFromForecast: several days", () => {
  it("covers each day", () => {
    const start = new Date("2026-05-20T00:00:00Z");
    const allPoints: Array<ReturnType<typeof makePerfectSwell> & { validAt: Date }> = [];
    for (let day = 0; day < 3; day += 1) {
      const dayDate = new Date(start.getTime() + day * 24 * 60 * 60 * 1000);
      const hours = makeHourlyForecast({
        date: dayDate,
        hours: 24,
        point: () => makePerfectSwell(270),
      });
      allPoints.push(...hours);
    }
    const slots = buildSlotsFromForecast({
      forecastByHour: allPoints,
      profile: DEFAULT_PROFILE,
      prioritizedTimeWindows: FULL_WINDOWS,
    });
    const uniqueDays = new Set(
      slots.map((s) => s.start.toISOString().slice(0, 10)),
    );
    expect(uniqueDays.size).toBe(3);
  });
});

describe("buildSlotsFromForecast: without windows", () => {
  it("produces nothing", () => {
    const date = new Date("2026-05-20T00:00:00Z");
    const forecast = makeHourlyForecast({
      date,
      hours: 24,
      point: () => makePerfectSwell(270),
    });
    const slots = buildSlotsFromForecast({
      forecastByHour: forecast,
      profile: DEFAULT_PROFILE,
    });
    expect(slots).toEqual([]);
  });
});

describe("buildSlotsFromForecast: daylight", () => {
  it("drops slots before sunrise and after sunset", () => {
    const date = new Date("2026-05-20T00:00:00Z");
    const forecast = makeHourlyForecast({
      date,
      hours: 24,
      point: () => makePerfectSwell(270),
    });
    const sunTimes = new Map([
      [
        "2026-05-20",
        {
          sunriseUtc: new Date("2026-05-20T08:00:00Z"),
          sunsetUtc: new Date("2026-05-20T20:00:00Z"),
        },
      ],
    ]);
    const slots = buildSlotsFromForecast({
      forecastByHour: forecast,
      profile: DEFAULT_PROFILE,
      prioritizedTimeWindows: MORNING_ONLY,
      sunTimes,
    });
    for (const slot of slots) {
      expect(slot.start.getTime()).toBeGreaterThanOrEqual(
        sunTimes.get("2026-05-20")!.sunriseUtc.getTime(),
      );
      expect(slot.end.getTime()).toBeLessThanOrEqual(
        sunTimes.get("2026-05-20")!.sunsetUtc.getTime(),
      );
    }
  });
});
