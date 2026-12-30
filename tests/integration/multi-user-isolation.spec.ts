import { describe, expect, it } from "vitest";

import { setUpTestDatabase } from "../fixtures/database";

setUpTestDatabase();

describe("multi-user isolation", () => {
  it("keeps spots and settings of users apart", async () => {
    const { db } = await import("@/lib/db");
    const { user } = await import("@/lib/db/schema");
    const spotsRepo = await import("@/lib/spots/repository");
    const settingsRepo = await import("@/lib/settings/repository");

    const userIds = ["isolated-a", "isolated-b", "isolated-c"];
    for (const id of userIds) {
      await db.insert(user).values({
        id,
        email: `${id}@test.local`,
        name: `User ${id}`,
        emailVerified: true,
      });
    }

    const aSpot1 = await spotsRepo.createSpot({
      userId: "isolated-a",
      name: "A-Spot-1",
      lat: 38.95,
      lng: -9.42,
    });
    const aSpot2 = await spotsRepo.createSpot({
      userId: "isolated-a",
      name: "A-Spot-2",
      lat: 38.97,
      lng: -9.42,
    });
    // Same name on purpose.
    const bSpot1 = await spotsRepo.createSpot({
      userId: "isolated-b",
      name: "A-Spot-1",
      lat: 43.66,
      lng: -1.44,
    });

    const aSpots = await spotsRepo.listSpotsForUser("isolated-a");
    const bSpots = await spotsRepo.listSpotsForUser("isolated-b");
    const cSpots = await spotsRepo.listSpotsForUser("isolated-c");

    expect(aSpots.map((s) => s.id).sort()).toEqual(
      [aSpot1.id, aSpot2.id].sort(),
    );
    expect(bSpots.map((s) => s.id)).toEqual([bSpot1.id]);
    expect(cSpots).toEqual([]);

    const aTryingToFetchB = await spotsRepo.getSpot(bSpot1.id, "isolated-a");
    expect(aTryingToFetchB).toBeUndefined();
    const bOwnFetch = await spotsRepo.getSpot(bSpot1.id, "isolated-b");
    expect(bOwnFetch).toBeDefined();
    expect(bOwnFetch!.id).toBe(bSpot1.id);

    await spotsRepo.deleteSpot(bSpot1.id, "isolated-a");
    const bSpotsAfterDelete = await spotsRepo.listSpotsForUser("isolated-b");
    expect(bSpotsAfterDelete.map((s) => s.id)).toEqual([bSpot1.id]);

    const aSettings = await settingsRepo.getOrCreateSettings("isolated-a");
    const bSettings = await settingsRepo.getOrCreateSettings("isolated-b");
    expect(aSettings.userId).toBe("isolated-a");
    expect(bSettings.userId).toBe("isolated-b");

    await settingsRepo.updateSettings("isolated-a", { locale: "de" });
    const aSettingsAfter = await settingsRepo.getOrCreateSettings("isolated-a");
    const bSettingsAfter = await settingsRepo.getOrCreateSettings("isolated-b");
    expect(aSettingsAfter.locale).toBe("de");
    expect(bSettingsAfter.locale).toBe(bSettings.locale);
  });

  it("refuses more spots than the maximum", async () => {
    const { db } = await import("@/lib/db");
    const { user } = await import("@/lib/db/schema");
    const spotsRepo = await import("@/lib/spots/repository");

    const overflowUserId = "overflow-user";
    await db.insert(user).values({
      id: overflowUserId,
      email: `${overflowUserId}@test.local`,
      name: "Overflow",
      emailVerified: true,
    });

    for (let i = 0; i < spotsRepo.MAX_SPOTS_PER_USER; i += 1) {
      await spotsRepo.createSpot({
        userId: overflowUserId,
        name: `Spot ${i}`,
        lat: 38.95,
        lng: -9.42 + i * 0.01,
      });
    }
    const spots = await spotsRepo.listSpotsForUser(overflowUserId);
    expect(spots.length).toBe(spotsRepo.MAX_SPOTS_PER_USER);

    await expect(
      spotsRepo.createSpot({
        userId: overflowUserId,
        name: "Overflow Spot",
        lat: 38.95,
        lng: -9.99,
      }),
    ).rejects.toThrow();
  });
});
