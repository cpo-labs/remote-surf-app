"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { auth } from "@/lib/auth";
import { normalizeProfile } from "@/lib/profiles/defaults";
import { updateProfileForSpot } from "@/lib/profiles/repository";
import { conditionsSchema } from "@/lib/profiles/schema";
import type { ActionResult } from "@/lib/spots/actions";

async function requireUserId(): Promise<string> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) throw new Error("Not authenticated");
  return session.user.id;
}

export async function updateSpotProfileAction(input: {
  spotId: string;
  data: z.infer<typeof conditionsSchema>;
}): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const parsed = conditionsSchema.parse(input.data);
    // Normalize before persisting — der Zod-Schema akzeptiert defensiv auch
    // alte Profil-Formen (`{sideshore}` statt `{sideshoreLeft, sideshoreRight}`).
    // `normalizeProfile` bringt die JSON-Blob-Form in die aktuelle Shape, so
    // dass der Engine + UI immer mit dem 4-Sektor-Modell rechnen.
    const normalized = normalizeProfile(parsed);
    await updateProfileForSpot({
      userId,
      spotId: input.spotId,
      data: normalized,
    });
    revalidatePath("/");
    return { ok: true, data: undefined };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : "Failed to update profile",
    };
  }
}
