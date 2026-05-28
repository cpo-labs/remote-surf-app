import { calendarClient } from "./client";
import type { CalendarSummary } from "./types";

/**
 * Listet alle Kalender des Users. Sortierung: primary zuerst, dann
 * alphabetisch nach `summary`.
 */
export async function listCalendars(
  accessToken: string,
): Promise<CalendarSummary[]> {
  const calendar = calendarClient(accessToken);
  const res = await calendar.calendarList.list({
    maxResults: 250,
    showHidden: false,
  });

  const items = res.data.items ?? [];

  const mapped: CalendarSummary[] = items
    .filter((item): item is typeof item & { id: string } =>
      typeof item.id === "string" && item.id.length > 0,
    )
    .map((item) => ({
      id: item.id,
      summary: item.summary ?? "(no name)",
      primary: item.primary ?? false,
      timeZone: item.timeZone ?? undefined,
      backgroundColor: item.backgroundColor ?? undefined,
    }));

  mapped.sort((a, b) => {
    if (a.primary && !b.primary) return -1;
    if (!a.primary && b.primary) return 1;
    return a.summary.localeCompare(b.summary);
  });

  return mapped;
}
