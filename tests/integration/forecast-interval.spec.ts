import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createUser, setUpTestDatabase } from "../fixtures/database";

setUpTestDatabase();

const MINUTE_MS = 60_000;
const START = new Date("2026-05-20T05:00:00Z");
let tideRequests = 0;
let waveRequests = 0;
let tideStatus = 200;

beforeEach(() => {
  tideRequests = 0;
  waveRequests = 0;
  tideStatus = 200;
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  vi.stubEnv("WORLDTIDES_API_KEY", "example");
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("worldtides")) {
      tideRequests += 1;
      const heights = [{ dt: START.getTime() / 1000, height: 1 }];
      return Response.json({ heights }, { status: tideStatus });
    }
    if (url.includes("marine")) waveRequests += 1;
    return Response.json({
      timezone: "Europe/Lisbon",
      hourly: {
        time: ["2026-05-20T06:00"],
        wave_height: [1],
        wind_speed_10m: [5],
      },
    });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function createSurfer(name: string) {
  const { createSpot } = await import("@/lib/spots/repository");
  const { refreshForecastsForUser } = await import("@/lib/sync/run");
  const userId = await createUser(name);
  for (const lng of [-9, -8]) {
    await createSpot({ userId, name: `Spot ${lng}`, lat: 39, lng });
  }
  return () => refreshForecastsForUser(userId);
}

describe("syncing again and again", () => {
  it("pays for tides once a day and spot", async () => {
    const refresh = await createSurfer("eager");
    // Two clicks at the same time, then a few more.
    await Promise.all([refresh(), refresh()]);
    for (let click = 0; click < 5; click += 1) {
      vi.setSystemTime(START.getTime() + click * MINUTE_MS);
      expect(await refresh()).toEqual({ failedSpots: [], errors: [] });
    }
    expect({ tideRequests, waveRequests }).toEqual({
      tideRequests: 2,
      waveRequests: 2,
    });

    vi.setSystemTime(START.getTime() + 16 * MINUTE_MS);
    await refresh();
    expect({ tideRequests, waveRequests }).toEqual({
      tideRequests: 2,
      waveRequests: 4,
    });
    vi.setSystemTime(START.getTime() + 25 * 60 * MINUTE_MS);
    await refresh();
    expect(tideRequests).toBe(4);
  });

  it("remembers the last fetch across restarts", async () => {
    await (await createSurfer("restarted"))();
    expect(tideRequests).toBe(2);
    vi.resetModules();
    const { refreshForecastsForUser } = await import("@/lib/sync/run");
    await refreshForecastsForUser("restarted");
    expect(tideRequests).toBe(2);
  });

  it("allows another try after a failure", async () => {
    const refresh = await createSurfer("unlucky");
    tideStatus = 500;
    expect((await refresh()).errors).toHaveLength(2);
    tideStatus = 200;
    expect((await refresh()).errors).toEqual([]);
    expect(tideRequests).toBe(4);
  });
});
