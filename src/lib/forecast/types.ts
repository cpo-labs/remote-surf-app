import type { TideState } from "@/lib/match/types";

/**
 * Forecast for one spot at one hour. Every value is optional because no free
 * source covers swell, wind and tide alike. Missing means unknown, not zero.
 */
export interface ForecastPoint {
  validAt: Date;
  swellHeightM?: number;
  swellPeriodS?: number;
  /** Direction the swell comes from, in degrees. */
  swellDirectionDeg?: number;
  swellEnergyKjm2?: number;
  windSpeedKts?: number;
  /** Direction the wind comes from, in degrees. */
  windDirectionDeg?: number;
  /** Height above chart datum. */
  tideHeightM?: number;
  tideState?: TideState;
}

export interface ForecastFetchArgs {
  lat: number;
  lng: number;
  fromUtc: Date;
  toUtc: Date;
}

/** Values that belong together and should come from the same source. */
export type FieldGroup = "swell" | "wind" | "tide";

/**
 * A forecast source. To add your own, implement this interface and list the
 * object in `providers/index.ts`.
 */
export interface ForecastProvider {
  /** Stored with every row. Changing it orphans the rows already saved. */
  readonly id: string;
  /**
   * Which provider wins when several deliver the same value for the same
   * hour. Higher wins, a missing group counts as 0.
   */
  readonly rank: Partial<Record<FieldGroup, number>>;
  /**
   * Time between two fetches for the same spot. Sync requests in between use
   * what is stored. Set it high if every request costs money.
   */
  readonly minIntervalMinutes: number;
  /** False skips the provider, e.g. because its API key is not set. */
  isEnabled(): boolean;
  /** Hourly points in UTC. Throw on failure, other providers keep running. */
  fetch(args: ForecastFetchArgs): Promise<ForecastPoint[]>;
}
