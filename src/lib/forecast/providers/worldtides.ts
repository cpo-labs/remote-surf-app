import { z } from "zod";

import type { TideState } from "@/lib/match/types";

import type {
  ForecastFetchArgs,
  ForecastPoint,
  ForecastProvider,
} from "../types";

const BASE_URL = "https://www.worldtides.info/api/v3";
const TIMEOUT_MS = 15_000;
/** Within this distance of high or low water the tide counts as high or low. */
const EXTREME_WINDOW_S = 60 * 60;

const responseSchema = z.object({
  error: z.string().optional(),
  heights: z.array(z.object({ dt: z.number(), height: z.number() })).default([]),
  extremes: z
    .array(z.object({ dt: z.number(), type: z.enum(["High", "Low"]) }))
    .default([]),
});

/** Tide heights. Paid API, only active when WORLDTIDES_API_KEY is set. */
export const worldTidesProvider: ForecastProvider = {
  id: "worldtides",
  rank: { tide: 1 },
  // Every request is billed, and tides do not change.
  minIntervalMinutes: 24 * 60,
  isEnabled: () => Boolean(process.env.WORLDTIDES_API_KEY),
  fetch: fetchWorldTides,
};

export async function fetchWorldTides(
  args: ForecastFetchArgs,
): Promise<ForecastPoint[]> {
  const key = process.env.WORLDTIDES_API_KEY;
  if (!key) throw new Error("WORLDTIDES_API_KEY is not set");

  const start = Math.floor(args.fromUtc.getTime() / 1000);
  const params = new URLSearchParams({
    lat: String(args.lat),
    lon: String(args.lng),
    start: String(start),
    length: String(Math.floor(args.toUtc.getTime() / 1000) - start),
    step: "3600",
    datum: "CD",
    key,
  });
  // `heights` and `extremes` are flags without a value.
  const response = await fetch(`${BASE_URL}?heights&extremes&${params}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    // The URL contains the key, so it must not end up in the message.
    throw new Error(`WorldTides returned ${response.status}`);
  }

  const { error, heights, extremes } = responseSchema.parse(await response.json());
  if (error) throw new Error(`WorldTides: ${error}`);

  return heights.map(({ dt, height }) => ({
    validAt: new Date(dt * 1000),
    tideHeightM: height,
    tideState: tideStateAt(dt, extremes),
  }));
}

function tideStateAt(
  dt: number,
  extremes: ReadonlyArray<{ dt: number; type: "High" | "Low" }>,
): TideState {
  const near = extremes.find((e) => Math.abs(e.dt - dt) <= EXTREME_WINDOW_S);
  if (!near) return "mid";
  return near.type === "High" ? "high" : "low";
}
