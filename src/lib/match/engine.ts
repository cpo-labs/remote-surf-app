import { computeSwellEnergyKjm2 } from "@/lib/forecast/energy";
import {
  ALL_TIDE_SUB_STATES,
  type ConditionsProfileJSON,
  type TideSubState,
  type WindSector,
} from "@/lib/profiles/types";

import {
  angleDistance,
  distanceToRange,
  normalizeDeg,
  rangeMidpoint,
} from "./angles";
import type {
  MatchInput,
  MatchReasoning,
  MatchResult,
  MatchStatus,
  TideRange,
} from "./types";
import { convertWindSpeed, toMeters } from "./units";

/** West, the most common case on the European Atlantic coast. */
export const DEFAULT_COAST_FACING_DEG = 270;

/** From this score on a session is green, from the second one on yellow. */
const GREEN_FROM = 75;
const YELLOW_FROM = 40;

/** Points lost per warning. */
const WARNING_PENALTY = 15;

/**
 * Points lost for the distance to the ideal session: no wind, wave height
 * and direction in the middle of the range, period at its upper end. Without
 * this every hour inside the limits would score 100 and two good spots could
 * not be ranked. The caps add up to 100.
 */
const IDEAL_PENALTY = {
  windPerKt: { rate: 2.5, cap: 50 },
  heightPerM: { rate: 10, cap: 15 },
  periodPerS: { rate: 2, cap: 20 },
  directionPerDeg: { rate: 0.15, cap: 15 },
} as const;

/** Slightly above a limit is a warning, further above it fails. */
const SOFT_TOLERANCE = 0.1;

/** Swell this far outside the wanted range still wraps into most spots. */
const SWELL_DIRECTION_FREE_DEG = 45;
/** Beyond this it comes from behind the spot. */
const SWELL_DIRECTION_FAIL_DEG = 90;

/** Water levels to assume when nothing was measured at the spot yet. */
const TIDE_FALLBACK_M: Record<TideSubState, number> = {
  "low-low": 0.2,
  "low-mid": 0.8,
  mid: 1.5,
  "mid-high": 2.2,
  "high-high": 3.0,
};

const TIDE_PERCENTILE: Record<TideSubState, keyof TideRange> = {
  "low-low": "p10",
  "low-mid": "p30",
  mid: "p50",
  "mid-high": "p70",
  "high-high": "p90",
};

/**
 * Where the wind comes from, seen from the beach. Both angles are bearings:
 * `windDirectionDeg` is where the wind comes from, `coastFacingDeg` where the
 * beach looks. A west-facing beach (270) has its land in the east (90), so
 * wind from around 90 is offshore.
 */
export function windSector(
  windDirectionDeg: number,
  coastFacingDeg: number,
): WindSector {
  // Without a direction assume the worst, so bad data never lifts the limit.
  if (!Number.isFinite(windDirectionDeg) || !Number.isFinite(coastFacingDeg)) {
    return "onshore";
  }
  const fromLand = normalizeDeg(windDirectionDeg - coastFacingDeg - 180);
  if (fromLand < 45 || fromLand > 315) return "offshore";
  if (fromLand >= 135 && fromLand <= 225) return "onshore";
  return fromLand < 180 ? "sideshoreRight" : "sideshoreLeft";
}

/** Rates one forecast hour against the wanted conditions. Pure function. */
export function matchPointAgainstProfile(
  point: MatchInput,
  profile: ConditionsProfileJSON,
  tideRange?: TideRange,
): MatchResult {
  const known = definedNumbers(point);
  if (Object.keys(known).length === 0 && !point.tideState) {
    return red("no forecast data");
  }
  if (known.swellHeightM === undefined || known.swellPeriodS === undefined) {
    return red("missing essential swell data (height + period)");
  }

  const reasoning: MatchReasoning = { failed: [], warnings: [] };
  checkSwellHeight(known.swellHeightM, profile, reasoning);
  checkSwellPeriod(known.swellPeriodS, profile, reasoning);
  checkSwellEnergy(known, profile, reasoning);
  checkSwellDirection(known.swellDirectionDeg, profile, reasoning);
  checkWind(known, profile, reasoning);
  checkTide({ ...known, tideState: point.tideState }, profile, reasoning, tideRange);

  const score =
    reasoning.failed.length > 0
      ? 0
      : Math.max(
          0,
          Math.round(
            100 -
              reasoning.warnings.length * WARNING_PENALTY -
              distanceFromIdeal(known, profile),
          ),
        );
  return { status: statusFor(score), score, reasoning };
}

type KnownNumbers = Partial<
  Record<Exclude<keyof MatchInput, "tideState" | "coastFacingDeg">, number>
> & { coastFacingDeg?: number };

/** Drops undefined and NaN, so the checks below only see real values. */
function definedNumbers(point: MatchInput): KnownNumbers {
  const { coastFacingDeg, ...values } = point;
  const known = Object.fromEntries(
    Object.entries(values).filter(
      ([, value]) => typeof value === "number" && Number.isFinite(value),
    ),
  ) as KnownNumbers;
  if (Object.keys(known).length > 0) known.coastFacingDeg = coastFacingDeg;
  return known;
}

function red(reason: string): MatchResult {
  return { status: "red", score: 0, reasoning: { failed: [reason], warnings: [] } };
}

function statusFor(score: number): MatchStatus {
  if (score >= GREEN_FROM) return "green";
  return score >= YELLOW_FROM ? "yellow" : "red";
}

