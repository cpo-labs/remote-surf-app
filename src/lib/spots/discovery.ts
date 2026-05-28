// Auto-Discovery der Area-Zuordnung für einen neu angelegten Spot.
//
// Bei jedem neuen Spot:
//   1. Existing-Area-Check (Area des Users im Umkreis ~15 km)
//   2. Reverse-Geocode via Nominatim → Town-Name (z.B. "Ericeira") für den
//      Area-Namen.
//
// Fail-soft: scheitert ein Step, blockiert das nicht das Anlegen des Spots —
// der Caller bekommt `needs-manual-input` zurück und der Client fragt den
// User nach dem Area-Namen.

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { spot, type Spot } from "@/lib/db/schema";
import { haversineKm } from "@/lib/geo";
import { listAreaSpotsForUser, createSpot } from "./repository";

// ─── Constants ──────────────────────────────────────────────────────────────

/**
 * Maximale Distanz (km) zwischen einem neuen Spot und einer existierenden
 * Area, damit der neue Spot automatisch in die Area gehängt wird.
 * 15 km deckt typische Surfregionen (Ericeira ~5-10 km lang) gut ab und
 * trennt benachbarte Regionen wie Hossegor (45 km von Mimizan).
 */
const AREA_RADIUS_KM = 15;

const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const NOMINATIM_USER_AGENT = "remote-surf/0.1 (local self-hosted instance)";

const FETCH_TIMEOUT_MS = 8_000;

// ─── Public API ─────────────────────────────────────────────────────────────

export type DiscoveryStatus =
  | "matched-existing-area"
  | "created-new-area"
  | "needs-manual-input";

export interface DiscoveryResult {
  status: DiscoveryStatus;
  /** Nur gesetzt bei `matched-existing-area` und `created-new-area`. */
  areaSpotId?: string;
  /**
   * Vorgeschlagener Region-Name aus Reverse-Geocoding (z.B. "Ericeira").
   * Bei `matched-existing-area` der Name der gefundenen Area. Bei
   * `needs-manual-input` kann er auch leer sein wenn Nominatim nichts liefert
   * — der User tippt ihn dann selbst.
   */
  suggestedRegionName: string;
}

export interface DiscoverAreaForSpotArgs {
  userId: string;
  spotLat: number;
  spotLng: number;
  spotName: string;
}

export async function discoverAreaForSpot(
  args: DiscoverAreaForSpotArgs,
): Promise<DiscoveryResult> {
  // 1. Existing-Area-Check — wenn der User schon eine Area im Umkreis hat,
  //    hängen wir den neuen Spot direkt rein.
  const existingAreas = await listAreaSpotsForUser(args.userId);
  for (const area of existingAreas) {
    const distKm = haversineKm(args.spotLat, args.spotLng, area.lat, area.lng);
    if (distKm < AREA_RADIUS_KM) {
      return {
        status: "matched-existing-area",
        areaSpotId: area.id,
        suggestedRegionName: area.name,
      };
    }
  }

  // 2. Reverse-Geocode → Region-Name (für den Area-Namen-Vorschlag).
  const regionName = (await reverseGeocode(args.spotLat, args.spotLng)) ?? "";

  return {
    status: "needs-manual-input",
    suggestedRegionName: regionName,
  };
}

/**
 * Legt eine neue Area an + verknüpft den übergebenen Spot mit ihr. Wird vom
 * Wizard aufgerufen wenn der User einen Area-Namen bestätigt hat.
 */
export interface CreateAreaAndLinkSpotArgs {
  userId: string;
  regionName: string;
  spotId: string;
  /** Optionaler Override für die Area-Center-Koordinate. Default = Spot-Position. */
  areaLat?: number;
  areaLng?: number;
}

export interface CreateAreaAndLinkSpotResult {
  areaSpotId: string;
}

export async function createAreaAndLinkSpot(
  args: CreateAreaAndLinkSpotArgs,
): Promise<CreateAreaAndLinkSpotResult> {
  const [target] = await db
    .select()
    .from(spot)
    .where(eq(spot.id, args.spotId))
    .limit(1);
  if (!target) {
    throw new Error("Spot existiert nicht");
  }
  if (target.userId !== args.userId) {
    throw new Error("Spot gehört einem anderen User");
  }
  if (target.isArea) {
    throw new Error("Ein Area-Spot kann nicht selbst in einer Area liegen");
  }

  const areaLat = args.areaLat ?? target.lat;
  const areaLng = args.areaLng ?? target.lng;
  const name = args.regionName.trim() === "" ? "Area" : args.regionName.trim();

  const newArea = await createSpot({
    userId: args.userId,
    name,
    lat: areaLat,
    lng: areaLng,
    isArea: true,
  });

  await db
    .update(spot)
    .set({ areaSpotId: newArea.id })
    .where(eq(spot.id, args.spotId));

  return { areaSpotId: newArea.id };
}

/**
 * Hängt einen existierenden Spot in eine existierende Area. Wird vom
 * `discoverAreaForSpot`-Caller genutzt, wenn `matched-existing-area`
 * zurückkommt.
 */
export async function linkSpotToArea(args: {
  userId: string;
  spotId: string;
  areaSpotId: string;
}): Promise<void> {
  const [target] = await db
    .select()
    .from(spot)
    .where(eq(spot.id, args.areaSpotId))
    .limit(1);
  if (!target) {
    throw new Error("Area existiert nicht");
  }
  if (target.userId !== args.userId) {
    throw new Error("Area gehört einem anderen User");
  }
  if (!target.isArea) {
    throw new Error("Ziel-Spot ist keine Area");
  }
  await db
    .update(spot)
    .set({ areaSpotId: args.areaSpotId })
    .where(eq(spot.id, args.spotId));
}

// ─── Implementation: Reverse-Geocoding ──────────────────────────────────────

async function reverseGeocode(
  lat: number,
  lng: number,
): Promise<string | undefined> {
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    format: "json",
    addressdetails: "1",
    zoom: "16",
    "accept-language": "en",
  });
  const url = `${NOMINATIM_REVERSE_URL}?${params.toString()}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": NOMINATIM_USER_AGENT,
        accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn(
        `[discovery] Nominatim HTTP ${response.status} for lat=${lat} lon=${lng}`,
      );
      return undefined;
    }
    const json = (await response.json()) as unknown;
    return pickRegionNameFromNominatim(json);
  } catch (error: unknown) {
    console.warn(
      `[discovery] Nominatim fetch failed: ${stringifyError(error)}`,
    );
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

function pickRegionNameFromNominatim(raw: unknown): string | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const addr = obj.address;
  if (addr === null || typeof addr !== "object") return undefined;
  const a = addr as Record<string, unknown>;
  const candidates = [
    "town",
    "village",
    "city",
    "hamlet",
    "suburb",
    "municipality",
    "county",
    "state",
  ];
  for (const key of candidates) {
    const value = a[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }
  }
  return undefined;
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

export type { Spot };
