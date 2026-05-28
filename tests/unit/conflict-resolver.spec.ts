import { describe, expect, it } from "vitest";

import {
  resolveSlotConflicts,
  type ConflictCandidate,
} from "@/lib/sync/conflicts";

/**
 * Tests fuer den Slot-Konflikt-Resolver in sync/actions.ts.
 *
 * Konflikt-Definition: zwei Slots mit ueberlappenden [startUtc, endUtc].
 * Bei Ueberlappung gewinnt der hoehere EFFECTIVE-Score
 * (raw × spot-priority × time-slot-priority), dann green > yellow,
 * dann frueherer Start.
 *
 * Effective-Score-Faktoren:
 *   - Spot:  favorite=1.25, alternative=0.75
 *   - Time:  favorite=1.0,  alternative=0.6, off=N/A (filtered upstream)
 *   - Max-Boost: favorite × favorite = 1.25, Min: alt × alt = 0.45
 */

const baseDate = new Date("2026-06-15T08:00:00Z");

function makeCandidate(
  args: Partial<ConflictCandidate> & { spotId: string },
): ConflictCandidate {
  return {
    spotName: args.spotName ?? args.spotId,
    spotId: args.spotId,
    startUtc: args.startUtc ?? baseDate,
    endUtc:
      args.endUtc ??
      new Date((args.startUtc ?? baseDate).getTime() + 2 * 60 * 60 * 1000),
    status: args.status ?? "green",
    score: args.score ?? 80,
    priority: args.priority ?? "favorite",
    timeSlotPriority: args.timeSlotPriority,
    forecastSummary: args.forecastSummary,
    timeZone: args.timeZone,
  };
}

