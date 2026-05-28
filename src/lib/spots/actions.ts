"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { auth } from "@/lib/auth";
import { normalizeProfile } from "@/lib/profiles/defaults";
import { createProfileForSpot } from "@/lib/profiles/repository";
import { conditionsSchema } from "@/lib/profiles/schema";
import { createAreaAndLinkSpot } from "@/lib/spots/discovery";
import { enrichNewSpot } from "@/lib/spots/enrich";
import { searchOsmSurfSpotsNear, type OsmSurfSpot } from "@/lib/spots/osm";
import {
  MAX_SPOTS_PER_USER,
  createSpot,
  deleteSpot,
  renameSpot,
  reorderSpots,
  setSpotPriority,
} from "@/lib/spots/repository";
import { ALL_SPOT_PRIORITIES, type ConditionsProfileJSON } from "@/lib/db/schema";

const createSpotSchema = z.object({
  name: z.string().min(1).max(80),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  isArea: z.boolean().optional(),
  areaSpotId: z.string().min(1).nullable().optional(),
  // Conditions-Profil — der Wizard reicht es direkt mit, damit Spot + Profil
  // atomar in einem Schritt entstehen. Optional: Area-Anlage hat keins.
  conditions: conditionsSchema.optional(),
});

const renameSpotSchema = z.object({
  spotId: z.string().min(1),
  name: z.string().min(1).max(80),
});

const deleteSpotSchema = z.object({
  spotId: z.string().min(1),
});

/**
 * Vor-Normalisierung fuer Legacy-Calls: wenn alter Client noch "normal" oder
 * "fallback" reinpasted (z.B. ueber MCP-Server oder einen offenen Tab mit
 * altem JS-Bundle), mappen wir defensiv auf das neue 2-Tier-System statt zu
 * werfen. Mapping passt zur Daten-Migration:
 *   "normal"   → "favorite"
 *   "fallback" → "alternative"
 */
function normalizeLegacyPriority(value: string): string {
  if (value === "normal") return "favorite";
  if (value === "fallback") return "alternative";
  return value;
}

const reorderSpotsSchema = z.object({
  spotIds: z.array(z.string().min(1)).min(1).max(50),
});

const updatePrioritySchema = z.object({
  spotId: z.string().min(1),
  // Zod-Enum aus dem Single-Source-of-Truth-Array, damit ein neuer Tier-Wert
  // schema → repo → action automatisch durchschlaegt ohne Drift. Wir piped
  // durch den Legacy-Normalizer, damit alte Clients (vor der 2-Tier-Migration)
  // nicht hart fehlschlagen.
  priority: z
    .string()
    .transform(normalizeLegacyPriority)
    .pipe(z.enum(ALL_SPOT_PRIORITIES as readonly [string, ...string[]])),
});

const searchNearbySchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radiusKm: z.number().min(5).max(200).optional(),
});

async function requireUserId(): Promise<string> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    throw new Error("Not authenticated");
  }
  return session.user.id;
}

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: string };

/**
 * Antwort von `createSpotAction`. Der Spot ist bei Rueckkehr bereits in der
 * DB — die Forecast-Quellen-Discovery + der Forecast-Preload laufen danach im
 * Hintergrund (`enrichNewSpot` via `after()`), damit der Wizard sofort
 * schliessen kann.
 */
export type CreateSpotResultData = {
  id: string;
  isArea: boolean;
};

export async function createSpotAction(input: {
  name: string;
  lat: number;
  lng: number;
  isArea?: boolean;
  areaSpotId?: string | null;
  /**
   * Conditions-Profil fuer den neuen Spot. Wird mit `createSpotAction` in
   * einem Schritt persistiert (atomar — kein separater Profil-Roundtrip, kein
   * Partial-Save-Risiko). Fehlt es, legt der Server das Default-Profil an;
   * Areas bekommen ohnehin keins.
   */
  conditions?: ConditionsProfileJSON;
  /**
   * Skip die Auto-Discovery. Default `false`. Auch fuer `isArea=true` Calls
   * ohne Wirkung (Area-Anlage hat keinen Sinn fuer Discovery).
   */
  skipDiscovery?: boolean;
}): Promise<ActionResult<CreateSpotResultData>> {
  try {
    const userId = await requireUserId();
    const parsed = createSpotSchema.parse(input);
    const { conditions, ...spotArgs } = parsed;
    const created = await createSpot({
      userId,
      ...spotArgs,
    });
    // Conditions-Profil nur fuer "echte" Surf-Spots (Local + Standalone).
    // Areas sind virtuelle Container ohne eigene Match-Logik. Der Wizard
    // reicht das User-Profil direkt mit — Spot UND Profil entstehen damit
    // atomar in createSpotAction (kein separater updateSpotProfileAction-
    // Roundtrip, kein Partial-Save). Fehlt `conditions`, greift das Default.
    if (!created.isArea) {
      await createProfileForSpot({
        userId,
        spotId: created.id,
        data: conditions ? normalizeProfile(conditions) : undefined,
      });
    }

    revalidatePath("/");

    // Background-Enrichment: Timezone, Forecast-Quellen-Discovery,
    // Forecast-Preload und Onboarding-Abschluss laufen NACH der Response
    // (`after()`). Der Wizard kann damit sofort schliessen — er wartet nicht
    // mehr auf die externen Lookups (frueher 5-30s synchron im Anlege-Pfad).
    // `enrichNewSpot` wirft nie und verzweigt selbst nach Spot-Typ; ein
    // Fehler dort darf createSpotAction nicht beeinflussen.
    after(async () => {
      await enrichNewSpot(userId, created, { discover: !input.skipDiscovery });
    });

    return {
      ok: true,
      data: {
        id: created.id,
        isArea: created.isArea,
      },
    };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : `Failed to create spot (max ${MAX_SPOTS_PER_USER})`,
    };
  }
}

