/**
 * Synthetische Forecast-Snapshots fuer Tests. Statt echter Live-Calls gegen
 * External providers we used historically: instead we use hand-konstruierte ForecastPoints die
 * bekannte Match-Ergebnisse erzwingen — so koennen wir gegen erwartete
 * Match-Status assertion-en, ohne Provider-Wackler.
 */

import type { MatchInput } from "@/lib/match/types";

/**
 * Klassisch perfekter Surf-Tag: am Idealpunkt des DEFAULT_PROFILE.
 * Werte so gewaehlt dass die Idealpunkt-Distanz-Penalty in der Match-Engine
 * praktisch 0 ist → Score nahe 100 (green).
 *
 *   Height 1.9m  → Mitte des DEFAULT_PROFILE-Ranges [0.8, 3.0]
 *   Period 18s   → Profile-Max (laenger = besser)
 *   Direction 280° → Midpoint des Default-Swell-Ranges [200, 360]
 *   Wind 0kts    → Ideal-Wind
 */
export function makePerfectSwell(coastFacingDeg = 270): MatchInput {
  // Offshore: Wind kommt vom Land, also windDirectionDeg = opposite(coast).
  const opposite = (coastFacingDeg + 180) % 360;
  return {
    swellHeightM: 1.9,
    swellPeriodS: 18,
    swellDirectionDeg: 280,
    swellEnergyKjm2: 25 * 1.9 * 1.9 * 18,
    windSpeedKts: 0,
    windDirectionDeg: opposite,
    tideHeightM: 1.8,
    tideState: "mid",
    coastFacingDeg,
  };
}

/** Onshore-Sturm: 1m, kurze Periode, hoher Wind direkt vom Meer. */
export function makeOnshoreStorm(coastFacingDeg = 270): MatchInput {
  return {
    swellHeightM: 1.0,
    swellPeriodS: 7,
    swellDirectionDeg: coastFacingDeg,
    swellEnergyKjm2: 25 * 1.0 * 1.0 * 7,
    windSpeedKts: 25,
    windDirectionDeg: coastFacingDeg,
    tideHeightM: 1.5,
    tideState: "mid",
    coastFacingDeg,
  };
}

/** Flat: kein Swell, kein Wind. */
export function makeFlat(coastFacingDeg = 270): MatchInput {
  return {
    swellHeightM: 0.2,
    swellPeriodS: 5,
    swellDirectionDeg: coastFacingDeg,
    swellEnergyKjm2: 25 * 0.2 * 0.2 * 5,
    windSpeedKts: 2,
    windDirectionDeg: coastFacingDeg,
    tideHeightM: 1.5,
    tideState: "mid",
    coastFacingDeg,
  };
}

/** Zu gross fuer den Default-Profile-Range (Default max 3.0m). */
export function makeMassive(coastFacingDeg = 270): MatchInput {
  return {
    swellHeightM: 4.5,
    swellPeriodS: 16,
    swellDirectionDeg: coastFacingDeg,
    swellEnergyKjm2: 25 * 4.5 * 4.5 * 16,
    windSpeedKts: 8,
    windDirectionDeg: (coastFacingDeg + 180) % 360,
    tideHeightM: 2.0,
    tideState: "mid",
    coastFacingDeg,
  };
}

/**
 * Sideshore mit 12kts — innerhalb des sideshore-Limits (Default 15kts),
 * sollte einen yellow/green Status erzeugen.
 */
export function makeSideshoreModerate(coastFacingDeg = 270): MatchInput {
  return {
    swellHeightM: 1.2,
    swellPeriodS: 11,
    swellDirectionDeg: coastFacingDeg,
    swellEnergyKjm2: 25 * 1.2 * 1.2 * 11,
    windSpeedKts: 12,
    // Sideshore-Right: 90° clockwise vom Land-Vektor (opposite).
    windDirectionDeg: ((coastFacingDeg + 180) % 360 + 90) % 360,
    tideHeightM: 1.8,
    tideState: "mid",
    coastFacingDeg,
  };
}

/**
 * Hourly-Forecast-Sequenz: 24h-Lauf an einem Datum, alle Werte synth.
 * Nuetzlich fuer Slot-Builder-Tests.
 */
export function makeHourlyForecast(args: {
  date: Date;
  hours?: number;
  coastFacingDeg?: number;
  point: (hour: number) => MatchInput;
}): Array<MatchInput & { validAt: Date }> {
  const hours = args.hours ?? 24;
  const base = new Date(args.date);
  base.setUTCHours(0, 0, 0, 0);
  const result: Array<MatchInput & { validAt: Date }> = [];
  for (let h = 0; h < hours; h += 1) {
    const validAt = new Date(base.getTime() + h * 60 * 60 * 1000);
    result.push({ ...args.point(h), validAt });
  }
  return result;
}
