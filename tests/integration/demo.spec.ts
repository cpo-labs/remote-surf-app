import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createUser, setUpTestDatabase } from "../fixtures/database";

setUpTestDatabase();

beforeAll(() => {
  vi.stubEnv("DEMO_MODE", "true");
  // The demo must not depend on any service.
  vi.stubGlobal("fetch", () => {
    throw new Error("The demo made a network request");
  });
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("demo", () => {
  it("runs the whole pipeline without network", async () => {
    const { seedDemo } = await import("@/lib/demo/seed");
    const { getOrCreateSettings } = await import("@/lib/settings/repository");
    const { listProfilesBySpot } = await import("@/lib/profiles/repository");
    const { listSpotsForUser } = await import("@/lib/spots/repository");
    const { getSpotInsights } = await import("@/lib/spots/insights");
    const { syncCalendarForUser } = await import("@/lib/sync/run");

    const userId = await createUser("demo");
    await seedDemo(userId, "dashboard");
    const insights = await getSpotInsights({
      userId,
      spots: await listSpotsForUser(userId),
      profiles: await listProfilesBySpot(userId),
      settings: await getOrCreateSettings(userId),
    });

    const [ribeira, , carcavelos] = insights;
    expect(insights).toHaveLength(3);
    expect(ribeira?.sessions.length).toBeGreaterThan(0);
    expect(ribeira?.sessions[0]?.swellM).toBeGreaterThan(0);
    // Set up to show the explanation for a spot without a match.
    expect(carcavelos?.sessions).toHaveLength(0);
    expect(carcavelos?.topReasons[0]?.reason).toBe("swellHeight");

    const again = await syncCalendarForUser(userId);
    expect(again).toMatchObject({ created: 0, deleted: 0, errors: [] });
    expect(again.updated).toBe(insights.flatMap((i) => i.sessions).length);
  });

  it("is off in production and on Vercel", async () => {
    const { isDemoMode } = await import("@/lib/demo/mode");
    expect(isDemoMode()).toBe(true);
    vi.stubEnv("VERCEL", "1");
    expect(isDemoMode()).toBe(false);
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(isDemoMode()).toBe(false);
  });
});
