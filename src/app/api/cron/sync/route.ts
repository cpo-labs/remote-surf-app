import { timingSafeEqual } from "node:crypto";

import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";

import { errorMessage } from "@/lib/action-result";
import { db } from "@/lib/db";
import { userSettings } from "@/lib/db/schema";
import { refreshForecastsForUser, syncCalendarForUser } from "@/lib/sync/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Without a configured secret the endpoint stays closed. */
function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * Syncs every user who switched auto-sync on. Call it from any scheduler with
 * `Authorization: Bearer $CRON_SECRET`, see docs/DEPLOYMENT.md. `errors` also
 * lists single forecasts and calendar entries that failed.
 */
export async function GET(request: NextRequest): Promise<Response> {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const users = await db
    .select({ id: userSettings.userId })
    .from(userSettings)
    .where(eq(userSettings.autoSyncEnabled, true));

  // One after another, to stay polite towards the free forecast API.
  const errors: string[] = [];
  let synced = 0;
  for (const user of users) {
    const report = (...messages: string[]) =>
      errors.push(...messages.map((message) => `${user.id}: ${message}`));
    try {
      report(...(await refreshForecastsForUser(user.id)).errors);
      report(...(await syncCalendarForUser(user.id)).errors);
      synced += 1;
    } catch (error: unknown) {
      report(errorMessage(error));
    }
  }
  return NextResponse.json({ users: users.length, synced, errors });
}
