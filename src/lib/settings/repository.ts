import { eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  ALL_TIME_SLOT_KEYS,
  ALL_WEEKDAYS,
  DEFAULT_PRIORITIZED_TIME_WINDOWS,
  DEFAULT_TIME_SLOT_HOURS,
  DEFAULT_TIME_WINDOWS,
  DEFAULT_WEEKLY_TIME_WINDOWS,
  userSettings,
  type PrioritizedTimeWindowConfig,
  type TimeSlotKey,
  type TimeSlotPriority,
  type TimeWindowConfig,
  type TimeWindowSlot,
  type UserSettings,
  type WeekdayKey,
  type WeeklyTimeWindowConfig,
} from "@/lib/db/schema";

/**
 * Effektiver Forecast-Horizont in Tagen. Das Schema erlaubt bis 16, aber die
 * Forecast-Quellen reichen real nur ~10 Tage:Open-Meteo Marine ~16 Tage,
 * ~7 Tage Wind, Open-Meteo ~10 Tage Wellen (Modell-Limit, live gemessen
 * 2026-05-22). Ab Tag 11 gibt es nur noch Wind, keine Wellen → keine
 * bewertbaren Sessions. Wir cappen darum hart auf 10 — sonst rendert das
 * Dashboard-Grid eine leere "Geister-Woche-2", die wie ein Bug aussieht.
 */
const FORECAST_HORIZON_DAYS = 10;

/**
 * Liefert die effektiv genutzten Time-Windows fuer einen User als
 * `PrioritizedTimeWindowConfig` (zwei Buckets: weekdays Mo-Fr + weekends Sa-So,
 * jeder Slot mit Priority `favorite | alternative | off`).
 *
 * Vier Migrations-Pfade landen im selben Output-Shape:
 *   1. Spalte `null` → DEFAULT_PRIORITIZED_TIME_WINDOWS.
 *   2. Legacy `TimeWindowConfig[]` (vor 2026-05-18, einheitlich) → alle Slots
 *      als "favorite" sowohl auf weekdays als auch weekends.
 *   3. Worker-SS `WeeklyTimeWindowConfig` (2026-05-18, 7 Wochentag-Listen) →
 *      Mo-Fr aggregiert zu weekdays, Sa+So aggregiert zu weekends. Bei
 *      Konflikt zwischen den Tagen (z.B. Mo: morning an, Di: morning aus)
 *      gewinnt "vorhanden in mind. einem Tag des Buckets" → als favorite.
 *   4. Neues `PrioritizedTimeWindowConfig` → durchgereicht, fehlende Slots
 *      defensiv normalisiert (kein doppelter Key pro Bucket, Off-Slots
 *      bleiben Off).
 *
 * Wird vom Sync-Pfad und vom Settings-UI gleichermassen genutzt.
 */
export function effectivePrioritizedWindows(
  settings: UserSettings,
): PrioritizedTimeWindowConfig {
  const raw = settings.timeWindows;
  if (raw === null || raw === undefined) {
    return DEFAULT_PRIORITIZED_TIME_WINDOWS;
  }
  // Path 3 vs Path 4: object form. Distinguish via presence of weekday-keys
  // (Path 3) vs `weekdays`/`weekends`-keys (Path 4).
  if (!Array.isArray(raw)) {
    if (isPrioritized(raw)) {
      return normalizePrioritized(raw);
    }
    if (isWeekly(raw)) {
      return liftWeeklyToPrioritized(raw);
    }
    // Unknown object shape — defensive: fall back to default rather than
    // crashing the sync loop.
    return DEFAULT_PRIORITIZED_TIME_WINDOWS;
  }
  // Path 2: legacy array.
  return liftLegacyArrayToPrioritized(raw);
}

/**
 * Legacy alias — bleibt bestehen damit der Migrationsweg fuer alte
 * Worker-SS-Reads (Path 3) noch lesbar ist, falls externer Code direkt auf
 * `WeeklyTimeWindowConfig` Bezug nimmt. Neue Aufrufer nutzen
 * `effectivePrioritizedWindows`.
 *
 * @deprecated Wird ab 2026-05-19 nicht mehr im Sync-Pfad genutzt — bleibt
 * nur fuer Backwards-Compat falls externe Caller sich darauf verlassen.
 */
