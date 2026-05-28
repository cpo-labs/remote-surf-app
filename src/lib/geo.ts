// Tiny geo helpers — no external deps. Good enough for visualisations at the
// ~10 km scale we use here (cone overlays for swell direction).

const EARTH_RADIUS_M = 6_371_000;
const EARTH_RADIUS_KM = 6_371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Compute destination point from a start, an initial bearing (deg), and a
 *  distance (meters). Returns [lat, lng]. */
export function destination(
  start: { lat: number; lng: number },
  bearingDeg: number,
  distanceM: number,
): [number, number] {
  const δ = distanceM / EARTH_RADIUS_M;
  const θ = toRad(bearingDeg);
  const φ1 = toRad(start.lat);
  const λ1 = toRad(start.lng);

  const sinφ2 =
    Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ);
  const φ2 = Math.asin(sinφ2);
  const y = Math.sin(θ) * Math.sin(δ) * Math.cos(φ1);
  const x = Math.cos(δ) - Math.sin(φ1) * sinφ2;
  const λ2 = λ1 + Math.atan2(y, x);

  return [toDeg(φ2), ((toDeg(λ2) + 540) % 360) - 180];
}

/** Returns a polygon ring for a wedge / sector starting at `center`, opening
 *  between two bearings (in degrees, clockwise from N), with the given radius.
 *  The ring is suitable for Leaflet `<Polygon positions={...} />`.
 *
 *  Handles wrap-around at 360°: if `endDeg < startDeg`, we sweep over north. */
export function wedgePolygon(args: {
  center: { lat: number; lng: number };
  startDeg: number;
  endDeg: number;
  radiusM: number;
  steps?: number;
}): [number, number][] {
  const { center, startDeg, endDeg, radiusM, steps = 24 } = args;

  let arc = endDeg - startDeg;
  if (arc <= 0) arc += 360;

  const points: [number, number][] = [[center.lat, center.lng]];
  for (let i = 0; i <= steps; i++) {
    const bearing = (startDeg + (arc * i) / steps) % 360;
    points.push(destination(center, bearing, radiusM));
  }
  points.push([center.lat, center.lng]);
  return points;
}

/**
 * Great-circle distance in kilometers between two lat/lng points using the
 * Haversine formula. Accurate enough for the ~10-100 km scale we compare
 * here (user pin vs. picked external spot, area-radius checks).
 */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}
