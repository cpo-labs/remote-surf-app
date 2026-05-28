import { z } from "zod";

/**
 * Zod-Schema fuer ein Conditions-Profil.
 *
 * Akzeptiert defensiv auch aeltere Profil-Formen (3-Sektor-Wind, Legacy-Tide,
 * Legacy-Wind-Felder) — `normalizeProfile` (in `./defaults`) bringt sie danach
 * in die aktuelle Shape.
 *
 * Bewusst hier ausgelagert statt in `profiles/actions.ts`: eine `"use server"`-
 * Datei darf nur async Server Actions exportieren — ein exportiertes Schema
 * waere dort nicht erlaubt. So koennen sowohl `updateSpotProfileAction` als
 * auch `createSpotAction` (atomare Spot+Profil-Anlage) dasselbe Schema nutzen.
 */
export const conditionsSchema = z.object({
  swellHeight: z.object({
    min: z.number().nonnegative(),
    max: z.number().nonnegative(),
    unit: z.enum(["m", "ft"]),
  }),
  swellDirection: z.object({
    minDeg: z.number().min(0).max(360),
    maxDeg: z.number().min(0).max(360),
  }),
  swellPeriod: z.object({
    min: z.number().nonnegative(),
    max: z.number().nonnegative(),
  }),
  swellEnergy: z.object({
    min: z.number().nonnegative(),
    max: z.number().nonnegative(),
    unit: z.literal("kJ/m²"),
  }),
  wind: z.object({
    unit: z.enum(["kts", "kmh", "m/s", "bft"]),
    // New 4-sector shape mit links/rechts-Split. Optional, weil aeltere
    // Clients noch die 3-sector- oder Legacy-Form schicken. Beide alten
    // Formen werden durch `normalizeProfile` aufgehoben bevor sie die DB
    // verlassen — wir akzeptieren sie hier nur defensiv.
    maxBySector: z
      .union([
        z.object({
          offshore: z.number().nonnegative(),
          sideshoreLeft: z.number().nonnegative(),
          sideshoreRight: z.number().nonnegative(),
          onshore: z.number().nonnegative(),
        }),
        // Legacy: 3-Sektor, ein einzelner `sideshore`. Wird vom normalizer
        // auf links=rechts gespiegelt.
        z.object({
          offshore: z.number().nonnegative(),
          sideshore: z.number().nonnegative(),
          onshore: z.number().nonnegative(),
        }),
      ])
      .optional(),
    // Legacy fields — optional so newer profiles can omit them. Kept on the
    // request shape so older clients keep validating.
    maxSpeed: z.number().nonnegative().optional(),
    allowedDirections: z
      .array(z.tuple([z.number(), z.number()]))
      .optional(),
  }),
  tide: z.object({
    // New 5-step sub-states. Optional for backwards-compat.
    preferredSubStates: z
      .array(
        z.enum(["low-low", "low-mid", "mid", "mid-high", "high-high"]),
      )
      .optional(),
    // Legacy fallback — kept required so older clients keep working.
    preferredStates: z.array(z.enum(["low", "mid", "high"])),
    preferredHeightRange: z
      .object({
        min: z.number(),
        max: z.number(),
        unit: z.enum(["m", "ft"]),
      })
      .optional(),
  }),
  timeWindows: z.array(
    z
      .object({
        window: z.enum(["morning", "lunch", "afternoon", "evening"]),
        startHour: z.number().int().min(0).max(23),
        endHour: z.number().int().min(0).max(24),
      })
      .refine((w) => w.startHour < w.endHour, {
        message: "startHour must be smaller than endHour",
      }),
  ),
  sessionDurationMinutes: z.number().int().min(30).max(480),
});

/** Validierte Eingabe-Form eines Conditions-Profils. */
export type ConditionsInput = z.infer<typeof conditionsSchema>;
