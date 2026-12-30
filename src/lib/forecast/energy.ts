/**
 * Swell energy on the scale surf reports use, not physical wave energy. The
 * factor puts a fun head-high day at roughly 1000 kJ/m², which is what the
 * sliders and the default profile are calibrated to:
 *
 *   1.2 m at 12 s -> ~430    2.0 m at 12 s -> ~1200    3.0 m at 15 s -> ~3400
 */
const FACTOR = 25;

export function computeSwellEnergyKjm2(
  heightM: number | undefined,
  periodS: number | undefined,
): number | undefined {
  if (heightM === undefined || !Number.isFinite(heightM) || heightM < 0) {
    return undefined;
  }
  if (periodS === undefined || !Number.isFinite(periodS) || periodS <= 0) {
    return undefined;
  }
  return FACTOR * heightM * heightM * periodS;
}
