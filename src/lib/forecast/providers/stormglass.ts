// Stormglass provider.
//
// Endpoint: https://api.stormglass.io/v2/weather/point
//
// Stormglass aggregiert mehrere Wettermodelle (ECMWF, NOAA, UK MetOffice,
// Météo-France) — wir greifen primaer die `sg`-Spur ab, das ist Stormglass'
// eigener Konsens-Wert ueber die verfuegbaren Quellen pro Slot. Ueber die
// Provider-Praezedenz in `sync/actions.ts::SOURCE_RANK` ueberschreibt das die
// Open-Meteo-Werte fuer Swell und Wind, weil Multi-Modell-Konsens tendenziell
// stabiler ist als ein einzelnes deterministisches Modell.
//
// WICHTIG — Period-Semantik:
//   - `wavePeriod`  (Stormglass) = MEAN Wave Period Tm (Total Sea inkl. Wind-
//     Wave). Atlantik-typisch 6-9 s.
//   - `swellPeriod` (Stormglass) = PEAK Period des primaeren Swells. Atlantik-
//     typisch 10-15 s.
// Open-Meteo `wave_period` shows PEAK values too. Wir
// fragen daher die `swell*`-Familie an, damit alle Provider semantisch
// vergleichbar sind. Fallback auf `wave*` ist drin, falls Stormglass an einem
// Slot nur die Total-Sea-Werte hat.
//
// Free tier: 50 requests/Tag, kommerziell ab $19/Monat. Wenn
// `STORMGLASS_API_KEY` nicht gesetzt ist, wirft `fetchStormglass` einen
// Fehler — der Sync-Orchestrator faengt das ueber `Promise.allSettled` ab
// und macht ohne Stormglass weiter.

import { z } from "zod";

import { computeSwellEnergyKjm2 } from "../energy";
import type {
  ForecastFetchArgs,
  ForecastPoint,
  ForecastProvider,
} from "../types";

const STORMGLASS_BASE_URL = "https://api.stormglass.io/v2/weather/point";
const PROVIDER_ID = "stormglass";

// m/s -> kts. Stormglass liefert Wind in m/s (offizieller Default ueber
// `windSpeed`), wir rechnen auf kts um, damit die DB-Spalte konsistent
// bleibt mit Open-Meteo (das bekommt wind_speed_unit=kn mitgegeben).
const MS_TO_KTS = 1.94384;

// Primaer fragen wir Peak-Swell-Werte (swell*), plus Wave-Total-Sea als
// Fallback und Secondary-Swell als Last-Resort fuer den Period-Wert.
const STORMGLASS_PARAMS = [
  "swellHeight",
  "swellPeriod",
  "swellDirection",
  "secondarySwellPeriod",
  "waveHeight",
  "wavePeriod",
  "waveDirection",
  "windSpeed",
  "windDirection",
] as const;

// ─── Response schema ────────────────────────────────────────────────────────
//
// Pro Parameter liefert Stormglass ein Objekt mit Werten pro Modell-Quelle
// (sg, noaa, ecmwf, meteo, ...). Wir lesen primaer `sg` — der aggregierte
// Konsens-Wert. Fallback: erster verfuegbarer numerischer Wert im Objekt.

const valueBag = z.record(z.string(), z.number()).optional();

const stormglassResponseSchema = z.object({
  hours: z.array(
    z.object({
      time: z.string(),
      swellHeight: valueBag,
      swellPeriod: valueBag,
      swellDirection: valueBag,
      secondarySwellPeriod: valueBag,
      waveHeight: valueBag,
      wavePeriod: valueBag,
      waveDirection: valueBag,
      windSpeed: valueBag,
      windDirection: valueBag,
    }),
  ),
  errors: z.unknown().optional(),
});

type StormglassValueBag = z.infer<typeof valueBag>;

// ─── Public API ─────────────────────────────────────────────────────────────

export const stormglassProvider: ForecastProvider = {
  id: PROVIDER_ID,
  fetch: fetchStormglass,
};

