import { randomUUID } from "node:crypto";

import { and, asc, eq, sql } from "drizzle-orm";

import { db, runBatch } from "@/lib/db";
import { spot, type Spot } from "@/lib/db/schema";

import { lookupTimezone } from "./timezone";

/** Few on purpose: this plans sessions at your home spots, not a road trip. */
export const MAX_SPOTS_PER_USER = 5;

export async function listSpotsForUser(userId: string): Promise<Spot[]> {
  return db
    .select()
    .from(spot)
    .where(eq(spot.userId, userId))
    .orderBy(asc(spot.sortOrder), asc(spot.createdAt));
}

function ownedSpot(spotId: string, userId: string) {
  return and(eq(spot.id, spotId), eq(spot.userId, userId));
}

export async function getSpot(
  spotId: string,
  userId: string,
): Promise<Spot | undefined> {
  const [row] = await db
    .select()
    .from(spot)
    .where(ownedSpot(spotId, userId))
    .limit(1);
  return row;
}

export interface NewSpot {
  userId: string;
  name: string;
  lat: number;
  lng: number;
  coastFacingDeg?: number;
  priority?: Spot["priority"];
}

export async function createSpot(args: NewSpot): Promise<Spot> {
  const [existing] = await db
    .select({
      count: sql<number>`count(*)`,
      nextOrder: sql<number>`coalesce(max(${spot.sortOrder}), -1) + 1`,
    })
    .from(spot)
    .where(eq(spot.userId, args.userId));
  if (existing && existing.count >= MAX_SPOTS_PER_USER) {
    throw new Error(`Max ${MAX_SPOTS_PER_USER} spots reached`);
  }

  const [created] = await db
    .insert(spot)
    .values({
      ...args,
      id: randomUUID(),
      name: args.name.trim(),
      sortOrder: existing?.nextOrder ?? 0,
    })
    .returning();
  if (!created) throw new Error("Spot creation failed");
  return created;
}

export async function updateSpot(
  spotId: string,
  userId: string,
  patch: Partial<Pick<Spot, "name" | "priority" | "coastFacingDeg">>,
): Promise<void> {
  const updated = await db
    .update(spot)
    .set(patch)
    .where(ownedSpot(spotId, userId))
    .returning({ id: spot.id });
  if (updated.length === 0) throw new Error("Spot not found");
}

export async function deleteSpot(spotId: string, userId: string): Promise<void> {
  await db.delete(spot).where(ownedSpot(spotId, userId));
}

/** Saves the order of the list. Ids of other users have no effect. */
export async function reorderSpots(
  userId: string,
  spotIds: readonly string[],
): Promise<void> {
  await runBatch(
    spotIds.map((id, sortOrder) =>
      db.update(spot).set({ sortOrder }).where(ownedSpot(id, userId)),
    ),
  );
}

/**
 * Looks up the time zone once and stores it. Until that worked the spot runs
 * on UTC, and every sync tries again.
 */
export async function ensureTimezone(target: Spot): Promise<void> {
  if (target.timezone) return;
  const timezone = await lookupTimezone(target.lat, target.lng);
  if (!timezone) return;
  await db.update(spot).set({ timezone }).where(eq(spot.id, target.id));
}
