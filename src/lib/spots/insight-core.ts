import type { ForecastPoint } from "@/lib/forecast/types";
import { localTimeAt } from "@/lib/match/local-time";
import type { Slot } from "@/lib/match/slots";

/** Why a session does not work, as a key the UI can translate. */
export type NoMatchReason =
  | "swellHeight"
  | "swellPeriod"
  | "swellDirection"
  | "swellEnergy"
  | "wind"
  | "missingData";

export interface ValueRange {
  min: number;
  max: number;
}

export interface ForecastSummary {
  swellM: ValueRange | null;
  periodS: ValueRange | null;
  windKts: ValueRange | null;
}

export interface SlotInsights {
  /** Reasons by number of days they ruled out a session, most frequent first. */
  topReasons: Array<{ reason: NoMatchReason; days: number }>;
  /** Days with at least one possible session, good or bad. */
  ratedDays: number;
  /** At least one of them fits, whether it was planned or not. */
  hasMatch: boolean;
}

/** Maps a reason of the match engine to its category by prefix. */
export function categorizeReason(reason: string): NoMatchReason {
  if (reason.startsWith("swellHeight")) return "swellHeight";
  if (reason.startsWith("swellPeriod")) return "swellPeriod";
  if (reason.startsWith("swellDirection")) return "swellDirection";
  if (reason.startsWith("swellEnergy")) return "swellEnergy";
  if (reason.startsWith("windSpeed")) return "wind";
  return "missingData";
}

/** Lowest and highest values of the forecast, or null without any. */
export function summarizeForecast(
  points: readonly ForecastPoint[],
): ForecastSummary | null {
  const rangeOf = (
    key: "swellHeightM" | "swellPeriodS" | "windSpeedKts",
  ): ValueRange | null => {
    const values = points
      .map((point) => point[key])
      .filter((v): v is number => v !== undefined);
    return values.length > 0
      ? { min: Math.min(...values), max: Math.max(...values) }
      : null;
  };
  const summary = {
    swellM: rangeOf("swellHeightM"),
    periodS: rangeOf("swellPeriodS"),
    windKts: rangeOf("windSpeedKts"),
  };
  return summary.swellM || summary.periodS || summary.windKts ? summary : null;
}

/** Counts in days, because "too windy on 6 of 10 days" beats a slot count. */
export function summarizeSlots(
  slots: readonly Slot[],
  timezone: string,
): SlotInsights {
  const ratedDays = new Set<string>();
  const daysByReason = new Map<NoMatchReason, Set<string>>();
  for (const slot of slots) {
    const { dayKey } = localTimeAt(slot.start, timezone);
    ratedDays.add(dayKey);
    for (const text of slot.matchResult.reasoning.failed) {
      const reason = categorizeReason(text);
      const days = daysByReason.get(reason) ?? new Set<string>();
      days.add(dayKey);
      daysByReason.set(reason, days);
    }
  }
  return {
    ratedDays: ratedDays.size,
    hasMatch: slots.some((slot) => slot.matchResult.status !== "red"),
    topReasons: [...daysByReason]
      .map(([reason, days]) => ({ reason, days: days.size }))
      .sort((a, b) => b.days - a.days || a.reason.localeCompare(b.reason)),
  };
}
