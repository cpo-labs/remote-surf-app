import {
  deleteBlockById,
  loadDbBlocksInRange,
  persistBlock,
} from "./db-blocks";
import { deleteEvent, listOwnEvents, upsertEvent } from "./events";
import type {
  CalendarBlockStatus,
  CalendarEventInput,
  FetchedCalendarEvent,
} from "./types";

// ─── Konstanten ─────────────────────────────────────────────────────────────

/** Marker, mit dem wir unsere eigenen Events im Kalender wiederfinden. */
const REMOTE_SURF_MARKER_KEY = "remoteSurf";
const REMOTE_SURF_MARKER_VALUE = "true";
const SPOT_ID_KEY = "remoteSurfSpotId";

/** Google color IDs — siehe Brief. */
const COLOR_ID_GREEN = "2"; // Sage
const COLOR_ID_YELLOW = "5"; // Banana

const DESCRIPTION_FOOTER = "— managed by remote-surf";

// ─── Public API ─────────────────────────────────────────────────────────────

export interface SyncBlockInput {
  spotName: string;
  startUtc: Date;
  endUtc: Date;
  status: CalendarBlockStatus;
  spotId: string;
  matchScoreId?: string;
  /** Optionaler Forecast-Summary-Text, kommt in die Event-Description. */
  forecastSummary?: string;
  /**
   * Spot timezone (IANA name). Forwarded to the Google event so it renders
   * at the spot's wall-clock time. Falls back to UTC when omitted.
   */
  timeZone?: string;
}

export interface SyncResult {
  created: number;
  updated: number;
  deleted: number;
  errors: string[];
}

export async function syncCalendarBlocks(args: {
  accessToken: string;
  userId: string;
  calendarId: string;
  blocks: SyncBlockInput[];
}): Promise<SyncResult> {
  const { accessToken, userId, calendarId, blocks } = args;
  const result: SyncResult = {
    created: 0,
    updated: 0,
    deleted: 0,
    errors: [],
  };

  if (blocks.length === 0) {
    // Wenn keine Blocks geliefert wurden, fassen wir bewusst nichts an —
    // sonst loescht ein leerer Sync-Lauf alle Forecast-Blocker. Falls das
    // explizit gewuenscht ist, muss der Caller die Aufrufer-Logik aendern.
    return result;
  }

  const range = computeTimeRange(blocks);

  // ── Existing Events von Google holen ─────────────────────────────────────
  let existingEvents: FetchedCalendarEvent[] = [];
  try {
    existingEvents = await listOwnEvents({
      accessToken,
      calendarId,
      timeMinUtc: range.min,
      timeMaxUtc: range.max,
      extendedPropertyKey: REMOTE_SURF_MARKER_KEY,
      extendedPropertyValue: REMOTE_SURF_MARKER_VALUE,
    });
  } catch (error: unknown) {
    result.errors.push(`listOwnEvents failed: ${getErrorMessage(error)}`);
    return result;
  }

  // ── Existing CalendarBlock-Rows aus DB im Range ──────────────────────────
  const existingDbBlocks = await loadDbBlocksInRange({
    userId,
    rangeMin: range.min,
    rangeMax: range.max,
  });

  const existingEventsByKey = indexEvents(existingEvents);
  const existingDbBlocksByEventId = new Map(
    existingDbBlocks
      .filter((b) => b.googleEventId)
      .map((b) => [b.googleEventId as string, b] as const),
  );

  const touchedEventIds = new Set<string>();

  // ── Pro Block: create oder update ────────────────────────────────────────
  for (const block of blocks) {
    const key = makeMatchKey(block.spotId, block.startUtc);
    const existing = existingEventsByKey.get(key);

    try {
      if (existing) {
        touchedEventIds.add(existing.id);

        // Lock-Check: wenn der zugehoerige DB-Block lockedByUser=true ist,
        // niemals das Event veraendern.
        const dbBlock = existingDbBlocksByEventId.get(existing.id);
        if (dbBlock?.lockedByUser) {
          continue;
        }

        await upsertEvent({
          accessToken,
          existingEventId: existing.id,
          input: buildEventInput({ calendarId, block }),
        });
        result.updated += 1;

        await persistBlock({
          userId,
          calendarId,
          spotId: block.spotId,
          startUtc: block.startUtc,
          endUtc: block.endUtc,
          status: block.status,
          matchScoreId: block.matchScoreId,
          googleEventId: existing.id,
          existingId: dbBlock?.id,
        });
      } else {
        const created = await upsertEvent({
          accessToken,
          input: buildEventInput({ calendarId, block }),
        });
        result.created += 1;
        touchedEventIds.add(created.googleEventId);

        await persistBlock({
          userId,
          calendarId,
          spotId: block.spotId,
          startUtc: block.startUtc,
          endUtc: block.endUtc,
          status: block.status,
          matchScoreId: block.matchScoreId,
          googleEventId: created.googleEventId,
        });
      }
    } catch (error: unknown) {
      result.errors.push(
        `upsert failed for spot=${block.spotId} start=${block.startUtc.toISOString()}: ${getErrorMessage(error)}`,
      );
    }
  }

  // ── Stale Events loeschen (existieren in Google, aber nicht in blocks) ──
  for (const event of existingEvents) {
    if (touchedEventIds.has(event.id)) continue;

    const dbBlock = existingDbBlocksByEventId.get(event.id);
    if (dbBlock?.lockedByUser) continue;

    try {
      await deleteEvent({ accessToken, calendarId, eventId: event.id });
      result.deleted += 1;
      if (dbBlock) await deleteBlockById(dbBlock.id);
    } catch (error: unknown) {
      result.errors.push(
        `delete failed for eventId=${event.id}: ${getErrorMessage(error)}`,
      );
    }
  }

  return result;
}