export function effectiveTimeWindows(
  settings: UserSettings,
): WeeklyTimeWindowConfig {
  const raw = settings.timeWindows;
  if (raw === null || raw === undefined) return DEFAULT_WEEKLY_TIME_WINDOWS;

  if (Array.isArray(raw)) {
    const result = {} as WeeklyTimeWindowConfig;
    for (const day of ALL_WEEKDAYS) {
      result[day] = raw;
    }
    return result;
  }

  if (isPrioritized(raw)) {
    // Path 4 → Weekly: weekdays auf Mo-Fr spreizen, weekends auf Sa-So.
    // Nur Slots != "off" werden uebernommen (sonst wuerde der legacy weekly-
    // Konsument falsche Sessions sehen).
    const weekdayWindows = prioritizedToActiveWindows(raw.weekdays);
    const weekendWindows = prioritizedToActiveWindows(raw.weekends);
    return {
      mon: weekdayWindows,
      tue: weekdayWindows,
      wed: weekdayWindows,
      thu: weekdayWindows,
      fri: weekdayWindows,
      sat: weekendWindows,
      sun: weekendWindows,
    };
  }

  // Path 3: vorhandenes Weekly-Object, fehlende Keys defensiv auf [] fuellen.
  const result = {} as WeeklyTimeWindowConfig;
  for (const day of ALL_WEEKDAYS) {
    result[day] = raw[day] ?? [];
  }
  return result;
}

// ─── Internal Helpers ──────────────────────────────────────────────────────

function isPrioritized(
  raw: unknown,
): raw is PrioritizedTimeWindowConfig {
  if (typeof raw !== "object" || raw === null) return false;
  const obj = raw as Record<string, unknown>;
  return Array.isArray(obj.weekdays) || Array.isArray(obj.weekends);
}

function isWeekly(raw: unknown): raw is WeeklyTimeWindowConfig {
  if (typeof raw !== "object" || raw === null) return false;
  const obj = raw as Record<string, unknown>;
  // Mindestens ein Wochentag-Key muss als Array vorliegen. Strenger waere
  // "alle 7 Keys vorhanden", aber wir wollen halb-defekte Reads weiter
  // tolerieren.
  return ALL_WEEKDAYS.some((d) => Array.isArray(obj[d]));
}

/**
 * Aggregiert eine Worker-SS-Weekly-Form auf die zwei Buckets.
 *
 * - weekdays = Mo + Di + Mi + Do + Fr → Union (Slot vorhanden in MIND. einem
 *   Tag → wird als favorite uebernommen). Konflikt-Modus: "max-rein".
 *   Heisst: User hatte Mi mit Lunch an, Mo-Di-Do-Fr aus → Lunch landet als
 *   favorite im weekdays-Bucket. Defensives Verhalten — der User soll nichts
 *   verlieren, kann hinterher in der neuen UI explizit auf "off" setzen.
 * - weekends = Sa + So, gleiche Logik.
 *
 * Stunden: bei mehreren Tagen die denselben Slot belegen wird die VARIANTE
 * mit den breitesten Stunden uebernommen (min start, max end). Realistisch
 * sind das alle gleich, aber wir buegeln den Edge-Case ohne Datenverlust raus.
 */
function liftWeeklyToPrioritized(
  weekly: WeeklyTimeWindowConfig,
): PrioritizedTimeWindowConfig {
  const weekdayKeys: WeekdayKey[] = ["mon", "tue", "wed", "thu", "fri"];
  const weekendKeys: WeekdayKey[] = ["sat", "sun"];
  return {
    weekdays: aggregateSlots(weekdayKeys, weekly, "favorite"),
    weekends: aggregateSlots(weekendKeys, weekly, "favorite"),
  };
}

