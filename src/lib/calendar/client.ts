import { getGoogleAccessToken } from "@/lib/auth/google-token";
import { demoCalendarClient } from "@/lib/demo/calendar";
import { isDemoMode } from "@/lib/demo/mode";
import { getOrCreateSettings } from "@/lib/settings/repository";

import { GOOGLE_NOT_CONNECTED_ERROR } from "./errors";
import { googleCalendarClient } from "./google";
import type { CalendarClient } from "./types";

/** Calendar of the user. Throws `GOOGLE_NOT_CONNECTED_ERROR` without a login. */
export async function calendarClientFor(userId: string): Promise<CalendarClient> {
  if (isDemoMode()) return demoCalendarClient(userId);
  const [token, settings] = await Promise.all([
    getGoogleAccessToken(userId),
    getOrCreateSettings(userId),
  ]);
  if (!token) throw new Error(GOOGLE_NOT_CONNECTED_ERROR);
  return googleCalendarClient(token, settings.calendarTag);
}
