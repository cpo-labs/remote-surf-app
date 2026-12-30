import type { SunTimeWindow } from "@/lib/forecast/sun-times";
import type { ForecastPoint } from "@/lib/forecast/types";
import type { ConditionsProfileJSON } from "@/lib/profiles/types";
import type {
  PrioritizedTimeWindowConfig,
  TimeSlotKey,
  TimeSlotPriority,
} from "@/lib/settings/time-windows";

import { matchPointAgainstProfile } from "./engine";
import { localTimeAt } from "./local-time";
import type { MatchResult, MatchStatus, TideRange } from "./types";

const HOUR_MS = 60 * 60 * 1000;

/** A possible session: a stretch of the forecast plus its rating. */
export interface Slot {
  start: Date;
  end: Date;
  forecastPoints: ForecastPoint[];
  matchResult: MatchResult;
  timeSlot: TimeSlotKey;
  timeSlotPriority: Exclude<TimeSlotPriority, "off">;
}

/**
 * Cuts the forecast into sessions of the wanted length inside the user's
 * time windows and rates each one. Returns red sessions too, so callers can
 * explain why nothing fits. Hours and weekdays are local to the spot.
 */
export function buildSlotsFromForecast(args: {
  forecastByHour: readonly ForecastPoint[];
  profile: ConditionsProfileJSON;
  prioritizedTimeWindows?: PrioritizedTimeWindowConfig;
  /** Sessions outside daylight are dropped. Unknown days are not filtered. */
  sunTimes?: ReadonlyMap<string, SunTimeWindow>;
  tideRange?: TideRange;
  timezone?: string;
  coastFacingDeg?: number;
}): Slot[] {
  const { profile, prioritizedTimeWindows, sunTimes, tideRange, coastFacingDeg } =
    args;
  const timezone = args.timezone ?? "UTC";
  const sessionMs = profile.sessionDurationMinutes * 60 * 1000;

  const slots: Slot[] = [];
  for (const [dayKey, day] of groupByLocalDay(args.forecastByHour, timezone)) {
    const windows =
      prioritizedTimeWindows?.[day.isWeekend ? "weekends" : "weekdays"] ?? [];
    const stepMs = stepOf(day.points.map(({ point }) => point));
    const sun = sunTimes?.get(dayKey);

    for (const window of windows) {
      if (window.priority === "off") continue;
      const inWindow = day.points
        .filter(({ hour }) => hour >= window.startHour && hour < window.endHour)
        .map(({ point }) => point);

      for (const points of cutIntoSessions(inWindow, stepMs, sessionMs)) {
        const start = points[0].validAt;
        const lastMs = points[points.length - 1]!.validAt.getTime();
        const end = new Date(
          Math.min(lastMs + stepMs, start.getTime() + sessionMs),
        );
        if (sun && (start < sun.sunriseUtc || end > sun.sunsetUtc)) continue;
        slots.push({
          start,
          end,
          forecastPoints: points,
          matchResult: worstOf(
            points.map((point) =>
              matchPointAgainstProfile(
                { ...point, coastFacingDeg },
                profile,
                tideRange,
              ),
            ),
          ),
          timeSlot: window.slot,
          timeSlotPriority: window.priority,
        });
      }
    }
  }
  return slots.sort((a, b) => a.start.getTime() - b.start.getTime());
}

interface LocalDay {
  isWeekend: boolean;
  points: Array<{ point: ForecastPoint; hour: number }>;
}

function groupByLocalDay(
  points: readonly ForecastPoint[],
  timezone: string,
): Map<string, LocalDay> {
  const days = new Map<string, LocalDay>();
  const sorted = [...points].sort(
    (a, b) => a.validAt.getTime() - b.validAt.getTime(),
  );
  for (const point of sorted) {
    const { dayKey, hour, isWeekend } = localTimeAt(point.validAt, timezone);
    const day = days.get(dayKey) ?? { isWeekend, points: [] };
    day.points.push({ point, hour });
    days.set(dayKey, day);
  }
  return days;
}

/** Time between two forecast points: 1 h for most sources, 3 h for coarse ones. */
function stepOf(points: readonly ForecastPoint[]): number {
  let step = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i += 1) {
    step = Math.min(
      step,
      points[i]!.validAt.getTime() - points[i - 1]!.validAt.getTime(),
    );
  }
  return Number.isFinite(step) && step > 0 ? step : HOUR_MS;
}

type Session = [ForecastPoint, ...ForecastPoint[]];

/** Splits at gaps in the data, then cuts each run into full sessions. */
function cutIntoSessions(
  points: readonly ForecastPoint[],
  stepMs: number,
  sessionMs: number,
): Session[] {
  const pointsPerSession = Math.max(1, Math.ceil(sessionMs / stepMs));
  const sessions: Session[] = [];
  let current: ForecastPoint[] = [];
  for (const point of points) {
    const previous = current[current.length - 1];
    if (
      previous &&
      point.validAt.getTime() - previous.validAt.getTime() > stepMs * 1.5
    ) {
      current = [];
    }
    current.push(point);
    if (current.length === pointsPerSession) {
      sessions.push(current as Session);
      current = [];
    }
  }
  return sessions;
}

const SEVERITY: Record<MatchStatus, number> = { green: 0, yellow: 1, red: 2 };

/** A session is only as good as its worst hour. */
function worstOf(results: readonly MatchResult[]): MatchResult {
  const unique = (reasons: string[]) => [...new Set(reasons)];
  return {
    status: results.reduce<MatchStatus>(
      (worst, r) => (SEVERITY[r.status] > SEVERITY[worst] ? r.status : worst),
      "green",
    ),
    score: Math.min(...results.map((r) => r.score)),
    reasoning: {
      failed: unique(results.flatMap((r) => r.reasoning.failed)),
      warnings: unique(results.flatMap((r) => r.reasoning.warnings)),
    },
  };
}
