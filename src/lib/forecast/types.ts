// Public types shared by all forecast providers and downstream consumers.
//
// A ForecastPoint is a single time-slot snapshot for one spot. Optional fields
// mean "this provider didn't supply it" — downstream code MUST tolerate gaps
// because no single free source covers swell + wind + tide cleanly.

export type TideState = "low" | "mid" | "high";

export interface ForecastPoint {
  validAt: Date;
  swellHeightM?: number;
  swellPeriodS?: number;
  swellDirectionDeg?: number;
  windWaveHeightM?: number;
  windSpeedKts?: number;
  windDirectionDeg?: number;
  tideHeightM?: number;
  tideState?: TideState;
  // Derived swell energy in kJ/m², computed from swellHeightM and
  // swellPeriodS. Providers populate this themselves when both inputs are
  // available.
  swellEnergyKjm2?: number;
}

export interface ForecastFetchArgs {
  lat: number;
  lng: number;
  fromUtc: Date;
  toUtc: Date;
  /**
   * IANA timezone of the spot (e.g. "Europe/Lisbon"). Forwarded by the sync
   * orchestrator. Only relevant for providers that deliver data in
   * spot-local time and must map to UTC internally. Optional — providers
   * that don't need it ignore it.
   */
  timezone?: string | null;
}

export interface ForecastProvider {
  readonly id: string; // "open-meteo-marine" | "stormglass" | "worldtides"
  fetch(args: ForecastFetchArgs): Promise<ForecastPoint[]>;
}
