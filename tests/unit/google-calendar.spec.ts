import { afterEach, describe, expect, it, vi } from "vitest";

import { isGoogleNotConnectedError } from "@/lib/calendar/errors";
import { googleCalendarClient } from "@/lib/calendar/google";
import type { SessionEvent } from "@/lib/calendar/types";

const SESSION: SessionEvent = {
  spotId: "spot-1",
  title: "Surf: Ericeira",
  description: "Swell",
  startUtc: new Date("2026-05-20T07:00:00Z"),
  endUtc: new Date("2026-05-20T09:00:00Z"),
  status: "yellow",
  timeZone: "Europe/Lisbon",
};

function respondWith(...responses: Response[]) {
  const mock = vi.fn(async (url: string, init: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error(`Unexpected ${init.method} ${url}`);
    return next;
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => vi.unstubAllGlobals());

describe("googleCalendarClient", () => {
  const client = googleCalendarClient("token", "tag-1");

  it("creates a marked event in the zone of the spot", async () => {
    const fetch = respondWith(Response.json({ id: "event-1" }));
    expect(await client.createEvent("me@group", SESSION)).toEqual({ id: "event-1" });

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(
      "https://www.googleapis.com/calendar/v3/calendars/me%40group/events",
    );
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ authorization: "Bearer token" });
    expect(JSON.parse(String(init.body))).toMatchObject({
      summary: "Surf: Ericeira",
      start: { dateTime: "2026-05-20T07:00:00.000Z", timeZone: "Europe/Lisbon" },
      transparency: "transparent",
      extendedProperties: {
        private: {
          remoteSurfOwner: "tag-1",
          remoteSurfSpotId: "spot-1",
          remoteSurfStart: "2026-05-20T07:00:00.000Z",
          remoteSurfEnd: "2026-05-20T09:00:00.000Z",
        },
      },
    });
  });

  it("reads all pages and skips events it cannot use", async () => {
    const event = (id: string, extra: object) => ({
      id,
      start: { dateTime: "2026-05-20T09:00:00+01:00" },
      end: { dateTime: "2026-05-20T11:00:00+01:00" },
      ...extra,
    });
    const properties = {
      remoteSurfOwner: "tag-1",
      remoteSurfSpotId: "spot-1",
      remoteSurfStart: "2026-05-20T07:00:00.000Z",
      remoteSurfEnd: "2026-05-20T09:00:00.000Z",
    };
    const ours = { extendedProperties: { private: properties } };
    const foreign = {
      extendedProperties: { private: { ...properties, remoteSurfOwner: "tag-2" } },
    };
    const fetch = respondWith(
      Response.json({ items: [event("a", ours)], nextPageToken: "page-2" }),
      Response.json({ items: [event("b", {}), event("c", foreign), { id: "no-time", ...ours }] }),
    );
    const events = await client.listManagedEvents("cal", {
      from: new Date("2026-05-20T00:00:00Z"),
      to: new Date("2026-05-30T00:00:00Z"),
    });
    expect(events).toEqual([
      {
        id: "a",
        spotId: "spot-1",
        start: new Date("2026-05-20T08:00:00Z"),
        end: new Date("2026-05-20T10:00:00Z"),
        plannedStart: SESSION.startUtc,
        plannedEnd: SESSION.endUtc,
      },
    ]);
    expect(fetch.mock.calls[0]?.[0]).toContain("remoteSurfOwner%3Dtag-1");
    expect(fetch.mock.calls[1]?.[0]).toContain("pageToken=page-2");
  });

  it("puts the main calendar first", async () => {
    respondWith(
      Response.json({
        items: [
          { id: "1", summary: "Work" },
          { id: "2", summary: "Zoe", primary: true },
          { id: "3", summary: "Surf" },
        ],
      }),
    );
    const calendars = await client.listCalendars();
    expect(calendars.map((c) => c.summary)).toEqual(["Zoe", "Surf", "Work"]);
  });

  it("treats a missing event as deleted", async () => {
    respondWith(new Response(null, { status: 410 }));
    await expect(client.deleteEvent("cal", "gone")).resolves.toBeUndefined();
  });

  it("does not delete the event of somebody else", async () => {
    // Any second request would fail the test.
    respondWith(
      Response.json({
        id: "theirs",
        start: { dateTime: "2026-05-20T07:00:00Z" },
        end: { dateTime: "2026-05-20T09:00:00Z" },
        extendedProperties: {
          private: { remoteSurfOwner: "tag-2", remoteSurfSpotId: "spot-2" },
        },
      }),
    );
    await expect(client.deleteEvent("cal", "theirs")).resolves.toBeUndefined();
  });

  it("recognizes a missing permission", async () => {
    respondWith(
      new Response("Request had insufficient authentication scopes.", { status: 403 }),
    );
    const error = await client.listCalendars().catch((e: Error) => e.message);
    expect(isGoogleNotConnectedError(String(error))).toBe(true);
  });

  it("recognizes an expired login", async () => {
    respondWith(new Response(null, { status: 401 }));
    const error = await client.listCalendars().catch((e: Error) => e.message);
    expect(isGoogleNotConnectedError(String(error))).toBe(true);
  });

  it("passes other errors on", async () => {
    respondWith(new Response("quota", { status: 403 }));
    await expect(client.listCalendars()).rejects.toThrow("403: quota");
  });
});
