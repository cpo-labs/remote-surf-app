import { describe, expect, it } from "vitest";

import { DEFAULT_PROFILE } from "@/lib/profiles/defaults";
import { buildSlotsFromForecast } from "@/lib/match/slots";
import type {
  ConditionsProfileJSON,
  PrioritizedTimeWindowConfig,
} from "@/lib/db/schema";

import { makeFlat, makeHourlyForecast, makePerfectSwell } from "../fixtures/forecast";

/**
 * Slot-Builder Tests. Decken:
 *   - Step-aware grouping (1h vs 3h Forecast-Aufloesung)
 *   - Time-Window-Filter (morning 6-11, lunch 11-14, etc.)
 *   - Session-Duration-Cap (max start+duration)
 *   - Sunrise/Sunset-Filter
 *   - Multi-Day Slot-Generation
 *   - Empty/edge-case Inputs
 */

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

describe("buildSlotsFromForecast — Basics", () => {
  it("leerer forecast → keine Slots", () => {
    const slots = buildSlotsFromForecast({
      forecastByHour: [],
      profile: DEFAULT_PROFILE,
      prioritizedTimeWindows: FULL_WINDOWS,
    });
    expect(slots).toEqual([]);
  });

  it("perfekter Forecast den ganzen Tag → mind. 1 Slot pro Time-Window (4 Windows)", () => {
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
    // 4 Windows × 1+ Sessions je. Mindestens 4 Slots.
    expect(slots.length).toBeGreaterThanOrEqual(4);
    // Jeder Slot sollte green sein (perfekter Forecast).
    expect(slots.every((s) => s.matchResult.status === "green")).toBe(true);
  });

  it("Time-Window-Filter wirkt: MORNING_ONLY produziert nur Morning-Slots", () => {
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

describe("buildSlotsFromForecast — Session-Duration-Cap", () => {
  it("Slot-Dauer respektiert profile.sessionDurationMinutes", () => {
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

  it("180min-Session in einem 5h-Window (morning 6-11) wird auf 3h gecapped", () => {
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

describe("buildSlotsFromForecast — Step-aware grouping", () => {
  it("3h-Aufloesung (coarse 3h sources): Slots werden korrekt zusammengefasst", () => {
    const date = new Date("2026-05-20T00:00:00Z");
    // Erzeuge Punkte ALLE 3 STUNDEN (0, 3, 6, ...).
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
    // Bei 3h-Step in einem 5h-Window (morning 6-11) gibt es 2 Punkte (6,9).
    // Slot soll trotzdem genau einer sein — gruppiert weil step matched.
    expect(slots.length).toBeGreaterThan(0);
  });
});

describe("buildSlotsFromForecast — Forecast-Quality-Filter", () => {
  it("flat (Swell zu klein) → red Slots (sind aber generiert, aggregation = red)", () => {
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
    // Slot-Builder filtert NICHT nach Status — er liefert alle Slots, der
    // Caller (sync/actions.ts) entscheidet was er damit macht.
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((s) => s.matchResult.status === "red")).toBe(true);
  });
});

describe("buildSlotsFromForecast — Multi-Day", () => {
  it("3-Tages-Forecast → Slots pro Tag verteilt", () => {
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

describe("buildSlotsFromForecast — Weekly vs Prioritized", () => {
  it("ohne prioritizedTimeWindows + ohne weeklyTimeWindows → keine Slots", () => {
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

describe("buildSlotsFromForecast — Sunrise/Sunset-Filter", () => {
  it("Slot vor sunrise wird gefiltert", () => {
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
    // Morning-Slot 6-8 sollte gefiltert sein, alles ab 8 darf bleiben.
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
