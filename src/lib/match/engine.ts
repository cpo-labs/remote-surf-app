import type {
  ConditionsProfileJSON,
  TideSubState,
} from "@/lib/db/schema";
import type {
  MatchInput,
  MatchReasoning,
  MatchResult,
  MatchStatus,
} from "./types";

// ─── Wind sectors ──────────────────────────────────────────────────────────

/**
 * Four-sector wind classification.
 *
 * Surfer-Convention:
 *   - `offshore`        = Wind blaest vom Land Richtung Meer → glaettet die Welle,
 *                         hoechste Toleranz.
 *   - `onshore`         = Wind blaest vom Meer Richtung Land → zerschiesst die Welle,
 *                         strictest tolerance.
 *   - `sideshoreLeft`   = Wind kommt quer von links (counter-clockwise gegenueber
 *                         der Offshore-Richtung).
 *   - `sideshoreRight`  = Wind kommt quer von rechts (clockwise gegenueber der
 *                         Offshore-Richtung).
 *
 * Spots koennen unterschiedlich auf sideshoreLeft vs sideshoreRight reagieren
 * (z.B. Pointbreak haelt eine Seite, die andere zerlegt die Welle).
 */
export type WindSector =
  | "offshore"
  | "sideshoreLeft"
  | "sideshoreRight"
  | "onshore";

/**
 * Fallback coast-facing direction when neither the spot nor the caller
 * supplies one. 270° = westerly coast (Atlantic-Europe heuristic, matches
 * DEFAULT_PROFILE.swellDirection). Keep this in sync with the wizard's
 * default before persisting `spot.coastFacingDeg`.
 */
const DEFAULT_COAST_FACING_DEG = 270;

/**
 * Resolve which sector a wind direction falls into, relative to the
 * coast-facing direction.
 *
 * Konvention (kritisch — Bug-Fix 2026-05):
 *   `windDirectionDeg` ist die meteorologische FROM-direction (wo der Wind
 *   herkommt). `coastFacingDeg` ist die Richtung, in die die Kueste schaut
 *   (also weg vom Land, zum Wasser). Beispiel: Kueste schaut nach Westen
 *   (coastFacing=270°) → das Land liegt im Osten (opposite=90°).
 *
 *   - Offshore = Wind kommt VOM LAND → windDir ~ opposite (also ~90° in dem
 *     Beispiel). Frueher war die Logik vertauscht (offshore = windDir ~
 *     coastFacing), was tatsaechlich ONSHORE war. User-Report 2026-05.
 *
 * Mapping (relativ zur Land-Richtung = opposite of coastFacing):
 *   |diff|   <  45° → offshore           (kommt direkt vom Land)
 *   |diff|  >= 135° → onshore            (kommt direkt vom Meer)
 *   45° <= |diff| < 135° → sideshore-{Left|Right} (quer)
 *     signed > 0 (windDir clockwise hinter opposite) → sideshoreRight
 *     signed < 0                                     → sideshoreLeft
 */
export function windSector(
  windDirectionDeg: number,
  coastFacingDeg: number,
): WindSector {
  if (!Number.isFinite(windDirectionDeg) || !Number.isFinite(coastFacingDeg)) {
    // Defensive fallback: missing data → treat as onshore (strictest) so a
    // bad input never accidentally bypasses the wind limit.
    return "onshore";
  }
  const opposite = (((coastFacingDeg + 180) % 360) + 360) % 360;
  // signedDelta in (-180, 180]: positive = clockwise vom Land aus gesehen.
  const signedDelta = ((windDirectionDeg - opposite + 540) % 360) - 180;
  const absDiff = Math.abs(signedDelta);
  if (absDiff < 45) return "offshore";
  if (absDiff >= 135) return "onshore";
  return signedDelta > 0 ? "sideshoreRight" : "sideshoreLeft";
}

// ─── Konstanten ────────────────────────────────────────────────────────────

const SCORE_MAX = 100;
const SCORE_MIN = 0;
/** Abzug pro weichem Kriterium. */
const SOFT_PENALTY = 15;

// ─── Ideal-Point-Score-Konstanten ──────────────────────────────────────────
//
// Der binaere Score (alles ohne Warnings = 100) konnte zwischen "knapp im
// Profile-Range" und "perfekter Match" nicht differenzieren. Ergebnis: bei
// resolveSlotConflicts haben mehrere Spots denselben Score 100, der Tiebreak
// faellt rein alphabetisch — derselbe Spot gewinnt immer.
//
// Die folgenden Konstanten parametrieren die Idealpunkt-Distanz-Penalty. Sie
// sind so kalibriert, dass die Summe der Caps (50 + 15 + 20 + 15 = 100) exakt
// SCORE_MAX trifft, also der Score-Range 0..100 erhalten bleibt.

/** Penalty-Punkte pro kts Wind ueber dem Ideal (0 kts). */
const WIND_PENALTY_PER_KT = 2.5;
/** Cap fuer die Wind-Penalty — primary criterion, daher hoechster Cap. */
const WIND_PENALTY_CAP = 50;

/** Penalty-Punkte pro Meter Hoehen-Abweichung vom Idealpunkt. */
const HEIGHT_PENALTY_PER_M = 10;
/** Cap fuer die Hoehen-Penalty. */
const HEIGHT_PENALTY_CAP = 15;

/** Penalty-Punkte pro Sekunde Period unter dem Ideal (Profile-Max). */
const PERIOD_PENALTY_PER_S = 2;
/** Cap fuer die Period-Penalty. */
const PERIOD_PENALTY_CAP = 20;