function aggregateSlots(
  days: WeekdayKey[],
  weekly: WeeklyTimeWindowConfig,
  priorityForActive: Exclude<TimeSlotPriority, "off">,
): TimeWindowSlot[] {
  // Pro Slot-Key einsammeln: ist er in irgendeinem Tag vorhanden? Wenn ja,
  // die breiteste Stundenrange behalten.
  const merged = new Map<
    TimeSlotKey,
    { startHour: number; endHour: number }
  >();
  for (const day of days) {
    const list = weekly[day] ?? [];
    for (const w of list) {
      if (!ALL_TIME_SLOT_KEYS.includes(w.window)) continue;
      const existing = merged.get(w.window);
      if (!existing) {
        merged.set(w.window, {
          startHour: w.startHour,
          endHour: w.endHour,
        });
      } else {
        merged.set(w.window, {
          startHour: Math.min(existing.startHour, w.startHour),
          endHour: Math.max(existing.endHour, w.endHour),
        });
      }
    }
  }
  return ALL_TIME_SLOT_KEYS.map((key) => {
    const present = merged.get(key);
    if (present) {
      return {
        slot: key,
        startHour: present.startHour,
        endHour: present.endHour,
        priority: priorityForActive,
      };
    }
    // Slot war in der Worker-SS-Form an KEINEM Bucket-Tag vorhanden → "off".
    return {
      slot: key,
      startHour: DEFAULT_TIME_SLOT_HOURS[key].startHour,
      endHour: DEFAULT_TIME_SLOT_HOURS[key].endHour,
      priority: "off",
    };
  });
}

/**
 * Legacy `TimeWindowConfig[]` → 2-Bucket Prioritized. Alle vorhandenen
 * Slots werden als `favorite` in BEIDE Buckets gespiegelt — das spiegelt
 * den vorherigen "fuer alle Wochentage identisch"-Modus. Slots die im
 * Legacy-Array fehlten landen als `off`.
 */
function liftLegacyArrayToPrioritized(
  legacy: TimeWindowConfig[],
): PrioritizedTimeWindowConfig {
  const slots = ALL_TIME_SLOT_KEYS.map<TimeWindowSlot>((key) => {
    const present = legacy.find((w) => w.window === key);
    if (present) {
      return {
        slot: key,
        startHour: present.startHour,
        endHour: present.endHour,
        priority: "favorite",
      };
    }
    return {
      slot: key,
      startHour: DEFAULT_TIME_SLOT_HOURS[key].startHour,
      endHour: DEFAULT_TIME_SLOT_HOURS[key].endHour,
      priority: "off",
    };
  });
  return { weekdays: slots, weekends: slots };
}

/**
 * Normalisiert eine bereits-prioritized Form defensiv:
 *  - Pro Bucket pro Slot-Key max EIN Eintrag (Duplikate verworfen, erster
 *    Treffer gewinnt).
 *  - Fehlende Slot-Keys werden als `off` mit Default-Hours nachgeruestet,
 *    damit der UI-Konsument immer die vollen 4 Cards rendern kann.
 *  - Unbekannte Slot-Keys werden ignoriert.
 *  - `priority` muss in `ALL_TIME_SLOT_PRIORITIES` sein, sonst `off`.
 */
function normalizePrioritized(
  raw: PrioritizedTimeWindowConfig,
): PrioritizedTimeWindowConfig {
  return {
    weekdays: normalizeBucket(raw.weekdays ?? []),
    weekends: normalizeBucket(raw.weekends ?? []),
  };
}

function normalizeBucket(input: TimeWindowSlot[]): TimeWindowSlot[] {
  const seen = new Map<TimeSlotKey, TimeWindowSlot>();
  for (const entry of input) {
    if (!entry || !ALL_TIME_SLOT_KEYS.includes(entry.slot)) continue;
    if (seen.has(entry.slot)) continue;
    seen.set(entry.slot, {
      slot: entry.slot,
      startHour: clampHour(entry.startHour, 0, 23),
      endHour: clampHour(entry.endHour, 1, 24),
      priority: isPriority(entry.priority) ? entry.priority : "off",
    });
  }
  return ALL_TIME_SLOT_KEYS.map((key) => {
    const existing = seen.get(key);
    if (existing) return existing;
    return {
      slot: key,
      startHour: DEFAULT_TIME_SLOT_HOURS[key].startHour,
      endHour: DEFAULT_TIME_SLOT_HOURS[key].endHour,
      priority: "off",
    };
  });
}

function isPriority(value: unknown): value is TimeSlotPriority {
  return value === "favorite" || value === "alternative" || value === "off";
}

function clampHour(raw: number, min: number, max: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return min;
  return Math.max(min, Math.min(max, Math.round(raw)));
}

