export type TimeSlotKey = "morning" | "lunch" | "afternoon" | "evening";

export const ALL_TIME_SLOT_KEYS: readonly TimeSlotKey[] = [
  "morning",
  "lunch",
  "afternoon",
  "evening",
];

/** `off` removes the slot, the other two weigh its score. */
export type TimeSlotPriority = "favorite" | "alternative" | "off";

export interface TimeWindowSlot {
  slot: TimeSlotKey;
  /** Local hour at the spot, 0-23, inclusive. */
  startHour: number;
  /** Local hour at the spot, 1-24, exclusive. */
  endHour: number;
  priority: TimeSlotPriority;
}

export interface PrioritizedTimeWindowConfig {
  /** Monday to Friday. */
  weekdays: TimeWindowSlot[];
  /** Saturday and Sunday. */
  weekends: TimeWindowSlot[];
}

const DEFAULT_TIME_SLOT_HOURS: Record<
  TimeSlotKey,
  { startHour: number; endHour: number }
> = {
  morning: { startHour: 6, endHour: 11 },
  lunch: { startHour: 11, endHour: 14 },
  afternoon: { startHour: 14, endHour: 18 },
  evening: { startHour: 18, endHour: 22 },
};

function defaultSlot(
  slot: TimeSlotKey,
  priority: TimeSlotPriority,
): TimeWindowSlot {
  return { slot, ...DEFAULT_TIME_SLOT_HOURS[slot], priority };
}

/**
 * Before and after work comes first during the week. Lunch and evening tend
 * to collide with meetings and dinner. Weekends are free.
 */
export const DEFAULT_PRIORITIZED_TIME_WINDOWS: PrioritizedTimeWindowConfig = {
  weekdays: [
    defaultSlot("morning", "favorite"),
    defaultSlot("lunch", "alternative"),
    defaultSlot("afternoon", "favorite"),
    defaultSlot("evening", "alternative"),
  ],
  weekends: ALL_TIME_SLOT_KEYS.map((slot) => defaultSlot(slot, "favorite")),
};

/** Weight of a favorite or alternative in the ranking, for slots and spots. */
export const PRIORITY_MULTIPLIER = { favorite: 1.25, alternative: 0.75 } as const;
