import type { SpotPriority } from "@/lib/db/schema";
import { localTimeAt } from "@/lib/match/local-time";
import {
  PRIORITY_MULTIPLIER,
  type TimeSlotPriority,
} from "@/lib/settings/time-windows";

/** A matching session that may or may not make it into the calendar. */
export type ConflictCandidate = {
  spotId: string;
  spotName: string;
  startUtc: Date;
  endUtc: Date;
  status: "green" | "yellow";
  score: number;
  priority: SpotPriority;
  timeSlotPriority?: Exclude<TimeSlotPriority, "off">;
  forecastSummary?: string;
  timeZone?: string;
};

/**
 * Score used for ranking only. A favorite spot in a favorite time window
 * counts 1.56 times, an alternative in an alternative window 0.56 times.
 */
function effectiveScore(candidate: ConflictCandidate): number {
  return (
    candidate.score *
    PRIORITY_MULTIPLIER[candidate.priority] *
    (candidate.timeSlotPriority
      ? PRIORITY_MULTIPLIER[candidate.timeSlotPriority]
      : 1)
  );
}

function bestFirst(a: ConflictCandidate, b: ConflictCandidate): number {
  return (
    effectiveScore(b) - effectiveScore(a) ||
    Number(b.status === "green") - Number(a.status === "green") ||
    a.startUtc.getTime() - b.startUtc.getTime()
  );
}

function byStart(a: ConflictCandidate, b: ConflictCandidate): number {
  return a.startUtc.getTime() - b.startUtc.getTime();
}

export function overlaps(
  a: { startUtc: Date; endUtc: Date },
  b: { startUtc: Date; endUtc: Date },
): boolean {
  return a.startUtc < b.endUtc && b.startUtc < a.endUtc;
}

/** You can only surf one spot at a time: the best of each overlap stays. */
export function resolveSlotConflicts(
  candidates: readonly ConflictCandidate[],
): ConflictCandidate[] {
  const accepted: ConflictCandidate[] = [];
  for (const candidate of [...candidates].sort(bestFirst)) {
    if (!accepted.some((kept) => overlaps(kept, candidate))) {
      accepted.push(candidate);
    }
  }
  return accepted.sort(byStart);
}

/** Keeps the best `maxPerDay` sessions of each day at the spot. */
export function limitPerDay(
  candidates: readonly ConflictCandidate[],
  maxPerDay: number,
): ConflictCandidate[] {
  const taken = new Map<string, number>();
  return [...candidates]
    .sort(bestFirst)
    .filter((candidate) => {
      const { dayKey } = localTimeAt(
        candidate.startUtc,
        candidate.timeZone ?? "UTC",
      );
      const count = taken.get(dayKey) ?? 0;
      taken.set(dayKey, count + 1);
      return count < maxPerDay;
    })
    .sort(byStart);
}
