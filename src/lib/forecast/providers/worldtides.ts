// WorldTides provider.
//
// Endpoint: https://www.worldtides.info/api/v3
// Wir fragen `heights` (kontinuierliche Pegel) UND `extremes` (Hoch-/Tiefpunkte)
// ab. heights[] wird als ForecastPoint[] mit tideHeightM materialisiert; aus
// extremes[] berechnen wir per Slot den tideState (low/mid/high).
//
// State-Heuristik (MVP):
//   - Innerhalb von ±60min um ein "High"-Extrem  → "high"
//   - Innerhalb von ±60min um ein "Low"-Extrem   → "low"
//   - Sonst                                       → "mid"
//
// Bewusst simpel: der Score-Engine kann das spaeter pro User verfeinern.

import { z } from "zod";

import type {
  ForecastFetchArgs,
  ForecastPoint,
  ForecastProvider,
  TideState,
} from "../types";

const BASE_URL = "https://www.worldtides.info/api/v3";
const PROVIDER_ID = "worldtides";

const STATE_WINDOW_MS = 60 * 60 * 1000; // ±60 min um ein Extrem

// ─── Response schema ────────────────────────────────────────────────────────

const heightEntrySchema = z.object({
  dt: z.number(), // unix seconds, UTC
  date: z.string().optional(),
  height: z.number(),
});

const extremeEntrySchema = z.object({
  dt: z.number(),
  date: z.string().optional(),
  height: z.number(),
  type: z.enum(["High", "Low"]),
});

const worldtidesResponseSchema = z.object({
  status: z.number().optional(),
  error: z.string().optional(),
  heights: z.array(heightEntrySchema).optional(),
  extremes: z.array(extremeEntrySchema).optional(),
});

type Extreme = z.infer<typeof extremeEntrySchema>;

// ─── Public API ─────────────────────────────────────────────────────────────

export const worldtidesProvider: ForecastProvider = {
  id: PROVIDER_ID,
  fetch: fetchWorldtides,
};

export async function fetchWorldtides(
  args: ForecastFetchArgs,
): Promise<ForecastPoint[]> {
  const apiKey = process.env.WORLDTIDES_API_KEY;
  if (!apiKey || apiKey.trim() === "") {
    throw new Error(
      "WORLDTIDES_API_KEY is not configured. Set it in .env.local before calling the worldtides provider.",
    );
  }

  const startSec = Math.floor(args.fromUtc.getTime() / 1000);
  const endSec = Math.floor(args.toUtc.getTime() / 1000);
  const lengthSec = Math.max(0, endSec - startSec);

  const url = buildUrl(args.lat, args.lng, startSec, lengthSec, apiKey);

  const response = await fetch(url, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    const body = (await safeReadText(response)).slice(0, 300);
    throw new Error(
      `WorldTides request failed: ${response.status} ${response.statusText} — ${redactKey(url, apiKey)} — body: ${body}`,
    );
  }

  const json = (await response.json()) as unknown;
  const parsed = worldtidesResponseSchema.parse(json);

  if (parsed.error) {
    throw new Error(`WorldTides API error: ${parsed.error}`);
  }

  const heights = parsed.heights ?? [];
  const extremes = parsed.extremes ?? [];

  return heights
    .map<ForecastPoint>((h) => ({
      validAt: new Date(h.dt * 1000),
      tideHeightM: h.height,
      tideState: classifyState(h.dt, extremes),
    }))
    .sort((a, b) => a.validAt.getTime() - b.validAt.getTime());
}

// ─── Internals ──────────────────────────────────────────────────────────────

function buildUrl(
  lat: number,
  lng: number,
  startSec: number,
  lengthSec: number,
  key: string,
): string {
  // WorldTides erwartet `heights` und `extremes` als Flag-Params (kein Value).
  // URLSearchParams kann das nicht sauber abbilden → manuelle Konstruktion.
  const flags = "heights&extremes";
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    start: String(startSec),
    length: String(lengthSec),
    key,
  });
  return `${BASE_URL}?${flags}&${params.toString()}`;
}

function classifyState(
  timestampSec: number,
  extremes: Extreme[],
): TideState | undefined {
  if (extremes.length === 0) return undefined;

  let nearest: Extreme | undefined;
  let nearestDelta = Number.POSITIVE_INFINITY;

  for (const extreme of extremes) {
    const delta = Math.abs(extreme.dt - timestampSec) * 1000;
    if (delta < nearestDelta) {
      nearestDelta = delta;
      nearest = extreme;
    }
  }

  if (!nearest) return "mid";
  if (nearestDelta > STATE_WINDOW_MS) return "mid";
  return nearest.type === "High" ? "high" : "low";
}

async function safeReadText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "<unreadable body>";
  }
}

function redactKey(url: string, key: string): string {
  return url.replace(key, "***");
}
