// Open-Meteo provider.
//
// Wir kombinieren ZWEI Endpoints:
//   1. marine-api.open-meteo.com/v1/marine      → Welle/Swell/Sea level
//   2. api.open-meteo.com/v1/forecast           → Wind (10m)
//
// Beide liefern stuendliche Werte mit identischer time-Achse (UTC, ISO 8601),
// solange wir denselben Datumsbereich + timezone=UTC mitgeben. Wir parsen
// beide Antworten und mergen sie ueber den Timestamp.

import { z } from "zod";

import { computeSwellEnergyKjm2 } from "../energy";
import type {
  ForecastFetchArgs,
  ForecastPoint,
  ForecastProvider,
} from "../types";

const MARINE_BASE_URL = "https://marine-api.open-meteo.com/v1/marine";
const WIND_BASE_URL = "https://api.open-meteo.com/v1/forecast";

const PROVIDER_ID = "open-meteo-marine";

// ─── Response schemas ───────────────────────────────────────────────────────
//
// Open-Meteo liefert parallele Arrays (time[] + ein Array pro Variable).
// Wir validieren defensiv: jedes Wert-Array darf fehlen oder nur teilweise
// besetzt sein.

const numberOrNullArray = z.array(z.number().nullable());

const marineResponseSchema = z.object({
  hourly: z
    .object({
      time: z.array(z.string()),
      wave_height: numberOrNullArray.optional(),
      wave_period: numberOrNullArray.optional(),
      wave_direction: numberOrNullArray.optional(),
      wind_wave_height: numberOrNullArray.optional(),
      // sea_level_height_msl is height relative to "Mean Sea Level" and can
      // be negative at sites where mean tide sits below MSL. We parse it for
      // schema-completeness but DO NOT map it onto `tideHeightM` — see
      // mergeMarineAndWind() for the rationale.
      sea_level_height_msl: numberOrNullArray.optional(),
    })
    .optional(),
});

const windResponseSchema = z.object({
  hourly: z
    .object({
      time: z.array(z.string()),
      wind_speed_10m: numberOrNullArray.optional(),
      wind_direction_10m: numberOrNullArray.optional(),
    })
    .optional(),
});

type MarineResponse = z.infer<typeof marineResponseSchema>;
type WindResponse = z.infer<typeof windResponseSchema>;

// ─── Public API ─────────────────────────────────────────────────────────────

export const openMeteoMarineProvider: ForecastProvider = {
  id: PROVIDER_ID,
  fetch: fetchOpenMeteoMarine,
};

export async function fetchOpenMeteoMarine(
  args: ForecastFetchArgs,
): Promise<ForecastPoint[]> {
  const startDate = toIsoDate(args.fromUtc);
  const endDate = toIsoDate(args.toUtc);

  const marineUrl = buildMarineUrl(args.lat, args.lng, startDate, endDate);
  const windUrl = buildWindUrl(args.lat, args.lng, startDate, endDate);

  const [marineRaw, windRaw] = await Promise.all([
    fetchJson(marineUrl),
    fetchJson(windUrl),
  ]);

  const marine = marineResponseSchema.parse(marineRaw);
  const wind = windResponseSchema.parse(windRaw);

  // Land-Pixel-Detection: das Marine-Grid trifft an kuestennahen Spots
  // regelmaessig Land-Pixel, dann liefert wave_height ein Array voller
  // nulls — der Spot bekommt keinen Swell-Forecast. Wir loggen das einmal
  // pro Fetch als warning, damit der Operator/Sync das Problem im Server-
  // Log sieht (parallel zur DiagnosticSample-UI im Dashboard).
  const validWaveHeights =
    marine.hourly?.wave_height?.filter((v) => v !== null).length ?? 0;
  if (validWaveHeights === 0) {
    console.warn(
      `[open-meteo-marine] no swell data returned for lat=${args.lat}, lng=${args.lng} — likely coastal pixel without coverage`,
    );
  }

  return mergeMarineAndWind(marine, wind, args.fromUtc, args.toUtc);
}

// ─── Internals ──────────────────────────────────────────────────────────────

function buildMarineUrl(
  lat: number,
  lng: number,
  startDate: string,
  endDate: string,
): string {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    hourly:
      "wave_height,wave_period,wave_direction,wind_wave_height,sea_level_height_msl",
    start_date: startDate,
    end_date: endDate,
    timezone: "UTC",
  });
  return `${MARINE_BASE_URL}?${params.toString()}`;
}

