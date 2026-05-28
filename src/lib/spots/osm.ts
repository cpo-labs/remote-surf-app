// Lookup known surf spots from OpenStreetMap via the Overpass API.
// Free, no API key, lightly rate-limited (~10k queries/day soft limit).

const PRIMARY_ENDPOINT = "https://overpass-api.de/api/interpreter";
const MIRROR_ENDPOINT = "https://overpass.kumi.systems/api/interpreter";

// Status codes for which a retry has a reasonable chance to succeed:
//   - 429 Too Many Requests (transient throttling)
//   - 502 Bad Gateway / 503 Service Unavailable / 504 Gateway Timeout
//     (Overpass front-ends are notorious for these under load)
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 502, 503, 504]);

// Exponential backoff between attempts within a single endpoint.
// 4 attempts total per endpoint: initial + 3 retries.
const BACKOFF_MS: ReadonlyArray<number> = [1000, 3000, 8000];

export type OsmSurfSpot = {
  osmId: string;
  name: string;
  lat: number;
  lng: number;
  tags: Record<string, string>;
};

export async function searchOsmSurfSpotsNear(args: {
  lat: number;
  lng: number;
  radiusKm: number;
  signal?: AbortSignal;
}): Promise<OsmSurfSpot[]> {
  const radiusM = Math.min(Math.max(args.radiusKm, 1), 200) * 1000;
  // OR-match across the common tag conventions for surf POIs.
  const query = `
[out:json][timeout:25];
(
  node["sport"="surfing"](around:${radiusM},${args.lat},${args.lng});
  node["leisure"="beach_resort"]["surfing"="yes"](around:${radiusM},${args.lat},${args.lng});
  way["sport"="surfing"](around:${radiusM},${args.lat},${args.lng});
);
out center;
`.trim();

  // Default 15s timeout when caller didn't pass a signal, so a hung Overpass
  // doesn't block the server-action thread indefinitely.
  const signal = args.signal ?? AbortSignal.timeout(15_000);

  const response = await fetchOverpassWithRetry(query, signal);

  const json = (await response.json()) as {
    elements?: Array<{
      type: "node" | "way";
      id: number;
      lat?: number;
      lon?: number;
      center?: { lat: number; lon: number };
      tags?: Record<string, string>;
    }>;
  };

  const elements = json.elements ?? [];
  const spots: OsmSurfSpot[] = [];

  for (const el of elements) {
    const tags = el.tags ?? {};
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat === undefined || lon === undefined) continue;

    const name =
      tags.name ??
      tags["name:en"] ??
      tags["surf:spot_name"] ??
      `Surf spot ${el.id}`;

    spots.push({
      osmId: `${el.type}/${el.id}`,
      name,
      lat,
      lng: lon,
      tags,
    });
  }

  // Dedup by osmId (Overpass can return duplicates across ways/nodes).
  const byId = new Map<string, OsmSurfSpot>();
  for (const spot of spots) {
    if (!byId.has(spot.osmId)) byId.set(spot.osmId, spot);
  }

  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Fetches the Overpass POST endpoint with:
 *   1. Per-endpoint exponential backoff for transient errors (429, 5xx).
 *   2. Mirror fallback (overpass.kumi.systems) when the primary endpoint
 *      exhausts retries on a 5xx — the mirror runs the same Overpass QL.
 *
 * Throws only after both endpoints have been tried.
 */
async function fetchOverpassWithRetry(
  query: string,
  signal: AbortSignal,
): Promise<Response> {
  // Accept + User-Agent are both load-bearing for Overpass:
  //   - without Accept, Overpass replies 406 Not Acceptable for unknown
  //     content negotiation
  //   - without a real User-Agent, mirrors aggressively rate-limit/refuse
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
    "User-Agent": "remote-surf/0.1 (https://github.com/cpo-labs/remote-surf-app)",
  };
  const body = "data=" + encodeURIComponent(query);

  const endpoints: ReadonlyArray<string> = [PRIMARY_ENDPOINT, MIRROR_ENDPOINT];
  let lastError: Error | null = null;

  for (const endpoint of endpoints) {
    const totalAttempts = BACKOFF_MS.length + 1;
    let shouldTryMirror = false;

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers,
          body,
          signal,
        });

        if (response.ok) return response;

        const retryable = RETRYABLE_STATUSES.has(response.status);

        // Out of retries — decide whether to fall through to the mirror or
        // throw immediately. 5xx errors are likely endpoint-specific, so
        // worth retrying on the mirror. 4xx (other than 429) usually means
        // a request issue, not worth mirroring.
        if (!retryable || attempt === totalAttempts - 1) {
          const errBody = await response.text();
          const err = new Error(
            `Overpass query failed: ${response.status} ${errBody.slice(0, 200)}`,
          );
          if (response.status >= 500 && endpoint !== MIRROR_ENDPOINT) {
            // Primary returned a server error — try the mirror next.
            lastError = err;
            shouldTryMirror = true;
            break;
          }
          throw err;
        }

        // Retryable + retries remaining: back off and try again.
        await delay(BACKOFF_MS[attempt], signal);
      } catch (err: unknown) {
        // AbortError from the caller's signal must propagate immediately.
        if (signal.aborted) {
          throw err instanceof Error ? err : new Error(String(err));
        }
        lastError = err instanceof Error ? err : new Error(String(err));
        // Network-level failure (DNS, TCP reset, etc.) — also retry, then
        // fall through to the mirror once exhausted.
        if (attempt === totalAttempts - 1) {
          if (endpoint !== MIRROR_ENDPOINT) shouldTryMirror = true;
          break;
        }
        await delay(BACKOFF_MS[attempt], signal);
      }
    }

    if (!shouldTryMirror) {
      // Either we already returned, or we threw above — defensive break.
      break;
    }
  }

  throw lastError ?? new Error("Overpass: all endpoints failed");
}

/**
 * Sleep that respects the AbortSignal so retries don't outlive the request.
 */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error("Aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
