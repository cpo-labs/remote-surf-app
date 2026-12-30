import { getTimes } from "suncalc";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface SunTimeWindow {
  sunriseUtc: Date;
  sunsetUtc: Date;
}

/**
 * Sunrise and sunset per local day, keyed by `YYYY-MM-DD`. Calculated, not
 * fetched. Days without a sunrise or sunset (polar regions) are left out.
 */
export function sunTimesByDay(args: {
  lat: number;
  lng: number;
  from: Date;
  days: number;
}): Map<string, SunTimeWindow> {
  const result = new Map<string, SunTimeWindow>();
  // One day of margin on both sides covers every time zone.
  for (let day = -1; day <= args.days + 1; day += 1) {
    const key = new Date(args.from.getTime() + day * DAY_MS)
      .toISOString()
      .slice(0, 10);
    // Solar noon of that calendar day. Using a fixed UTC hour instead would
    // return the neighbouring day for spots close to the date line.
    const solarNoon = new Date(
      Date.parse(`${key}T12:00:00Z`) - (args.lng / 15) * HOUR_MS,
    );
    const { sunrise, sunset } = getTimes(solarNoon, args.lat, args.lng);
    if (sunrise && sunset) {
      result.set(key, { sunriseUtc: sunrise, sunsetUtc: sunset });
    }
  }
  return result;
}
