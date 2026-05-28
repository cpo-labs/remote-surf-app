/**
 * Real surf locations worldwide, each with:
 *   - lat/lng (real coordinates)
 *   - coastFacingDeg (the direction the coast faces, away from land)
 *
 * Hand-researched values; coast-facing bearings based on beach orientation
 * read from satellite imagery. The list covers West Europe + Pacific +
 * Indian Ocean + South Atlantic so tests exercise a variety of swell
 * directions, tide scales, and wind sectors.
 */

export interface SpotFixture {
  slug: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  coastFacingDeg: number;
}

export const SPOTS: readonly SpotFixture[] = [
  {
    slug: "ericeira-praia-do-sul",
    name: "Praia do Sul",
    region: "Ericeira, PT",
    lat: 38.9528,
    lng: -9.4193,
    coastFacingDeg: 270,
  },
  {
    slug: "ericeira-ribeira-dilhas",
    name: "Ribeira d'Ilhas",
    region: "Ericeira, PT",
    lat: 38.9722,
    lng: -9.4225,
    coastFacingDeg: 270,
  },
  {
    slug: "hossegor-la-graviere",
    name: "La Graviere",
    region: "Hossegor, FR",
    lat: 43.6692,
    lng: -1.4406,
    coastFacingDeg: 270,
  },
  {
    slug: "sennen-cove",
    name: "Sennen Cove",
    region: "Cornwall, UK",
    lat: 50.0759,
    lng: -5.7028,
    coastFacingDeg: 280,
  },
  {
    slug: "sylt-westerland",
    name: "Westerland",
    region: "Sylt, DE",
    lat: 54.9069,
    lng: 8.3036,
    coastFacingDeg: 280,
  },
  {
    slug: "tofino-cox-bay",
    name: "Cox Bay",
    region: "Tofino, CA",
    lat: 49.1314,
    lng: -125.9011,
    coastFacingDeg: 235,
  },
  {
    slug: "pichilemu-punta-de-lobos",
    name: "Punta de Lobos",
    region: "Pichilemu, CL",
    lat: -34.4253,
    lng: -72.0461,
    coastFacingDeg: 250,
  },
  {
    slug: "uluwatu",
    name: "Uluwatu",
    region: "Bali, ID",
    lat: -8.8295,
    lng: 115.0875,
    coastFacingDeg: 225,
  },
  {
    slug: "jeffreys-bay-supertubes",
    name: "Supertubes",
    region: "Jeffreys Bay, ZA",
    lat: -34.0508,
    lng: 24.9264,
    coastFacingDeg: 135,
  },
  {
    slug: "mundaka",
    name: "Mundaka",
    region: "Mundaka, ES",
    lat: 43.4083,
    lng: -2.6953,
    coastFacingDeg: 0,
  },
];

export function spotBySlug(slug: string): SpotFixture {
  const found = SPOTS.find((s) => s.slug === slug);
  if (!found) throw new Error(`Unknown spot fixture slug: ${slug}`);
  return found;
}
