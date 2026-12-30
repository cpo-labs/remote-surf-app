import { eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { userSettings, type UserSettings } from "@/lib/db/schema";

import {
  DEFAULT_PRIORITIZED_TIME_WINDOWS,
  type PrioritizedTimeWindowConfig,
} from "./time-windows";

export function timeWindowsOf(settings: UserSettings): PrioritizedTimeWindowConfig {
  return settings.timeWindows ?? DEFAULT_PRIORITIZED_TIME_WINDOWS;
}

async function findSettings(userId: string): Promise<UserSettings | undefined> {
  const [row] = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);
  return row;
}

export async function getOrCreateSettings(
  userId: string,
  options: { initialLocale?: "de" | "en" } = {},
): Promise<UserSettings> {
  const existing = await findSettings(userId);
  if (existing) return existing;

  // Two parallel first requests both miss the select above, so the insert
  // has to tolerate losing that race.
  await db
    .insert(userSettings)
    .values({ userId, locale: options.initialLocale })
    .onConflictDoNothing();

  const created = await findSettings(userId);
  if (!created) throw new Error("Failed to create user settings");
  return created;
}

export type SettingsPatch = Partial<
  Omit<UserSettings, "userId" | "calendarTag" | "updatedAt">
>;

export async function updateSettings(
  userId: string,
  patch: SettingsPatch,
): Promise<void> {
  await getOrCreateSettings(userId);
  await db
    .update(userSettings)
    .set({ ...patch, updatedAt: sql`(unixepoch())` })
    .where(eq(userSettings.userId, userId));
}
