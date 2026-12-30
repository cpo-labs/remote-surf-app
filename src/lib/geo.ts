const EARTH_RADIUS_M = 6_371_000;

export interface LatLng {
  lat: number;
  lng: number;
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Point reached from `start` after `distanceM` on the given bearing. */
function destination(
  start: LatLng,
  bearingDeg: number,
  distanceM: number,
): [number, number] {
  const distance = distanceM / EARTH_RADIUS_M;
  const bearing = toRad(bearingDeg);
  const lat1 = toRad(start.lat);
  const sinLat2 =
    Math.sin(lat1) * Math.cos(distance) +
    Math.cos(lat1) * Math.sin(distance) * Math.cos(bearing);
  const lng2 =
    toRad(start.lng) +
    Math.atan2(
      Math.sin(bearing) * Math.sin(distance) * Math.cos(lat1),
      Math.cos(distance) - Math.sin(lat1) * sinLat2,
    );
  return [toDeg(Math.asin(sinLat2)), ((toDeg(lng2) + 540) % 360) - 180];
}

/**
 * Outline of a pie slice on the map, clockwise from `startDeg` to `endDeg`.
 * An end before the start runs across north.
 */
export function wedgePolygon(args: {
  center: LatLng;
  startDeg: number;
  endDeg: number;
  radiusM: number;
}): [number, number][] {
  const STEPS = 24;
  const width = args.endDeg - args.startDeg;
  const arc = width <= 0 ? width + 360 : width;
  const center: [number, number] = [args.center.lat, args.center.lng];
  return [
    center,
    ...Array.from({ length: STEPS + 1 }, (_, i) =>
      destination(args.center, args.startDeg + (arc * i) / STEPS, args.radiusM),
    ),
    center,
  ];
}
