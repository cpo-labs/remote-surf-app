import { computeSwellEnergyKjm2 } from "@/lib/forecast/energy";
import type {
  ForecastFetchArgs,
  ForecastPoint,
  ForecastProvider,
} from "@/lib/forecast/types";
import type { TideState } from "@/lib/match/types";

const HOUR_MS = 60 * 60 * 1000;
const TIDE_CYCLE_HOURS = 12.42;

/**
 * Invented but plausible forecast for demo mode. Everything is a function of
 * place and time, so the same day always looks the same: two swell pulses
 * within ten days, calm offshore mornings, a sea breeze after lunch and a
 * stormy stretch in between.
 */
export const demoProvider: ForecastProvider = {
  id: "demo",
  rank: { swell: 1, wind: 1, tide: 1 },
  minIntervalMinutes: 0,
  isEnabled: () => true,
  fetch: async (args) => generateDemoForecast(args),
};

export function generateDemoForecast(args: ForecastFetchArgs): ForecastPoint[] {
  const points: ForecastPoint[] = [];
  const startMs = args.fromUtc.getTime();
  for (let ms = startMs; ms <= args.toUtc.getTime(); ms += HOUR_MS) {
    points.push(demoPointAt((ms - startMs) / HOUR_MS, new Date(ms), args));
  }
  return points;
}

function demoPointAt(
  hour: number,
  validAt: Date,
  { lat, lng }: { lat: number; lng: number },
): ForecastPoint {
  const day = hour / 24;
  const localHour = (((hour + lng / 15) % 24) + 24) % 24;
  // Neighbouring spots should differ. Some are sheltered, some are exposed.
  const exposure = 0.62 + 0.38 * Math.abs(Math.sin(lat * 47 + lng * 13));

  const swell = pulse(day, 1.7, 1.1) + 0.85 * pulse(day, 7.1, 1.3);
  const swellHeightM = round((0.7 + 1.5 * swell) * exposure, 2);
  const swellPeriodS = round(9 + 5 * swell, 1);

  const seaBreeze = Math.max(0, Math.sin(((localHour - 10) / 12) * Math.PI));
  const storm = pulse(day, 4.3, 0.8);
  const windSpeedKts = round(4 + 11 * seaBreeze + 20 * storm, 1);
  const windDirectionDeg = seaBreeze > 0.15 || storm > 0.3 ? 325 : 75;

  const tideHeightM = round(
    2 + 1.3 * Math.cos((2 * Math.PI * (hour - 3 - lat / 10)) / TIDE_CYCLE_HOURS),
    2,
  );

  return {
    validAt,
    swellHeightM,
    swellPeriodS,
    swellDirectionDeg: Math.round(294 + 12 * Math.sin(day)),
    swellEnergyKjm2: computeSwellEnergyKjm2(swellHeightM, swellPeriodS),
    windSpeedKts,
    windDirectionDeg,
    tideHeightM,
    tideState: tideStateFor(tideHeightM),
  };
}

/** Bell curve around `center`, 1 at its peak. */
function pulse(day: number, center: number, width: number): number {
  return Math.exp(-(((day - center) / width) ** 2));
}

function tideStateFor(heightM: number): TideState {
  if (heightM < 1.2) return "low";
  return heightM > 2.8 ? "high" : "mid";
}

function round(value: number, digits: number): number {
  return Number(value.toFixed(digits));
}