function prioritizedToActiveWindows(
  slots: TimeWindowSlot[],
): TimeWindowConfig[] {
  const result: TimeWindowConfig[] = [];
  for (const s of slots) {
    if (s.priority === "off") continue;
    result.push({
      window: s.slot,
      startHour: s.startHour,
      endHour: s.endHour,
    });
  }
  return result;
}

// ─── Settings CRUD ─────────────────────────────────────────────────────────

/**
 * Cappt `forecastHorizonDays` auf den real lieferbaren Horizont. Bestehende
 * user_settings-Zeilen tragen noch den alten Wert 14 — ohne den Cap würde das
 * Dashboard 14 Tage rendern, von denen die letzten ~4 garantiert leer sind.
 * Immutabel: gibt bei Bedarf eine neue Zeile zurück, mutiert die DB-Row nie.
 */
function capHorizon(settings: UserSettings): UserSettings {
  if (settings.forecastHorizonDays <= FORECAST_HORIZON_DAYS) return settings;
  return { ...settings, forecastHorizonDays: FORECAST_HORIZON_DAYS };
}

export async function getOrCreateSettings(
  userId: string,
): Promise<UserSettings> {
  const [existing] = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);
  if (existing) return capHorizon(existing);

  // `onConflictDoNothing` auf dem PK `user_id`: schuetzt gegen die Race
  // zwischen check-then-insert, wenn zwei parallele Requests desselben Users
  // gleichzeitig durch den Select-Miss laufen. Ohne das wuerde der zweite
  // Insert mit PK-Constraint-Violation crashen. Der nachfolgende Re-Select
  // liefert in beiden Faellen die (von wem auch immer) erzeugte Zeile.
  await db
    .insert(userSettings)
    .values({
      userId,
      forecastHorizonDays: FORECAST_HORIZON_DAYS,
      // Neue Defaults erhalten beim ersten Read direkt das
      // DEFAULT_PRIORITIZED_TIME_WINDOWS — sonst muesste jeder Read-Pfad
      // nachher die Fallback-Logik tragen. So sieht die UI sofort die
      // "klassischen" Slots mit dem Werktage/Wochenende-Split.
      timeWindows: DEFAULT_PRIORITIZED_TIME_WINDOWS,
    })
    .onConflictDoNothing();

  const [created] = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);
  if (!created) throw new Error("Failed to create user settings");
  return capHorizon(created);
}

export async function updateSettings(
  userId: string,
  patch: Partial<
    Pick<
      UserSettings,
      | "defaultCalendarId"
      | "forecastHorizonDays"
      | "autoSyncEnabled"
      | "autoSyncIntervalHours"
      | "maxSessionsPerDay"
      | "sessionDurationMinutes"
      | "timeWindows"
      | "locale"
      | "onboardingCompletedAt"
    >
  >,
): Promise<void> {
  await getOrCreateSettings(userId);
  await db
    .update(userSettings)
    .set({
      ...patch,
      updatedAt: sql`(unixepoch())`,
    })
    .where(eq(userSettings.userId, userId));
}

/**
 * Stamps `lastAutoSyncAt` to now after the browser interval finishes a sync.
 * Pure bookkeeping — the actual sync work happens in
 * `refreshAllForecastsAction` + `syncCalendarAction`.
 */
export async function recordAutoSyncRun(userId: string): Promise<void> {
  await getOrCreateSettings(userId);
  await db
    .update(userSettings)
    .set({
      lastAutoSyncAt: new Date(),
      updatedAt: sql`(unixepoch())`,
    })
    .where(eq(userSettings.userId, userId));
}

// `TimeWindowConfig` und `WeekdayKey` werden hier re-exportiert, damit
// die Settings-Action-Layer sie unter einem Import erreicht. Reine
// Convenience — die Source-of-truth bleibt im Schema.
export type {
  PrioritizedTimeWindowConfig,
  TimeSlotKey,
  TimeSlotPriority,
  TimeWindowConfig,
  TimeWindowSlot,
  WeekdayKey,
  WeeklyTimeWindowConfig,
};
export {
  DEFAULT_PRIORITIZED_TIME_WINDOWS,
  DEFAULT_TIME_SLOT_HOURS,
  DEFAULT_TIME_WINDOWS,
  DEFAULT_WEEKLY_TIME_WINDOWS,
  ALL_TIME_SLOT_KEYS,
  ALL_WEEKDAYS,
};
