"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { toActionResult, type ActionResult } from "@/lib/action-result";
import { requireUserId } from "@/lib/auth/session";
import { updateSettings } from "@/lib/settings/repository";

const timeWindowSlotSchema = z
  .object({
    slot: z.enum(["morning", "lunch", "afternoon", "evening"]),
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
    priority: z.enum(["favorite", "alternative", "off"]),
  })
  .refine((s) => s.endHour > s.startHour, {
    message: "endHour must be later than startHour",
  });

const slotListSchema = z
  .array(timeWindowSlotSchema)
  .max(4)
  .refine((slots) => new Set(slots.map((s) => s.slot)).size === slots.length, {
    message: "Each slot may appear only once",
  });

const settingsPatchSchema = z
  .object({
    defaultCalendarId: z.string().min(1),
    autoSyncEnabled: z.boolean(),
    autoSyncIntervalHours: z.number().int().min(1).max(24),
    maxSessionsPerDay: z.number().int().min(1).max(5),
    sessionDurationMinutes: z.number().int().min(30).max(480),
    timeWindows: z.object({ weekdays: slotListSchema, weekends: slotListSchema }),
  })
  .partial();

export async function updateSettingsAction(
  input: z.infer<typeof settingsPatchSchema>,
): Promise<ActionResult> {
  return toActionResult("Failed to update settings", async () => {
    const userId = await requireUserId();
    await updateSettings(userId, settingsPatchSchema.parse(input));
    revalidatePath("/");
    return undefined;
  });
}
