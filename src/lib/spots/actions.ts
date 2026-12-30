"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { toActionResult, type ActionResult } from "@/lib/action-result";
import { requireUserId } from "@/lib/auth/session";
import {
  createProfileForSpot,
  updateProfileForSpot,
} from "@/lib/profiles/repository";
import { conditionsSchema } from "@/lib/profiles/schema";
import { updateSettings } from "@/lib/settings/repository";

import {
  createSpot,
  deleteSpot,
  reorderSpots,
  updateSpot,
} from "./repository";

const spotId = z.string().min(1);
const name = z.string().trim().min(1).max(80);
const coastFacingDeg = z.number().min(0).max(360);

const createSpotSchema = z.object({
  name,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  coastFacingDeg,
  conditions: conditionsSchema,
});

export async function createSpotAction(
  input: z.infer<typeof createSpotSchema>,
): Promise<ActionResult> {
  return toActionResult("Failed to create spot", async () => {
    const userId = await requireUserId();
    const { conditions, ...spot } = createSpotSchema.parse(input);
    const created = await createSpot({ userId, ...spot });
    await createProfileForSpot({ userId, spotId: created.id, data: conditions });
    // Onboarding ends with the first spot. The dashboard then notices the new
    // spot and starts a sync.
    await updateSettings(userId, { onboardingCompletedAt: new Date() });
    revalidatePath("/");
    return undefined;
  });
}

const editSpotSchema = z.object({
  spotId,
  name,
  coastFacingDeg,
  conditions: conditionsSchema,
});

export async function editSpotAction(
  input: z.infer<typeof editSpotSchema>,
): Promise<ActionResult> {
  return toActionResult("Failed to save spot", async () => {
    const userId = await requireUserId();
    const { spotId: id, conditions, ...patch } = editSpotSchema.parse(input);
    await updateSpot(id, userId, patch);
    await updateProfileForSpot({ userId, spotId: id, data: conditions });
    revalidatePath("/");
    return undefined;
  });
}

const prioritySchema = z.object({
  spotId,
  priority: z.enum(["favorite", "alternative"]),
});

export async function updateSpotPriorityAction(
  input: z.infer<typeof prioritySchema>,
): Promise<ActionResult> {
  return toActionResult("Failed to update priority", async () => {
    const userId = await requireUserId();
    const { spotId: id, priority } = prioritySchema.parse(input);
    await updateSpot(id, userId, { priority });
    revalidatePath("/");
    return undefined;
  });
}

export async function reorderSpotsAction(
  spotIds: string[],
): Promise<ActionResult> {
  return toActionResult("Failed to reorder spots", async () => {
    const userId = await requireUserId();
    await reorderSpots(userId, z.array(spotId).max(50).parse(spotIds));
    revalidatePath("/");
    return undefined;
  });
}

export async function deleteSpotAction(id: string): Promise<ActionResult> {
  return toActionResult("Failed to delete spot", async () => {
    await deleteSpot(spotId.parse(id), await requireUserId());
    revalidatePath("/");
    return undefined;
  });
}
