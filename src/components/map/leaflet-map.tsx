"use client";

import L from "leaflet";
import { useEffect } from "react";
import {
  MapContainer,
  Marker,
  Polygon,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";

import { wedgePolygon, type LatLng } from "@/lib/geo";

import "leaflet/dist/leaflet.css";

const PIN = L.divIcon({
  className: "",
  html: '<div class="spot-pin"></div>',
  iconSize: [28, 28],
  iconAnchor: [14, 34],
});

/** Western Europe, where most first spots will be. */
const START: { center: [number, number]; zoom: number } = {
  center: [42, -6],
  zoom: 5,
};
const PIN_ZOOM = 12;
const WEDGE_RADIUS_M = 4_000;

/** Pie slice around the pin. Bearings run clockwise from start to end. */
export interface Wedge {
  startDeg: number;
  endDeg: number;
  color: string;
}

export interface LeafletMapProps {
  pin: LatLng | null;
  /** Moves the map without setting a pin. */
  focus?: LatLng | null;
  /** Set to let the user place and drag the pin. */
  onPick?: (position: LatLng) => void;
  wedges?: readonly Wedge[];
}

/** Import with `ssr: false`, Leaflet needs a browser. */
export default function LeafletMap({
  pin,
  focus,
  onPick,
  wedges = [],
}: LeafletMapProps) {
  return (
    <MapContainer
      center={pin ? [pin.lat, pin.lng] : START.center}
      zoom={pin ? PIN_ZOOM : START.zoom}
      className="size-full"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Focus target={focus ?? null} />
      {onPick ? <ClickToPick onPick={onPick} /> : null}
      {pin
        ? wedges.map((wedge) => (
            <Polygon
              key={wedge.color}
              positions={wedgePolygon({
                center: pin,
                startDeg: wedge.startDeg,
                endDeg: wedge.endDeg,
                radiusM: WEDGE_RADIUS_M,
              })}
              pathOptions={{
                color: "#0a1929",
                weight: 2,
                fillColor: wedge.color,
                fillOpacity: 0.55,
              }}
            />
          ))
        : null}
      {pin ? (
        <Marker
          position={[pin.lat, pin.lng]}
          icon={PIN}
          draggable={onPick !== undefined}
          eventHandlers={{
            dragend: (event) => {
              const { lat, lng } = (event.target as L.Marker).getLatLng();
              onPick?.({ lat, lng });
            },
          }}
        />
      ) : null}
    </MapContainer>
  );
}

function Focus({ target }: { target: LatLng | null }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo([target.lat, target.lng], PIN_ZOOM);
  }, [map, target]);
  return null;
}

function ClickToPick({ onPick }: { onPick: (position: LatLng) => void }) {
  useMapEvents({
    click: ({ latlng }) => {
      // The map repeats itself sideways, so a click can land beyond 180°.
      const { lat, lng } = latlng.wrap();
      onPick({ lat, lng });
    },
  });
  return null;
}
