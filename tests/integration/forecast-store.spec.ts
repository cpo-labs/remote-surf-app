import { describe, expect, it } from "vitest";

import { createUser, setUpTestDatabase } from "../fixtures/database";

setUpTestDatabase();

const HOUR_MS = 60 * 60 * 1000;

describe("persistSnapshots", () => {
  it("overwrites known hours and goes away with the spot", async () => {
    const { db } = await import("@/lib/db");
    const { forecastSnapshot } = await import("@/lib/db/schema");
    const { persistSnapshots } = await import("@/lib/forecast/persist");
    const { createSpot, deleteSpot } = await import("@/lib/spots/repository");

    const userId = await createUser("surfer");
    const spot = await createSpot({ userId, name: "Spot", lat: 39, lng: -9 });
    // More than one batch.
    const points = (swellHeightM: number) =>
      Array.from({ length: 900 }, (_, i) => ({
        validAt: new Date(Date.UTC(2026, 4, 20) + i * HOUR_MS),
        swellHeightM,
      }));

    await persistSnapshots({ spotId: spot.id, source: "a", points: points(1) });
    await persistSnapshots({ spotId: spot.id, source: "a", points: points(2) });
    await persistSnapshots({
      spotId: spot.id,
      source: "b",
      points: [{ validAt: new Date(Number.NaN) }],
    });

    const rows = await db.select().from(forecastSnapshot);
    expect(rows).toHaveLength(900);
    expect(rows.every((row) => row.swellHeightM === 2)).toBe(true);

    await deleteSpot(spot.id, userId);
    expect(await db.select().from(forecastSnapshot)).toHaveLength(0);
  });
});
