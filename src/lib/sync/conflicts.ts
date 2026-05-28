/**
 * Slot-Conflict-Resolution. Pure Funktionen ohne IO — bewusst aus
 * `sync/actions.ts` ausgelagert weil `"use server"`-Files nur async
 * Functions exportieren duerfen.
 *
 * Wird vom Sync-Action-Layer (`syncCalendarAction`) sowie direkt aus den
 * Vitest-Unit-Tests aufgerufen.
 */

import {
  type SpotPriority,
  type TimeSlotPriority,
  TIME_SLOT_PRIORITY_MULTIPLIER,
} from "@/lib/db/schema";

export type ConflictCandidate = {
  spotName: string;
  startUtc: Date;
  endUtc: Date;
  status: "green" | "yellow";
  score: number;
  /**
   * Tier-Label des Spots fuer Multiplier-Berechnung. Quelle: `spot.priority`
   * in der DB, durchgereicht beim Candidate-Push.
   */
  priority: SpotPriority;
  /**
   * Optional: Tier des Time-Slots (morning/lunch/...) aus der User-Time-
   * Window-Config. Wird kombinatorisch mit `priority` multipliziert.
   */
  timeSlotPriority?: Exclude<TimeSlotPriority, "off">;
  spotId: string;
  forecastSummary?: string;
  timeZone?: string;
};

/**
 * Effective-Score-Multiplier nach Spot-Priority. Wird im Tie-Breaker des
 * Conflict-Resolvers genutzt und KEINESFALLS auf den persisted `matchScore`
 * angewendet — der bleibt das rohe Match-Engine-Ergebnis, damit die
 * Diagnose-UI weiterhin den echten Score zeigen kann.
 *
 *   favorite     → 1.25  (ein Foz mit raw 70 schlaegt Sao Juliao mit raw 80
 *                         effective: 70×1.25=87.5 vs 80×0.75=60)
 *   alternative  → 0.75  (Ausweich-Spot — gewinnt nur deutlich besser)
 */
const PRIORITY_MULTIPLIER: Record<SpotPriority, number> = {
  favorite: 1.25,
  alternative: 0.75,
};

/**
 * Effective-Score = raw × spot-priority × time-slot-priority. Spot- und
 * Time-Slot-Multiplier sind unabhaengig. Maximal-Boost (Spot favorite +
 * Time favorite) = 1.5625; Minimal-Boost (Spot alternative + Time
 * alternative) = 0.5625. Time-Slot-Priority `undefined` (Legacy-Pfad)
 * wird als 1.0 behandelt — der Code aendert sich dann nichts gegenueber
 * dem Vor-2026-05-19-Verhalten.
 */
export function effectiveScore(candidate: ConflictCandidate): number {
  const spotMult = PRIORITY_MULTIPLIER[candidate.priority];
  const slotMult = candidate.timeSlotPriority
    ? TIME_SLOT_PRIORITY_MULTIPLIER[candidate.timeSlotPriority]
    : 1;
  return candidate.score * spotMult * slotMult;
}

/**
 * Keep at most one block per overlapping time range. When two candidates
 * overlap, the higher-EFFECTIVE-score (priority × raw score) wins, then
 * green-over-yellow, then earlier start. The loser is dropped entirely (a
 * favorite-green at Spot A beats a fallback-green at Spot B for the same
 * hour even when Spot B has a higher raw match score).
 */
export function resolveSlotConflicts(
  candidates: ConflictCandidate[],
): ConflictCandidate[] {
  if (candidates.length <= 1) return candidates;

  const ranked = [...candidates].sort((a, b) => {
    const aEff = effectiveScore(a);
    const bEff = effectiveScore(b);
    if (aEff !== bEff) return bEff - aEff;
    if (a.status !== b.status) return a.status === "green" ? -1 : 1;
    return a.startUtc.getTime() - b.startUtc.getTime();
  });

  const accepted: ConflictCandidate[] = [];
  for (const candidate of ranked) {
    const conflicts = accepted.some((kept) =>
      overlaps(
        candidate.startUtc,
        candidate.endUtc,
        kept.startUtc,
        kept.endUtc,
      ),
    );
    if (!conflicts) accepted.push(candidate);
  }
  return accepted.sort(
    (a, b) => a.startUtc.getTime() - b.startUtc.getTime(),
  );
}

function overlaps(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}