/** Penalty-Punkte pro Grad Swell-Richtungs-Abweichung vom Ideal-Midpoint. */
const DIRECTION_PENALTY_PER_DEG = 0.15;
/** Cap fuer die Richtungs-Penalty. */
const DIRECTION_PENALTY_CAP = 15;

/**
 * Idealpunkt fuer ein Conditions-Profil. Wird pro Profil EINMAL berechnet
 * und gegen jeden Forecast-Punkt diffed. "Ideal" = der Punkt im
 * Mehrdimensionalen Bedingungsraum, der die maximale Score 100 ergibt.
 *
 * - `windSpeedKts = 0`: Wind ist immer "weniger ist besser".
 * - `swellHeightM = Mitte der erlaubten Range`: ein Ende der Range ist genauso
 *   weit vom Ideal entfernt wie das andere.
 * - `swellPeriodS = Profile-Max`: laenger ist besser, daher der obere
 *   Range-Rand das Ideal.
 * - `swellDirectionDeg = Midpoint der Range`: mit Wrap-around-Handling.
 */
interface IdealPoint {
  windSpeedKts: number;
  swellHeightM: number;
  swellPeriodS: number;
  swellDirectionDeg: number;
}

// ─── Unit-Konvertierungen (intern) ─────────────────────────────────────────

type HeightUnit = "m" | "ft";
export type WindUnit = "kts" | "kmh" | "m/s" | "bft";

const FT_TO_M = 0.3048;

function convertHeight(
  value: number,
  fromUnit: HeightUnit,
  toUnit: HeightUnit,
): number {
  if (fromUnit === toUnit) return value;
  if (fromUnit === "ft" && toUnit === "m") return value * FT_TO_M;
  if (fromUnit === "m" && toUnit === "ft") return value / FT_TO_M;
  return value;
}

/**
 * Beaufort-Skala — Maximalwert in Knoten pro Stufe (inkl). Index = Stufe.
 * Stufe 0 = Flaute (0 kts), Stufe 12 = Hurricane (>=64 kts).
 * Beim Konvertieren bft -> kts nutzen wir den oberen Rand der Stufe als
 * konservatives Maximum ("max Beaufort 4" = "bis 16 kts erlaubt").
 */
const BEAUFORT_MAX_KTS: readonly number[] = [
  0, 3, 6, 10, 16, 21, 27, 33, 40, 47, 55, 63, 999,
];

function ktsToBeaufort(kts: number): number {
  for (let i = 0; i < BEAUFORT_MAX_KTS.length; i += 1) {
    if (kts <= BEAUFORT_MAX_KTS[i]!) return i;
  }
  return BEAUFORT_MAX_KTS.length - 1;
}

function beaufortToKts(bft: number): number {
  const clamped = Math.max(0, Math.min(12, Math.round(bft)));
  // Stufe 12 hat keinen oberen Rand — wir nehmen 64 kts als pragmatische
  // Grenze, sonst wuerde der Match-Engine-Check effektiv jeden Wind passieren.
  if (clamped === 12) return 64;
  return BEAUFORT_MAX_KTS[clamped]!;
}

export function convertWindSpeed(
  value: number,
  fromUnit: WindUnit,
  toUnit: WindUnit,
): number {
  if (fromUnit === toUnit) return value;
  // Erst nach kts normalisieren, dann ins Ziel.
  // Default-Branches sind hier kein Dead-Code: falls ein Legacy-Profil aus
  // der DB einen unbekannten Unit-String mitbringt (z.B. "knots" statt
  // "kts"), wuerde TypeScript zwar warnen, aber die Runtime sieht den Wert
  // nur als `string`. Ohne explizites Fallback waere `inKts` undefined und
  // der spaetere Vergleich `point.windSpeedKts > NaN` ergaebe `false` → der
  // Wind-Check waere effektiv aus. Wir behandeln Unbekannt als "kts", damit
  // ein konservativer Vergleich passiert statt eines stummen Bypass.
  let inKts: number;
  switch (fromUnit) {
    case "kts":
      inKts = value;
      break;
    case "kmh":
      inKts = value * 0.539957;
      break;
    case "m/s":
      inKts = value * 1.943844;
      break;
    case "bft":
      inKts = beaufortToKts(value);
      break;
    default:
      inKts = value;
      break;
  }
  switch (toUnit) {
    case "kts":
      return inKts;
    case "kmh":
      return inKts / 0.539957;
    case "m/s":
      return inKts / 1.943844;
    case "bft":
      return ktsToBeaufort(inKts);
    default:
      return inKts;
  }
}

/**
 * Prueft, ob ein Winkel in einem Bogenbereich liegt. Unterstuetzt
 * Wrap-Around ueber 0°/360° (z.B. min=350, max=10 → 355° und 5° gueltig).
 */
function angleInRange(angle: number, minDeg: number, maxDeg: number): boolean {
  const a = ((angle % 360) + 360) % 360;
  const mn = ((minDeg % 360) + 360) % 360;
  const mx = ((maxDeg % 360) + 360) % 360;
  if (mn <= mx) return a >= mn && a <= mx;
  // Wrap-Around: [min..360] ∪ [0..max]
  return a >= mn || a <= mx;
}

/**
 * Kleinster Winkelabstand (0..180°) zwischen einem Winkel und einem
 * Range-Rand. Wird fuer "knapp daneben"-Toleranz benoetigt.
 */
function angleDistanceToRange(
  angle: number,
  minDeg: number,
  maxDeg: number,
): number {
  if (angleInRange(angle, minDeg, maxDeg)) return 0;
  const a = ((angle % 360) + 360) % 360;
  const mn = ((minDeg % 360) + 360) % 360;
  const mx = ((maxDeg % 360) + 360) % 360;
  const dMin = Math.min(Math.abs(a - mn), 360 - Math.abs(a - mn));
  const dMax = Math.min(Math.abs(a - mx), 360 - Math.abs(a - mx));
  return Math.min(dMin, dMax);
}

