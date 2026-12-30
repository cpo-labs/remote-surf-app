import { createClient } from "@libsql/client";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { errorMessage } from "@/lib/action-result";

import { createUser, setUpTestDatabase } from "../fixtures/database";

setUpTestDatabase();
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Holds the write lock like a second process would. */
async function withLockedDatabase<T>(work: () => Promise<T>): Promise<T> {
  const other = createClient({ url: process.env.DATABASE_URL ?? "" });
  const lock = await other.transaction("write");
  try {
    return await work();
  } finally {
    await lock.rollback();
    other.close();
  }
}

/** Everything a logger could print, hidden and nested fields included. */
function everythingIn(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const fields = Object.getOwnPropertyNames(error).map(
    (name) => `${name}: ${String((error as unknown as Record<string, unknown>)[name])}`,
  );
  return [...fields, everythingIn(error.cause ?? "")].join("\n");
}

describe("failed queries", () => {
  it("do not carry their values", async () => {
    const { eq } = await import("drizzle-orm");
    const { db, runBatch } = await import("@/lib/db");
    const { account } = await import("@/lib/db/schema");
    const update = () =>
      db
        .update(account)
        .set({ accessToken: "FAKE-ACCESS-TOKEN" })
        .where(eq(account.id, "FAKE-ID"));

    await withLockedDatabase(async () => {
      for (const attempt of [() => update().run(), () => runBatch([update()])]) {
        const error = await attempt().then(
          () => null,
          (e: unknown) => e,
        );
        expect(everythingIn(error)).toContain("Database error (SQLITE_BUSY)");
        expect(everythingIn(error)).not.toContain("FAKE-");
      }
    });
  });

  it("do not swallow later writes", async () => {
    const { db } = await import("@/lib/db");
    const { user } = await import("@/lib/db/schema");
    const write = (id: string) =>
      db.insert(user).values({ id, email: `${id}@test.local`, name: id });
    await withLockedDatabase(() => expect(write("early").run()).rejects.toThrow());
    await write("late");

    const other = createClient({ url: process.env.DATABASE_URL ?? "" });
    const { rows } = await other.execute("SELECT id FROM user WHERE id = 'late'");
    other.close();
    expect(rows).toHaveLength(1);
  });

  it("are recognized anywhere in the chain", async () => {
    const { DrizzleQueryError } = await import("drizzle-orm/errors");
    const failed = new DrizzleQueryError("update account", ["FAKE-TOKEN"]);
    for (const error of [failed, new Error("Sync: FAKE-TOKEN", { cause: failed })]) {
      expect(errorMessage(error)).toBe("Database error");
    }
  });
});

describe("/api/cron/sync", () => {
  async function callCron(): Promise<{ synced: number; errors: string[] }> {
    vi.stubEnv("CRON_SECRET", "example");
    const { GET } = await import("@/app/api/cron/sync/route");
    const response = await GET(
      new NextRequest("http://localhost/api/cron/sync", {
        headers: { authorization: "Bearer example" },
      }),
    );
    return response.json();
  }

  async function createLogin(id: string, expiresAt: Date) {
    const { db } = await import("@/lib/db");
    const { account } = await import("@/lib/db/schema");
    const { updateSettings } = await import("@/lib/settings/repository");
    const userId = await createUser(id);
    await updateSettings(userId, { autoSyncEnabled: true, defaultCalendarId: "c" });
    await db.insert(account).values({
      id,
      accountId: id,
      providerId: "google",
      userId,
      accessToken: "FAKE-OLD-TOKEN",
      refreshToken: "FAKE-REFRESH-TOKEN",
      accessTokenExpiresAt: expiresAt,
    });
    return userId;
  }

  it("does not reveal tokens when saving them fails", async () => {
    const logged = (["error", "warn", "log"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    const userId = await createLogin("locked", new Date(0));
    vi.stubGlobal("fetch", async () =>
      Response.json({ access_token: "FAKE-NEW-TOKEN", expires_in: 3600 }),
    );
    const { errors } = await withLockedDatabase(callCron);
    expect(errors).toEqual([`${userId}: Database error (SQLITE_BUSY)`]);
    const output = logged.flatMap((spy) => spy.mock.calls.flat()).map(everythingIn);
    expect(output.join("\n")).not.toContain("FAKE-");

    const { updateSettings } = await import("@/lib/settings/repository");
    await updateSettings(userId, { autoSyncEnabled: false });
  });

  it("reports failed forecasts and calendar entries", async () => {
    const { persistSnapshots } = await import("@/lib/forecast/persist");
    const { createSpot } = await import("@/lib/spots/repository");
    const userId = await createLogin("partial", new Date(Date.now() + 3_600_000));
    const spot = await createSpot({
      userId,
      name: "Home",
      lat: 39,
      lng: -9,
      coastFacingDeg: 270,
    });
    // A perfect week from yesterday's fetch, so there are sessions to write.
    const midnight = new Date().setUTCHours(0, 0, 0, 0);
    await persistSnapshots({
      spotId: spot.id,
      source: "open-meteo-marine",
      points: Array.from({ length: 24 * 7 }, (_, hour) => ({
        validAt: new Date(midnight + hour * 3_600_000),
        swellHeightM: 1.9,
        swellPeriodS: 16,
        swellDirectionDeg: 280,
        windSpeedKts: 2,
        windDirectionDeg: 90,
      })),
    });
    const { db } = await import("@/lib/db");
    const { forecastSnapshot } = await import("@/lib/db/schema");
    await db.update(forecastSnapshot).set({ fetchedAt: new Date(midnight - 1) });

    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.includes("open-meteo")) return new Response("down", { status: 503 });
      if (init?.method === "POST") return new Response("quota", { status: 403 });
      return Response.json({ items: [] });
    });
    const { synced, errors } = await callCron();
    expect(synced).toBe(1);
    expect(errors[0]).toMatch(/Home: open-meteo-marine: Open-Meteo returned 503/);
    expect(errors[1]).toMatch(/Surf: Home, .*Google Calendar returned 403/);
    expect(errors.every((error) => error.startsWith(userId))).toBe(true);
  });
});