function buildWindUrl(
  lat: number,
  lng: number,
  startDate: string,
  endDate: string,
): string {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    hourly: "wind_speed_10m,wind_direction_10m",
    wind_speed_unit: "kn",
    start_date: startDate,
    end_date: endDate,
    timezone: "UTC",
  });
  return `${WIND_BASE_URL}?${params.toString()}`;
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    const bodySnippet = (await safeReadText(response)).slice(0, 300);
    throw new Error(
      `Open-Meteo request failed: ${response.status} ${response.statusText} — ${url} — body: ${bodySnippet}`,
    );
  }
  return (await response.json()) as unknown;
}

async function safeReadText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "<unreadable body>";
  }
}

function mergeMarineAndWind(
  marine: MarineResponse,
  wind: WindResponse,
  fromUtc: Date,
  toUtc: Date,
): ForecastPoint[] {
  const byTime = new Map<string, ForecastPoint>();

  const marineHourly = marine.hourly;
  if (marineHourly) {
    for (let i = 0; i < marineHourly.time.length; i++) {
      const iso = marineHourly.time[i];
      const validAt = parseUtcIsoHour(iso);
      if (!inWindow(validAt, fromUtc, toUtc)) continue;

      const point: ForecastPoint = byTime.get(iso) ?? { validAt };
      assignIfNumber(point, "swellHeightM", marineHourly.wave_height?.[i]);
      assignIfNumber(point, "swellPeriodS", marineHourly.wave_period?.[i]);
      assignIfNumber(
        point,
        "swellDirectionDeg",
        marineHourly.wave_direction?.[i],
      );
      assignIfNumber(
        point,
        "windWaveHeightM",
        marineHourly.wind_wave_height?.[i],
      );
      // Bewusst kein Mapping von sea_level_height_msl -> tideHeightM:
      // - Open-Meteo gibt die Hoehe relativ zu "Mean Sea Level" zurueck (oft
      //   negativ, z.B. -0.7 m), waehrend WorldTides absolute Hoehen ueber
      //   Chart Datum (LAT) liefert — beide Werte sind NICHT austauschbar.
      // - Im User-Report tauchte ein Tide-Wert von "-0.7 m" in der Block-
      //   Description auf, der dem WorldTides-Wert (+1.4 m, rising) klar
      //   widersprach. Wenn WorldTides nicht konfiguriert ist, bleibt
      //   `tideHeightM` undefined → der Match-Check `checkTideHeight` macht
      //   nix, statt mit einem irrefuehrenden Wert zu rechnen.
      byTime.set(iso, point);
    }
  }

  const windHourly = wind.hourly;
  if (windHourly) {
    for (let i = 0; i < windHourly.time.length; i++) {
      const iso = windHourly.time[i];
      const validAt = parseUtcIsoHour(iso);
      if (!inWindow(validAt, fromUtc, toUtc)) continue;

      const point: ForecastPoint = byTime.get(iso) ?? { validAt };
      assignIfNumber(point, "windSpeedKts", windHourly.wind_speed_10m?.[i]);
      assignIfNumber(
        point,
        "windDirectionDeg",
        windHourly.wind_direction_10m?.[i],
      );
      byTime.set(iso, point);
    }
  }

  // Derived field: swell-energy aus Hoehe + Periode. Erst NACH dem Merge
  // beider Endpoints, weil beide Inputs vom marine-Endpoint kommen, aber
  // wir denselben Code-Pfad fuer alle Points wollen.
  for (const point of byTime.values()) {
    const energy = computeSwellEnergyKjm2(point.swellHeightM, point.swellPeriodS);
    if (energy !== undefined) {
      point.swellEnergyKjm2 = energy;
    }
  }

  return Array.from(byTime.values()).sort(
    (a, b) => a.validAt.getTime() - b.validAt.getTime(),
  );
}

function assignIfNumber<K extends keyof ForecastPoint>(
  point: ForecastPoint,
  key: K,
  value: number | null | undefined,
): void {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Cast is safe: alle numerischen Felder in ForecastPoint sind number | undefined.
    (point as unknown as Record<string, unknown>)[key as string] = value;
  }
}

// Open-Meteo gibt Strings wie "2026-05-17T00:00" (kein Z, kein Offset) zurueck,
// obwohl wir timezone=UTC anfragen. Wir interpretieren das explizit als UTC.
function parseUtcIsoHour(iso: string): Date {
  // Falls die API jemals einen Offset/Z mitgibt, vertraue dem Native-Parser.
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(iso)) {
    return new Date(iso);
  }
  // "YYYY-MM-DDTHH:MM" → als UTC interpretieren.
  return new Date(`${iso}:00Z`);
}

function toIsoDate(date: Date): string {
  // YYYY-MM-DD in UTC. Open-Meteo akzeptiert start_date/end_date als UTC-Datum.
  return date.toISOString().slice(0, 10);
}

function inWindow(validAt: Date, fromUtc: Date, toUtc: Date): boolean {
  const t = validAt.getTime();
  return t >= fromUtc.getTime() && t <= toUtc.getTime();
}
