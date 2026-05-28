import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { t } from "@/lib/i18n";
import { getServerLocale } from "@/lib/i18n/server";
import { listGoogleCalendarsAction } from "@/lib/sync/actions";
import { normalizeProfile } from "@/lib/profiles/defaults";
import { getOrCreateProfileForSpot } from "@/lib/profiles/repository";
import { getSpotStatuses, type SpotStatus } from "@/lib/spots/status";
import { MAX_SPOTS_PER_USER, listSpotsForUser } from "@/lib/spots/repository";
import type { PrioritizedTimeWindowConfig } from "@/lib/db/schema";

type Props = {
  userId: string;
  defaultCalendarId: string;
  forecastHorizonDays: number;
  autoSyncEnabled: boolean;
  autoSyncIntervalHours: number;
  lastAutoSyncAt: number | null;
  maxSessionsPerDay: number;
  sessionDurationMinutes: number;
  prioritizedTimeWindows: PrioritizedTimeWindowConfig;
};

export async function Dashboard({
  userId,
  defaultCalendarId,
  forecastHorizonDays,
  autoSyncEnabled,
  autoSyncIntervalHours,
  lastAutoSyncAt,
  maxSessionsPerDay,
  sessionDurationMinutes,
  prioritizedTimeWindows,
}: Props) {
  const allSpots = await listSpotsForUser(userId);
  // UI rendert nur "echte" Surf-Spots (Local + Standalone). Areas sind
  // virtuelle Container — die Spot-List zeigt sie als Gruppen-Header, nicht
  // als anklickbare Spot-Cards.
  const renderableSpots = allSpots.filter((s) => !s.isArea);
  const areaSpots = allSpots.filter((s) => s.isArea);

  // `getSpotStatuses` braucht die Areas im Input, damit der Forecast-
  // Source-Lookup transitive auf den Parent funktioniert (Snapshots haengen
  // an der Area, nicht am Local-Spot).
  const [statuses, profiles] = await Promise.all([
    getSpotStatuses({ spots: allSpots, horizonDays: forecastHorizonDays }),
    Promise.all(
      renderableSpots.map((spot) =>
        getOrCreateProfileForSpot(userId, spot.id).then(
          (p) => [spot.id, normalizeProfile(p.data)] as const,
        ),
      ),
    ),
  ]);

  const locale = await getServerLocale(userId);
  const calendarsResult = await listGoogleCalendarsAction();
  const calendarSummary = calendarsResult.ok
    ? calendarsResult.data.find((c) => c.id === defaultCalendarId)?.summary ??
      t(locale, "dashboard.unknownCalendar")
    : t(locale, "dashboard.calendarUnavailable");

  return (
    <DashboardShell
      spots={renderableSpots.map((s) => ({
        id: s.id,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        areaSpotId: s.areaSpotId,
        priority: s.priority,
      }))}
      areas={areaSpots.map((s) => ({
        id: s.id,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
      }))}
      statuses={statuses.map((s) => serializeStatus(s))}
      profiles={Object.fromEntries(profiles)}
      maxSpots={MAX_SPOTS_PER_USER}
      defaultCalendarId={defaultCalendarId}
      defaultCalendarName={calendarSummary}
      forecastHorizonDays={forecastHorizonDays}
      autoSyncEnabled={autoSyncEnabled}
      autoSyncIntervalHours={autoSyncIntervalHours}
      lastAutoSyncAt={lastAutoSyncAt}
      maxSessionsPerDay={maxSessionsPerDay}
      sessionDurationMinutes={sessionDurationMinutes}
      prioritizedTimeWindows={prioritizedTimeWindows}
    />
  );
}

function serializeStatus(s: SpotStatus) {
  // Drizzle returns Date objects — keep them serializable for the Client boundary.
  if (s.kind === "match") {
    return {
      kind: "match" as const,
      spotId: s.spot.id,
      nextStart: s.nextBlock.startTime.getTime(),
      nextEnd: s.nextBlock.endTime.getTime(),
      nextStatus: s.nextBlock.status,
      upcomingCount: s.upcomingBlocks.length,
      blocks: s.upcomingBlocks.map((b) => ({
        startMs: b.startTime.getTime(),
        endMs: b.endTime.getTime(),
        status: b.status,
        spotId: b.spotId,
      })),
    };
  }
  if (s.kind === "no-match") {
    return {
      kind: "no-match" as const,
      spotId: s.spot.id,
      reason: s.reason,
      lastSyncedMs: s.lastSyncedAt.getTime(),
    };
  }
  return { kind: "needs-forecast" as const, spotId: s.spot.id };
}
