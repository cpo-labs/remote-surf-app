import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchOpenMeteoMarine } from "@/lib/forecast/providers/open-meteo-marine";
import {
  fetchWorldTides,
  worldTidesProvider,
} from "@/lib/forecast/providers/worldtides";

const RANGE = {
  lat: 38.95,
  lng: -9.42,
  fromUtc: new Date("2026-05-20T00:00:00Z"),
  toUtc: new Date("2026-05-20T02:00:00Z"),
};

/** Answers every request whose URL contains one of the keys. */
function mockFetch(answers: Record<string, unknown>, status = 200) {
  const mock = vi.fn(async (input: string) => {
    const match = Object.entries(answers).find(([part]) => input.includes(part));
    if (!match) throw new Error(`Unexpected request: ${input}`);
    return Response.json(match[1], { status });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Open-Meteo", () => {
  const time = ["2026-05-20T00:00", "2026-05-20T01:00", "2026-05-20T03:00"];
  const wind = {
    hourly: { time, wind_speed_10m: [5, 6, 7], wind_direction_10m: [90, 95, 100] },
  };

  it("joins waves and wind by hour and reads times as UTC", async () => {
    mockFetch({
      "marine-api": {
        hourly: {
          time,
          wave_height: [1.5, null, 2],
          wave_period: [12, 11, 10],
          wave_direction: [290, 291, 292],
        },
      },
      "api.open-meteo.com/v1/forecast": wind,
    });
    const points = await fetchOpenMeteoMarine(RANGE);

    // 03:00 lies outside the requested range.
    expect(points).toHaveLength(2);
    expect(points[0]).toEqual({
      validAt: new Date("2026-05-20T00:00:00Z"),
      swellHeightM: 1.5,
      swellPeriodS: 12,
      swellDirectionDeg: 290,
      swellEnergyKjm2: 25 * 1.5 * 1.5 * 12,
      windSpeedKts: 5,
      windDirectionDeg: 90,
    });
    expect(points[1]?.swellHeightM).toBeUndefined();
    expect(points[1]?.swellEnergyKjm2).toBeUndefined();
  });

  it("warns when the position is on land", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockFetch({
      "marine-api": { hourly: { time, wave_height: [null, null, null] } },
      "api.open-meteo.com/v1/forecast": wind,
    });
    const points = await fetchOpenMeteoMarine(RANGE);
    expect(points[0]?.windSpeedKts).toBe(5);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("fails on an error response", async () => {
    mockFetch({ "open-meteo.com": { reason: "limit" } }, 429);
    await expect(fetchOpenMeteoMarine(RANGE)).rejects.toThrow("429");
  });
});

describe("WorldTides", () => {
  it("is off without a key", () => {
    vi.stubEnv("WORLDTIDES_API_KEY", "");
    expect(worldTidesProvider.isEnabled()).toBe(false);
  });

  it("marks the hours around high and low water", async () => {
    vi.stubEnv("WORLDTIDES_API_KEY", "test-key");
    const at = (hour: number) => Date.UTC(2026, 4, 20, hour) / 1000;
    mockFetch({
      worldtides: {
        heights: [
          { dt: at(0), height: 3.1 },
          { dt: at(3), height: 2 },
          { dt: at(6), height: 0.7 },
        ],
        extremes: [
          { dt: at(0) + 600, type: "High" },
          { dt: at(6) + 1200, type: "Low" },
        ],
      },
    });
    const points = await fetchWorldTides(RANGE);
    expect(points.map((p) => p.tideState)).toEqual(["high", "mid", "low"]);
    expect(points.map((p) => p.tideHeightM)).toEqual([3.1, 2, 0.7]);
  });

  it("keeps the key out of error messages", async () => {
    vi.stubEnv("WORLDTIDES_API_KEY", "test-key");
    mockFetch({ worldtides: {} }, 403);
    const error = await fetchWorldTides(RANGE).catch((e: unknown) => String(e));
    expect(error).toContain("403");
    expect(error).not.toContain("test-key");
  });
});
