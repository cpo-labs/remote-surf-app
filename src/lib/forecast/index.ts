// Public barrel exports for the forecast module.

export type {
  ForecastFetchArgs,
  ForecastPoint,
  ForecastProvider,
  TideState,
} from "./types";

export {
  fetchOpenMeteoMarine,
  openMeteoMarineProvider,
} from "./providers/open-meteo-marine";

export { fetchWorldtides, worldtidesProvider } from "./providers/worldtides";

export { fetchStormglass, stormglassProvider } from "./providers/stormglass";

export { persistSnapshots } from "./persist";
export type { PersistArgs } from "./persist";

export { syncForecastForSpot } from "./sync";
export type { SyncArgs, SyncResult } from "./sync";

export { computeSwellEnergyKjm2 } from "./energy";

export {
  fetchSunTimesNear,
  persistSunTimes,
  syncSunTimesForSpot,
} from "./sun-times";
export type {
  SunTimeEntry,
  SunTimeFetchArgs,
  SyncSunTimesArgs,
  SyncSunTimesResult,
  PersistSunTimesArgs,
} from "./sun-times";
