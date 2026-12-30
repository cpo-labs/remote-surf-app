"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { toActionResult, type ActionResult } from "@/lib/action-result";
import { requireUserId } from "@/lib/auth/session";
import { calendarClientFor } from "@/lib/calendar/client";
import type { CalendarClient } from "@/lib/calendar/types";
import { db } from "@/lib/db";
import { calendarBlock, spot } from "@/lib/db/schema";
import { updateSettings } from "@/lib/settings/repository";

export interface ResetSummary {
  eventsDeleted: number;
  /** Events that could not be reached and stay in the calendar. */
  eventsFailed: number;
  spotsDeleted: number;
}

/**
 * Back to the first onboarding step: removes all written calendar events and
 * all spots with everything attached to them. The login stays.
 */
export async function resetAccountAction(): Promise<ActionResult<ResetSummary>> {
  return toActionResult("Reset failed", async () => {
    const userId = await requireUserId();
    const blocks = await db
      .select()
      .from(calendarBlock)
      .where(eq(calendarBlock.userId, userId));

    // Without a Google login the local data should still go away.
    const client: CalendarClient | null = await calendarClientFor(userId).catch(
      () => null,
    );
    let eventsDeleted = 0;
    let eventsFailed = 0;
    for (const { googleCalendarId, googleEventId } of blocks) {
      if (!googleCalendarId || !googleEventId) continue;
      try {
        if (!client) throw new Error("No calendar access");
        await client.deleteEvent(googleCalendarId, googleEventId);
        eventsDeleted += 1;
      } catch {
        eventsFailed += 1;
      }
    }

    const spots = await db
      .delete(spot)
      .where(eq(spot.userId, userId))
      .returning({ id: spot.id });
    await updateSettings(userId, {
      onboardingCompletedAt: null,
      defaultCalendarId: null,
    });
    revalidatePath("/");
    return { eventsDeleted, eventsFailed, spotsDeleted: spots.length };
  });
}