/**
 * Minimaler Winkel-Abstand zwischen zwei Winkeln (0..180°). Standard-Formel
 * mit Wrap-Around ueber 0°/360°. Beispiele:
 *   angleDistance(10, 350)  = 20
 *   angleDistance(0, 180)   = 180
 *   angleDistance(45, 90)   = 45
 */
function angleDistance(a: number, b: number): number {
  const na = ((a % 360) + 360) % 360;
  const nb = ((b % 360) + 360) % 360;
  const diff = Math.abs(na - nb);
  return Math.min(diff, 360 - diff);
}

/**
 * Mittelpunkt eines (potenziell wrap-around) Richtungs-Range. Beispiele:
 *   directionMidpoint(200, 360) = 280  (normaler Range)
 *   directionMidpoint(350, 50)  = 0    (wrap-around ueber Norden)
 *   directionMidpoint(0, 90)    = 45
 *
 * Funktioniert ueber den kuerzeren Bogen — wenn der Range > 180° breit ist,
 * waehlt die Logik den geometrischen Midpoint des gemeinten Sektors.
 */
function directionMidpoint(range: {
  minDeg: number;
  maxDeg: number;
}): number {
  const mn = ((range.minDeg % 360) + 360) % 360;
  const mx = ((range.maxDeg % 360) + 360) % 360;
  if (mn <= mx) {
    return (mn + mx) / 2;
  }
  // Wrap-around: [mn..360] ∪ [0..mx]. Effektive Breite: (360 - mn) + mx.
  // Midpoint = mn + width/2, modulo 360.
  const width = 360 - mn + mx;
  return ((mn + width / 2) % 360 + 360) % 360;
}

// ─── Hilfen ────────────────────────────────────────────────────────────────

function hasAnyInput(point: MatchInput): boolean {
  return (
    point.swellHeightM !== undefined ||
    point.swellPeriodS !== undefined ||
    point.swellDirectionDeg !== undefined ||
    point.swellEnergyKjm2 !== undefined ||
    point.windSpeedKts !== undefined ||
    point.windDirectionDeg !== undefined ||
    point.tideHeightM !== undefined ||
    point.tideState !== undefined
  );
}

/**
 * Required-data-Gate. Wenn die Kernfelder fuer Surf-Bewertung fehlen, darf
 * der Slot NIE green werden — ein "kein-Swell-Slot ist gruen, weil Wind und
 * Tide passen" ist immer ein Bug.
 *
 * Hintergrund: Open-Meteo Marine trifft an kuestennahen Spots regelmaessig
 * Land-Pixel im Marine-Grid und liefert dann `wave_height=null` /
 * `wave_period=null` etc. Die alten Einzel-Checks (`checkSwellHeight`,
 * `checkSwellPeriod`) returnen bei `undefined` einfach (skip), weil der Match
 * "nicht bewertet wird, wo nichts da ist". Das fuehrte zu green Blocks
 * basierend nur auf wind+tide — siehe Bug-Report Spot "Sul" 27. Mai 10:00 UTC.
 *
 * Wir verlangen Hoehe UND Periode — Richtung ist soft, Energie kann aus
 * H+T abgeleitet werden. Ohne diese zwei Werte ist die Match-Entscheidung
 * physikalisch nicht fundiert.
 */
function hasEssentialSwellData(point: MatchInput): boolean {
  return (
    point.swellHeightM !== undefined &&
    Number.isFinite(point.swellHeightM) &&
    point.swellPeriodS !== undefined &&
    Number.isFinite(point.swellPeriodS)
  );
}

/**
 * Wind-Speed ist ein hartes K.O.-Kriterium fuer Surf — onshore 30kts macht
 * jede Welle unsurfbar. Wenn der Forecast keine Wind-Speed liefert, darf
 * der Slot ebenfalls nicht green werden.
 */
function hasEssentialWindData(point: MatchInput): boolean {
  return (
    point.windSpeedKts !== undefined && Number.isFinite(point.windSpeedKts)
  );
}

/**
 * Surfline-style "swell energy" proxy in kJ/m² from significant wave height
 * H (m) and peak period T (s). Calibrated so typical surfable swells land in
 * the few-hundred-to-few-thousand range a surfer intuitively associates with
 * Surfline's energy reading:
 *
 *   H=1.2m  T=12s  →  ~430 kJ/m²  (waist-to-chest, fun)
 *   H=2.0m  T=12s  →  ~1200 kJ/m² (head-high)
 *   H=3.0m  T=15s  →  ~3400 kJ/m² (overhead, strong)
 *
 * The strict deep-water energy-flux formula (ρ·g²·H²·T)/(32π) is the
 * monotonically-correct shape, but it produces values in the single
 * digits — useless for a UI slider that surfers expect to range across
 * hundreds. We use a tuned linear constant on H²×T instead.
 */
const ENERGY_TUNING = 25;
function approxEnergyKjm2(heightM: number, periodS: number): number {
  return ENERGY_TUNING * heightM * heightM * periodS;
}

function effectiveEnergyKjm2(point: MatchInput): number | undefined {
  if (point.swellEnergyKjm2 !== undefined) return point.swellEnergyKjm2;
  if (point.swellHeightM !== undefined && point.swellPeriodS !== undefined) {
    return approxEnergyKjm2(point.swellHeightM, point.swellPeriodS);
  }
  return undefined;
}

