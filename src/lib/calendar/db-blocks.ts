import { randomUUID } from "node:crypto";

import { and, eq, gte, lte } from "drizzle-orm";

import { db, schema } from "@/lib/db";

import type { CalendarBlockStatus } from "./types";

// DB-Access fuer CalendarBlock-Rows. Bewusst aus sync.ts ausgelagert, damit
// die High-Level-Sync-Logik unter dem 300-Zeilen-Limit bleibt und sich der
// Storage-Layer separat ersetzen/mocken laesst.

export interface PersistBlockArgs {
  userId: string;
  calendarId: string;
  spotId: string;
  startUtc: Date;
  endUtc: Date;
  status: CalendarBlockStatus;
  matchScoreId?: string;
  googleEventId: string;
  /** Wenn gesetzt: UPDATE statt INSERT. */
  existingId?: string;
}

export async function loadDbBlocksInRange(args: {
  userId: string;
  rangeMin: Date;
  rangeMax: Date;
}): Promise<schema.CalendarBlock[]> {
  const { userId, rangeMin, rangeMax } = args;
  return db
    .select()
    .from(schema.calendarBlock)
    .where(
      and(
        eq(schema.calendarBlock.userId, userId),
        gte(schema.calendarBlock.startTime, rangeMin),
        lte(schema.calendarBlock.startTime, rangeMax),
      ),
    );
}

export async function persistBlock(args: PersistBlockArgs): Promise<void> {
  const {
    userId,
    calendarId,
    spotId,
    startUtc,
    endUtc,
    status,
    matchScoreId,
    googleEventId,
    existingId,
  } = args;

  const now = new Date();

  if (existingId) {
    await db
      .update(schema.calendarBlock)
      .set({
        startTime: startUtc,
        endTime: endUtc,
        status,
        matchScoreId: matchScoreId ?? null,
        googleEventId,
        googleCalendarId: calendarId,
        updatedAt: now,
      })
      .where(eq(schema.calendarBlock.id, existingId));
    return;
  }

  await db.insert(schema.calendarBlock).values({
    id: randomUUID(),
    userId,
    spotId,
    matchScoreId: matchScoreId ?? null,
    startTime: startUtc,
    endTime: endUtc,
    status,
    lockedByUser: false,
    googleEventId,
    googleCalendarId: calendarId,
    createdAt: now,
    updatedAt: now,
  });
}

export async function deleteBlockById(id: string): Promise<void> {
  await db.delete(schema.calendarBlock).where(eq(schema.calendarBlock.id, id));
}
