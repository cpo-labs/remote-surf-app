import { describe, expect, it } from "vitest";

import {
  ALL_TIME_SLOT_KEYS,
  DEFAULT_PRIORITIZED_TIME_WINDOWS,
  type PrioritizedTimeWindowConfig,
  type TimeSlotKey,
} from "@/lib/db/schema";
import {
  buildTimeWindows,
  selectedSlotsFromConfig,
} from "@/lib/onboarding/time-windows";

/**
 * Tests fuer die Onboarding-Zeitplan-Mapping-Logik. Decken die Faelle, die
 * der CRITICAL-2-Fix (Resume ohne Ueberschreiben) tragen:
 *   - frische DB-Defaults -> alle Tageszeiten vorgewaehlt
 *   - Resume mit `off`-Slots -> nur die aktiven vorgewaehlt
 *   - leere Config -> leere Auswahl
 *   - Roundtrip build -> select.
 */

describe("selectedSlotsFromConfig", () => {
  it("gibt fuer die DB-Defaults alle vier Tageszeiten zurueck — auch die mit priority 'alternative'", () => {
    // DEFAULT_PRIORITIZED_TIME_WINDOWS hat lunch/evening als "alternative",
    // nicht "favorite". "alternative" zaehlt als aktiv (!= "off").
    const result = selectedSlotsFromConfig(DEFAULT_PRIORITIZED_TIME_WINDOWS);
    expect(result.size).toBe(4);
    for (const slot of ALL_TIME_SLOT_KEYS) {
      expect(result.has(slot)).toBe(true);
    }
  });

  it("schliesst Slots aus, die in beiden Buckets 'off' sind", () => {
    const config = buildTimeWindows(
      new Set<TimeSlotKey>(["morning", "evening"]),
    );
    expect([...selectedSlotsFromConfig(config)].sort()).toEqual([
      "evening",
      "morning",
    ]);
  });

  it("nimmt einen Slot auf, sobald er in irgendeinem Bucket aktiv ist", () => {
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

  it("gibt fuer leere Buckets ein leeres Set zurueck", () => {
    expect(
      selectedSlotsFromConfig({ weekdays: [], weekends: [] }).size,
    ).toBe(0);
  });
});

describe("buildTimeWindows", () => {
  it("setzt gewaehlte Slots auf 'favorite', abgewaehlte auf 'off'", () => {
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

  it("uebernimmt Start-/End-Stunden unveraendert aus den Defaults", () => {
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

  it("belegt weekdays und weekends mit derselben Auswahl", () => {
    const config = buildTimeWindows(new Set<TimeSlotKey>(["lunch"]));
    const active = (bucket: PrioritizedTimeWindowConfig["weekdays"]) =>
      bucket.filter((s) => s.priority !== "off").map((s) => s.slot);
    expect(active(config.weekdays)).toEqual(active(config.weekends));
  });

  it("roundtrip: selectedSlotsFromConfig(buildTimeWindows(x)) === x", () => {
    const input = new Set<TimeSlotKey>(["morning", "evening"]);
    expect(
      [...selectedSlotsFromConfig(buildTimeWindows(input))].sort(),
    ).toEqual([...input].sort());
  });
});
