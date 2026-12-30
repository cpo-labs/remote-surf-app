import { afterEach, describe, expect, it, vi } from "vitest";

import type { SessionEvent } from "@/lib/calendar/types";

import { createUser, setUpTestDatabase } from "../fixtures/database";
import { stubGoogleCalendar } from "../fixtures/google";

setUpTestDatabase();
afterEach(() => vi.unstubAllGlobals());

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOW = new Date("2026-05-20T05:00:00Z");
const after = (ms: number) => new Date(NOW.getTime() + ms);

/** A user with one spot whose sessions go into the calendar "shared". */
async function createSurfer(name: string) {
  const { googleCalendarClient } = await import("@/lib/calendar/google");
  const { syncCalendarBlocks } = await import("@/lib/calendar/sync");
  const { getOrCreateSettings } = await import("@/lib/settings/repository");
  const { createSpot } = await import("@/lib/spots/repository");

  const userId = await createUser(name);
  const spot = await createSpot({ userId, name, lat: 39, lng: -9 });
  const { calendarTag } = await getOrCreateSettings(userId);
  return {
    userId,
    sync: (now: Date, sessionStarts: Date[]) =>
      syncCalendarBlocks({
        client: googleCalendarClient("token", calendarTag),
        userId,
        calendarId: "shared",
        sessions: sessionStarts.map(
          (startUtc): SessionEvent => ({
            spotId: spot.id,
            title: name,
            description: "",
            startUtc,
            endUtc: new Date(startUtc.getTime() + 2 * HOUR_MS),
            status: "green",
            timeZone: "UTC",
          }),
        ),
        now,
        until: new Date(now.getTime() + 11 * DAY_MS),
        keepSpotIds: new Set(),
      }),
  };
}

async function blocksOf(userId: string) {
  const { eq } = await import("drizzle-orm");
  const { db } = await import("@/lib/db");
  const { calendarBlock } = await import("@/lib/db/schema");
  return db.select().from(calendarBlock).where(eq(calendarBlock.userId, userId));
}

describe("two users with one calendar", () => {
  it("never touches the events and blocks of the other user", async () => {
    const google = stubGoogleCalendar();
    const anna = await createSurfer("anna");
    const ben = await createSurfer("ben");
    const start = after(5 * HOUR_MS);

    await anna.sync(NOW, [start]);
    expect(await ben.sync(NOW, [])).toMatchObject({ deleted: 0 });
    expect(google.titles()).toEqual(["anna"]);

    await ben.sync(NOW, [start]);
    expect(await ben.sync(NOW, [])).toMatchObject({ deleted: 1 });
    expect(google.titles()).toEqual(["anna"]);
    expect(await blocksOf(anna.userId)).toHaveLength(1);
  });

  it("only deletes blocks of its own user, even with the same event id", async () => {
    stubGoogleCalendar();
    const carl = await createSurfer("carl");
    const dora = await createSurfer("dora");
    await carl.sync(NOW, [after(5 * HOUR_MS)]);
    stubGoogleCalendar(); // A second calendar service that counts from 1 again.
    await dora.sync(NOW, [after(5 * HOUR_MS)]);
    expect(await dora.sync(NOW, [])).toMatchObject({ deleted: 1 });
    expect(await blocksOf(carl.userId)).toHaveLength(1);
  });
});

describe("events the user moved", () => {
  it("survive a move beyond the planned days and back into them", async () => {
    const google = stubGoogleCalendar();
    const surfer = await createSurfer("far");
    await surfer.sync(NOW, [after(5 * HOUR_MS)]);
    google.move([...google.events.values()][0], after(14 * DAY_MS));

    await surfer.sync(after(HOUR_MS), []);
    // Five days later the event is within the planned days again.
    expect(await surfer.sync(after(5 * DAY_MS), [])).toMatchObject({ deleted: 0 });
    expect(google.titles()).toEqual(["far"]);
    expect(await blocksOf(surfer.userId)).toMatchObject([
      { startTime: after(14 * DAY_MS), lockedByUser: true },
    ]);
  });

  it("survive a move after their original end", async () => {
    const google = stubGoogleCalendar();
    const surfer = await createSurfer("late");
    await surfer.sync(NOW, [after(HOUR_MS)]);
    google.move([...google.events.values()][0], after(26 * HOUR_MS));

    expect(await surfer.sync(after(4 * HOUR_MS), [])).toMatchObject({ deleted: 0 });
    expect(google.titles()).toEqual(["late"]);
    expect(await blocksOf(surfer.userId)).toMatchObject([
      { startTime: after(26 * HOUR_MS), lockedByUser: true },
    ]);
  });
});
