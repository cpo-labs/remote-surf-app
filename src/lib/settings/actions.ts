"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { auth } from "@/lib/auth";
import { recordAutoSyncRun, updateSettings } from "@/lib/settings/repository";
import type {
  PrioritizedTimeWindowConfig,
  TimeWindowConfig,
  WeeklyTimeWindowConfig,
} from "@/lib/db/schema";
import type { ActionResult } from "@/lib/spots/actions";

// ─── Legacy / Migration-Schemas ────────────────────────────────────────────

const timeWindowSchema = z
  .object({
    window: z.enum(["morning", "lunch", "afternoon", "evening"]),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
  })
  .refine((w) => w.endHour > w.startHour, {
    message: "endHour muss groesser als startHour sein",
  });

const weekdayWindowListSchema = z
  .array(timeWindowSchema)
  .max(4)
  .refine(
    (arr) => {
      const seen = new Set<string>();
      for (const w of arr) {
        if (seen.has(w.window)) return false;
        seen.add(w.window);
      }
      return true;
    },
    { message: "Doppelte Window-Keys nicht erlaubt" },
  );

const weeklyTimeWindowsSchema = z.object({
  mon: weekdayWindowListSchema,
  tue: weekdayWindowListSchema,
  wed: weekdayWindowListSchema,
  thu: weekdayWindowListSchema,
  fri: weekdayWindowListSchema,
  sat: weekdayWindowListSchema,
  sun: weekdayWindowListSchema,
});

// ─── Neues Prioritized-Schema (ab 2026-05-19) ───────────────────────────────

const timeWindowSlotSchema = z
  .object({
    slot: z.enum(["morning", "lunch", "afternoon", "evening"]),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
    priority: z.enum(["favorite", "alternative", "off"]),
  })
  .refine((s) => s.endHour > s.startHour, {
    message: "endHour muss groesser als startHour sein",
  });

const bucketSchema = z
  .array(timeWindowSlotSchema)
  .max(4)
  .refine(
    (arr) => {
      const seen = new Set<string>();
      for (const s of arr) {
        if (seen.has(s.slot)) return false;
        seen.add(s.slot);
      }
      return true;
    },
    { message: "Doppelte Slot-Keys nicht erlaubt" },
  );

const prioritizedTimeWindowsSchema = z.object({
  weekdays: bucketSchema,
  weekends: bucketSchema,
});

/**
 * Backwards-compat Union: UI kann neu (prioritized), alt (weekly), oder ganz
 * alt (array) senden. Werden alle im Action-Body auf Prioritized normalisiert
 * — so dass das Repository konsistent das neue Format speichert.
 *
 * Reihenfolge ist relevant: die spezifischeren Object-Forms zuerst, sonst
 * matched Zod das Weekly-Object faelschlich als Prioritized (weil beide
 * `Record`-shape sind, nur unterschiedliche Keys).
 */
const timeWindowsInputSchema = z.union([
  prioritizedTimeWindowsSchema,
  weeklyTimeWindowsSchema,
  z.array(timeWindowSchema).max(4),
]);

const updateSettingsSchema = z.object({
  defaultCalendarId: z.string().nullable().optional(),
  forecastHorizonDays: z.number().int().min(1).max(16).optional(),
  autoSyncEnabled: z.boolean().optional(),
  autoSyncIntervalHours: z.number().int().min(1).max(24).optional(),
  maxSessionsPerDay: z.number().int().min(1).max(5).optional(),
  // Session-Dauer in Minuten — global pro User (war frueher pro-Spot im
  // ConditionsProfileJSON). Range 30..480, konsistent mit der frueheren
  // pro-Spot-Validierung.
  sessionDurationMinutes: z.number().int().min(30).max(480).optional(),
  // Per-User Time-Windows. Akzeptiert auch Legacy-Forms (alte UI / alter Tab),
  // wird beim Persistieren auf PrioritizedTimeWindowConfig normalisiert damit
  // alle Reads die neue Form sehen.
  timeWindows: timeWindowsInputSchema.optional(),
  // UI-Sprache. Toggle im Header schreibt diesen Wert. Bewusst kein nullable —
  // unset im Patch heisst "nicht aendern".
  locale: z.enum(["de", "en"]).optional(),
});

async function requireUserId(): Promise<string> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) throw new Error("Not authenticated");
  return session.user.id;
}

// ─── Migration helpers (Action-Layer-intern) ───────────────────────────────

const ALL_SLOT_KEYS = ["morning", "lunch", "afternoon", "evening"] as const;
type SlotKey = (typeof ALL_SLOT_KEYS)[number];
const SLOT_DEFAULT_HOURS: Record<SlotKey, { startHour: number; endHour: number }> = {
  morning: { startHour: 6, endHour: 11 },
  lunch: { startHour: 11, endHour: 14 },
  afternoon: { startHour: 14, endHour: 18 },
  evening: { startHour: 18, endHour: 22 },
};

function isWeeklyInput(
  value: unknown,
): value is WeeklyTimeWindowConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return "mon" in (value as Record<string, unknown>);
}

function isPrioritizedInput(
  value: unknown,
): value is PrioritizedTimeWindowConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return (
    "weekdays" in (value as Record<string, unknown>) ||
    "weekends" in (value as Record<string, unknown>)
  );
}

/**
 * Spreizt eine Legacy-`TimeWindowConfig[]`-Eingabe auf das 2-Bucket
 * Prioritized-Format. Alle vorhandenen Slots werden `favorite`, fehlende `off`.
 */
