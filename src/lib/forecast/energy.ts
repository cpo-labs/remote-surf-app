// Swell-Energy-Berechnung — Surfer-Proxy (NICHT echte Physik).
//
// Formel: 25 * H^2 * T   (kJ/m^2)
//   H   = signifikante Wellenhoehe in Metern
//   T   = Wellenperiode in Sekunden
//
// Begruendung: die echte Wave-Energy-Flux-Formel (0.5 * rho * g * H^2 * T,
// ~5.027 als Konstante) liefert physikalisch korrekte Werte, aber Surfer
// are calibrated against typical commercial surf-forecast scales which apply a ~5x multiplier
// nutzen. Match-Engine + Default-Profile + UI-Slider sind alle auf diese
// Proxy-Skala kalibriert (0-3000 kJ/m^2 typisch). Wenn wir die physikalische
// Konstante verwenden, fallen alle Werte unter den Profile-Min und User
// sieht 0 Sessions. Spec-of-truth: `src/lib/match/engine.ts::ENERGY_TUNING`.

const FACTOR = 25;

/**
 * Berechnet die approximative Swell-Energie in kJ/m^2.
 * Gibt `undefined` zurueck, wenn Inputs fehlen oder ungueltig sind —
 * downstream behandelt fehlende Energy genau wie jedes andere optionale Feld.
 */
export function computeSwellEnergyKjm2(
  heightM: number | null | undefined,
  periodS: number | null | undefined,
): number | undefined {
  if (typeof heightM !== "number" || !Number.isFinite(heightM)) return undefined;
  if (typeof periodS !== "number" || !Number.isFinite(periodS)) return undefined;
  if (heightM < 0 || periodS <= 0) return undefined;
  return FACTOR * heightM * heightM * periodS;
}
