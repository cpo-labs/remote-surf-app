import { z } from "zod";

import { isDemoMode } from "@/lib/demo/mode";

const TIMEOUT_MS = 4_000;

/** IANA time zone of a coordinate, or null when the lookup fails. */
export async function lookupTimezone(
  lat: number,
  lng: number,
): Promise<string | null> {
  if (isDemoMode()) return demoTimezone(lng);
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    timezone: "auto",
    forecast_days: "1",
  });
  try {
    const response = await fetch(
      `https://api.open-meteo.com/v1/forecast?${params}`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (!response.ok) return null;
    return z.object({ timezone: z.string().min(1) }).parse(await response.json())
      .timezone;
  } catch {
    return null;
  }
}

/** Without network: the fixed offset for the longitude. Signs are inverted. */
function demoTimezone(lng: number): string {
  if (lng > -10 && lng < -6) return "Europe/Lisbon";
  const offset = Math.round(lng / 15);
  return `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}
