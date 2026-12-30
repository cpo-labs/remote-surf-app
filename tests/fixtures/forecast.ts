import type { MatchInput } from "@/lib/match/types";

/** Right in the middle of DEFAULT_PROFILE, so the score is close to 100. */
export function makePerfectSwell(coastFacingDeg = 270): MatchInput {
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

/** Short period and strong wind straight from the sea. */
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

/** No swell, no wind. */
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

/** Bigger than DEFAULT_PROFILE allows. */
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

/** 12 kts across the beach, below the default limit of 15. */
export function makeSideshoreModerate(coastFacingDeg = 270): MatchInput {
  return {
    swellHeightM: 1.2,
    swellPeriodS: 11,
    swellDirectionDeg: coastFacingDeg,
    swellEnergyKjm2: 25 * 1.2 * 1.2 * 11,
    windSpeedKts: 12,
    windDirectionDeg: ((coastFacingDeg + 180) % 360 + 90) % 360,
    tideHeightM: 1.8,
    tideState: "mid",
    coastFacingDeg,
  };
}

/** One point per hour of the given day, starting at midnight UTC. */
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
