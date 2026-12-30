import type { Spot } from "@/lib/db/schema";
import type { ConditionsProfileJSON } from "@/lib/profiles/types";
import type { SpotInsight } from "@/lib/spots/insights";

/** A spot with everything its card and the week view need. */
export type DashboardSpot = Pick<
  Spot,
  "id" | "name" | "lat" | "lng" | "priority" | "coastFacingDeg"
> & {
  conditions: ConditionsProfileJSON;
  insight: SpotInsight;
};

export type DashboardTab = "week" | "spots" | "schedule";