export async function fetchStormglass(
  args: ForecastFetchArgs,
): Promise<ForecastPoint[]> {
  const apiKey = process.env.STORMGLASS_API_KEY;
  if (!apiKey || apiKey.trim() === "") {
    throw new Error(
      "STORMGLASS_API_KEY is not configured. Set it in .env.local before calling the stormglass provider.",
    );
  }

  const params = new URLSearchParams({
    lat: String(args.lat),
    lng: String(args.lng),
    params: STORMGLASS_PARAMS.join(","),
    start: String(Math.floor(args.fromUtc.getTime() / 1000)),
    end: String(Math.floor(args.toUtc.getTime() / 1000)),
  });

  const signal = AbortSignal.timeout(15_000);
  const response = await fetch(`${STORMGLASS_BASE_URL}?${params.toString()}`, {
    headers: {
      Authorization: apiKey,
      accept: "application/json",
    },
    signal,
  });

  if (!response.ok) {
    const bodySnippet = (await safeReadText(response)).slice(0, 300);
    throw new Error(
      `Stormglass request failed: ${response.status} ${response.statusText} — body: ${bodySnippet}`,
    );
  }

  const parsed = stormglassResponseSchema.parse(await response.json());

  return parsed.hours
    .map<ForecastPoint>((h) => {
      const validAt = new Date(h.time);
      const point: ForecastPoint = { validAt };

      // Swell-Hoehe: Peak-Swell zuerst, sonst Total-Sea als Fallback.
      const primarySwellHeight = pickPreferredValue(h.swellHeight);
      const waveHeight = pickPreferredValue(h.waveHeight);
      const effectiveHeight = primarySwellHeight ?? waveHeight;
      if (effectiveHeight !== undefined) point.swellHeightM = effectiveHeight;

      // Swell-Period: PEAK des primaeren Swells, sonst Secondary-Swell-Peak,
      // sonst MEAN Wave-Period (Total Sea — Surfer-untypisch, aber besser
      // als undefined wenn das die einzige verfuegbare Quelle ist).
      const primarySwellPeriod = pickPreferredValue(h.swellPeriod);
      const secondarySwellPeriod = pickPreferredValue(h.secondarySwellPeriod);
      const wavePeriod = pickPreferredValue(h.wavePeriod);
      const effectivePeriod =
        primarySwellPeriod ?? secondarySwellPeriod ?? wavePeriod;
      if (effectivePeriod !== undefined) point.swellPeriodS = effectivePeriod;

      // Swell-Direction: Peak-Swell zuerst, sonst Total-Sea-Richtung.
      const primarySwellDirection = pickPreferredValue(h.swellDirection);
      const waveDirection = pickPreferredValue(h.waveDirection);
      const effectiveDirection = primarySwellDirection ?? waveDirection;
      if (effectiveDirection !== undefined) {
        point.swellDirectionDeg = effectiveDirection;
      }

      const windSpeedMs = pickPreferredValue(h.windSpeed);
      if (windSpeedMs !== undefined) {
        point.windSpeedKts = windSpeedMs * MS_TO_KTS;
      }

      const windDirection = pickPreferredValue(h.windDirection);
      if (windDirection !== undefined) point.windDirectionDeg = windDirection;

      const energy = computeSwellEnergyKjm2(
        point.swellHeightM,
        point.swellPeriodS,
      );
      if (energy !== undefined) point.swellEnergyKjm2 = energy;

      return point;
    })
    .filter((p) => !Number.isNaN(p.validAt.getTime()))
    .sort((a, b) => a.validAt.getTime() - b.validAt.getTime());
}

// ─── Internals ──────────────────────────────────────────────────────────────

function pickPreferredValue(bag: StormglassValueBag): number | undefined {
  if (!bag) return undefined;
  // `sg` ist Stormglass' aggregierter Konsens-Wert ueber alle aktiven
  // Modelle — bevorzugte Quelle.
  const sg = bag.sg;
  if (typeof sg === "number" && Number.isFinite(sg)) return sg;
  // Fallback: erste verfuegbare numerische Quelle in stabiler Reihenfolge.
  for (const key of Object.keys(bag).sort()) {
    const v = bag[key];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return undefined;
}

async function safeReadText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "<unreadable body>";
  }
}
