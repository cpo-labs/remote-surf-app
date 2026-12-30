import type { UserSettings } from "@/lib/db/schema";
import { calendarClientFor } from "@/lib/calendar/client";
import { FORECAST_HORIZON_DAYS } from "@/lib/forecast/sync";
import { hasTideSource } from "@/lib/forecast/providers";
import { localTimeAt } from "@/lib/match/local-time";
import { DEFAULT_PROFILE } from "@/lib/profiles/defaults";
import { listProfilesBySpot } from "@/lib/profiles/repository";
import { timeWindowsOf } from "@/lib/settings/repository";
import { getSpotInsights } from "@/lib/spots/insights";
import { MAX_SPOTS_PER_USER, listSpotsForUser } from "@/lib/spots/repository";

import { DashboardShell } from "./dashboard-shell";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function Dashboard({
  settings,
  calendarId,
}: {
  settings: UserSettings;
  calendarId: string;
}) {
  const { userId } = settings;
  const [spots, profiles, calendars] = await Promise.all([
    listSpotsForUser(userId),
    listProfilesBySpot(userId),
    // Without a calendar connection the dashboard still shows the forecast.
    calendarClientFor(userId)
      .then((client) => client.listCalendars())
      .catch(() => null),
  ]);
  const insights = await getSpotInsights({ userId, spots, profiles, settings });

  const now = new Date();
  const timezone = spots[0]?.timezone ?? "UTC";
  const days = Array.from(
    { length: FORECAST_HORIZON_DAYS },
    (_, i) => localTimeAt(new Date(now.getTime() + i * DAY_MS), timezone).dayKey,
  );

  return (
    <DashboardShell
      spots={spots.flatMap((spot, i) => {
        const insight = insights[i];
        if (!insight) return [];
        return [
          {
            id: spot.id,
            name: spot.name,
            lat: spot.lat,
            lng: spot.lng,
            priority: spot.priority,
            coastFacingDeg: spot.coastFacingDeg,
            conditions: profiles.get(spot.id) ?? DEFAULT_PROFILE,
            insight,
          },
        ];
      })}
      maxSpots={MAX_SPOTS_PER_USER}
      days={days}
      calendars={calendars}
      hasTideSource={hasTideSource()}
      settings={{
        calendarId,
        autoSyncEnabled: settings.autoSyncEnabled,
        autoSyncIntervalHours: settings.autoSyncIntervalHours,
        lastSyncAt: settings.lastAutoSyncAt?.getTime() ?? null,
        maxSessionsPerDay: settings.maxSessionsPerDay,
        sessionDurationMinutes: settings.sessionDurationMinutes,
        timeWindows: timeWindowsOf(settings),
      }}
    />
  );
}