// Score-Schwellen fuer die binary Status-Klassifikation.
//   green:  wirklich gute Surf-Bedingungen (Idealpunkt knapp dabei, kein
//           limitierendes Soft-Warning das den Score nennenswert drueckt)
//   yellow: lohnt sich ein Blick — entweder einige Soft-Warnings ODER
//           groessere Distanz zum Idealpunkt (z.B. swell zu schwach, wind
//           knapp ueber Limit)
//   red:    hard-fail in mind. einem Kriterium (z.B. swellHeight ausser
//           Range, Tide-Praeferenz verletzt). Hat Vorrang vor Score.
const SCORE_THRESHOLD_GREEN = 75;
const SCORE_THRESHOLD_YELLOW = 40;

function deriveStatus(failedCount: number, score: number): MatchStatus {
  if (failedCount > 0) return "red";
  if (score >= SCORE_THRESHOLD_GREEN) return "green";
  if (score >= SCORE_THRESHOLD_YELLOW) return "yellow";
  return "red";
}

/**
 * Berechnet den Idealpunkt aus einem Conditions-Profil. Reine Funktion —
 * Caller-kostenneutral, daher kein Cache.
 *
 * Wichtig: Hoehe wird auf Meter normalisiert, damit die Distanz-Penalty in
 * `idealPointDistancePenalty` einheitsfrei rechnen kann (Profile kann ft
 * fuehren, Forecasts sind aber in Metern).
 */
function idealPointFor(profile: ConditionsProfileJSON): IdealPoint {
  const minM = convertHeight(
    profile.swellHeight.min,
    profile.swellHeight.unit,
    "m",
  );
  const maxM = convertHeight(
    profile.swellHeight.max,
    profile.swellHeight.unit,
    "m",
  );
  return {
    windSpeedKts: 0,
    swellHeightM: (minM + maxM) / 2,
    swellPeriodS: profile.swellPeriod.max,
    swellDirectionDeg: directionMidpoint(profile.swellDirection),
  };
}

/**
 * Idealpunkt-Distanz-Penalty (0..100). Vier gewichtete Komponenten, jede
 * unabhaengig gecapped:
 *
 *   Wind (primary):  WIND_PENALTY_PER_KT pro kts Wind, cap WIND_PENALTY_CAP
 *   Hoehe:           HEIGHT_PENALTY_PER_M pro m Abweichung von Range-Mitte
 *   Period:          PERIOD_PENALTY_PER_S pro s UNTER Profile-Max (laenger
 *                    ist besser — keine Penalty wenn period >= ideal)
 *   Richtung:        DIRECTION_PENALTY_PER_DEG pro Grad von Range-Midpoint
 *
 * Felder die im Forecast fehlen tragen 0 bei — sie sind bereits durch die
 * Required-Data-Gates (hasEssentialSwellData/hasEssentialWindData) sowie die
 * Hard-Fail-Checks im Score-Pfad abgedeckt.
 */
function idealPointDistancePenalty(
  point: MatchInput,
  ideal: IdealPoint,
): number {
  let penalty = 0;

  if (
    point.windSpeedKts !== undefined &&
    Number.isFinite(point.windSpeedKts)
  ) {
    const dev = Math.max(0, point.windSpeedKts - ideal.windSpeedKts);
    penalty += Math.min(WIND_PENALTY_CAP, dev * WIND_PENALTY_PER_KT);
  }

  if (
    point.swellHeightM !== undefined &&
    Number.isFinite(point.swellHeightM)
  ) {
    const dev = Math.abs(point.swellHeightM - ideal.swellHeightM);
    penalty += Math.min(HEIGHT_PENALTY_CAP, dev * HEIGHT_PENALTY_PER_M);
  }

  if (
    point.swellPeriodS !== undefined &&
    Number.isFinite(point.swellPeriodS)
  ) {
    const dev = Math.max(0, ideal.swellPeriodS - point.swellPeriodS);
    penalty += Math.min(PERIOD_PENALTY_CAP, dev * PERIOD_PENALTY_PER_S);
  }

  if (
    point.swellDirectionDeg !== undefined &&
    Number.isFinite(point.swellDirectionDeg)
  ) {
    const dev = angleDistance(
      point.swellDirectionDeg,
      ideal.swellDirectionDeg,
    );
    penalty += Math.min(
      DIRECTION_PENALTY_CAP,
      dev * DIRECTION_PENALTY_PER_DEG,
    );
  }

  return penalty;
}

/**
 * Score-Berechnung. Hartes K.O. bei `failedCount > 0` (Score 0), sonst
 * ausgehend von SCORE_MAX zwei Abzuege:
 *
 *   1. Warning-Penalty: SOFT_PENALTY pro Warning (flat-Abzug pro Soft-Hit).
 *   2. Ideal-Distanz-Penalty: kontinuierlich, Sum der vier gewichteten
 *      Abstaende zum Idealpunkt (max 100).
 *
 * Beide Abzuege addieren sich. Der Floor SCORE_MIN haelt den Range 0..100.
 */
function computeScore(
  failedCount: number,
  warningCount: number,
  point: MatchInput,
  profile: ConditionsProfileJSON,
): number {
  if (failedCount > 0) return SCORE_MIN;
  const warningPenalty = warningCount * SOFT_PENALTY;
  const ideal = idealPointFor(profile);
  const idealPenalty = idealPointDistancePenalty(point, ideal);
  const raw = SCORE_MAX - warningPenalty - idealPenalty;
  return Math.max(SCORE_MIN, Math.round(raw));
}

// ─── Einzel-Checks ─────────────────────────────────────────────────────────

