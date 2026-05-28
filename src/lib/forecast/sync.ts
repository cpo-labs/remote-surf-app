// High-level forecast sync orchestrator.
//
// Calls the active forecast providers in parallel, persists what each one
// returns, and surfaces a summary. Provider failures are isolated — one
// provider failing does not block the others from writing.
//
// Active providers (all genuine APIs, no scraping):
//   - open-meteo-marine: keyless, free, baseline forecast for every spot
//   - stormglass: keyed API, multi-model aggregator (optional)
//   - worldtides: keyed API, tide heights + extremes (optional)

import { openMeteoMarineProvider } from "./providers/open-meteo-marine";
import { persistSnapshots } from "./persist";

import type { ForecastFetchArgs, ForecastPoint } from "./types";

export interface SyncArgs {
  spotId: string;
  lat: number;
  lng: number;
  daysAhead?: number; // default 14
  /**
   * IANA timezone of the spot (e.g. "Europe/Lisbon"). Forwarded to providers
   * that deliver data in spot-local time. Optional — providers that don't
   * need it ignore it.
   */
  timezone?: string | null;
}

export interface SyncResult {
  snapshotCount: number;
  sources: string[];
  errors: string[];
}

interface ProviderRun {
  id: string;
  run: (args: ForecastFetchArgs) => Promise<ForecastPoint[]>;
}

const PROVIDERS: ProviderRun[] = [
  // Open-Meteo Marine: keyless, free, no ToS gray area. Needs only lat/lng,
  // so it provides the baseline forecast for every spot.
  {
    id: openMeteoMarineProvider.id,
    run: openMeteoMarineProvider.fetch,
  },
];

export async function syncForecastForSpot(args: SyncArgs): Promise<SyncResult> {
  const daysAhead = args.daysAhead ?? 14;
  if (daysAhead <= 0) {
    throw new Error(`daysAhead must be > 0 (got ${daysAhead})`);
  }

  const fromUtc = startOfUtcDay(new Date());
  const toUtc = new Date(fromUtc.getTime() + daysAhead * 24 * 60 * 60 * 1000);

  const fetchArgs: ForecastFetchArgs = {
    lat: args.lat,
    lng: args.lng,
    fromUtc,
    toUtc,
    timezone: args.timezone ?? null,
  };

  const settled = await Promise.allSettled(
    PROVIDERS.map((p) => runProvider(p, args.spotId, fetchArgs)),
  );

  const result: SyncResult = {
    snapshotCount: 0,
    sources: [],
    errors: [],
  };

  for (let i = 0; i < settled.length; i++) {
    const provider = PROVIDERS[i]!;
    const outcome = settled[i]!;
    if (outcome.status === "fulfilled") {
      result.snapshotCount += outcome.value.count;
      if (outcome.value.count > 0) {
        result.sources.push(provider.id);
      }
    } else {
      result.errors.push(`${provider.id}: ${stringifyError(outcome.reason)}`);
    }
  }

  return result;
}

// ─── Internals ──────────────────────────────────────────────────────────────

interface ProviderRunResult {
  count: number;
}

async function runProvider(
  provider: ProviderRun,
  spotId: string,
  fetchArgs: ForecastFetchArgs,
): Promise<ProviderRunResult> {
  const points = await provider.run(fetchArgs);
  if (points.length === 0) {
    return { count: 0 };
  }
  await persistSnapshots({
    spotId,
    source: provider.id,
    points,
  });
  return { count: points.length };
}

function startOfUtcDay(date: Date): Date {
  const utc = new Date(date);
  utc.setUTCHours(0, 0, 0, 0);
  return utc;
}

function stringifyError(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  if (typeof reason === "string") return reason;
  try {
    return JSON.stringify(reason);
  } catch {
    return String(reason);
  }
}
