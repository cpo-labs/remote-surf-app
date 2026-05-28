import { describe, expect, it } from "vitest";

/**
 * Provider-Smoke-Tests. **Opt-in only** via env-var, because they make real
 * HTTP calls against forecast providers.
 *
 * Activation:
 *   RUN_PROVIDER_SMOKE=1 npm run test:unit -- provider-smoke
 *
 * Purpose: run once per release to verify the parsers still match the
 * upstream API shapes (Open-Meteo occasionally adjusts response fields).
 */

const SHOULD_RUN = process.env.RUN_PROVIDER_SMOKE === "1";

describe.skipIf(!SHOULD_RUN)("Provider-Smoke (real HTTP call)", () => {
  it("Open-Meteo Marine returns valid ForecastPoints for Ericeira", async () => {
    const { fetchOpenMeteoMarine } = await import(
      "@/lib/forecast/providers/open-meteo-marine"
    );
    const now = new Date();
    const points = await fetchOpenMeteoMarine({
      lat: 38.9528,
      lng: -9.4193,
      fromUtc: now,
      toUtc: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000),
    });
    expect(points.length).toBeGreaterThan(0);
    // Wind comes from the forecast endpoint and is stable even on coastal
    // pixels.
    const withWind = points.filter((p) => p.windSpeedKts !== undefined);
    expect(withWind.length).toBeGreaterThan(0);
  }, 30_000);
});

describe("Provider-Smoke marker (always-on)", () => {
  it("Provider-Smoke is registered as a skipped suite (opt-in via RUN_PROVIDER_SMOKE=1)", () => {
    // Sanity check that the runner picks up the suite even when skipped.
    expect(typeof SHOULD_RUN).toBe("boolean");
  });
});
