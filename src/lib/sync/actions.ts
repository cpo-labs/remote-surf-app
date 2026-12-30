"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { toActionResult, type ActionResult } from "@/lib/action-result";
import { requireUserId } from "@/lib/auth/session";
import { calendarClientFor } from "@/lib/calendar/client";
import type { CalendarSummary } from "@/lib/calendar/types";

import {
  refreshForecastsForUser,
  syncCalendarForUser,
  type CalendarRunResult,
  type ForecastRefreshResult,
} from "./run";

export async function listCalendarsAction(): Promise<
  ActionResult<CalendarSummary[]>
> {
  return toActionResult("Failed to list calendars", async () => {
    const client = await calendarClientFor(await requireUserId());
    return client.listCalendars();
  });
}

const createCalendarSchema = z.object({
  summary: z.string().min(1).max(80),
  description: z.string().max(500),
});

export async function createCalendarAction(
  input: z.infer<typeof createCalendarSchema>,
): Promise<ActionResult<CalendarSummary>> {
  return toActionResult("Failed to create calendar", async () => {
    const client = await calendarClientFor(await requireUserId());
    const { summary, description } = createCalendarSchema.parse(input);
    return client.createCalendar(summary, description);
  });
}

export async function refreshForecastsAction(): Promise<
  ActionResult<ForecastRefreshResult>
> {
  return toActionResult("Forecast refresh failed", async () => {
    const result = await refreshForecastsForUser(await requireUserId());
    revalidatePath("/");
    return result;
  });
}

export async function syncCalendarAction(): Promise<
  ActionResult<CalendarRunResult>
> {
  return toActionResult("Calendar sync failed", async () => {
    const result = await syncCalendarForUser(await requireUserId());
    revalidatePath("/");
    return result;
  });
}
