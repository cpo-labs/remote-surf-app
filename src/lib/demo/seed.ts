import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { spot } from "@/lib/db/schema";
import { DEFAULT_PROFILE } from "@/lib/profiles/defaults";
import { createProfileForSpot } from "@/lib/profiles/repository";
import type { ConditionsProfileJSON } from "@/lib/profiles/types";
import { updateSettings } from "@/lib/settings/repository";
import { createSpot, type NewSpot } from "@/lib/spots/repository";
import { refreshForecastsForUser, syncCalendarForUser } from "@/lib/sync/run";

import { DEMO_CALENDAR } from "./calendar";
import type { DemoScenario } from "./mode";

const DEMO_SPOTS: ReadonlyArray<
  Omit<NewSpot, "userId"> & { conditions: Partial<ConditionsProfileJSON> }
> = [
  {
    name: "Ribeira d'Ilhas",
    lat: 38.988,
    lng: -9.4197,
    coastFacingDeg: 285,
    // On the biggest days the sheltered neighbour takes over.
    conditions: {
      swellHeight: { min: 1.0, max: 1.8, unit: "m" },
      swellPeriod: { min: 10, max: 15 },
      tide: { preferredSubStates: ["low-mid", "mid", "mid-high"] },
    },
  },
  {
    name: "Supertubos",
    lat: 39.3437,
    lng: -9.3651,
    coastFacingDeg: 225,
    priority: "alternative",
    conditions: {
      swellHeight: { min: 1.3, max: 2.4, unit: "m" },
      swellPeriod: { min: 11, max: 16 },
      swellDirection: { minDeg: 250, maxDeg: 320 },
    },
  },
  {
    name: "Carcavelos",
    lat: 38.6786,
    lng: -9.3353,
    coastFacingDeg: 190,
    // Asks for more than the demo swell delivers, to show the explanation.
    conditions: { swellHeight: { min: 2.6, max: 4, unit: "m" } },
  },
];

/** Resets the demo user to a known state. Safe to call again and again. */
export async function seedDemo(
  userId: string,
  scenario: DemoScenario,
): Promise<void> {
  await db.delete(spot).where(eq(spot.userId, userId));
  if (scenario === "onboarding") {
    await updateSettings(userId, {
      defaultCalendarId: null,
      onboardingCompletedAt: null,
    });
    return;
  }

  for (const { conditions, ...data } of DEMO_SPOTS) {
    const created = await createSpot({ userId, ...data });
    await createProfileForSpot({
      userId,
      spotId: created.id,
      data: { ...DEFAULT_PROFILE, ...conditions },
    });
  }
  await updateSettings(userId, {
    defaultCalendarId: DEMO_CALENDAR.id,
    onboardingCompletedAt: new Date(),
  });
  await refreshForecastsForUser(userId);
  await syncCalendarForUser(userId);
}