function checkSwellHeight(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  if (point.swellHeightM === undefined) return;
  const minM = convertHeight(
    profile.swellHeight.min,
    profile.swellHeight.unit,
    "m",
  );
  const maxM = convertHeight(
    profile.swellHeight.max,
    profile.swellHeight.unit,
    "m",
  );
  if (point.swellHeightM < minM || point.swellHeightM > maxM) {
    reasoning.failed.push(
      `swellHeight ${point.swellHeightM.toFixed(2)}m outside [${minM.toFixed(2)}, ${maxM.toFixed(2)}]m`,
    );
  }
}

function checkSwellPeriod(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  if (point.swellPeriodS === undefined) return;
  const { min, max } = profile.swellPeriod;
  if (point.swellPeriodS < min || point.swellPeriodS > max) {
    reasoning.failed.push(
      `swellPeriod ${point.swellPeriodS}s outside [${min}, ${max}]s`,
    );
  }
}

/**
 * Soft-Toleranz fuer den Wind-Check: ueberschreitet `windSpeed` das Sektor-Max
 * um bis zu diesem Prozentsatz, wird der Slot YELLOW (Warning) statt RED
 * (Hard-Fail). Darueber wirklich hart durchfallen.
 *
 * Hintergrund: User-Feedback 2026-05 — ein Slot mit 10.8kts gegen Max 10kts
 * (8% drueber) wurde als komplett rot weggeworfen, obwohl das in der Praxis
 * noch surfbar war. 10% Toleranz fangen das "knapp daneben" als yellow auf
 * statt es zu killen. Nur fuer Wind aktiv — Swell-Soft kommt erst auf
 * explizites User-Feedback.
 */
const WIND_SOFT_TOLERANCE_PERCENT = 0.1;

function checkWindSpeed(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  if (point.windSpeedKts === undefined) return;
  // Wenn der Forecast NaN/Infinity liefert (kaputter Provider, z.B. Open-Meteo
  // hatte mal einen Bug mit `null` als JSON-Number) ignorieren wir den Punkt
  // — sonst wuerde der Vergleich `NaN > 11` als `false` durchgehen und der
  // Slot wuerde irrefuehrend als gruen/gelb durchrutschen.
  if (!Number.isFinite(point.windSpeedKts)) return;

  // ─── New: sector-aware path ────────────────────────────────────────────
  // Wir nehmen den sector-basierten Pfad genau dann, wenn (a) das Profil
  // maxBySector definiert und (b) der Forecast eine windDirectionDeg
  // mitbringt. Sonst Legacy-Pfad.
  const maxBySector = profile.wind.maxBySector;
  if (maxBySector && point.windDirectionDeg !== undefined) {
    const coastFacing = point.coastFacingDeg ?? DEFAULT_COAST_FACING_DEG;
    const sector = windSector(point.windDirectionDeg, coastFacing);
    const rawMax = maxBySector[sector];
    if (!Number.isFinite(rawMax)) {
      // Defensiv: kaputter Sektor-Wert → konservativ scharf.
      reasoning.failed.push(
        `windSpeed ${point.windSpeedKts.toFixed(1)}kts — profile.wind.maxBySector.${sector} unparsable (${String(rawMax)} ${String(profile.wind.unit)})`,
      );
      return;
    }
    const maxKtsBySector = convertWindSpeed(rawMax, profile.wind.unit, "kts");
    if (!Number.isFinite(maxKtsBySector)) {
      reasoning.failed.push(
        `windSpeed ${point.windSpeedKts.toFixed(1)}kts — profile.wind.maxBySector.${sector} unit-convert failed`,
      );
      return;
    }
    classifyWindOver(
      point.windSpeedKts,
      maxKtsBySector,
      sector,
      reasoning,
    );
    return;
  }

  // ─── Legacy single-max path ────────────────────────────────────────────
  // Fallback wenn (a) Profil noch nicht migriert (kein maxBySector) oder
  // (b) der Forecast keine Wind-Richtung liefert. Beide Faelle muessen wir
  // tragen damit alte Profile + Provider ohne Richtung weiterhin sauber
  // matchen.
  const legacyMax = profile.wind.maxSpeed;
  if (legacyMax === undefined) {
    // Weder neuer noch alter Pfad konfiguriert — Wind-Check ist effektiv aus.
    // Wir loggen das in den Reasoning-Warnings, damit der Operator beim
    // Diagnose-Check erkennen kann, dass das Profil unvollstaendig ist.
    reasoning.warnings.push(
      "windSpeed limit not configured (neither maxBySector nor maxSpeed set)",
    );
    return;
  }
  const maxKts = convertWindSpeed(legacyMax, profile.wind.unit, "kts");
  if (!Number.isFinite(maxKts)) {
    reasoning.failed.push(
      `windSpeed ${point.windSpeedKts.toFixed(1)}kts — profile.wind.maxSpeed unparsable (${String(legacyMax)} ${String(profile.wind.unit)})`,
    );
    return;
  }
  classifyWindOver(point.windSpeedKts, maxKts, null, reasoning);
}

/**
 * Shared Wind-Overshoot-Klassifikation fuer beide Pfade (Sektor + Legacy).
 *
 * Logik:
 *   - windSpeed <= max                                  → kein Eintrag (Pass).
 *   - windSpeed >  max  und  overBy <= max * 0.10       → warnings.push (YELLOW).
 *   - windSpeed >  max  und  overBy >  max * 0.10       → failed.push  (RED).
 *
 * Beispiel: max=10kts, windSpeed=10.8kts → overBy=0.8kts, tolerance=1.0kts →
 * innerhalb Toleranz → YELLOW statt RED.
 *
 * `sector` ist `null` fuer den Legacy-Pfad (kein Sektor-Kontext), sonst der
 * resolved WindSector — die Reasoning-Message zeigt das Label entsprechend.
 */
