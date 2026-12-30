import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { conditionsProfile } from "@/lib/db/schema";

import { DEFAULT_PROFILE, normalizeProfile } from "./defaults";
import type { ConditionsProfileJSON } from "./types";

export async function createProfileForSpot(args: {
  userId: string;
  spotId: string;
  data?: ConditionsProfileJSON;
}): Promise<void> {
  await db.insert(conditionsProfile).values({
    id: randomUUID(),
    userId: args.userId,
    spotId: args.spotId,
    data: args.data ?? DEFAULT_PROFILE,
  });
}

/** Conditions of every spot of the user, keyed by spot id. */
export async function listProfilesBySpot(
  userId: string,
): Promise<Map<string, ConditionsProfileJSON>> {
  const rows = await db
    .select({ spotId: conditionsProfile.spotId, data: conditionsProfile.data })
    .from(conditionsProfile)
    .where(eq(conditionsProfile.userId, userId));
  const profiles = new Map<string, ConditionsProfileJSON>();
  for (const row of rows) {
    if (row.spotId) profiles.set(row.spotId, normalizeProfile(row.data));
  }
  return profiles;
}

export async function updateProfileForSpot(args: {
  userId: string;
  spotId: string;
  data: ConditionsProfileJSON;
}): Promise<void> {
  const updated = await db
    .update(conditionsProfile)
    .set({ data: args.data, updatedAt: sql`(unixepoch())` })
    .where(
      and(
        eq(conditionsProfile.userId, args.userId),
        eq(conditionsProfile.spotId, args.spotId),
      ),
    )
    .returning({ id: conditionsProfile.id });
  if (updated.length === 0) throw new Error("Spot not found");
}
