"use server";

import { headers } from "next/headers";
import { z } from "zod";

import { auth } from "@/lib/auth";
import { getGoogleAccessToken } from "@/lib/auth/google-token";
import { calendarClient } from "@/lib/calendar/client";
import type { ActionResult } from "@/lib/spots/actions";

const createSchema = z.object({
  summary: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
  timeZone: z.string().max(80).optional(),
});

async function requireUserId(): Promise<string> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) throw new Error("Not authenticated");
  return session.user.id;
}

export async function createGoogleCalendarAction(input: {
  summary: string;
  description?: string;
  timeZone?: string;
}): Promise<ActionResult<{ calendarId: string; summary: string }>> {
  try {
    const userId = await requireUserId();
    const parsed = createSchema.parse(input);

    const token = await getGoogleAccessToken(userId);
    if (!token) return { ok: false, error: "Google not connected" };

    const client = calendarClient(token);
    const response = await client.calendars.insert({
      requestBody: {
        summary: parsed.summary,
        description:
          parsed.description ?? "Managed by remote-surf.",
        timeZone: parsed.timeZone,
      },
    });

    const id = response.data.id;
    const summary = response.data.summary;
    if (!id || !summary) {
      return { ok: false, error: "Calendar creation returned no id" };
    }

    return { ok: true, data: { calendarId: id, summary } };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to create Google calendar",
    };
  }
}
