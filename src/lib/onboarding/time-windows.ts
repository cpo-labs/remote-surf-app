import {
  DEFAULT_PRIORITIZED_TIME_WINDOWS,
  type PrioritizedTimeWindowConfig,
  type TimeSlotKey,
  type TimeWindowSlot,
} from "@/lib/settings/time-windows";

/**
 * Onboarding only asks which times of day work. This expands the answer to
 * the full config: picked slots become favorites, the rest is off, hours come
 * from the defaults. Fine-tuning happens later in the schedule tab.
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

/** Times of day that are active on at least one kind of day. */
export function selectedSlotsFromConfig(
  config: PrioritizedTimeWindowConfig,
): Set<TimeSlotKey> {
  return new Set(
    [...config.weekdays, ...config.weekends]
      .filter((slot) => slot.priority !== "off")
      .map((slot) => slot.slot),
  );
}
