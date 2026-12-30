import { describe, expect, it } from "vitest";

import {
  ALL_TIME_SLOT_KEYS,
  DEFAULT_PRIORITIZED_TIME_WINDOWS,
  type PrioritizedTimeWindowConfig,
  type TimeSlotKey,
} from "@/lib/settings/time-windows";
import {
  buildTimeWindows,
  selectedSlotsFromConfig,
} from "@/lib/onboarding/time-windows";

describe("selectedSlotsFromConfig", () => {
  it("the defaults select all four, alternatives included", () => {
    const result = selectedSlotsFromConfig(DEFAULT_PRIORITIZED_TIME_WINDOWS);
    expect(result.size).toBe(4);
    for (const slot of ALL_TIME_SLOT_KEYS) {
      expect(result.has(slot)).toBe(true);
    }
  });

  it("skips slots that are off on all days", () => {
    const config = buildTimeWindows(
      new Set<TimeSlotKey>(["morning", "evening"]),
    );
    expect([...selectedSlotsFromConfig(config)].sort()).toEqual([
      "evening",
      "morning",
    ]);
  });

  it("selects a slot that is only active on weekends", () => {
    const config: PrioritizedTimeWindowConfig = {
      weekdays: [
        { slot: "morning", startHour: 6, endHour: 11, priority: "off" },
      ],
      weekends: [
        { slot: "morning", startHour: 6, endHour: 11, priority: "favorite" },
      ],
    };
    expect(selectedSlotsFromConfig(config).has("morning")).toBe(true);
  });

  it("selects nothing for an empty config", () => {
    expect(
      selectedSlotsFromConfig({ weekdays: [], weekends: [] }).size,
    ).toBe(0);
  });
});

describe("buildTimeWindows", () => {
  it("turns selected slots into favorites and the rest off", () => {
    const config = buildTimeWindows(
      new Set<TimeSlotKey>(["morning", "afternoon"]),
    );
    for (const bucket of [config.weekdays, config.weekends]) {
      for (const slot of bucket) {
        const expected =
          slot.slot === "morning" || slot.slot === "afternoon"
            ? "favorite"
            : "off";
        expect(slot.priority).toBe(expected);
      }
    }
  });

  it("keeps the default hours", () => {
    const config = buildTimeWindows(new Set(ALL_TIME_SLOT_KEYS));
    for (const bucket of ["weekdays", "weekends"] as const) {
      for (const slot of config[bucket]) {
        const def = DEFAULT_PRIORITIZED_TIME_WINDOWS[bucket].find(
          (s) => s.slot === slot.slot,
        );
        expect(slot.startHour).toBe(def?.startHour);
        expect(slot.endHour).toBe(def?.endHour);
      }
    }
  });

  it("treats weekdays and weekends alike", () => {
    const config = buildTimeWindows(new Set<TimeSlotKey>(["lunch"]));
    const active = (bucket: PrioritizedTimeWindowConfig["weekdays"]) =>
      bucket.filter((s) => s.priority !== "off").map((s) => s.slot);
    expect(active(config.weekdays)).toEqual(active(config.weekends));
  });

  it("reading back returns the same selection", () => {
    const input = new Set<TimeSlotKey>(["morning", "evening"]);
    expect(
      [...selectedSlotsFromConfig(buildTimeWindows(input))].sort(),
    ).toEqual([...input].sort());
  });
});
