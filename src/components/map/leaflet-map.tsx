"use client";

import L from "leaflet";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polygon,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";

import { wedgePolygon } from "@/lib/geo";
import { useT } from "@/lib/i18n/provider";

import "leaflet/dist/leaflet.css";

const DefaultIcon = L.icon({
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  iconRetinaUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});
L.Marker.prototype.options.icon = DefaultIcon;

// Pending (user-placed) pin: red Leaflet default drop-pin look.
// Using a divIcon so we can theme it without bundling extra image assets,
// while still rendering a recognizable "drop pin" silhouette.
const PendingIcon = L.divIcon({
  className: "remote-surf-pending-pin",
  html: `
    <div style="
      position: relative;
      width: 32px; height: 44px;
      filter: drop-shadow(0 4px 8px rgba(0,0,0,0.35));
    ">
      <div style="
        position: absolute;
        left: 50%; top: 0;
        transform: translateX(-50%);
        width: 32px; height: 32px;
        border-radius: 50% 50% 50% 0;
        transform-origin: 50% 50%;
        background: #ef4444;
        border: 3px solid white;
        box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.35);
        transform: translateX(-50%) rotate(-45deg);
      "></div>
      <div style="
        position: absolute;
        left: 50%; top: 12px;
        transform: translateX(-50%);
        width: 10px; height: 10px;
        border-radius: 999px;
        background: white;
      "></div>
    </div>
  `,
  iconSize: [32, 44],
  iconAnchor: [16, 44],
  popupAnchor: [0, -40],
});

type SpotPin = {
  id: string;
  name: string;
  lat: number;
  lng: number;
};

/**
 * Per-sector wind preview wedge. `color` is a CSS color suitable for both
 * fill (lower opacity) and stroke. Caller passes the speed-derived hue so
 * the map doesn't need to know about wind units / sector semantics.
 */
export type WindSectorWedge = {
  /** Bearing FROM-direction span. */
  minDeg: number;
  maxDeg: number;
  /** Fill color (with alpha applied internally). */
  color: string;
  /** Label shown in the popup ("Offshore", "12 kts" etc.). */
  label?: string;
  /**
   * Wenn true, wird dieser Sektor mit reduzierter Opazitaet gerendert.
   * Caller setzt das fuer "nicht-aktive" Sektoren auf der Wind-Stage, so
   * dass der gerade getunete Sektor hervorgehoben bleibt, der Rest aber
   * weiterhin als Kontext sichtbar ist.
   */
  dimmed?: boolean;
};

type Overlay = {
  spotId: string;
  /**
   * Swell-Kegel. Optional — der Wizard zeigt ihn nur auf der
   * swell-direction-Stage. Wenn `undefined`, wird der Kegel nicht
   * gerendert.
   */
  swell?: { minDeg: number; maxDeg: number };
  /**
   * Legacy single-cone wind overlay. Kept for the dashboard map which still
   * shows the old per-spot wind range. Wizard uses `windSectors` instead.
   */
  wind: { minDeg: number; maxDeg: number } | null;
  /**
   * 4-sector wind preview (offshore / sideshoreLeft / sideshoreRight /
   * onshore). When set, `wind` is ignored and these wedges are drawn
   * instead. Wenn `undefined`, werden keine Wind-Sektoren gerendert.
   */
  windSectors?: WindSectorWedge[];
};

type Props = {
  spots: SpotPin[];
  activeSpotId: string | null;
  overlay: Overlay | null;
  addMode: boolean;
  pendingLocation: { lat: number; lng: number } | null;
  pendingIsCustom?: boolean;
  suggestions?: SpotPin[];
  selectedSuggestionId?: string | null;
  onMapClick: (loc: { lat: number; lng: number }) => void;
  onSelectSpot: (spotId: string) => void;
  onSuggestionClick?: (osmId: string) => void;
  onMapMoveEnd?: (center: { lat: number; lng: number }) => void;
  fullHeight?: boolean;
};

function makeSuggestionIcon(state: "default" | "selected" | "dimmed"): L.DivIcon {
  const palette: Record<typeof state, { bg: string; ring: string; size: number; border: number; opacity: number; pulse: boolean }> = {
    default: {
      bg: "rgba(168, 85, 247, 0.92)",
      ring: "rgba(168, 85, 247, 0.25)",
      size: 18,
      border: 2,
      opacity: 1,
      pulse: false,
    },
    selected: {
      bg: "rgba(168, 85, 247, 1)",
      ring: "rgba(168, 85, 247, 0.45)",
      size: 26,
      border: 3,
      opacity: 1,
      pulse: true,
    },
    dimmed: {
      bg: "rgba(168, 85, 247, 0.55)",
      ring: "rgba(168, 85, 247, 0.12)",
      size: 16,
      border: 1.5,
      opacity: 0.45,
      pulse: false,
    },
  };
  const p = palette[state];
  const pulseRing = p.pulse
    ? `<span style="
         position: absolute;
         inset: -10px;
         border-radius: 999px;
         border: 2px solid rgba(168, 85, 247, 0.7);
         animation: remote-surf-pulse 1.6s ease-out infinite;
       "></span>`
    : "";

  return L.divIcon({
    className: "",
    html: `
      <div style="
        position: relative;
        width: ${p.size}px; height: ${p.size}px;
        opacity: ${p.opacity};
      ">
        ${pulseRing}
        <div style="
          width: ${p.size}px; height: ${p.size}px;
          border-radius: 999px;
          background: ${p.bg};
          box-shadow: 0 0 0 ${p.size / 3}px ${p.ring};
          border: ${p.border}px solid white;
        "></div>
      </div>
    `,
    iconSize: [p.size, p.size],
    iconAnchor: [p.size / 2, p.size / 2],
  });
}

