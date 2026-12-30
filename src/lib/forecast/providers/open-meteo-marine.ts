import { z } from "zod";

import { computeSwellEnergyKjm2 } from "../energy";
import type {
  ForecastFetchArgs,
  ForecastPoint,
  ForecastProvider,
} from "../types";

const MARINE_URL = "https://marine-api.open-meteo.com/v1/marine";
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";
const TIMEOUT_MS = 15_000;

// Open-Meteo returns one array per variable, aligned with `time`.
const series = z.array(z.number().nullable()).optional();

const marineSchema = z.object({
  hourly: z.object({
    time: z.array(z.string()),
    wave_height: series,
    wave_period: series,
    wave_direction: series,
  }),
});

const weatherSchema = z.object({
  hourly: z.object({
    time: z.array(z.string()),
    wind_speed_10m: series,
    wind_direction_10m: series,
  }),
});

/** Free and without a key. Waves and wind come from two endpoints. */
export const openMeteoMarineProvider: ForecastProvider = {
  id: "open-meteo-marine",
  rank: { swell: 1, wind: 1 },
  // The models behind it update a few times a day.
  minIntervalMinutes: 15,
  isEnabled: () => true,
  fetch: fetchOpenMeteoMarine,
};

export async function fetchOpenMeteoMarine(
  args: ForecastFetchArgs,
): Promise<ForecastPoint[]> {
  const [marine, weather] = await Promise.all([
    request(MARINE_URL, args, {
      hourly: "wave_height,wave_period,wave_direction",
    }).then((json) => marineSchema.parse(json).hourly),
    request(WEATHER_URL, args, {
      hourly: "wind_speed_10m,wind_direction_10m",
      wind_speed_unit: "kn",
    }).then((json) => weatherSchema.parse(json).hourly),
  ]);

  // Close to shore the marine grid can hit a land cell and return only nulls.
  // The spot then has wind but no waves and never gets a session.
  if (!marine.wave_height?.some((value) => value !== null)) {
    console.warn(
      `[open-meteo] no wave data at ${args.lat}, ${args.lng}. Moving the spot a little out to sea usually helps.`,
    );
  }

  const points = new Map<string, ForecastPoint>();
  const pointAt = (iso: string): ForecastPoint => {
    const existing = points.get(iso);
    if (existing) return existing;
    const created: ForecastPoint = { validAt: parseUtcHour(iso) };
    points.set(iso, created);
    return created;
  };

  marine.time.forEach((iso, i) => {
    const point = pointAt(iso);
    point.swellHeightM = marine.wave_height?.[i] ?? undefined;
    point.swellPeriodS = marine.wave_period?.[i] ?? undefined;
    point.swellDirectionDeg = marine.wave_direction?.[i] ?? undefined;
    point.swellEnergyKjm2 = computeSwellEnergyKjm2(
      point.swellHeightM,
      point.swellPeriodS,
    );
  });
  weather.time.forEach((iso, i) => {
    const point = pointAt(iso);
    point.windSpeedKts = weather.wind_speed_10m?.[i] ?? undefined;
    point.windDirectionDeg = weather.wind_direction_10m?.[i] ?? undefined;
  });

  return [...points.values()]
    .filter((p) => p.validAt >= args.fromUtc && p.validAt <= args.toUtc)
    .sort((a, b) => a.validAt.getTime() - b.validAt.getTime());
}

async function request(
  baseUrl: string,
  args: ForecastFetchArgs,
  extra: Record<string, string>,
): Promise<unknown> {
  const params = new URLSearchParams({
    latitude: String(args.lat),
    longitude: String(args.lng),
    start_date: args.fromUtc.toISOString().slice(0, 10),
    end_date: args.toUtc.toISOString().slice(0, 10),
    timezone: "UTC",
    ...extra,
  });
  const response = await fetch(`${baseUrl}?${params}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Open-Meteo returned ${response.status}: ${body.slice(0, 200)}`);
  }
  return response.json();
}

/** Timestamps look like "2026-05-17T00:00" and carry no zone, but mean UTC. */
function parseUtcHour(iso: string): Date {
  return new Date(`${iso}:00Z`);
}
