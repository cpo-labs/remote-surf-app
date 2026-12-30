import { describe, expect, it } from "vitest";

import { fetchOpenMeteoMarine } from "@/lib/forecast/providers/open-meteo-marine";

/**
 * Calls the real API to notice changes in its format. Not part of the normal
 * run: RUN_PROVIDER_SMOKE=1 npm run test:unit -- provider-smoke
 */
describe.skipIf(process.env.RUN_PROVIDER_SMOKE !== "1")("Open-Meteo, live", () => {
  it("returns waves and wind for Ericeira", async () => {
    const now = new Date();
    const points = await fetchOpenMeteoMarine({
      lat: 38.9528,
      lng: -9.4193,
      fromUtc: now,
      toUtc: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000),
    });
    expect(points.length).toBeGreaterThan(0);
    expect(points.some((p) => p.windSpeedKts !== undefined)).toBe(true);
    expect(points.some((p) => p.swellHeightM !== undefined)).toBe(true);
  }, 30_000);
});
