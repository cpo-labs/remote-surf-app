// Barrel-Export fuer den Google-Calendar-Adapter.

export { calendarClient } from "./client";
export { listCalendars } from "./calendars";
export { deleteEvent, listOwnEvents, upsertEvent } from "./events";
export { syncCalendarBlocks } from "./sync";
export type { SyncBlockInput, SyncResult } from "./sync";
export type {
  CalendarBlockStatus,
  CalendarEventInput,
  CalendarEventResult,
  CalendarSummary,
  FetchedCalendarEvent,
} from "./types";
