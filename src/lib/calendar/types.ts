// Public types fuer den Google-Calendar-Adapter.
//
// Diese Shapes sind bewusst unabhaengig vom googleapis-SDK gehalten, damit
// der Rest der App (Sync-Engine, UI, MCP-Layer) nicht auf das SDK-Typsystem
// angewiesen ist und wir die Quelle bei Bedarf austauschen koennten.

export type CalendarBlockStatus = "green" | "yellow";

export interface CalendarSummary {
  id: string;
  summary: string;
  primary?: boolean;
  timeZone?: string;
  backgroundColor?: string;
}

export interface CalendarEventInput {
  calendarId: string;
  startUtc: Date;
  endUtc: Date;
  title: string;
  description?: string;
  /** Google color IDs 1-11. */
  colorId?: string;
  status: CalendarBlockStatus;
  /**
   * IANA timezone name to attach to event.start/end (e.g. `"Europe/Lisbon"`).
   * Google Calendar will then render the event at the spot's wall-clock time
   * regardless of the viewer's own timezone — consistent with where the
   * surf session actually happens. Defaults to `"UTC"` when omitted.
   */
  timeZone?: string;
  /** Marker key gespeichert in event.extendedProperties.private. */
  extendedPropertyKey: string;
  extendedPropertyValue: string;
  /** Zusaetzliche private extended properties (z.B. spotId). */
  extraExtendedProperties?: Record<string, string>;
}

export interface CalendarEventResult {
  googleEventId: string;
  htmlLink?: string;
}

export interface FetchedCalendarEvent {
  id: string;
  start: Date;
  end: Date;
  summary: string;
  extendedProperties?: Record<string, string>;
}