// ─── Hilfs-Modal-Action: Area aus User-Input erstellen ──────────────────────

const createAreaAndLinkSpotSchema = z.object({
  spotId: z.string().min(1),
  regionName: z.string().min(1).max(80),
});

/**
 * Wird vom UI aufgerufen wenn der User einen Region-Namen für eine neue
 * Area bestätigt hat. Legt die Area an und verknüpft den Spot.
 */
export async function createAreaAndLinkSpotAction(input: {
  spotId: string;
  regionName: string;
}): Promise<ActionResult<{ areaSpotId: string }>> {
  try {
    const userId = await requireUserId();
    const parsed = createAreaAndLinkSpotSchema.parse(input);
    const result = await createAreaAndLinkSpot({
      userId,
      spotId: parsed.spotId,
      regionName: parsed.regionName,
    });
    revalidatePath("/");
    return { ok: true, data: result };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : "Failed to create area",
    };
  }
}

export async function renameSpotAction(input: {
  spotId: string;
  name: string;
}): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const parsed = renameSpotSchema.parse(input);
    await renameSpot({ userId, ...parsed });
    revalidatePath("/");
    return { ok: true, data: undefined };
  } catch (error: unknown) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to rename spot",
    };
  }
}

export async function searchNearbySurfSpotsAction(input: {
  lat: number;
  lng: number;
  radiusKm?: number;
}): Promise<ActionResult<{ spots: OsmSurfSpot[] }>> {
  try {
    await requireUserId();
    const parsed = searchNearbySchema.parse(input);
    const spots = await searchOsmSurfSpotsNear({
      lat: parsed.lat,
      lng: parsed.lng,
      radiusKm: parsed.radiusKm ?? 60,
    });
    return { ok: true, data: { spots } };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to search nearby spots",
    };
  }
}

/**
 * Setzt das Tier-Label eines Spots fuer den Conflict-Resolver
 * ("favorite" | "alternative"). Triggered durch die 2 Buttons auf der
 * Spot-Card im Dashboard — 1-Klick, kein Modal.
 *
 * Macht `revalidatePath("/")` damit die naechste Page-Load die aktive
 * Auswahl korrekt rendert. Der naechste Sync nimmt den Multiplier dann im
 * resolveSlotConflicts-Tie-Breaker auf.
 *
 * Legacy-Tolerant: nimmt auch "normal"/"fallback" entgegen und normalisiert
 * sie auf die neuen Werte (siehe `normalizeLegacyPriority`).
 */
export async function updateSpotPriorityAction(input: {
  spotId: string;
  priority: "favorite" | "alternative" | "normal" | "fallback";
}): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const parsed = updatePrioritySchema.parse(input);
    // Zod liefert hier den normalisierten, schema-getten enum-Wert zurueck —
    // Cast ist sicher weil der pipe()-Step genau die 2 erlaubten Werte
    // garantiert.
    await setSpotPriority(
      parsed.spotId,
      userId,
      parsed.priority as "favorite" | "alternative",
    );
    revalidatePath("/");
    return { ok: true, data: undefined };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to update spot priority",
    };
  }
}

/**
 * Persistiert eine neue Spot-Reihenfolge nach einem Drag-and-Drop-Move im
 * Dashboard. `spotIds` ist die komplette Liste in der neuen Reihenfolge;
 * der Server vergibt `sortOrder = 0..N-1` entsprechend. Reine UI-Sortierung
 * — KEINE Auswirkung auf Match-Engine, Priority oder Calendar-Sync.
 *
 * Owner-Check via `requireUserId` + Repository-Layer enforced — ein Client
 * der versehentlich (oder bewusst) eine fremde Spot-ID in die Liste
 * schreibt, bekommt einen Fehler und nichts persistiert.
 */
export async function reorderSpotsAction(input: {
  spotIds: string[];
}): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const parsed = reorderSpotsSchema.parse(input);
    await reorderSpots(userId, parsed.spotIds);
    revalidatePath("/");
    return { ok: true, data: undefined };
  } catch (error: unknown) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to reorder spots",
    };
  }
}

export async function deleteSpotAction(input: {
  spotId: string;
}): Promise<ActionResult> {
  try {
    const userId = await requireUserId();
    const parsed = deleteSpotSchema.parse(input);
    await deleteSpot(parsed.spotId, userId);
    revalidatePath("/");
    return { ok: true, data: undefined };
  } catch (error: unknown) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to delete spot",
    };
  }
}
