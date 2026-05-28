import type { ConditionsProfileJSON } from "@/lib/db/schema";

export type WizardStage =
  | "location"
  | "name"
  | "swell-height"
  | "swell-period"
  | "swell-energy"
  | "swell-direction"
  | "wind"
  | "tide";

export const STAGE_ORDER: WizardStage[] = [
  "location",
  "name",
  "swell-height",
  "swell-period",
  "swell-energy",
  "swell-direction",
  "wind",
  "tide",
];

/**
 * Translation key for each stage. The UI calls `t(STAGE_LABEL_KEYS[stage])`.
 * Raw German labels used to live here; they moved into `wizard.stages.*` in
 * `src/lib/i18n/de.json` / `en.json` once i18n was introduced.
 */
export const STAGE_LABEL_KEYS: Record<WizardStage, string> = {
  location: "wizard.stages.location",
  name: "wizard.stages.name",
  "swell-height": "wizard.stages.swellHeight",
  "swell-period": "wizard.stages.swellPeriod",
  "swell-energy": "wizard.stages.swellEnergy",
  "swell-direction": "wizard.stages.swellDirection",
  wind: "wizard.stages.wind",
  tide: "wizard.stages.tide",
};

export type WindSectorKey =
  | "offshore"
  | "sideshoreLeft"
  | "sideshoreRight"
  | "onshore";

export type WizardMode =
  | { kind: "create" }
  | { kind: "edit"; spotId: string };

/**
 * Slim wizard draft. Area assignment is handled by auto-discovery after the
 * spot is saved, not inside the wizard itself.
 */
export type WizardDraft = {
  location: { lat: number; lng: number; suggestedName?: string } | null;
  name: string;
  conditions: ConditionsProfileJSON;
};

export const WIZARD_EVENT = "remote-surf:open-wizard";

export type WizardEventDetail = {
  spotId?: string;
  initialStage?: WizardStage;
  prefilled?: {
    name?: string;
    lat?: number;
    lng?: number;
    conditions?: ConditionsProfileJSON;
  };
};