// ─── Internals ──────────────────────────────────────────────────────────────

function computeTimeRange(blocks: SyncBlockInput[]): {
  min: Date;
  max: Date;
} {
  let minMs = blocks[0].startUtc.getTime();
  let maxMs = blocks[0].endUtc.getTime();
  for (const b of blocks) {
    if (b.startUtc.getTime() < minMs) minMs = b.startUtc.getTime();
    if (b.endUtc.getTime() > maxMs) maxMs = b.endUtc.getTime();
  }
  return { min: new Date(minMs), max: new Date(maxMs) };
}

function indexEvents(
  events: FetchedCalendarEvent[],
): Map<string, FetchedCalendarEvent> {
  const map = new Map<string, FetchedCalendarEvent>();
  for (const e of events) {
    const spotId = e.extendedProperties?.[SPOT_ID_KEY];
    if (!spotId) continue;
    const key = makeMatchKey(spotId, e.start);
    map.set(key, e);
  }
  return map;
}

function makeMatchKey(spotId: string, start: Date): string {
  return `${spotId}|${start.getTime()}`;
}

function buildEventInput(args: {
  calendarId: string;
  block: SyncBlockInput;
}): CalendarEventInput {
  const { calendarId, block } = args;
  const description = block.forecastSummary
    ? `${block.forecastSummary}\n\n${DESCRIPTION_FOOTER}`
    : DESCRIPTION_FOOTER;

  return {
    calendarId,
    startUtc: block.startUtc,
    endUtc: block.endUtc,
    // Emoji ist Marker fuer den User im Kalender (laut Brief explizit erlaubt).
    title: `\u{1F3C4} ${block.spotName}`,
    description,
    colorId: block.status === "green" ? COLOR_ID_GREEN : COLOR_ID_YELLOW,
    status: block.status,
    timeZone: block.timeZone,
    extendedPropertyKey: REMOTE_SURF_MARKER_KEY,
    extendedPropertyValue: REMOTE_SURF_MARKER_VALUE,
    extraExtendedProperties: {
      [SPOT_ID_KEY]: block.spotId,
    },
  };
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Unknown error";
}
