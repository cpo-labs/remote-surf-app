// Barrel-Export der Match-Engine.
export {
  convertWindSpeed,
  matchPointAgainstProfile,
  windSector,
  TIDE_SUB_STATE_APPROX_M,
} from "./engine";
export type { WindSector, WindUnit } from "./engine";
export { buildSlotsFromForecast } from "./slots";
export type { TideRange } from "./engine";
export type {
  ConditionsProfileJSON,
  MatchInput,
  MatchPointFn,
  MatchReasoning,
  MatchResult,
  MatchStatus,
} from "./types";
export type { Slot } from "./slots";
