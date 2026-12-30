import { demoProvider } from "@/lib/demo/forecast";
import { isDemoMode } from "@/lib/demo/mode";

import type { ForecastProvider } from "../types";
import { openMeteoMarineProvider } from "./open-meteo-marine";
import { worldTidesProvider } from "./worldtides";

/** Add your own provider here. */
const PROVIDERS: readonly ForecastProvider[] = [
  openMeteoMarineProvider,
  worldTidesProvider,
];

export function activeProviders(): readonly ForecastProvider[] {
  if (isDemoMode()) return [demoProvider];
  return PROVIDERS.filter((provider) => provider.isEnabled());
}

/** Without one, the tide a user wants at a spot has no effect. */
export function hasTideSource(): boolean {
  return activeProviders().some((provider) => (provider.rank.tide ?? 0) > 0);
}
