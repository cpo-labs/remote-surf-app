import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  conditionsProfile,
  type ConditionsProfile,
  type ConditionsProfileJSON,
} from "@/lib/db/schema";

// Re-export for backward compat / convenience on server callers.
export { DEFAULT_PROFILE } from "./defaults";
import { DEFAULT_PROFILE } from "./defaults";

// ─── Per-spot profiles ──────────────────────────────────────────────────────

export async function getProfileForSpot(
  userId: string,
  spotId: string,
): Promise<ConditionsProfile | undefined> {
  const [row] = await db
    .select()
    .from(conditionsProfile)
    .where(
      and(
        eq(conditionsProfile.userId, userId),
        eq(conditionsProfile.spotId, spotId),
      ),
    )
    .limit(1);
  return row;
}

export async function createProfileForSpot(args: {
  userId: string;
  spotId: string;
  data?: ConditionsProfileJSON;
}): Promise<ConditionsProfile> {
  const id = randomUUID();
  await db.insert(conditionsProfile).values({
    id,
    userId: args.userId,
    spotId: args.spotId,
    data: args.data ?? DEFAULT_PROFILE,
  });
  const created = await getProfileForSpot(args.userId, args.spotId);
  if (!created) throw new Error("Failed to create profile for spot");
  return created;
}

export async function getOrCreateProfileForSpot(
  userId: string,
  spotId: string,
): Promise<ConditionsProfile> {
  const existing = await getProfileForSpot(userId, spotId);
  if (existing) return existing;
  return createProfileForSpot({ userId, spotId });
}

export async function updateProfileForSpot(args: {
  userId: string;
  spotId: string;
  data: ConditionsProfileJSON;
}): Promise<void> {
  await getOrCreateProfileForSpot(args.userId, args.spotId);
  await db
    .update(conditionsProfile)
    .set({ data: args.data, updatedAt: sql`(unixepoch())` })
    .where(
      and(
        eq(conditionsProfile.userId, args.userId),
        eq(conditionsProfile.spotId, args.spotId),
      ),
    );
}

export async function listProfilesByUser(
  userId: string,
): Promise<ConditionsProfile[]> {
  return db
    .select()
    .from(conditionsProfile)
    .where(eq(conditionsProfile.userId, userId));
}