describe("resolveSlotConflicts", () => {
  it("Keine Konflikte: alle Slots bleiben", () => {
    const slots = [
      makeCandidate({
        spotId: "a",
        startUtc: new Date("2026-06-15T06:00:00Z"),
        endUtc: new Date("2026-06-15T08:00:00Z"),
      }),
      makeCandidate({
        spotId: "b",
        startUtc: new Date("2026-06-15T14:00:00Z"),
        endUtc: new Date("2026-06-15T16:00:00Z"),
      }),
    ];
    const result = resolveSlotConflicts(slots);
    expect(result.length).toBe(2);
  });

  it("Ueberlappung: hoeherer Raw-Score gewinnt (gleiche Priority)", () => {
    const slots = [
      makeCandidate({ spotId: "low-score", score: 60 }),
      makeCandidate({ spotId: "high-score", score: 90 }),
    ];
    const result = resolveSlotConflicts(slots);
    expect(result.length).toBe(1);
    expect(result[0]!.spotId).toBe("high-score");
  });

  it("Ueberlappung: favorite mit Score 70 schlaegt alternative mit Score 80", () => {
    // favorite: 70 × 1.25 = 87.5
    // alternative: 80 × 0.75 = 60
    const slots = [
      makeCandidate({ spotId: "fav-70", score: 70, priority: "favorite" }),
      makeCandidate({ spotId: "alt-80", score: 80, priority: "alternative" }),
    ];
    const result = resolveSlotConflicts(slots);
    expect(result.length).toBe(1);
    expect(result[0]!.spotId).toBe("fav-70");
  });

  it("Time-Slot-Priority spielt mit", () => {
    // a: 70 (fav spot) × 0.6 (alt time) = 42
    // b: 60 (fav spot) × 1.0 (fav time) = 60
    const slots = [
      makeCandidate({
        spotId: "a",
        score: 70,
        priority: "favorite",
        timeSlotPriority: "alternative",
      }),
      makeCandidate({
        spotId: "b",
        score: 60,
        priority: "favorite",
        timeSlotPriority: "favorite",
      }),
    ];
    const result = resolveSlotConflicts(slots);
    expect(result.length).toBe(1);
    expect(result[0]!.spotId).toBe("b");
  });

  it("Bei gleichem Effective-Score: green schlaegt yellow", () => {
    const slots = [
      makeCandidate({
        spotId: "yellow-one",
        score: 50,
        status: "yellow",
        priority: "favorite",
      }),
      makeCandidate({
        spotId: "green-one",
        score: 50,
        status: "green",
        priority: "favorite",
      }),
    ];
    const result = resolveSlotConflicts(slots);
    expect(result.length).toBe(1);
    expect(result[0]!.spotId).toBe("green-one");
  });

  it("Bei gleichem Effective-Score + gleichem Status: fruehester Start gewinnt", () => {
    const slots = [
      makeCandidate({
        spotId: "later",
        startUtc: new Date("2026-06-15T08:30:00Z"),
        endUtc: new Date("2026-06-15T10:30:00Z"),
        score: 80,
        status: "green",
      }),
      makeCandidate({
        spotId: "earlier",
        startUtc: new Date("2026-06-15T08:00:00Z"),
        endUtc: new Date("2026-06-15T10:00:00Z"),
        score: 80,
        status: "green",
      }),
    ];
    const result = resolveSlotConflicts(slots);
    expect(result.length).toBe(1);
    expect(result[0]!.spotId).toBe("earlier");
  });

  it("Drei ueberlappende Slots: nur der beste bleibt", () => {
    const slots = [
      makeCandidate({ spotId: "low", score: 50 }),
      makeCandidate({ spotId: "mid", score: 70 }),
      makeCandidate({ spotId: "high", score: 90 }),
    ];
    const result = resolveSlotConflicts(slots);
    expect(result.length).toBe(1);
    expect(result[0]!.spotId).toBe("high");
  });

  it("Mehrere disjunkte Konflikt-Gruppen werden separat aufgeloest", () => {
    const slots = [
      // Gruppe 1: 8-10
      makeCandidate({
        spotId: "g1-loser",
        startUtc: new Date("2026-06-15T08:00:00Z"),
        endUtc: new Date("2026-06-15T10:00:00Z"),
        score: 60,
      }),
      makeCandidate({
        spotId: "g1-winner",
        startUtc: new Date("2026-06-15T08:30:00Z"),
        endUtc: new Date("2026-06-15T10:30:00Z"),
        score: 90,
      }),
      // Gruppe 2: 14-16 (disjunkt zu Gruppe 1)
      makeCandidate({
        spotId: "g2-loser",
        startUtc: new Date("2026-06-15T14:00:00Z"),
        endUtc: new Date("2026-06-15T16:00:00Z"),
        score: 50,
      }),
      makeCandidate({
        spotId: "g2-winner",
        startUtc: new Date("2026-06-15T14:00:00Z"),
        endUtc: new Date("2026-06-15T16:00:00Z"),
        score: 85,
      }),
    ];
    const result = resolveSlotConflicts(slots);
    expect(result.length).toBe(2);
    expect(result.map((r) => r.spotId).sort()).toEqual(
      ["g1-winner", "g2-winner"].sort(),
    );
  });

  it("Leerer Input → leerer Output", () => {
    expect(resolveSlotConflicts([])).toEqual([]);
  });

  it("Single-Slot bleibt unveraendert", () => {
    const single = makeCandidate({ spotId: "lonely" });
    expect(resolveSlotConflicts([single])).toEqual([single]);
  });

  it("Output ist nach startUtc aufsteigend sortiert", () => {
    const slots = [
      makeCandidate({
        spotId: "evening",
        startUtc: new Date("2026-06-15T18:00:00Z"),
        endUtc: new Date("2026-06-15T20:00:00Z"),
      }),
      makeCandidate({
        spotId: "morning",
        startUtc: new Date("2026-06-15T06:00:00Z"),
        endUtc: new Date("2026-06-15T08:00:00Z"),
      }),
      makeCandidate({
        spotId: "noon",
        startUtc: new Date("2026-06-15T12:00:00Z"),
        endUtc: new Date("2026-06-15T14:00:00Z"),
      }),
    ];
    const result = resolveSlotConflicts(slots);
    const starts = result.map((r) => r.startUtc.getTime());
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });
});