const CONE_RADIUS_M = 18_000;

export default function SpotMapImpl({
  spots,
  activeSpotId,
  overlay,
  addMode,
  pendingLocation,
  pendingIsCustom = false,
  suggestions = [],
  selectedSuggestionId = null,
  onMapClick,
  onSelectSpot,
  onSuggestionClick,
  onMapMoveEnd,
  fullHeight = false,
}: Props) {
  const t = useT();
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        setUserLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        }),
      (err) => setGeoError(err.message),
      { enableHighAccuracy: false, maximumAge: 60_000, timeout: 8_000 },
    );
  }, []);

  const initialCenter = useMemo<[number, number]>(() => {
    const activeSpot = spots.find((s) => s.id === activeSpotId);
    if (activeSpot) return [activeSpot.lat, activeSpot.lng];
    if (userLocation) return [userLocation.lat, userLocation.lng];
    if (spots.length > 0) return [spots[0].lat, spots[0].lng];
    return [43.41, -1.55];
  }, [userLocation, spots, activeSpotId]);

  const activeSpot = spots.find((s) => s.id === overlay?.spotId);

  const swellWedge =
    activeSpot && overlay?.swell
      ? wedgePolygon({
          center: { lat: activeSpot.lat, lng: activeSpot.lng },
          startDeg: overlay.swell.minDeg,
          endDeg: overlay.swell.maxDeg,
          radiusM: CONE_RADIUS_M,
        })
      : null;

  const windWedge =
    activeSpot && overlay?.wind && !overlay.windSectors
      ? wedgePolygon({
          center: { lat: activeSpot.lat, lng: activeSpot.lng },
          startDeg: overlay.wind.minDeg,
          endDeg: overlay.wind.maxDeg,
          radiusM: CONE_RADIUS_M * 0.6,
        })
      : null;

  // Per-sector wedges (offshore / sideshoreLeft / sideshoreRight / onshore).
  // Computed once per overlay change. Each wedge is keyed by index — sectors
  // don't move around within an overlay, so index is stable enough for React.
  // Wenn `dimmed` gesetzt ist, rendern wir mit reduzierter Opazitaet (Stage
  // 7: aktive Sektor hervorgehoben, Rest als Kontext).
  const windSectorWedges: Array<{
    positions: [number, number][];
    color: string;
    label?: string;
    dimmed: boolean;
  }> | null =
    activeSpot && overlay?.windSectors && overlay.windSectors.length > 0
      ? overlay.windSectors.map((wedge) => ({
          positions: wedgePolygon({
            center: { lat: activeSpot.lat, lng: activeSpot.lng },
            startDeg: wedge.minDeg,
            endDeg: wedge.maxDeg,
            // Slightly smaller than the swell cone so it nests under it
            // visually rather than fighting for the same space.
            radiusM: CONE_RADIUS_M * 0.55,
          }),
          color: wedge.color,
          label: wedge.label,
          dimmed: wedge.dimmed === true,
        }))
      : null;

  // When there is a "selection" (either a picked OSM suggestion or a custom
  // user pin) we dim the other suggestion pins to make the active choice
  // unmistakable.
  const hasSelection = pendingIsCustom || selectedSuggestionId !== null;

  const containerClasses = fullHeight
    ? `relative h-full w-full overflow-hidden transition-colors ${
        addMode ? "ring-2 ring-sky-400/30" : ""
      }`
    : `relative h-[460px] w-full rounded-lg overflow-hidden border transition-colors ${
        addMode
          ? "border-sky-400 dark:border-sky-500 ring-2 ring-sky-400/20"
          : "border-zinc-200 dark:border-zinc-800"
      }`;

  const wrapperClasses = fullHeight
    ? "relative flex h-full w-full flex-col"
    : "relative flex flex-col gap-2";

  return (
    <div className={wrapperClasses}>
      <style>{`
        @keyframes remote-surf-pulse {
          0%   { transform: scale(0.85); opacity: 0.8; }
          80%  { transform: scale(1.6);  opacity: 0;   }
          100% { transform: scale(1.6);  opacity: 0;   }
        }
      `}</style>
      {geoError && !fullHeight && (
        <p className="text-xs text-amber-600">
          {t("map.geoUnavailable", { error: geoError })}
        </p>
      )}
      <div
        className={containerClasses}
        style={addMode ? { cursor: "crosshair" } : undefined}
      >
        <MapContainer
          center={initialCenter}
          zoom={userLocation || activeSpot ? 13 : 6}
          style={{ height: "100%", width: "100%" }}
          scrollWheelZoom
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <MapRecenter
            target={
              pendingLocation ??
              (activeSpot
                ? { lat: activeSpot.lat, lng: activeSpot.lng }
                : userLocation)
            }
          />

          {swellWedge && (
            <Polygon
              positions={swellWedge}
              pathOptions={{
                color: "#0284c7",
                weight: 2,
                fillColor: "#38bdf8",
                fillOpacity: 0.3,
              }}
            />
          )}
          {windWedge && (
            <Polygon
              positions={windWedge}
              pathOptions={{
                color: "#16a34a",
                weight: 2,
                fillColor: "#86efac",
                fillOpacity: 0.25,
              }}
            />
          )}
          {windSectorWedges?.map((wedge, idx) => (
            <Polygon
              key={`wind-sector-${idx}`}
              positions={wedge.positions}
              pathOptions={{
                color: wedge.color,
                weight: wedge.dimmed ? 1 : 2,
                fillColor: wedge.color,
                // Dimmed-Sektoren haben spuerbar weniger Praesenz, sind
                // aber noch sichtbar, damit der User die volle 360°-Karte
                // weiter im Blick hat.
                fillOpacity: wedge.dimmed ? 0.07 : 0.3,
                opacity: wedge.dimmed ? 0.5 : 0.9,
              }}
            >
              {wedge.label ? <Popup>{wedge.label}</Popup> : null}
            </Polygon>
          ))}

          {spots.map((spot) => (
            <Marker
              key={spot.id}
              position={[spot.lat, spot.lng]}
              eventHandlers={{
                click: () => onSelectSpot(spot.id),
              }}
            >
              <Popup>{spot.name}</Popup>
            </Marker>
          ))}

          {userLocation && (
            <CircleMarker
              center={[userLocation.lat, userLocation.lng]}
              radius={6}
              pathOptions={{
                color: "#6366f1",
                fillColor: "#6366f1",
                fillOpacity: 0.5,
              }}
            >
              <Popup>{t("map.yourLocationPopup")}</Popup>
            </CircleMarker>
          )}

          {suggestions.map((spot) => {
            const isSelected = spot.id === selectedSuggestionId;
            const state: "default" | "selected" | "dimmed" = isSelected
              ? "selected"
              : hasSelection
                ? "dimmed"
                : "default";
            return (
              <Marker
                key={spot.id}
                position={[spot.lat, spot.lng]}
                icon={makeSuggestionIcon(state)}
                zIndexOffset={isSelected ? 1000 : 0}
                eventHandlers={{
                  click: () => onSuggestionClick?.(spot.id),
                }}
              >
                <Popup>{spot.name}</Popup>
              </Marker>
            );
          })}

          {pendingLocation && pendingIsCustom && (
            <Marker
              position={[pendingLocation.lat, pendingLocation.lng]}
              icon={PendingIcon}
              draggable
              eventHandlers={{
                dragend: (event) => {
                  const ll = event.target.getLatLng();
                  onMapClick({ lat: ll.lat, lng: ll.lng });
                },
              }}
            >
              <Popup>{t("map.yourPinPopup")}</Popup>
            </Marker>
          )}

          <ClickHandler onClick={onMapClick} enabled={addMode} />
          {onMapMoveEnd && <MoveEndReporter onMoveEnd={onMapMoveEnd} />}
        </MapContainer>
      </div>
    </div>
  );
}

