export interface CalendarSummary {
  id: string;
  summary: string;
  primary: boolean;
}

/** A session as it should appear in the calendar. */
export interface SessionEvent {
  spotId: string;
  title: string;
  description: string;
  startUtc: Date;
  endUtc: Date;
  /** Green blocks the time, yellow shows as free so others can book over it. */
  status: "green" | "yellow";
  /** IANA zone the calendar displays the times in. */
  timeZone: string;
}

/** An event that remote-surf created earlier for this user. */
export interface ManagedEvent {
  id: string;
  spotId: string;
  start: Date;
  end: Date;
  /** The times we wrote. If they differ from the ones above, the user moved it. */
  plannedStart: Date;
  plannedEnd: Date;
}

/**
 * What the sync needs from a calendar. Google is one, the demo another. A
 * client belongs to one user. Events of anybody else must stay invisible to
 * it, even if they were written by remote-surf into the same calendar.
 */
export interface CalendarClient {
  listCalendars(): Promise<CalendarSummary[]>;
  createCalendar(summary: string, description: string): Promise<CalendarSummary>;
  listManagedEvents(
    calendarId: string,
    range: { from: Date; to: Date },
  ): Promise<ManagedEvent[]>;
  /** Null if the event is gone or does not belong to this user. */
  getManagedEvent(calendarId: string, id: string): Promise<ManagedEvent | null>;
  createEvent(calendarId: string, event: SessionEvent): Promise<{ id: string }>;
  updateEvent(calendarId: string, id: string, event: SessionEvent): Promise<void>;
  /** Does nothing if the event is gone or does not belong to this user. */
  deleteEvent(calendarId: string, id: string): Promise<void>;
}
