// Reine Mapping-Logik zwischen der schlanken Onboarding-Zeitplan-Auswahl
// (welche Tageszeiten gewaehlt sind) und der vollen
// `PrioritizedTimeWindowConfig`.
//
// Bewusst dependency-arm (nur Schema-Typen, kein React) — damit als
// Pure-Function unit-testbar (`tests/unit/onboarding-time-windows.spec.ts`).

import {
  DEFAULT_PRIORITIZED_TIME_WINDOWS,
  type PrioritizedTimeWindowConfig,
  type TimeSlotKey,
  type TimeWindowSlot,
} from "@/lib/db/schema";

/**
 * Baut aus der schlanken Onboarding-Auswahl (welche Tageszeiten gewaehlt
 * sind) die volle `PrioritizedTimeWindowConfig`: gewaehlte Slots werden
 * `favorite`, abgewaehlte `off`. Start-/End-Stunden kommen aus den Defaults
 * — die Feinjustierung und die Wochentag/Wochenende-Trennung macht der User
 * spaeter im Zeitplan-Tab. Beide Buckets bekommen dieselbe Auswahl.
 */
export function buildTimeWindows(
  selected: ReadonlySet<TimeSlotKey>,
): PrioritizedTimeWindowConfig {
  const apply = (slots: TimeWindowSlot[]): TimeWindowSlot[] =>
    slots.map((s) => ({
      ...s,
      priority: selected.has(s.slot) ? "favorite" : "off",
    }));
  return {
    weekdays: apply(DEFAULT_PRIORITIZED_TIME_WINDOWS.weekdays),
    weekends: apply(DEFAULT_PRIORITIZED_TIME_WINDOWS.weekends),
  };
}

/**
 * Leitet aus einer gespeicherten `PrioritizedTimeWindowConfig` ab, welche
 * Tageszeiten "aktiv" sind (priority != "off" in irgendeinem Bucket) — fuer
 * den Resume-Fall, damit der Zeitplan-Schritt die gespeicherte Auswahl
 * vorbelegt statt der Defaults.
 */
export function selectedSlotsFromConfig(
  config: PrioritizedTimeWindowConfig,
): Set<TimeSlotKey> {
  const result = new Set<TimeSlotKey>();
  for (const slot of [...config.weekdays, ...config.weekends]) {
    if (slot.priority !== "off") result.add(slot.slot);
  }
  return result;
}
