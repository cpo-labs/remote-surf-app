"use client";

import dynamic from "next/dynamic";

import type {
  ConditionsProfileJSON,
  WindMaxBySector,
} from "@/lib/db/schema";
import { convertWindSpeed } from "@/lib/match/engine";
import type { OsmSurfSpot } from "@/lib/spots/osm";
import type { WindSectorWedge } from "@/components/map/leaflet-map";
import { useT } from "@/lib/i18n/provider";

import type { WindSectorKey } from "./types";

const LeafletMap = dynamic(
  () => import("@/components/map/leaflet-map"),
  {
    ssr: false,
    loading: () => (
      <div className="h-full w-full bg-zinc-100 dark:bg-zinc-900 animate-pulse" />
    ),
  },
);

type Props = {
  pendingLocation: { lat: number; lng: number } | null;
  pendingIsCustom: boolean;
  conditions: ConditionsProfileJSON | null;
  /** Stage 6: nur Swell-Cone anzeigen. */
  showSwellCone: boolean;
  /** Stage 7: nur Wind-Sektoren anzeigen. */
  showWindCones: boolean;
  /**
   * Wenn gesetzt, rendert die Map NUR den entsprechenden Wind-Sektor als
   * Wedge — der User tuned auf der Wind-Stage einen Sektor und sieht genau
   * diesen einen Kegel, ohne dass die anderen drei den Blick verstellen.
   * Ohne `activeSector` werden alle vier Sektoren gezeigt.
   */
  activeSector?: WindSectorKey;
  suggestions: OsmSurfSpot[];
  selectedSuggestionId: string | null;
  acceptClicks: boolean;
  onMapClick: (loc: { lat: number; lng: number }) => void;
  onSuggestionPick: (spot: OsmSurfSpot) => void;
  onMapMoveEnd?: (center: { lat: number; lng: number }) => void;
};

// ─── Wind sector colors ────────────────────────────────────────────────────
//
// Farb-Skala pro Sektor:
//   offshore        → Emerald-500     (#10b981)  — gruen, "ja"
//   sideshoreLeft   → Amber-500       (#f59e0b)  — gelb, "mittel"
//   sideshoreRight  → Amber-500       (#f59e0b)  — gelb, "mittel"
//   onshore         → Rose-500        (#f43f5e)  — rot, "nope"
//
// Links und rechts haben die gleiche Hauptfarbe, weil sie semantisch
// gleichwertig sind — der User unterscheidet sie ueber den Tab + die
// Position auf der Karte (links/rechts vom Offshore-Cone).
const SECTOR_COLORS: Record<WindSectorKey, string> = {
  offshore: "#10b981",
  sideshoreLeft: "#f59e0b",
  sideshoreRight: "#f59e0b",
  onshore: "#f43f5e",
};

const DEFAULT_COAST_FACING_DEG = 270;

/**
 * Convention check (engine.ts:windSector):
 *   - Land richtung = opposite of coastFacingDeg.
 *   - Offshore-Wind kommt VOM Land → windDir ~ opposite (±45°).
 *   - Onshore-Wind kommt VOM Meer → windDir ~ coastFacing (±45°).
 *   - sideshoreRight = signedDelta > 0 (clockwise vom Land aus).
 *   - sideshoreLeft  = signedDelta < 0 (counter-clockwise vom Land aus).
 *
 * Das Wedge-Rendering muss die GLEICHEN Winkel-Konventionen treffen,
 * sonst zeigt die UI die Sektoren in einer Richtung, in der die Engine
 * eine andere bewertet.
 */
type Translator = (
  key: string,
  params?: Record<string, string | number>,
) => string;

function makeSectorWedge(
  sector: WindSectorKey,
  coastFacingDeg: number,
  maxSpeedInUnit: number,
  unitLabel: string,
  t: Translator,
): WindSectorWedge {
  const opposite = (coastFacingDeg + 180) % 360; // Land-Richtung
  const label = `${sectorLabel(sector, t)} · max ${maxSpeedInUnit} ${unitLabel}`;
  switch (sector) {
    case "offshore":
      return {
        minDeg: (opposite - 45 + 360) % 360,
        maxDeg: (opposite + 45) % 360,
        color: SECTOR_COLORS.offshore,
        label,
      };
    case "onshore":
      return {
        minDeg: (coastFacingDeg - 45 + 360) % 360,
        maxDeg: (coastFacingDeg + 45) % 360,
        color: SECTOR_COLORS.onshore,
        label,
      };
    case "sideshoreRight":
      // signedDelta > 0 → clockwise vom opposite. Span: opposite + 45° bis
      // opposite + 135° (was = coastFacing - 45°).
      return {
        minDeg: (opposite + 45) % 360,
        maxDeg: (opposite + 135) % 360,
        color: SECTOR_COLORS.sideshoreRight,
        label,
      };
    case "sideshoreLeft":
      // signedDelta < 0 → counter-clockwise vom opposite. Span: opposite -
      // 135° bis opposite - 45°.
      return {
        minDeg: (opposite - 135 + 360) % 360,
        maxDeg: (opposite - 45 + 360) % 360,
        color: SECTOR_COLORS.sideshoreLeft,
        label,
      };
  }
}