function classifyWindOver(
  windSpeedKts: number,
  maxKts: number,
  sector: WindSector | null,
  reasoning: MatchReasoning,
): void {
  if (windSpeedKts <= maxKts) return;
  const overBy = windSpeedKts - maxKts;
  const tolerance = maxKts * WIND_SOFT_TOLERANCE_PERCENT;
  const label = sector !== null ? `${sector} max` : "max";
  if (overBy <= tolerance) {
    reasoning.warnings.push(
      `windSpeed ${windSpeedKts.toFixed(1)}kts ueberschreitet ${label} ${maxKts.toFixed(1)}kts um ${overBy.toFixed(1)}kts (innerhalb ${Math.round(WIND_SOFT_TOLERANCE_PERCENT * 100)}% Toleranz)`,
    );
    return;
  }
  reasoning.failed.push(
    `windSpeed ${windSpeedKts.toFixed(1)}kts > ${label} ${maxKts.toFixed(1)}kts`,
  );
}

/**
 * Tolerance band fuer die Swell-Direction-Klassifikation. Wird relativ zum
 * Range gemessen (kleinster Winkel-Abstand zum naechsten Range-Rand):
 *
 *   in Range (oder ≤ tolerance daneben)  → kein Eintrag (pass).
 *   tolerance < dist ≤ SOFT_MAX_DEG      → kein Eintrag (leichte Toleranz,
 *                                          surfbar mit leichten Abstrichen).
 *   SOFT_MAX_DEG < dist ≤ HARD_FAIL_DEG  → warnings.push (yellow).
 *   HARD_FAIL_DEG < dist                 → failed.push  (red, hard-fail —
 *                                          z.B. 180° daneben = Swell von
 *                                          hinter dem Spot, physikalisch
 *                                          nie surfbar).
 *
 * Hintergrund: vor 2026-05-18 wurde JEDE Abweichung als yellow geloggt — auch
 * 180° daneben blieb yellow. Im open-threads.md als Issue dokumentiert.
 */
const SWELL_DIRECTION_SOFT_TOLERANCE_DEG = 45;
const SWELL_DIRECTION_HARD_FAIL_DEG = 90;

function checkSwellDirection(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  if (point.swellDirectionDeg === undefined) return;
  const { minDeg, maxDeg } = profile.swellDirection;
  if (angleInRange(point.swellDirectionDeg, minDeg, maxDeg)) return;
  const distance = angleDistanceToRange(point.swellDirectionDeg, minDeg, maxDeg);
  // 0-SOFT_TOLERANCE_DEG: kein Effekt — als "im Range" behandelt (z.B.
  // 30° daneben bei einer 270°-Kueste ist immer noch eine valide Welle).
  if (distance <= SWELL_DIRECTION_SOFT_TOLERANCE_DEG) {
    return;
  }
  // SOFT_TOLERANCE_DEG-HARD_FAIL_DEG: Warning (yellow).
  if (distance <= SWELL_DIRECTION_HARD_FAIL_DEG) {
    reasoning.warnings.push(
      `swellDirection ${point.swellDirectionDeg}° off (${distance.toFixed(0)}° from [${minDeg}, ${maxDeg}])`,
    );
    return;
  }
  // >HARD_FAIL_DEG: hartes K.O. — Swell kommt physikalisch aus der falschen
  // Hemisphaere (z.B. 180° daneben = Welle laeuft auf die Klippe statt auf
  // den Beach), das ist NIE surfbar und sollte den Slot rot setzen.
  reasoning.failed.push(
    `swellDirection ${point.swellDirectionDeg}° far off (${distance.toFixed(0)}° from [${minDeg}, ${maxDeg}], >${SWELL_DIRECTION_HARD_FAIL_DEG}° hard-fail)`,
  );
}

function checkWindDirection(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  if (point.windDirectionDeg === undefined) return;
  // Wenn das Profil die neue Sektor-Logik nutzt, ist die Richtung schon
  // ueber `checkWindSpeed` (per Sektor) abgehandelt — kein zweiter Check.
  if (profile.wind.maxBySector) return;
  const ranges = profile.wind.allowedDirections;
  if (!ranges || ranges.length === 0) return;
  const inAny = ranges.some(([mn, mx]) =>
    angleInRange(point.windDirectionDeg as number, mn, mx),
  );
  if (inAny) return;
  // Kleinste Distanz zu einem erlaubten Range bestimmen.
  const distance = Math.min(
    ...ranges.map(([mn, mx]) =>
      angleDistanceToRange(point.windDirectionDeg as number, mn, mx),
    ),
  );
  reasoning.warnings.push(
    `windDirection ${point.windDirectionDeg}° not in allowed sectors (${distance.toFixed(0)}° off nearest)`,
  );
}

function checkTide(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  // Nur pruefen wenn beides definiert.
  if (point.tideState === undefined) return;
  const preferred = profile.tide.preferredStates ?? [];
  if (preferred.length === 0) return;
  if (preferred.includes(point.tideState)) return;
  reasoning.warnings.push(
    `tideState ${point.tideState} not in preferred [${preferred.join(", ")}]`,
  );
}

/**
 * Soft-Toleranz fuer den Energy-Check: ueber/unter dem Range um bis zu diesem
 * Prozentsatz wird der Slot YELLOW (Warning) statt RED (Hard-Fail). Darueber
 * bzw. darunter wirklich hart durchfallen.
 *
 * Hintergrund: User-Feedback 2026-05 — Sul-Profile Energy max 2000, Mittwoch
 * a high-quality reference source delivered 2031 kJ/m² (1.6 % above). Without tolerance the
 * ganze Tag rot — mit 10 % Toleranz wird es yellow und im Dashboard wieder
 * sichtbar. Analog zum bestehenden Wind-Soft-Threshold (WIND_SOFT_TOLERANCE_PERCENT).
 */