function distanceFromIdeal(
  point: KnownNumbers,
  profile: ConditionsProfileJSON,
): number {
  const penalty = (
    deviation: number | undefined,
    { rate, cap }: { rate: number; cap: number },
  ) => (deviation === undefined ? 0 : Math.min(cap, Math.max(0, deviation) * rate));

  const { min, max, unit } = profile.swellHeight;
  const idealHeightM = toMeters((min + max) / 2, unit);
  const { swellHeightM, swellPeriodS, swellDirectionDeg, windSpeedKts } = point;

  return (
    penalty(windSpeedKts, IDEAL_PENALTY.windPerKt) +
    penalty(
      swellHeightM === undefined
        ? undefined
        : Math.abs(swellHeightM - idealHeightM),
      IDEAL_PENALTY.heightPerM,
    ) +
    penalty(
      swellPeriodS === undefined
        ? undefined
        : profile.swellPeriod.max - swellPeriodS,
      IDEAL_PENALTY.periodPerS,
    ) +
    penalty(
      swellDirectionDeg === undefined
        ? undefined
        : angleDistance(swellDirectionDeg, rangeMidpoint(profile.swellDirection)),
      IDEAL_PENALTY.directionPerDeg,
    )
  );
}

function checkSwellHeight(
  heightM: number,
  { swellHeight }: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  const min = toMeters(swellHeight.min, swellHeight.unit);
  const max = toMeters(swellHeight.max, swellHeight.unit);
  if (heightM < min || heightM > max) {
    reasoning.failed.push(
      `swellHeight ${heightM.toFixed(2)}m outside [${min.toFixed(2)}, ${max.toFixed(2)}]m`,
    );
  }
}

function checkSwellPeriod(
  periodS: number,
  { swellPeriod: { min, max } }: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  if (periodS < min || periodS > max) {
    reasoning.failed.push(`swellPeriod ${periodS}s outside [${min}, ${max}]s`);
  }
}

function checkSwellEnergy(
  point: KnownNumbers,
  { swellEnergy: { min, max, unit } }: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  const energy =
    point.swellEnergyKjm2 ??
    computeSwellEnergyKjm2(point.swellHeightM, point.swellPeriodS);
  if (energy === undefined || (energy >= min && energy <= max)) return;

  const limit = energy > max ? max : min;
  const withinTolerance = Math.abs(energy - limit) <= limit * SOFT_TOLERANCE;
  reasoning[withinTolerance ? "warnings" : "failed"].push(
    `swellEnergy ${Math.round(energy)} outside [${min}, ${max}] ${unit}`,
  );
}

function checkSwellDirection(
  directionDeg: number | undefined,
  { swellDirection }: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  if (directionDeg === undefined) return;
  const off = distanceToRange(directionDeg, swellDirection);
  if (off <= SWELL_DIRECTION_FREE_DEG) return;
  reasoning[off <= SWELL_DIRECTION_FAIL_DEG ? "warnings" : "failed"].push(
    `swellDirection ${directionDeg}° is ${off.toFixed(0)}° outside [${swellDirection.minDeg}, ${swellDirection.maxDeg}]`,
  );
}

function checkWind(
  point: KnownNumbers,
  { wind }: ConditionsProfileJSON,
  reasoning: MatchReasoning,
): void {
  if (point.windSpeedKts === undefined) {
    // Wind models end earlier than wave models. Later days would all be red
    // if that failed, so it only costs points.
    reasoning.warnings.push("wind unknown");
    return;
  }
  const sector = windSector(
    point.windDirectionDeg ?? Number.NaN,
    point.coastFacingDeg ?? DEFAULT_COAST_FACING_DEG,
  );
  const max = convertWindSpeed(wind.maxBySector[sector], wind.unit, "kts");
  if (point.windSpeedKts <= max) return;
  const withinTolerance = point.windSpeedKts - max <= max * SOFT_TOLERANCE;
  reasoning[withinTolerance ? "warnings" : "failed"].push(
    `windSpeed ${point.windSpeedKts.toFixed(1)}kts above ${sector} limit ${max.toFixed(1)}kts`,
  );
}

/** Tide only ever warns. A slightly wrong tide should not kill a good day. */
function checkTide(
  point: KnownNumbers & Pick<MatchInput, "tideState">,
  { tide }: ConditionsProfileJSON,
  reasoning: MatchReasoning,
  tideRange?: TideRange,
): void {
  const subState = tideSubStateOf(point, tideRange);
  if (subState === undefined) return;

  const wanted = tide.preferredSubStates;
  if (wanted.length > 0 && !wanted.includes(subState)) {
    reasoning.warnings.push(`tide ${subState} not in [${wanted.join(", ")}]`);
  }
}

function tideSubStateOf(
  point: Pick<MatchInput, "tideHeightM" | "tideState">,
  tideRange?: TideRange,
): TideSubState | undefined {
  const { tideHeightM, tideState } = point;
  if (tideHeightM !== undefined) {
    const distance = (state: TideSubState) =>
      Math.abs(
        tideHeightM -
          (tideRange?.[TIDE_PERCENTILE[state]] ?? TIDE_FALLBACK_M[state]),
      );
    return ALL_TIDE_SUB_STATES.reduce((best, state) =>
      distance(state) < distance(best) ? state : best,
    );
  }
  if (tideState === "low") return "low-low";
  if (tideState === "high") return "high-high";
  return tideState;
}
