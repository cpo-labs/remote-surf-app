import { randomUUID } from "node:crypto";

import { and, eq, gt, isNotNull, lt } from "drizzle-orm";

import type {
  CalendarClient,
  CalendarSummary,
  ManagedEvent,
} from "@/lib/calendar/types";
import { db } from "@/lib/db";
import { calendarBlock, type CalendarBlock } from "@/lib/db/schema";

export const DEMO_CALENDAR: CalendarSummary = {
  id: "demo-surf",
  summary: "Surf sessions",
  primary: false,
};

/**
 * Calendar for demo mode. The sync records every session in the local
 * database anyway, so this client only hands out ids and reads them back.
 */
export function demoCalendarClient(userId: string): CalendarClient {
  return {
    async listCalendars() {
      return [
        DEMO_CALENDAR,
        { id: "demo-private", summary: "Private", primary: true },
      ];
    },
    async createCalendar() {
      return DEMO_CALENDAR;
    },
    async listManagedEvents(calendarId, { from, to }) {
      const rows = await db
        .select()
        .from(calendarBlock)
        .where(
          and(
            eq(calendarBlock.userId, userId),
            eq(calendarBlock.googleCalendarId, calendarId),
            isNotNull(calendarBlock.googleEventId),
            gt(calendarBlock.endTime, from),
            lt(calendarBlock.startTime, to),
          ),
        );
      return rows.map(toManagedEvent);
    },
    async getManagedEvent(calendarId, id) {
      const [row] = await db
        .select()
        .from(calendarBlock)
        .where(
          and(
            eq(calendarBlock.userId, userId),
            eq(calendarBlock.googleCalendarId, calendarId),
            eq(calendarBlock.googleEventId, id),
          ),
        );
      return row ? toManagedEvent(row) : null;
    },
    async createEvent() {
      return { id: `demo-${randomUUID()}` };
    },
    async updateEvent() {},
    async deleteEvent() {},
  };
}

/** Nobody can move an event here, so it always is where it was planned. */
function toManagedEvent(row: CalendarBlock): ManagedEvent {
  return {
    id: row.googleEventId ?? row.id,
    spotId: row.spotId,
    start: row.startTime,
    end: row.endTime,
    plannedStart: row.startTime,
    plannedEnd: row.endTime,
  };
}