const ENERGY_SOFT_TOLERANCE_PERCENT = 0.1;

function checkSwellEnergy(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  const energySpec = profile.swellEnergy;
  if (!energySpec) return;
  const energy = effectiveEnergyKjm2(point);
  if (energy === undefined) return;
  const { min, max, unit } = energySpec;
  if (energy > max) {
    const overBy = energy - max;
    const tolerance = max * ENERGY_SOFT_TOLERANCE_PERCENT;
    if (overBy <= tolerance) {
      reasoning.warnings.push(
        `swell energy ${Math.round(energy)} ${unit} ueberschreitet max ${max} ${unit} um ${Math.round(overBy)} (innerhalb ${Math.round(ENERGY_SOFT_TOLERANCE_PERCENT * 100)}% Toleranz)`,
      );
    } else {
      reasoning.failed.push(
        `swell energy ${Math.round(energy)} ${unit} out of range [${min}, ${max}] ${unit}`,
      );
    }
    return;
  }
  if (energy < min) {
    const underBy = min - energy;
    const tolerance = min * ENERGY_SOFT_TOLERANCE_PERCENT;
    // Spezialfall min=0: tolerance=0 → underBy>0 ist immer harter Fehler. Das
    // ist gewollt — wenn der Operator min=0 setzt, ist "negativ" nie sinnvoll.
    if (tolerance > 0 && underBy <= tolerance) {
      reasoning.warnings.push(
        `swell energy ${Math.round(energy)} ${unit} unter min ${min} ${unit} um ${Math.round(underBy)} (innerhalb ${Math.round(ENERGY_SOFT_TOLERANCE_PERCENT * 100)}% Toleranz)`,
      );
    } else {
      reasoning.failed.push(
        `swell energy ${Math.round(energy)} ${unit} out of range [${min}, ${max}] ${unit}`,
      );
    }
  }
}

/** Average meter heights used as fallback when only tideState is known and
 *  no spot-specific tide range has been observed yet (fresh spot, WorldTides
 *  not configured, or all historical snapshots have been pruned).
 *  Conservative values for a typical Atlantic beach. */
const TIDE_STATE_APPROX_M: Record<"low" | "mid" | "high", number> = {
  low: 0.5,
  mid: 1.5,
  high: 2.8,
};

/**
 * Static fallback meter heights for the 5-step sub-state model. Used when
 * the spot has neither a real measured `tideHeightM` nor a derived
 * percentile range. Calibrated against TIDE_STATE_APPROX_M so a 3-state
 * profile that gets lifted to 5-state stays comparable.
 */
export const TIDE_SUB_STATE_APPROX_M: Record<TideSubState, number> = {
  "low-low": 0.2,
  "low-mid": 0.8,
  mid: 1.5,
  "mid-high": 2.2,
  "high-high": 3.0,
};

// Local copy of the sub-state list to avoid a runtime dependency on the
// schema module's exported `ALL_TIDE_SUB_STATES` (which lives in a Drizzle
// file with heavier load cost). The list is also exported from schema.ts
// for UI use under the same name.
const ALL_TIDE_SUB_STATES_INTERNAL: readonly TideSubState[] = [
  "low-low",
  "low-mid",
  "mid",
  "mid-high",
  "high-high",
];

/**
 * Pro Spot abgeleitete Tide-Bandbreite. Wird vom Caller (sync/actions.ts) aus
 * den letzten ~14 Tagen WorldTides-Snapshots berechnet (low=p15, mid=p50,
 * high=p85). Erlaubt eine deutlich genauere Approximation als die statischen
 * `TIDE_STATE_APPROX_M`-Werte, wenn echte Messdaten fehlen.
 *
 * Die optionalen 5-Stufen-Felder (p10/p30/p70/p90) werden vom Sync ebenfalls
 * berechnet. Wenn vorhanden, nutzt die Engine sie fuer die sub-state-Map;
 * sonst werden die fehlenden Werte aus low/mid/high linear interpoliert.
 */
export interface TideRange {
  low: number;
  mid: number;
  high: number;
  /** p10 — tiefste Stufe ("low-low"). Optional fuer Backwards-Compat. */
  lowLow?: number;
  /** p30 — "low-mid". Optional. */
  lowMid?: number;
  /** p70 — "mid-high". Optional. */
  midHigh?: number;
  /** p90 — hoechste Stufe ("high-high"). Optional. */
  highHigh?: number;
}

function tideHeightForSubState(
  subState: TideSubState,
  tideRange?: TideRange,
): number {
  if (!tideRange) return TIDE_SUB_STATE_APPROX_M[subState];
  switch (subState) {
    case "low-low":
      // p10 falls verfuegbar, sonst leicht unter low (linear extrapoliert).
      return tideRange.lowLow ?? tideRange.low - (tideRange.mid - tideRange.low) * 0.25;
    case "low-mid":
      return tideRange.lowMid ?? (tideRange.low + tideRange.mid) / 2;
    case "mid":
      return tideRange.mid;
    case "mid-high":
      return tideRange.midHigh ?? (tideRange.mid + tideRange.high) / 2;
    case "high-high":
      return tideRange.highHigh ?? tideRange.high + (tideRange.high - tideRange.mid) * 0.25;
  }
}

/**
 * Klassifiziert einen Tide-Hoehenwert in eine der 5 Sub-Stufen. Wir nehmen
 * die naehesten Bucket-Hoehe (aus tideRange wenn vorhanden, sonst aus dem
 * statischen Fallback). Bei Gleichstand gewinnt die niedrigere Stufe.
 */
