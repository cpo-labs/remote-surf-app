import { z } from "zod";

import { GOOGLE_NOT_CONNECTED_ERROR } from "./errors";
import type {
  CalendarClient,
  CalendarSummary,
  ManagedEvent,
  SessionEvent,
} from "./types";

const API_URL = "https://www.googleapis.com/calendar/v3";
const TIMEOUT_MS = 15_000;

/** Private properties of our events. Users never see them. */
const PROPERTY = {
  owner: "remoteSurfOwner",
  spotId: "remoteSurfSpotId",
  start: "remoteSurfStart",
  end: "remoteSurfEnd",
} as const;

const COLOR_ID = { green: "2", yellow: "5" } as const;

const calendarSchema = z.object({
  id: z.string(),
  summary: z.string().default(""),
  primary: z.boolean().default(false),
});

/** `date` instead of `dateTime` once the user made it an all-day event. */
const eventTimeSchema = z
  .object({ dateTime: z.string().optional(), date: z.string().optional() })
  .optional();

const eventSchema = z.object({
  id: z.string(),
  status: z.string().optional(),
  start: eventTimeSchema,
  end: eventTimeSchema,
  extendedProperties: z
    .object({ private: z.record(z.string(), z.string()).optional() })
    .optional(),
});

const eventListSchema = z.object({
  nextPageToken: z.string().optional(),
  items: z.array(eventSchema).default([]),
});

/**
 * Google Calendar over its REST API. `ownerTag` identifies the user in this
 * installation. It is written into every event, and events without it are
 * never returned, changed or deleted.
 */
export function googleCalendarClient(
  accessToken: string,
  ownerTag: string,
): CalendarClient {
  async function request(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<Response> {
    const response = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return response;
    if (response.status === 401) throw new Error(GOOGLE_NOT_CONNECTED_ERROR);
    if (response.status === 404 || response.status === 410) throw new NotFound();
    const text = await response.text().catch(() => "");
    // The user did not grant all permissions on Google's consent screen.
    if (/insufficientPermissions|insufficient authentication scopes/.test(text)) {
      throw new Error(GOOGLE_NOT_CONNECTED_ERROR);
    }
    throw new Error(
      `Google Calendar returned ${response.status}: ${text.slice(0, 200)}`,
    );
  }

  const eventsPath = (calendarId: string) =>
    `/calendars/${encodeURIComponent(calendarId)}/events`;
  const eventPath = (calendarId: string, id: string) =>
    `${eventsPath(calendarId)}/${encodeURIComponent(id)}`;

  function toManagedEvent(event: z.infer<typeof eventSchema>): ManagedEvent | null {
    const properties = event.extendedProperties?.private;
    const spotId = properties?.[PROPERTY.spotId];
    const start = event.start?.dateTime ?? event.start?.date;
    const end = event.end?.dateTime ?? event.end?.date;
    if (properties?.[PROPERTY.owner] !== ownerTag) return null;
    // Google keeps deleted events around as "cancelled".
    if (event.status === "cancelled" || !spotId || !start || !end) return null;
    return {
      id: event.id,
      spotId,
      start: new Date(start),
      end: new Date(end),
      plannedStart: new Date(properties[PROPERTY.start] ?? Number.NaN),
      plannedEnd: new Date(properties[PROPERTY.end] ?? Number.NaN),
    };
  }

  function toBody(event: SessionEvent) {
    const start = event.startUtc.toISOString();
    const end = event.endUtc.toISOString();
    return {
      summary: event.title,
      description: event.description,
      start: { dateTime: start, timeZone: event.timeZone },
      end: { dateTime: end, timeZone: event.timeZone },
      colorId: COLOR_ID[event.status],
      transparency: event.status === "yellow" ? "transparent" : "opaque",
      extendedProperties: {
        private: {
          [PROPERTY.owner]: ownerTag,
          [PROPERTY.spotId]: event.spotId,
          [PROPERTY.start]: start,
          [PROPERTY.end]: end,
        },
      },
    };
  }

  async function getManagedEvent(
    calendarId: string,
    id: string,
  ): Promise<ManagedEvent | null> {
    try {
      const response = await request("GET", eventPath(calendarId, id));
      return toManagedEvent(eventSchema.parse(await response.json()));
    } catch (error: unknown) {
      if (error instanceof NotFound) return null;
      throw error;
    }
  }

  return {
    async listCalendars(): Promise<CalendarSummary[]> {
      // Only calendars the user may write to.
      const response = await request(
        "GET",
        "/users/me/calendarList?maxResults=250&minAccessRole=writer",
      );
      return z
        .object({ items: z.array(calendarSchema).default([]) })
        .parse(await response.json())
        .items.sort(
          (a, b) =>
            Number(b.primary) - Number(a.primary) ||
            a.summary.localeCompare(b.summary),
        );
    },

    async createCalendar(summary, description) {
      const response = await request("POST", "/calendars", {
        summary,
        description,
      });
      return calendarSchema.parse(await response.json());
    },

    async listManagedEvents(calendarId, { from, to }): Promise<ManagedEvent[]> {
      const events: ManagedEvent[] = [];
      let pageToken: string | undefined;
      do {
        const params = new URLSearchParams({
          timeMin: from.toISOString(),
          timeMax: to.toISOString(),
          privateExtendedProperty: `${PROPERTY.owner}=${ownerTag}`,
          singleEvents: "true",
          maxResults: "250",
        });
        if (pageToken) params.set("pageToken", pageToken);
        const response = await request("GET", `${eventsPath(calendarId)}?${params}`);
        const page = eventListSchema.parse(await response.json());
        for (const item of page.items) {
          const event = toManagedEvent(item);
          if (event) events.push(event);
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
      return events;
    },

    getManagedEvent,

    async createEvent(calendarId, event) {
      const response = await request("POST", eventsPath(calendarId), toBody(event));
      return z.object({ id: z.string() }).parse(await response.json());
    },

    async updateEvent(calendarId, id, event) {
      await request("PATCH", eventPath(calendarId, id), toBody(event));
    },

    async deleteEvent(calendarId, id) {
      // Ids can come from the database, so make sure the event is still ours.
      if (!(await getManagedEvent(calendarId, id))) return;
      try {
        await request("DELETE", eventPath(calendarId, id));
      } catch (error: unknown) {
        if (!(error instanceof NotFound)) throw error;
      }
    },
  };
}

class NotFound extends Error {
  override message = "Google Calendar does not know this calendar or event";
}
