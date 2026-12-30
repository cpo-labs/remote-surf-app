import { describe, expect, it } from "vitest";

import {
  resolveSlotConflicts,
  type ConflictCandidate,
} from "@/lib/sync/conflicts";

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
  it("keeps everything without an overlap", () => {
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

  it("the higher score wins", () => {
    const slots = [
      makeCandidate({ spotId: "low-score", score: 60 }),
      makeCandidate({ spotId: "high-score", score: 90 }),
    ];
    const result = resolveSlotConflicts(slots);
    expect(result.length).toBe(1);
    expect(result[0]!.spotId).toBe("high-score");
  });

  it("a favorite with 70 beats an alternative with 80", () => {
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

  it("the priority of the time window counts as well", () => {
    // a: 70 × 1.25 × 0.75 = 65.6, b: 60 × 1.25 × 1.25 = 93.8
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

  it("green beats yellow at the same score", () => {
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

  it("the earlier start wins a tie", () => {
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

  it("only the best of three overlapping slots stays", () => {
    const slots = [
      makeCandidate({ spotId: "low", score: 50 }),
      makeCandidate({ spotId: "mid", score: 70 }),
      makeCandidate({ spotId: "high", score: 90 }),
    ];
    const result = resolveSlotConflicts(slots);
    expect(result.length).toBe(1);
    expect(result[0]!.spotId).toBe("high");
  });

  it("resolves separate overlaps separately", () => {
    const slots = [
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

  it("returns nothing for nothing", () => {
    expect(resolveSlotConflicts([])).toEqual([]);
  });

  it("leaves a single slot alone", () => {
    const single = makeCandidate({ spotId: "lonely" });
    expect(resolveSlotConflicts([single])).toEqual([single]);
  });

  it("returns slots in order of time", () => {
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