function classifyTideSubState(
  tideHeightM: number,
  tideRange?: TideRange,
): TideSubState {
  let best: TideSubState = "mid";
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const sub of ALL_TIDE_SUB_STATES_INTERNAL) {
    const bucketM = tideHeightForSubState(sub, tideRange);
    const delta = Math.abs(tideHeightM - bucketM);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = sub;
    }
  }
  return best;
}

function effectiveTideHeightM(
  point: MatchInput,
  tideRange?: TideRange,
): number | undefined {
  if (point.tideHeightM !== undefined) return point.tideHeightM;
  if (point.tideState !== undefined) {
    if (tideRange) return tideRange[point.tideState];
    return TIDE_STATE_APPROX_M[point.tideState];
  }
  return undefined;
}

function checkTideHeight(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  reasoning: MatchReasoning,
  tideRange?: TideRange,
): void {
  const range = profile.tide.preferredHeightRange;
  if (!range) return;
  const tideM = effectiveTideHeightM(point, tideRange);
  if (tideM === undefined) return;
  const minM = convertHeight(range.min, range.unit, "m");
  const maxM = convertHeight(range.max, range.unit, "m");
  if (tideM < minM || tideM > maxM) {
    // Tide-state fallback is a ±0.5m approximation when WorldTides isn't
    // configured — too coarse to hard-fail on. Real tideHeightM values are
    // accurate enough to be authoritative, but we still treat tide as a
    // soft constraint (warning) so a slightly-off tide doesn't kill an
    // otherwise perfect window.
    reasoning.warnings.push(
      `tideHeight ${tideM.toFixed(2)}m outside [${minM.toFixed(2)}, ${maxM.toFixed(2)}]m`,
    );
  }
}

/**
 * Soft-check fuer die 5-Stufen-Sub-State-Liste. Nur aktiv wenn das Profil
 * `preferredSubStates` definiert (neuer Pfad) — sonst greift der legacy
 * `checkTide` ueber 3-state. Klassifizierung erfolgt entweder aus echtem
 * `tideHeightM` oder aus `tideState` (über statisches Mapping).
 */
function checkTideSubState(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  reasoning: MatchReasoning,
  tideRange?: TideRange,
): void {
  const preferred = profile.tide.preferredSubStates;
  if (!preferred || preferred.length === 0) return;
  // Wenn alle 5 Stufen erlaubt sind, ist der Check effektiv noop — schnell raus.
  if (preferred.length === ALL_TIDE_SUB_STATES_INTERNAL.length) return;

  let subState: TideSubState | undefined;
  if (point.tideHeightM !== undefined && Number.isFinite(point.tideHeightM)) {
    subState = classifyTideSubState(point.tideHeightM, tideRange);
  } else if (point.tideState !== undefined) {
    // Mapping 3-state → naheliegende sub-state.
    switch (point.tideState) {
      case "low":
        subState = "low-low";
        break;
      case "mid":
        subState = "mid";
        break;
      case "high":
        subState = "high-high";
        break;
    }
  }
  if (subState === undefined) return;
  if (preferred.includes(subState)) return;
  reasoning.warnings.push(
    `tideSubState ${subState} not in preferred [${preferred.join(", ")}]`,
  );
}

// ─── Public API ────────────────────────────────────────────────────────────

export function matchPointAgainstProfile(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  tideRange?: TideRange,
): MatchResult {
  if (!hasAnyInput(point)) {
    return {
      status: "red",
      score: SCORE_MIN,
      reasoning: { failed: ["no forecast data"], warnings: [] },
    };
  }

  // Required-data-Gate. Swell ist hart (Hoehe + Periode noetig fuer jede
  // physikalische Surf-Bewertung). Wind hingegen ist seit 2026-05-18 soft —
  // jenseits der Wind-Modell-Reichweite (AROME 1.3km nur ~3-4 Tage, ICON-EU
  // ~5-7 Tage) gibt es schlicht keinen Forecast-Wert mehr, und ein Hard-Fail
  // wuerde alle Tage 8-14 als red abblenden, obwohl Swell+Tide schon
  // verfuegbar sind. Stattdessen tragen wir eine Generic-Warning ein und
  // lassen den Status ueber die normale Warning-Mechanik berechnen.
  const reasoning: MatchReasoning = { failed: [], warnings: [] };
  if (!hasEssentialSwellData(point)) {
    reasoning.failed.push("missing essential swell data (height + period)");
    return {
      status: "red",
      score: SCORE_MIN,
      reasoning,
    };
  }
  if (!hasEssentialWindData(point)) {
    reasoning.warnings.push(
      "Wind unbekannt — Forecast jenseits Wind-Modell-Reichweite",
    );
    // Kein early return: die restlichen Checks laufen weiter. `checkWindSpeed`
    // und `checkWindDirection` haben bereits eigene Frueh-Exits fuer
    // `undefined`, koennen also nichts kaputtmachen.
  }

  // Harte Checks
  checkSwellHeight(point, profile, reasoning);
  checkSwellPeriod(point, profile, reasoning);
  checkSwellEnergy(point, profile, reasoning);
  checkWindSpeed(point, profile, reasoning);

  // Weiche Checks
  checkSwellDirection(point, profile, reasoning);
  checkWindDirection(point, profile, reasoning);
  checkTide(point, profile, reasoning);
  checkTideSubState(point, profile, reasoning, tideRange);
  checkTideHeight(point, profile, reasoning, tideRange);

  // Score zuerst, dann Status. Damit basiert die Ampel auf der echten
  // Match-Qualitaet (Score) und nicht nur auf der Anzahl der Warnings.
  const score = computeScore(
    reasoning.failed.length,
    reasoning.warnings.length,
    point,
    profile,
  );
  const status = deriveStatus(reasoning.failed.length, score);

  return { status, score, reasoning };
}
