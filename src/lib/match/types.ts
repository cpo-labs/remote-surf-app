export type MatchStatus = "green" | "yellow" | "red";

export type TideState = "low" | "mid" | "high";

/** Forecast values for one hour. Missing values count as unknown. */
export interface MatchInput {
  swellHeightM?: number;
  swellPeriodS?: number;
  swellDirectionDeg?: number;
  /** Derived from height and period when missing. */
  swellEnergyKjm2?: number;
  windSpeedKts?: number;
  windDirectionDeg?: number;
  tideHeightM?: number;
  tideState?: TideState;
  /** Direction the beach looks out to sea. Defaults to west. */
  coastFacingDeg?: number;
}

/**
 * Reasons start with a stable prefix (`swellHeight`, `windSpeed`, ...) that
 * the UI maps to a translated text, see lib/spots/insight-core.ts.
 */
export interface MatchReasoning {
  /** Violated limits. One of these is enough for red. */
  failed: string[];
  /** Near misses. Each one lowers the score. */
  warnings: string[];
}

export interface MatchResult {
  status: MatchStatus;
  /** 0 to 100. */
  score: number;
  reasoning: MatchReasoning;
}

/** Typical water levels at a spot, as percentiles of the measured heights. */
export interface TideRange {
  p10: number;
  p30: number;
  p50: number;
  p70: number;
  p90: number;
}
