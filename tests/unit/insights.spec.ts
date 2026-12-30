import { describe, expect, it } from "vitest";

import { matchPointAgainstProfile } from "@/lib/match/engine";
import { buildSlotsFromForecast } from "@/lib/match/slots";
import { DEFAULT_PROFILE, normalizeProfile } from "@/lib/profiles/defaults";
import { DEFAULT_PRIORITIZED_TIME_WINDOWS } from "@/lib/settings/time-windows";
import {
  categorizeReason,
  summarizeForecast,
  summarizeSlots,
} from "@/lib/spots/insight-core";

import {
  makeFlat,
  makeHourlyForecast,
  makeOnshoreStorm,
  makePerfectSwell,
} from "../fixtures/forecast";

describe("categorizeReason", () => {
  // Breaks when the engine changes the start of a message.
  it.each([
    ["swellHeight", { swellHeightM: 0.1 }],
    ["swellPeriod", { swellPeriodS: 4 }],
    ["swellEnergy", { swellEnergyKjm2: 9000 }],
    ["swellDirection", { swellDirectionDeg: 100 }],
    ["wind", { windSpeedKts: 60 }],
    ["missingData", { swellHeightM: undefined }],
  ] as const)("recognizes %s", (category, change) => {
    const { reasoning } = matchPointAgainstProfile(
      { ...makePerfectSwell(), ...change },
      DEFAULT_PROFILE,
    );
    expect(reasoning.failed.map(categorizeReason)).toEqual([category]);
  });
});

describe("summarizeSlots", () => {
  it("counts days, not slots", () => {
    const days = [makeFlat, makeOnshoreStorm, makePerfectSwell].flatMap((point, i) =>
      makeHourlyForecast({
        date: new Date(Date.UTC(2026, 4, 19 + i)),
        point: () => point(),
      }),
    );
    const slots = buildSlotsFromForecast({
      forecastByHour: days,
      profile: DEFAULT_PROFILE,
      prioritizedTimeWindows: DEFAULT_PRIORITIZED_TIME_WINDOWS,
      coastFacingDeg: 270,
    });
    const { ratedDays, topReasons, hasMatch } = summarizeSlots(slots, "UTC");
    expect(hasMatch).toBe(true);
    expect(ratedDays).toBe(3);
    expect(topReasons).toEqual([
      { reason: "swellPeriod", days: 2 },
      { reason: "swellHeight", days: 1 },
      { reason: "wind", days: 1 },
    ]);
  });
});

describe("summarizeForecast", () => {
  it("returns ranges, or null without data", () => {
    const validAt = new Date();
    expect(summarizeForecast([])).toBeNull();
    expect(
      summarizeForecast([
        { validAt, swellHeightM: 1 },
        { validAt, swellHeightM: 2.5, windSpeedKts: 7 },
      ]),
    ).toEqual({
      swellM: { min: 1, max: 2.5 },
      periodS: null,
      windKts: { min: 7, max: 7 },
    });
  });
});

describe("normalizeProfile", () => {
  it("keeps valid sections and repairs the rest", () => {
    const swellPeriod = { min: 12, max: 20 };
    expect(
      normalizeProfile({ swellPeriod, wind: { unit: "kts", maxSpeed: 15 } }),
    ).toEqual({ ...DEFAULT_PROFILE, swellPeriod });
    expect(normalizeProfile(null)).toEqual(DEFAULT_PROFILE);
  });
});
