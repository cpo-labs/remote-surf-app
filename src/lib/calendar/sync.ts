import { randomUUID } from "node:crypto";

import { and, eq, gt, inArray, or } from "drizzle-orm";

import { errorMessage } from "@/lib/action-result";
import { db } from "@/lib/db";
import { calendarBlock, type CalendarBlock } from "@/lib/db/schema";
import { overlaps } from "@/lib/sync/conflicts";

import type { CalendarClient, ManagedEvent, SessionEvent } from "./types";

export interface CalendarSyncResult {
  created: number;
  updated: number;
  deleted: number;
  /** Single events that failed. Everything else went through. */
  errors: string[];
}

/**
 * Makes the calendar match `sessions` between `now` and `until`: creates what
 * is missing, updates what is there and removes what no longer fits. Running
 * it twice changes nothing the second time.
 *
 * Hands off: events the user moved or resized, events that already started,
 * and events of spots in `keepSpotIds` (their forecast could not be loaded,
 * so there is no reason to believe the old plan is wrong).
 */
export async function syncCalendarBlocks(args: {
  client: CalendarClient;
  userId: string;
  calendarId: string;
  sessions: readonly SessionEvent[];
  now: Date;
  until: Date;
  keepSpotIds: ReadonlySet<string>;
}): Promise<CalendarSyncResult> {
  const { client, userId, calendarId, now } = args;
  const result: CalendarSyncResult = {
    created: 0,
    updated: 0,
    deleted: 0,
    errors: [],
  };
  const attempt = async (label: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error: unknown) {
      result.errors.push(`${label}: ${errorMessage(error)}`);
    }
  };

  const events = await client.listManagedEvents(calendarId, {
    from: now,
    to: args.until,
  });
  // Also the blocks of listed events that should be over by now: the user may
  // have moved them to a later time.
  const blocks = await db
    .select()
    .from(calendarBlock)
    .where(
      and(
        eq(calendarBlock.userId, userId),
        or(
          gt(calendarBlock.endTime, now),
          inArray(
            calendarBlock.googleEventId,
            events.map((event) => event.id),
          ),
        ),
      ),
    );
  const blockByEventId = new Map(blocks.map((b) => [b.googleEventId, b]));

  const untouchable: ManagedEvent[] = [];
  const editable = new Map<string, ManagedEvent>();
  for (const event of events) {
    const block = blockByEventId.get(event.id);
    if (isMoved(event) || block?.lockedByUser || event.start <= now) {
      untouchable.push(event);
      if (block) await followEvent(block, event);
    } else {
      editable.set(keyOf(event.spotId, event.start), event);
    }
  }

  // Blocks without a listed event. The event was deleted by the user, moved
  // far away, or it is in the calendar that was selected before.
  const listedIds = new Set(events.map((event) => event.id));
  for (const block of blocks) {
    if (block.googleEventId && listedIds.has(block.googleEventId)) continue;
    await attempt("check an earlier event", async () => {
      const event =
        block.googleCalendarId && block.googleEventId
          ? await client.getManagedEvent(
              block.googleCalendarId,
              block.googleEventId,
            )
          : null;
      if (event) {
        const isInPlace =
          !isMoved(event) && !block.lockedByUser && event.start > now;
        const hasToMove = isInPlace && block.googleCalendarId !== calendarId;
        if (!hasToMove || args.keepSpotIds.has(event.spotId)) {
          untouchable.push(event);
          await followEvent(block, event);
          return;
        }
        await client.deleteEvent(block.googleCalendarId ?? calendarId, event.id);
        result.deleted += 1;
      }
      await db.delete(calendarBlock).where(eq(calendarBlock.id, block.id));
    });
  }

  for (const session of args.sessions) {
    if (
      untouchable.some((event) =>
        overlaps({ startUtc: event.start, endUtc: event.end }, session),
      )
    ) {
      continue;
    }
    await attempt(`${session.title}, ${session.startUtc.toISOString()}`, async () => {
      const key = keyOf(session.spotId, session.startUtc);
      const existing = editable.get(key);
      let eventId: string;
      if (existing) {
        editable.delete(key);
        eventId = existing.id;
        await client.updateEvent(calendarId, eventId, session);
        result.updated += 1;
      } else {
        eventId = (await client.createEvent(calendarId, session)).id;
        result.created += 1;
      }
      await saveBlock({
        userId,
        calendarId,
        session,
        eventId,
        existing: blockByEventId.get(eventId),
      });
    });
  }

  for (const event of editable.values()) {
    if (args.keepSpotIds.has(event.spotId)) continue;
    await attempt(`delete ${event.id}`, async () => {
      await client.deleteEvent(calendarId, event.id);
      await db
        .delete(calendarBlock)
        .where(
          and(
            eq(calendarBlock.userId, userId),
            eq(calendarBlock.googleEventId, event.id),
          ),
        );
      result.deleted += 1;
    });
  }

  return result;
}

function keyOf(spotId: string, start: Date): string {
  return `${spotId}|${start.getTime()}`;
}

/** Moved, resized or turned into an all-day event since we wrote it. */
function isMoved(event: ManagedEvent): boolean {
  return (
    event.start.getTime() !== event.plannedStart.getTime() ||
    event.end.getTime() !== event.plannedEnd.getTime()
  );
}

/** Shows the event in the app where the user put it. */
async function followEvent(
  block: CalendarBlock,
  event: ManagedEvent,
): Promise<void> {
  if (!isMoved(event)) return;
  await db
    .update(calendarBlock)
    .set({
      startTime: event.start,
      endTime: event.end,
      lockedByUser: true,
      updatedAt: new Date(),
    })
    .where(eq(calendarBlock.id, block.id));
}

async function saveBlock(args: {
  userId: string;
  calendarId: string;
  session: SessionEvent;
  eventId: string;
  existing: CalendarBlock | undefined;
}): Promise<void> {
  const values = {
    startTime: args.session.startUtc,
    endTime: args.session.endUtc,
    status: args.session.status,
    googleEventId: args.eventId,
    googleCalendarId: args.calendarId,
    updatedAt: new Date(),
  };
  if (args.existing) {
    await db
      .update(calendarBlock)
      .set(values)
      .where(eq(calendarBlock.id, args.existing.id));
    return;
  }
  await db.insert(calendarBlock).values({
    ...values,
    id: randomUUID(),
    userId: args.userId,
    spotId: args.session.spotId,
  });
}
