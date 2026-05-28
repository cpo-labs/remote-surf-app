// Background-Enrichment fuer frisch angelegte Spots.
//
// Laeuft im `after()` von `createSpotAction` — nach der Response, ohne den
// Wizard zu blockieren. Erledigt der Reihe nach:
//   1. IANA-Timezone (Open-Meteo) nachziehen.
//   2. Reverse-geocoding via Nominatim für den Area-Namen-Vorschlag und
//      ggf. Verknüpfung mit einer existierenden Area in der Nähe.
//   3. Den ersten Forecast vorladen, damit der naechste Kalender-Sync nur
//      noch abgleichen muss statt erstmals zu fetchen.
//   4. Das Onboarding als abgeschlossen markieren, sobald der erste echte
//      Spot existiert.
//
// Alles fail-soft: ein Fehler hier darf nichts blockieren — der naechste
// manuelle Sync holt fehlende Daten regulaer nach.

import type { Spot } from "@/lib/db/schema";
import { syncForecastForSpot } from "@/lib/forecast/sync";
import { getOrCreateSettings, updateSettings } from "@/lib/settings/repository";
import {
  createAreaAndLinkSpot,
  discoverAreaForSpot,
  linkSpotToArea,
} from "@/lib/spots/discovery";
import { backfillSpotTimezone } from "@/lib/spots/repository";

export interface EnrichOptions {
  /** Auto-Discovery der Forecast-Quellen ausfuehren. Default `true`. */
  discover?: boolean;
}

/**
 * Reichert einen frisch angelegten Spot im Hintergrund an: Timezone,
 * Forecast-Quellen, Forecast-Preload, Onboarding-Abschluss. Wirft nie —
 * jeder Schritt ist fail-soft gekapselt.
 */
export async function enrichNewSpot(
  userId: string,
  created: Spot,
  options: EnrichOptions = {},
): Promise<void> {
  try {
    // 1. Timezone nachziehen (war frueher synchron in createSpot).
    await backfillSpotTimezone(created.id, userId);

    // Default: der neue Spot selbst trägt den Forecast.
    const forecastSpotId = created.id;

    // 2. Discovery — nur fuer regulaere Standalone-Spots (keine Areas, keine
    //    Local-Spots die schon in einer Area haengen) und nur wenn nicht
    //    explizit geskippt.
    const runDiscovery =
      (options.discover ?? true) &&
      !created.isArea &&
      created.areaSpotId === null;

    if (runDiscovery) {
      const discovery = await discoverAreaForSpot({
        userId,
        spotLat: created.lat,
        spotLng: created.lng,
        spotName: created.name,
      });

      if (
        discovery.status === "matched-existing-area" &&
        discovery.areaSpotId !== undefined
      ) {
        // Spot haengt jetzt unter einer existierenden Area — die traegt
        // bereits Forecast-Daten, ein eigener Preload eruebrigt sich.
        await linkSpotToArea({
          userId,
          spotId: created.id,
          areaSpotId: discovery.areaSpotId,
        });
        return;
      }

      // needs-manual-input: Spot bleibt Standalone — der keyless
      // Open-Meteo-Provider trägt ihn. Der User kann später manuell eine
      // Area anlegen und den Spot reinhängen.
    }

    // 3. Forecast-Preload — der erste Fetch, damit der naechste Kalender-Sync
    //    nur noch abgleicht. Die Area (bzw. der Standalone) sitzt auf der
    //    Spot-Position, daher created.lat/lng.
    const settings = await getOrCreateSettings(userId);
    await syncForecastForSpot({
      spotId: forecastSpotId,
      lat: created.lat,
      lng: created.lng,
      daysAhead: settings.forecastHorizonDays,
    });
  } catch (error: unknown) {
    // Enrichment-Fehler sind nicht kritisch (der naechste Sync holt fehlende
    // Daten nach) — aber server-seitig sichtbar machen, statt still zu
    // schlucken.
    console.warn("[enrich] Spot-Enrichment fehlgeschlagen:", error);
  } finally {
    // 4. Onboarding gilt als abgeschlossen, sobald der erste echte Spot
    //    existiert. Im finally, damit ein Discovery-/Preload-Fehler den User
    //    nicht im Onboarding-Wizard gefangen haelt. Areas zaehlen nicht —
    //    sie sind virtuelle Forecast-Container.
    if (!created.isArea) {
      try {
        const s = await getOrCreateSettings(userId);
        if (s.onboardingCompletedAt === null) {
          await updateSettings(userId, { onboardingCompletedAt: new Date() });
        }
      } catch (error: unknown) {
        console.warn(
          "[enrich] Onboarding-Abschluss-Flag setzen fehlgeschlagen:",
          error,
        );
      }
    }
  }
}