function MapRecenter({
  target,
}: {
  target: { lat: number; lng: number } | null;
}) {
  const map = useMap();
  const lastTargetRef = useRef<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    if (!target) return;
    const last = lastTargetRef.current;
    lastTargetRef.current = target;

    // Skip recentering when the target barely moved — this is the dragend
    // callback after the user nudged the existing pin, and yanking the
    // viewport back (especially with a forced zoom) feels broken. ~220m
    // threshold at mid-latitudes.
    if (last) {
      const dLat = Math.abs(last.lat - target.lat);
      const dLng = Math.abs(last.lng - target.lng);
      if (dLat < 0.002 && dLng < 0.002) return;
    }

    // Real jump (spot picked, OSM suggestion clicked, first focus) — pan
    // smoothly and keep the user's current zoom level rather than resetting.
    map.panTo([target.lat, target.lng], { animate: true });
  }, [target, map]);
  return null;
}

function ClickHandler({
  onClick,
  enabled,
}: {
  onClick: (pos: { lat: number; lng: number }) => void;
  enabled: boolean;
}) {
  useMapEvents({
    click(event) {
      if (!enabled) return;
      onClick({ lat: event.latlng.lat, lng: event.latlng.lng });
    },
  });
  return null;
}

function MoveEndReporter({
  onMoveEnd,
}: {
  onMoveEnd: (center: { lat: number; lng: number }) => void;
}) {
  useMapEvents({
    moveend(event) {
      const c = event.target.getCenter();
      onMoveEnd({ lat: c.lat, lng: c.lng });
    },
  });
  return null;
}