function sectorLabel(sector: WindSectorKey, t: Translator): string {
  switch (sector) {
    case "offshore":
      return t("map.sectorOffshore");
    case "sideshoreLeft":
      return t("map.sectorSideshoreLeft");
    case "sideshoreRight":
      return t("map.sectorSideshoreRight");
    case "onshore":
      return t("map.sectorOnshore");
  }
}

function makeAllSectorWedges(
  maxBySector: WindMaxBySector,
  coastFacingDeg: number,
  unitLabel: string,
  t: Translator,
  activeSector?: WindSectorKey,
): WindSectorWedge[] {
  const allSectors: WindSectorKey[] = [
    "offshore",
    "sideshoreLeft",
    "sideshoreRight",
    "onshore",
  ];
  // Mit `activeSector` (Wind-Stage) zeigt die Karte NUR den gerade getunten
  // Sektor — ein einzelner klarer Kegel statt vier ueberlappender. Ohne
  // `activeSector` (z.B. Dashboard-Karte) werden alle vier gerendert.
  const sectors =
    activeSector !== undefined
      ? allSectors.filter((s) => s === activeSector)
      : allSectors;
  return sectors.map((s) =>
    makeSectorWedge(s, coastFacingDeg, maxBySector[s], unitLabel, t),
  );
}

function formatUnitLabel(unit: ConditionsProfileJSON["wind"]["unit"]): string {
  if (unit === "kmh") return "km/h";
  if (unit === "bft") return "Bft";
  if (unit === "m/s") return "m/s";
  return "kts";
}

export function WizardMap({
  pendingLocation,
  pendingIsCustom,
  conditions,
  showSwellCone,
  showWindCones,
  activeSector,
  suggestions,
  selectedSuggestionId,
  acceptClicks,
  onMapClick,
  onSuggestionPick,
  onMapMoveEnd,
}: Props) {
  const t = useT();
  // Overlay-Felder werden stage-genau gefuellt: Stage 6 hat NUR swell,
  // Stage 7 hat NUR windSectors. Frueher wurden beide gleichzeitig geliefert
  // — siehe Bug-Report 2026-05 (Sektoren ueberlagern den Swell-Cone, User
  // verliert Fokus).
  const overlay =
    (showSwellCone || showWindCones) && pendingLocation && conditions
      ? buildOverlay(conditions, t, {
          showSwellCone,
          showWindCones,
          activeSector,
        })
      : null;

  // For cone display we need the "spot" to render the overlay around.
  const activeSpotForOverlay = overlay && pendingLocation
    ? {
        id: "wizard-active",
        name: t("forecastGrid.spotFallback"),
        lat: pendingLocation.lat,
        lng: pendingLocation.lng,
      }
    : null;

  // OSM-Vorschlaege werden nicht mehr auf der Karte gerendert (2026-05
  // Feedback: lila Punkte verwirren den User). suggestions/onSuggestionPick
  // bleiben als Props damit wizard-drawer.tsx ohne Umbau weiterlaeuft.
  return (
    <LeafletMap
      spots={activeSpotForOverlay ? [activeSpotForOverlay] : []}
      activeSpotId={activeSpotForOverlay?.id ?? null}
      overlay={overlay}
      addMode={acceptClicks}
      pendingLocation={pendingLocation}
      pendingIsCustom={pendingIsCustom}
      suggestions={[]}
      selectedSuggestionId={null}
      onMapClick={onMapClick}
      onSelectSpot={() => {
        /* spot-list-style selection not applicable in wizard mode */
      }}
      onSuggestionClick={() => {
        /* OSM-Auswahl deaktiviert */
      }}
      onMapMoveEnd={onMapMoveEnd}
      fullHeight
    />
  );
}

function buildOverlay(
  conditions: ConditionsProfileJSON,
  t: Translator,
  flags: {
    showSwellCone: boolean;
    showWindCones: boolean;
    activeSector?: WindSectorKey;
  },
) {
  const swell = flags.showSwellCone
    ? {
        minDeg: conditions.swellDirection.minDeg,
        maxDeg: conditions.swellDirection.maxDeg,
      }
    : undefined;

  const wind = conditions.wind;
  const unitLabel = formatUnitLabel(wind.unit);
  // Convert m/s -> kts for display, otherwise keep native unit.
  const displayUnitLabel = wind.unit === "m/s" ? "kts" : unitLabel;

  let windSectors: WindSectorWedge[] | undefined;
  if (flags.showWindCones && wind.maxBySector) {
    const sectorForDisplay = wind.unit === "m/s"
      ? {
          offshore: Math.round(convertWindSpeed(wind.maxBySector.offshore, "m/s", "kts")),
          sideshoreLeft: Math.round(convertWindSpeed(wind.maxBySector.sideshoreLeft, "m/s", "kts")),
          sideshoreRight: Math.round(convertWindSpeed(wind.maxBySector.sideshoreRight, "m/s", "kts")),
          onshore: Math.round(convertWindSpeed(wind.maxBySector.onshore, "m/s", "kts")),
        }
      : wind.maxBySector;
    windSectors = makeAllSectorWedges(
      sectorForDisplay,
      DEFAULT_COAST_FACING_DEG,
      displayUnitLabel,
      t,
      flags.activeSector,
    );
  }

  return {
    spotId: "wizard-active",
    swell,
    wind: null,
    windSectors,
  };
}