function liftLegacyArrayToPrioritized(
  legacy: TimeWindowConfig[],
): PrioritizedTimeWindowConfig {
  const slots = ALL_SLOT_KEYS.map((key) => {
    const present = legacy.find((w) => w.window === key);
    if (present) {
      return {
        slot: key,
        startHour: present.startHour,
        endHour: present.endHour,
        priority: "favorite" as const,
      };
    }
    return {
      slot: key,
      startHour: SLOT_DEFAULT_HOURS[key].startHour,
      endHour: SLOT_DEFAULT_HOURS[key].endHour,
      priority: "off" as const,
    };
  });
  return { weekdays: slots, weekends: slots };
}

/**
 * Aggregiert Worker-SS-Weekly auf Prioritized. Pro Bucket: Slot vorhanden in
 * irgendeinem Bucket-Tag → "favorite", sonst "off". Stunden = breitester
 * Range, falls mehrere Tage den Slot belegen.
 */
function liftWeeklyToPrioritized(
  weekly: WeeklyTimeWindowConfig,
): PrioritizedTimeWindowConfig {
  return {
    weekdays: aggregateBucket(weekly, ["mon", "tue", "wed", "thu", "fri"]),
    weekends: aggregateBucket(weekly, ["sat", "sun"]),
  };
}

function aggregateBucket(
  weekly: WeeklyTimeWindowConfig,
  days: Array<keyof WeeklyTimeWindowConfig>,
) {
  const merged = new Map<SlotKey, { startHour: number; endHour: number }>();
  for (const day of days) {
    for (const w of weekly[day] ?? []) {
      if (!ALL_SLOT_KEYS.includes(w.window as SlotKey)) continue;
      const key = w.window as SlotKey;
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { startHour: w.startHour, endHour: w.endHour });
      } else {
        merged.set(key, {
          startHour: Math.min(existing.startHour, w.startHour),
          endHour: Math.max(existing.endHour, w.endHour),
        });
      }
    }
  }
  return ALL_SLOT_KEYS.map((key) => {
    const m = merged.get(key);
    if (m) {
      return {
        slot: key,
        startHour: m.startHour,
        endHour: m.endHour,
        priority: "favorite" as const,
      };
    }
    return {
      slot: key,
      startHour: SLOT_DEFAULT_HOURS[key].startHour,
      endHour: SLOT_DEFAULT_HOURS[key].endHour,
      priority: "off" as const,
    };
  });
}

export async function updateSettingsAction(
  input: z.infer<typeof updateSettingsSchema>,
): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const parsed = updateSettingsSchema.parse(input);
    const patch: {
      defaultCalendarId?: string | null;
      forecastHorizonDays?: number;
      autoSyncEnabled?: boolean;
      autoSyncIntervalHours?: number;
      maxSessionsPerDay?: number;
      sessionDurationMinutes?: number;
      timeWindows?: PrioritizedTimeWindowConfig;
      locale?: "de" | "en";
    } = {};
    if (parsed.defaultCalendarId !== undefined) {
      patch.defaultCalendarId = parsed.defaultCalendarId;
    }
    if (parsed.forecastHorizonDays !== undefined) {
      patch.forecastHorizonDays = parsed.forecastHorizonDays;
    }
    if (parsed.autoSyncEnabled !== undefined) {
      patch.autoSyncEnabled = parsed.autoSyncEnabled;
    }
    if (parsed.autoSyncIntervalHours !== undefined) {
      patch.autoSyncIntervalHours = parsed.autoSyncIntervalHours;
    }
    if (parsed.maxSessionsPerDay !== undefined) {
      patch.maxSessionsPerDay = parsed.maxSessionsPerDay;
    }
    if (parsed.sessionDurationMinutes !== undefined) {
      patch.sessionDurationMinutes = parsed.sessionDurationMinutes;
    }
    if (parsed.timeWindows !== undefined) {
      if (Array.isArray(parsed.timeWindows)) {
        patch.timeWindows = liftLegacyArrayToPrioritized(parsed.timeWindows);
      } else if (isPrioritizedInput(parsed.timeWindows)) {
        patch.timeWindows = parsed.timeWindows;
      } else if (isWeeklyInput(parsed.timeWindows)) {
        patch.timeWindows = liftWeeklyToPrioritized(parsed.timeWindows);
      }
    }
    if (parsed.locale !== undefined) {
      patch.locale = parsed.locale;
    }
    await updateSettings(userId, patch);
    revalidatePath("/");
    return { ok: true, data: undefined };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : "Failed to update settings",
    };
  }
}

/**
 * Markiert das Onboarding als abgeschlossen (`onboardingCompletedAt`). Wird
 * vom `OnboardingWizard` aufgerufen, sobald der User den Kalender-Schritt
 * hinter sich hat — danach landet er beim Re-Login direkt im Dashboard, auch
 * wenn er den ersten Spot noch nicht angelegt hat.
 */
export async function completeOnboardingAction(): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    await updateSettings(userId, { onboardingCompletedAt: new Date() });
    revalidatePath("/");
    return { ok: true, data: undefined };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to complete onboarding",
    };
  }
}

/**
 * Bookkeeping endpoint called by the browser-side auto-sync controller after
 * a successful refresh + calendar sync round. Updates `lastAutoSyncAt` so the
 * UI can show "Zuletzt: vor Xh" on next render.
 */
export async function markAutoSyncRunAction(): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    await recordAutoSyncRun(userId);
    return { ok: true, data: undefined };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to record auto-sync run",
    };
  }
}
