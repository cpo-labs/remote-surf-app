import type { calendar_v3 } from "googleapis";

import { calendarClient } from "./client";
import type {
  CalendarEventInput,
  CalendarEventResult,
  FetchedCalendarEvent,
} from "./types";

// ─── Helpers ────────────────────────────────────────────────────────────────

function buildEventBody(
  input: CalendarEventInput,
): calendar_v3.Schema$Event {
  const privateProps: Record<string, string> = {
    ...(input.extraExtendedProperties ?? {}),
    [input.extendedPropertyKey]: input.extendedPropertyValue,
  };

  // We always send the canonical UTC ISO for the instant — Google honours
  // that. The `timeZone` field controls only how the event is RENDERED to
  // the viewer; we pin it to the spot's IANA timezone so the calendar shows
  // wall-clock time at the surf spot, not at the user's current location.
  const timeZone = input.timeZone ?? "UTC";

  return {
    summary: input.title,
    description: input.description,
    start: {
      dateTime: input.startUtc.toISOString(),
      timeZone,
    },
    end: {
      dateTime: input.endUtc.toISOString(),
      timeZone,
    },
    colorId: input.colorId,
    // 'transparent' = "Free" in Google → ueberbuchbar (gelb)
    // 'opaque'      = "Busy" → nicht ueberbuchbar (gruen)
    transparency: input.status === "yellow" ? "transparent" : "opaque",
    extendedProperties: {
      private: privateProps,
    },
  };
}

function parseEventTimestamp(
  ts: calendar_v3.Schema$EventDateTime | undefined,
): Date | null {
  if (!ts) return null;
  const raw = ts.dateTime ?? ts.date;
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ─── Upsert ─────────────────────────────────────────────────────────────────

export async function upsertEvent(args: {
  accessToken: string;
  input: CalendarEventInput;
  existingEventId?: string;
}): Promise<CalendarEventResult> {
  const { accessToken, input, existingEventId } = args;
  const calendar = calendarClient(accessToken);
  const requestBody = buildEventBody(input);

  const res = existingEventId
    ? await calendar.events.patch({
        calendarId: input.calendarId,
        eventId: existingEventId,
        requestBody,
      })
    : await calendar.events.insert({
        calendarId: input.calendarId,
        requestBody,
      });

  const event = res.data;
  if (!event.id) {
    throw new Error("Google Calendar returned event without id");
  }

  return {
    googleEventId: event.id,
    htmlLink: event.htmlLink ?? undefined,
  };
}

// ─── Delete ─────────────────────────────────────────────────────────────────

export async function deleteEvent(args: {
  accessToken: string;
  calendarId: string;
  eventId: string;
}): Promise<void> {
  const { accessToken, calendarId, eventId } = args;
  const calendar = calendarClient(accessToken);
  await calendar.events.delete({ calendarId, eventId });
}

// ─── List own events (gefiltert per extended property) ─────────────────────

export async function listOwnEvents(args: {
  accessToken: string;
  calendarId: string;
  timeMinUtc: Date;
  timeMaxUtc: Date;
  extendedPropertyKey: string;
  extendedPropertyValue: string;
}): Promise<FetchedCalendarEvent[]> {
  const {
    accessToken,
    calendarId,
    timeMinUtc,
    timeMaxUtc,
    extendedPropertyKey,
    extendedPropertyValue,
  } = args;

  const calendar = calendarClient(accessToken);

  const collected: FetchedCalendarEvent[] = [];
  let pageToken: string | undefined;

  do {
    const res = await calendar.events.list({
      calendarId,
      timeMin: timeMinUtc.toISOString(),
      timeMax: timeMaxUtc.toISOString(),
      privateExtendedProperty: [
        `${extendedPropertyKey}=${extendedPropertyValue}`,
      ],
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 250,
      pageToken,
    });

    const items = res.data.items ?? [];
    for (const item of items) {
      if (!item.id) continue;
      const start = parseEventTimestamp(item.start ?? undefined);
      const end = parseEventTimestamp(item.end ?? undefined);
      if (!start || !end) continue;

      const privateProps = item.extendedProperties?.private;
      const normalisedProps: Record<string, string> | undefined = privateProps
        ? Object.fromEntries(
            Object.entries(privateProps).filter(
              (entry): entry is [string, string] =>
                typeof entry[1] === "string",
            ),
          )
        : undefined;

      collected.push({
        id: item.id,
        start,
        end,
        summary: item.summary ?? "",
        extendedProperties: normalisedProps,
      });
    }

    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return collected;
}
