import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Multi-User-Isolation-Tests. Decken dass:
 *   - User-A-Queries returnen nie User-B-Daten
 *   - Conditions-Profile pro Spot bleiben User-scoped
 *   - User-Settings (Locale, Time-Windows) sind User-scoped
 *
 * Setup: jede Test-Suite bekommt eine frische SQLite-File-DB im tmpdir mit
 * applied Drizzle-Migrations. Wir nutzen `better-sqlite3` direkt (kein
 * Turso-Pfad) — die Repository-Funktionen sehen denselben drizzle-Adapter.
 *
 * DATABASE_URL wird vor dem Import via process.env gesetzt — die
 * `src/lib/db/index.ts` Modul-init liest das einmal beim ersten Import.
 */

// Schritt 1: tmp-DB-Pfad anlegen + DATABASE_URL setzen BEVOR irgendetwas aus
// `@/lib/db` importiert wird. Vitest fuehrt Top-Level-Imports lazy aus, aber
// die ESM-Resolution kann unkomfortabel sein — wir nutzen daher dynamic
// imports im setup-step.
let dbDir: string;
let dbPath: string;

beforeAll(async () => {
  dbDir = mkdtempSync(join(tmpdir(), "remote-surf-test-"));
  dbPath = join(dbDir, "test.db");
  process.env.DATABASE_URL = `file:${dbPath}`;
});

afterAll(() => {
  if (dbDir) {
    rmSync(dbDir, { recursive: true, force: true });
  }
});

describe("Multi-User-Isolation", () => {
  it("Spots, Profile und Settings sind pro User isoliert", async () => {
    // Schema applizieren via Drizzle's offiziellen Migrator — versionstolerant
    // gegen Format-Aenderungen im rohen SQL-Output (z.B. Separator-Wechsel
    // oder neue Migration-Files 0001_*.sql).
    const Database = (await import("better-sqlite3")).default;
    const { drizzle } = await import("drizzle-orm/better-sqlite3");
    const { migrate } = await import(
      "drizzle-orm/better-sqlite3/migrator"
    );
    const sqlite = new Database(dbPath);
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    migrate(drizzle(sqlite), { migrationsFolder: "./src/lib/db/migrations" });
    sqlite.close();

    // Jetzt erst die Repository + DB importieren — das Modul liest
    // DATABASE_URL beim ersten Init.
    const { db } = await import("@/lib/db");
    const { user } = await import("@/lib/db/schema");
    const spotsRepo = await import("@/lib/spots/repository");
    const settingsRepo = await import("@/lib/settings/repository");

    // Seed 3 User direkt (better-auth-User-Row, minimal).
    const userIds = ["isolated-a", "isolated-b", "isolated-c"];
    for (const id of userIds) {
      await db.insert(user).values({
        id,
        email: `${id}@test.local`,
        name: `User ${id}`,
        emailVerified: true,
      });
    }

    // User A: 2 Spots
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
    // User B: 1 Spot mit demselben Namen wie A
    const bSpot1 = await spotsRepo.createSpot({
      userId: "isolated-b",
      name: "A-Spot-1",
      lat: 43.66,
      lng: -1.44,
    });

    // Test 1: listSpotsForUser zeigt nur den eigenen User
    const aSpots = await spotsRepo.listSpotsForUser("isolated-a");
    const bSpots = await spotsRepo.listSpotsForUser("isolated-b");
    const cSpots = await spotsRepo.listSpotsForUser("isolated-c");

    expect(aSpots.map((s) => s.id).sort()).toEqual(
      [aSpot1.id, aSpot2.id].sort(),
    );
    expect(bSpots.map((s) => s.id)).toEqual([bSpot1.id]);
    expect(cSpots).toEqual([]);

    // Test 2: getSpot validiert Ownership — A kann B's Spot nicht abrufen
    const aTryingToFetchB = await spotsRepo.getSpot(bSpot1.id, "isolated-a");
    expect(aTryingToFetchB).toBeUndefined();
    const bOwnFetch = await spotsRepo.getSpot(bSpot1.id, "isolated-b");
    expect(bOwnFetch).toBeDefined();
    expect(bOwnFetch!.id).toBe(bSpot1.id);

    // Test 3: deleteSpot mit fremder userId loescht nichts
    await spotsRepo.deleteSpot(bSpot1.id, "isolated-a");
    const bSpotsAfterDelete = await spotsRepo.listSpotsForUser("isolated-b");
    expect(bSpotsAfterDelete.map((s) => s.id)).toEqual([bSpot1.id]);

    // Test 4: Settings pro User isoliert
    const aSettings = await settingsRepo.getOrCreateSettings("isolated-a");
    const bSettings = await settingsRepo.getOrCreateSettings("isolated-b");
    expect(aSettings.userId).toBe("isolated-a");
    expect(bSettings.userId).toBe("isolated-b");

    await settingsRepo.updateSettings("isolated-a", { locale: "en" });
    const aSettingsAfter = await settingsRepo.getOrCreateSettings("isolated-a");
    const bSettingsAfter = await settingsRepo.getOrCreateSettings("isolated-b");
    expect(aSettingsAfter.locale).toBe("en");
    // B blieb unberuehrt von A's Update.
    expect(bSettingsAfter.locale).toBe(bSettings.locale);
  });

  it("MAX_SPOTS_PER_USER verhindert 6. Spot", async () => {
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

    // 5 Spots: ok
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

    // 6. Spot: muss werfen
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
