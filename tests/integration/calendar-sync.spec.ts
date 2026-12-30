import { beforeEach, describe, expect, it } from "vitest";

import type {
  CalendarClient,
  ManagedEvent,
  SessionEvent,
} from "@/lib/calendar/types";

import { createUser, setUpTestDatabase } from "../fixtures/database";

setUpTestDatabase();

const HOUR_MS = 60 * 60 * 1000;
const NOW = new Date("2026-05-20T05:00:00Z");
const CALENDAR = "calendar-a";

/** Google Calendar in memory. */
class FakeCalendar implements CalendarClient {
  calendars = new Map<string, Map<string, ManagedEvent>>();
  failOnCreate = false;
  private nextId = 1;

  events(calendarId = CALENDAR): Map<string, ManagedEvent> {
    const events = this.calendars.get(calendarId) ?? new Map();
    this.calendars.set(calendarId, events);
    return events;
  }
  async listCalendars() {
    return [];
  }
  async createCalendar(summary: string) {
    return { id: summary, summary, primary: false };
  }
  async listManagedEvents(calendarId: string, range: { from: Date; to: Date }) {
    return [...this.events(calendarId).values()]
      .filter((e) => e.end > range.from && e.start < range.to)
      .map((e) => ({ ...e }));
  }
  async getManagedEvent(calendarId: string, id: string) {
    const event = this.events(calendarId).get(id);
    return event ? { ...event } : null;
  }
  async createEvent(calendarId: string, event: SessionEvent) {
    if (this.failOnCreate) throw new Error("quota");
    const id = `event-${this.nextId++}`;
    this.write(calendarId, id, event);
    return { id };
  }
  async updateEvent(calendarId: string, id: string, event: SessionEvent) {
    this.write(calendarId, id, event);
  }
  async deleteEvent(calendarId: string, id: string) {
    this.events(calendarId).delete(id);
  }
  private write(calendarId: string, id: string, event: SessionEvent) {
    this.events(calendarId).set(id, {
      id,
      spotId: event.spotId,
      start: event.startUtc,
      end: event.endUtc,
      plannedStart: event.startUtc,
      plannedEnd: event.endUtc,
    });
  }
}

let calendar: FakeCalendar;
let userId: string;
let spotId: string;
let users = 0;

beforeEach(async () => {
  const { createSpot } = await import("@/lib/spots/repository");
  calendar = new FakeCalendar();
  userId = await createUser(`surfer-${users++}`);
  spotId = (await createSpot({ userId, name: "Spot", lat: 39, lng: -9 })).id;
});

function sessionAt(hoursFromNow: number, status: "green" | "yellow" = "green") {
  const startUtc = new Date(NOW.getTime() + hoursFromNow * HOUR_MS);
  return {
    spotId,
    title: "Surf: Spot",
    description: "",
    startUtc,
    endUtc: new Date(startUtc.getTime() + 2 * HOUR_MS),
    status,
    timeZone: "Europe/Lisbon",
  } satisfies SessionEvent;
}

async function sync(
  sessions: SessionEvent[],
  options: { now?: Date; calendarId?: string; keep?: string[] } = {},
) {
  const { syncCalendarBlocks } = await import("@/lib/calendar/sync");
  return syncCalendarBlocks({
    client: calendar,
    userId,
    calendarId: options.calendarId ?? CALENDAR,
    sessions,
    now: options.now ?? NOW,
    until: new Date(NOW.getTime() + 240 * HOUR_MS),
    keepSpotIds: new Set(options.keep),
  });
}

async function savedBlocks() {
  const { eq } = await import("drizzle-orm");
  const { db } = await import("@/lib/db");
  const { calendarBlock } = await import("@/lib/db/schema");
  return db.select().from(calendarBlock).where(eq(calendarBlock.userId, userId));
}

describe("syncCalendarBlocks", () => {
  it("creates once and only updates after that", async () => {
    const sessions = [sessionAt(3), sessionAt(27)];
    expect(await sync(sessions)).toMatchObject({ created: 2, updated: 0 });
    expect(await sync(sessions)).toMatchObject({
      created: 0,
      updated: 2,
      deleted: 0,
      errors: [],
    });
    expect(calendar.events().size).toBe(2);
    expect(await savedBlocks()).toHaveLength(2);
  });

  it("removes sessions that no longer fit, even when none is left", async () => {
    await sync([sessionAt(3), sessionAt(27)]);
    expect(await sync([sessionAt(27)])).toMatchObject({ deleted: 1 });
    expect(await sync([])).toMatchObject({ deleted: 1 });
    expect(calendar.events().size).toBe(0);
    expect(await savedBlocks()).toHaveLength(0);
  });

  it("keeps the plan of a spot without a forecast", async () => {
    await sync([sessionAt(3)]);
    expect(await sync([], { keep: [spotId] })).toMatchObject({ deleted: 0 });
    expect(calendar.events().size).toBe(1);
  });

  it("leaves an event alone that the user moved", async () => {
    await sync([sessionAt(3)]);
    const [event] = calendar.events().values();
    event!.start = new Date(NOW.getTime() + 4 * HOUR_MS);
    event!.end = new Date(NOW.getTime() + 7 * HOUR_MS);

    // The original time overlaps with the moved event, so nothing is added.
    expect(await sync([sessionAt(3)])).toMatchObject({ created: 0, updated: 0 });
    expect(await sync([])).toMatchObject({ deleted: 0 });
    expect([...calendar.events().values()]).toEqual([event]);
    expect(await savedBlocks()).toMatchObject([
      { lockedByUser: true, startTime: event!.start },
    ]);
  });

  it("does not touch a session that has started", async () => {
    await sync([sessionAt(1)]);
    const during = new Date(NOW.getTime() + 2 * HOUR_MS);
    expect(await sync([], { now: during })).toMatchObject({ deleted: 0 });
    expect(calendar.events().size).toBe(1);
  });

  it("moves to the new calendar when the user picks another one", async () => {
    await sync([sessionAt(3)]);
    await sync([sessionAt(3)], { calendarId: "calendar-b" });
    expect(calendar.events().size).toBe(0);
    expect(calendar.events("calendar-b").size).toBe(1);
    expect(await savedBlocks()).toMatchObject([
      { googleCalendarId: "calendar-b" },
    ]);
  });

  it("leaves a moved event in the old calendar", async () => {
    await sync([sessionAt(3)]);
    const [event] = calendar.events().values();
    event!.start = new Date(NOW.getTime() + 4 * HOUR_MS);
    await sync([], { calendarId: "calendar-b" });
    expect(calendar.events().size).toBe(1);
    expect(await savedBlocks()).toMatchObject([{ lockedByUser: true }]);
  });

  it("forgets an event that the user deleted", async () => {
    await sync([sessionAt(3)]);
    calendar.events().clear();
    expect(await sync([])).toMatchObject({ deleted: 0, errors: [] });
    expect(await savedBlocks()).toHaveLength(0);
  });

  it("reports failures and saves nothing for them", async () => {
    calendar.failOnCreate = true;
    const result = await sync([sessionAt(3)]);
    expect(result.created).toBe(0);
    expect(result.errors[0]).toContain("quota");
    expect(await savedBlocks()).toHaveLength(0);
  });
});
