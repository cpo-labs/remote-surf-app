"use client";

import { useT } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { convertWindSpeed, type WindUnit } from "@/lib/match/engine";

import { RangeSlider, SingleSlider, StageBody } from "./stage-controls";
import type { WindSectorKey, WizardDraft } from "./types";

export { StageTide } from "./stages-tide-schedule";

// ─── Stage — Location ───────────────────────────────────────────────────────

type StageLocationGeoStatus =
  | "idle"
  | "requesting"
  | "granted"
  | "denied"
  | "unavailable";

type StageLocationSelectionMeta = {
  // selectedSuggestionId und autoSearching/suggestionsCount werden nicht mehr
  // in der Stage-UI angezeigt — OSM-Finder entfernt (2026-05 Feedback).
  // Props bleiben im Typ damit wizard-drawer.tsx ohne Umbau weiterlaeuft;
  // StageLocation liest sie nicht mehr aus.
  selectedSuggestionId: string | null;
  pendingIsCustom: boolean;
  autoSearching: boolean;
  suggestionsCount: number;
  geoStatus: StageLocationGeoStatus;
  onRetryGeolocation: () => void;
};

export function StageLocation({
  draft,
  selectionMeta,
}: {
  draft: WizardDraft;
  setDraft: (patch: Partial<WizardDraft>) => void;
  selectionMeta: StageLocationSelectionMeta;
}) {
  const t = useT();

  const { pendingIsCustom, geoStatus, onRetryGeolocation } = selectionMeta;

  const selectionState: "custom" | "none" =
    pendingIsCustom && draft.location ? "custom" : "none";

  return (
    <StageBody
      headline={t("wizard.stageLocation.headline")}
      info={
        <>
          <p>{t("wizard.stageLocation.lead")}</p>
          <ol className="mt-2 flex flex-col gap-1.5 text-xs">
            <li className="flex items-start gap-2">
              <span
                className="mt-0.5 inline-block w-3 h-4 bg-red-500 flex-shrink-0"
                style={{ clipPath: "polygon(50% 100%, 0 30%, 50% 0, 100% 30%)" }}
              />
              <span>
                <strong>{t("wizard.stageLocation.bulletCustomBold")}</strong>
                {t("wizard.stageLocation.bulletCustomRest")}
              </span>
            </li>
          </ol>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <GeoStatusNotice
          status={geoStatus}
          onRetry={onRetryGeolocation}
        />

        {/* Prominenter Klick-Hinweis — erscheint nur solange noch kein Pin gesetzt */}
        {selectionState === "none" && (
          <div className="rounded-md border-2 border-dashed border-[var(--surf-deep)]/40 dark:border-white/20 px-4 py-3 flex items-center gap-3 bg-[var(--surf-deep)]/5 dark:bg-white/5">
            {/* Fadenkreuz-Icon */}
            <span
              aria-hidden="true"
              className="text-2xl leading-none flex-shrink-0 select-none"
            >
              ✛
            </span>
            <p className="text-sm font-semibold text-[var(--surf-deep)] dark:text-white leading-snug">
              {t("wizard.stageLocation.tapHint")}
            </p>
          </div>
        )}

        {selectionState === "custom" && draft.location && (
          <div className="rounded-md bg-red-50 dark:bg-red-950/40 px-3 py-2 ring-1 ring-red-300 dark:ring-red-800">
            <p className="text-xs font-semibold text-red-900 dark:text-red-100">
              {t("wizard.stageLocation.customSet")}
            </p>
            <p className="text-xs font-mono text-red-700/80 dark:text-red-300/80">
              {draft.location.lat.toFixed(4)}, {draft.location.lng.toFixed(4)}
            </p>
            <p className="text-[10px] text-red-700/70 dark:text-red-300/70 mt-1">
              {t("wizard.stageLocation.customDragHint")}
            </p>
          </div>
        )}
      </div>
    </StageBody>
  );
}

/**
 * Inline-Hint warum die Karte nicht auf den User zentriert ist. Im "idle"- und
 * "granted"-Zustand nichts anzeigen — die zentrierte Karte ist Signal genug.
 */
function GeoStatusNotice({
  status,
  onRetry,
}: {
  status: StageLocationGeoStatus;
  onRetry: () => void;
}) {
  const t = useT();
  if (status === "idle" || status === "granted") return null;

  if (status === "requesting") {
    return (
      <div
        className="rounded-md border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/40 px-3 py-2 text-xs text-sky-800 dark:text-sky-200 flex items-center gap-2"
        role="status"
        aria-live="polite"
      >
        <span
          aria-hidden="true"
          className="inline-block h-3 w-3 rounded-full border-2 border-sky-400 border-t-transparent animate-spin"
        />
        <span>{t("wizard.stageLocation.geoRequesting")}</span>
      </div>
    );
  }

  const message =
    status === "denied"
      ? t("wizard.stageLocation.geoDenied")
      : t("wizard.stageLocation.geoUnavailable");

  return (
    <div
      className="rounded-md border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-100 flex items-center justify-between gap-3"
      role="status"
      aria-live="polite"
    >
      <span>{message}</span>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        className="h-9 min-w-[100px] text-[11px]"
      >
        {t("wizard.stageLocation.geoRetry")}
      </Button>
    </div>
  );
}

// ─── Stage — Name ───────────────────────────────────────────────────────────

export function StageName({
  draft,
  setDraft,
  onContinue,
}: {
  draft: WizardDraft;
  setDraft: (patch: Partial<WizardDraft>) => void;
  onContinue: () => void;
}) {
  const t = useT();
  return (
    <StageBody
      headline={t("wizard.stageName.headline")}
      info={<p>{t("wizard.stageName.lead")}</p>}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor="wizard-name" className="text-xs">
          {t("wizard.stageName.label")}
        </Label>
        <Input
          id="wizard-name"
          value={draft.name}
          onChange={(e) => setDraft({ name: e.target.value })}
          onKeyDown={(e) =>
            e.key === "Enter" && draft.name.trim() && onContinue()
          }
          placeholder={
            draft.location?.suggestedName ?? t("wizard.stageName.placeholder")
          }
          className="h-11 text-base"
          autoFocus
        />
      </div>
    </StageBody>
  );
}

// ─── Kontext-Karte fuer Slider-Stages ────────────────────────────────────────
// Zeigt eine visuelle Referenzskala als kleine Reihe von Orientierungs-Labels.
// Vermeidet Leerflaechenprobleme auf den Slider-Only-Stages (3-6).

type ScaleMark = {
  value: number;
  label: string;
};

function SliderScaleBar({ marks }: { marks: ScaleMark[] }) {
  return (
    <div className="relative flex items-start pt-1 pb-2">
      {/* Horizontale Basislinie */}
      <div className="absolute top-[7px] left-0 right-0 h-[1px] bg-zinc-200 dark:bg-zinc-700" />
      <div className="flex justify-between w-full">
        {marks.map((m) => (
          <div key={m.value} className="flex flex-col items-center gap-1">
            {/* Tick-Marker */}
            <div className="w-[1px] h-2 bg-zinc-300 dark:bg-zinc-600" />
            <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500 leading-none">
              {m.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Stage — Swell-Height ───────────────────────────────────────────────────

const SWELL_HEIGHT_MARKS: ScaleMark[] = [
  { value: 0, label: "0m" },
  { value: 0.5, label: "0.5" },
  { value: 1, label: "1m" },
  { value: 2, label: "2m" },
  { value: 3, label: "3m" },
  { value: 5, label: "5m" },
];

export function StageSwellHeight({
  draft,
  setDraft,
}: {
  draft: WizardDraft;
  setDraft: (patch: Partial<WizardDraft>) => void;
}) {
  const t = useT();
  const { min, max } = draft.conditions.swellHeight;
  return (
    <StageBody
      headline={t("wizard.stageSwellHeight.headline")}
      info={
        <>
          <p>{t("wizard.stageSwellHeight.lead")}</p>
          <p className="mt-1.5">{t("wizard.stageSwellHeight.contextHint")}</p>
        </>
      }
    >
      <div className="flex flex-col gap-5 pb-6">
        <RangeSlider
          value={[min, max]}
          min={0}
          max={5}
          step={0.1}
          onChange={([a, b]) =>
            setDraft({
              conditions: {
                ...draft.conditions,
                swellHeight: { ...draft.conditions.swellHeight, min: a, max: b },
              },
            })
          }
          formatValue={(v) => v.toFixed(1)}
          unit="m"
        />
        <SliderScaleBar marks={SWELL_HEIGHT_MARKS} />
      </div>
    </StageBody>
  );
}

// ─── Stage — Swell-Period ───────────────────────────────────────────────────

const SWELL_PERIOD_MARKS: ScaleMark[] = [
  { value: 4, label: "4s" },
  { value: 8, label: "8s" },
  { value: 12, label: "12s" },
  { value: 16, label: "16s" },
  { value: 20, label: "20s" },
  { value: 25, label: "25s" },
];

export function StageSwellPeriod({
  draft,
  setDraft,
}: {
  draft: WizardDraft;
  setDraft: (patch: Partial<WizardDraft>) => void;
}) {
  const t = useT();
  const { min, max } = draft.conditions.swellPeriod;
  return (
    <StageBody
      headline={t("wizard.stageSwellPeriod.headline")}
      info={
        <>
          <p>{t("wizard.stageSwellPeriod.lead")}</p>
          <p className="mt-1.5">{t("wizard.stageSwellPeriod.contextHint")}</p>
        </>
      }
    >
      <div className="flex flex-col gap-5 pb-6">
        <RangeSlider
          value={[min, max]}
          min={4}
          max={25}
          step={1}
          onChange={([a, b]) =>
            setDraft({
              conditions: { ...draft.conditions, swellPeriod: { min: a, max: b } },
            })
          }
          formatValue={(v) => v.toFixed(0)}
          unit={t("wizard.unitSeconds")}
        />
        <SliderScaleBar marks={SWELL_PERIOD_MARKS} />
      </div>
    </StageBody>
  );
}

// ─── Stage — Swell-Energy ───────────────────────────────────────────────────

const SWELL_ENERGY_MARKS: ScaleMark[] = [
  { value: 0, label: "0" },
  { value: 300, label: "300" },
  { value: 600, label: "600" },
  { value: 1000, label: "1k" },
  { value: 1500, label: "1.5k" },
  { value: 2000, label: "2k" },
];

export function StageSwellEnergy({
  draft,
  setDraft,
}: {
  draft: WizardDraft;
  setDraft: (patch: Partial<WizardDraft>) => void;
}) {
  const t = useT();
  const energy = draft.conditions.swellEnergy;
  const { min, max } = energy;
  return (
    <StageBody
      headline={t("wizard.stageSwellEnergy.headline")}
      info={
        <>
          <p>{t("wizard.stageSwellEnergy.lead")}</p>
          <p className="mt-1.5">{t("wizard.stageSwellEnergy.contextHint")}</p>
        </>
      }
    >
      <div className="flex flex-col gap-5 pb-6">
        <RangeSlider
          value={[min, max]}
          min={0}
          max={2000}
          step={50}
          onChange={([a, b]) =>
            setDraft({
              conditions: {
                ...draft.conditions,
                swellEnergy: { ...energy, min: a, max: b },
              },
            })
          }
          formatValue={(v) => String(Math.round(v))}
          unit="kJ/m²"
        />
        <SliderScaleBar marks={SWELL_ENERGY_MARKS} />
      </div>
    </StageBody>
  );
}

// ─── Stage — Swell-Direction ───────────────────────────────────────────────

const SWELL_DIR_MARKS: ScaleMark[] = [
  { value: 0, label: "0° N" },
  { value: 90, label: "90° O" },
  { value: 180, label: "180° S" },
  { value: 270, label: "270° W" },
  { value: 360, label: "360°" },
];

export function StageSwellDirection({
  draft,
  setDraft,
}: {
  draft: WizardDraft;
  setDraft: (patch: Partial<WizardDraft>) => void;
}) {
  const t = useT();
  const { minDeg: swellMin, maxDeg: swellMax } = draft.conditions.swellDirection;

  function setSwellDirection(a: number, b: number) {
    setDraft({
      conditions: {
        ...draft.conditions,
        swellDirection: { minDeg: a, maxDeg: b },
      },
    });
  }

  return (
    <StageBody
      headline={t("wizard.stageSwellDirection.headline")}
      info={
        <>
          <p>{t("wizard.stageSwellDirection.lead")}</p>
          <p className="mt-1.5">{t("wizard.stageSwellDirection.contextHint")}</p>
        </>
      }
    >
      {/* pb-6 extra Abstand damit der Slider nicht am Footer-Bereich klebt */}
      <div className="flex flex-col gap-5 pb-6">
        <RangeSlider
          value={[swellMin, swellMax]}
          min={0}
          max={360}
          step={5}
          onChange={([a, b]) => setSwellDirection(a, b)}
          formatValue={(v) => v.toFixed(0)}
          unit="°"
        />
        <SliderScaleBar marks={SWELL_DIR_MARKS} />
      </div>
    </StageBody>
  );
}

// ─── Stage — Wind ───────────────────────────────────────────────────────────

type DisplayWindUnit = Exclude<WindUnit, "m/s">;

const WIND_UNIT_OPTIONS: ReadonlyArray<{ value: DisplayWindUnit; label: string }> = [
  { value: "kts", label: "kts" },
  { value: "kmh", label: "km/h" },
  { value: "bft", label: "Bft" },
];

const WIND_UNIT_BOUNDS: Record<DisplayWindUnit, { min: number; max: number; step: number }> = {
  kts: { min: 0, max: 40, step: 1 },
  kmh: { min: 0, max: 75, step: 1 },
  bft: { min: 0, max: 12, step: 1 },
};

type SectorMeta = {
  label: string;
  description: string;
  accent: "emerald" | "amber" | "rose";
};

const SECTOR_ACCENTS: Record<WindSectorKey, "emerald" | "amber" | "rose"> = {
  offshore: "emerald",
  sideshoreLeft: "amber",
  sideshoreRight: "amber",
  onshore: "rose",
};

function buildSectorMeta(
  t: (key: string, params?: Record<string, string | number>) => string,
): Record<WindSectorKey, SectorMeta> {
  return {
    offshore: {
      label: t("wizard.stageWind.sectors.offshoreLabel"),
      description: t("wizard.stageWind.sectors.offshoreDescription"),
      accent: SECTOR_ACCENTS.offshore,
    },
    sideshoreLeft: {
      label: t("wizard.stageWind.sectors.sideshoreLeftLabel"),
      description: t("wizard.stageWind.sectors.sideshoreLeftDescription"),
      accent: SECTOR_ACCENTS.sideshoreLeft,
    },
    sideshoreRight: {
      label: t("wizard.stageWind.sectors.sideshoreRightLabel"),
      description: t("wizard.stageWind.sectors.sideshoreRightDescription"),
      accent: SECTOR_ACCENTS.sideshoreRight,
    },
    onshore: {
      label: t("wizard.stageWind.sectors.onshoreLabel"),
      description: t("wizard.stageWind.sectors.onshoreDescription"),
      accent: SECTOR_ACCENTS.onshore,
    },
  };
}

const SECTOR_TAB_ORDER: ReadonlyArray<WindSectorKey> = [
  "offshore",
  "sideshoreLeft",
  "sideshoreRight",
  "onshore",
];

/**
 * Gibt den numerischen Wert als String zurueck (ohne Einheit) — fuer formatValue.
 */
function formatWindValue(value: number, unit: DisplayWindUnit): string {
  switch (unit) {
    case "kts":
      return value.toFixed(0);
    case "kmh":
      return value.toFixed(0);
    case "bft":
      return String(Math.round(value));
  }
}

/**
 * Liefert die Einheitsbezeichnung als String — fuer das unit-Prop.
 */
function windUnitLabel(unit: DisplayWindUnit): string {
  switch (unit) {
    case "kts":
      return "kts";
    case "kmh":
      return "km/h";
    case "bft":
      return "Bft";
  }
}

/**
 * Default Wind-Sektor-Limits in der jeweiligen Anzeige-Einheit. Wird genutzt
 * wenn das Profil noch keine `maxBySector` traegt (legacy).
 */
function defaultSectorLimits(unit: DisplayWindUnit): Record<WindSectorKey, number> {
  const inKts: Record<WindSectorKey, number> = {
    offshore: 25,
    sideshoreLeft: 12,
    sideshoreRight: 12,
    onshore: 8,
  };
  if (unit === "kts") return inKts;
  return {
    offshore: Math.round(convertWindSpeed(inKts.offshore, "kts", unit)),
    sideshoreLeft: Math.round(convertWindSpeed(inKts.sideshoreLeft, "kts", unit)),
    sideshoreRight: Math.round(convertWindSpeed(inKts.sideshoreRight, "kts", unit)),
    onshore: Math.round(convertWindSpeed(inKts.onshore, "kts", unit)),
  };
}

function tabAccentClasses(
  accent: "emerald" | "amber" | "rose",
  active: boolean,
): string {
  if (!active) {
    return "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 ring-zinc-200 dark:ring-zinc-700 hover:bg-zinc-200 dark:hover:bg-zinc-700";
  }
  switch (accent) {
    case "emerald":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-500/40";
    case "amber":
      return "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-500/40";
    case "rose":
      return "bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-rose-500/40";
  }
}

export function StageWind({
  draft,
  setDraft,
  activeSector,
  setActiveSector,
}: {
  draft: WizardDraft;
  setDraft: (patch: Partial<WizardDraft>) => void;
  activeSector: WindSectorKey;
  setActiveSector: (s: WindSectorKey) => void;
}) {
  const t = useT();
  const SECTOR_META = buildSectorMeta(t);
  const wind = draft.conditions.wind;

  const displayUnit: DisplayWindUnit = wind.unit === "m/s" ? "kts" : wind.unit;
  const bounds = WIND_UNIT_BOUNDS[displayUnit];

  const sectorDefaults = defaultSectorLimits(displayUnit);
  const sectorSource = wind.maxBySector;
  const useSource = sectorSource !== undefined && wind.unit !== "m/s";
  const sectorValues: Record<WindSectorKey, number> = {
    offshore: useSource ? sectorSource.offshore : sectorDefaults.offshore,
    sideshoreLeft: useSource ? sectorSource.sideshoreLeft : sectorDefaults.sideshoreLeft,
    sideshoreRight: useSource ? sectorSource.sideshoreRight : sectorDefaults.sideshoreRight,
    onshore: useSource ? sectorSource.onshore : sectorDefaults.onshore,
  };

  function patchSector(patch: Partial<Record<WindSectorKey, number>>) {
    const next: Record<WindSectorKey, number> = {
      offshore: patch.offshore ?? sectorValues.offshore,
      sideshoreLeft: patch.sideshoreLeft ?? sectorValues.sideshoreLeft,
      sideshoreRight: patch.sideshoreRight ?? sectorValues.sideshoreRight,
      onshore: patch.onshore ?? sectorValues.onshore,
    };
    setDraft({
      conditions: {
        ...draft.conditions,
        wind: {
          ...wind,
          unit: displayUnit,
          maxBySector: next,
        },
      },
    });
  }

  function setUnit(nextUnit: DisplayWindUnit) {
    if (nextUnit === displayUnit && wind.unit !== "m/s") return;
    const convert = (v: number): number => {
      const out = convertWindSpeed(v, displayUnit, nextUnit);
      const bnds = WIND_UNIT_BOUNDS[nextUnit];
      const clamped = Math.min(bnds.max, Math.max(bnds.min, out));
      return Math.round(clamped);
    };
    setDraft({
      conditions: {
        ...draft.conditions,
        wind: {
          ...wind,
          unit: nextUnit,
          maxBySector: {
            offshore: convert(sectorValues.offshore),
            sideshoreLeft: convert(sectorValues.sideshoreLeft),
            sideshoreRight: convert(sectorValues.sideshoreRight),
            onshore: convert(sectorValues.onshore),
          },
        },
      },
    });
  }

  const activeMeta = SECTOR_META[activeSector];
  const activeValue = sectorValues[activeSector];

  return (
    <StageBody
      headline={t("wizard.stageWind.headline")}
      info={
        <>
          <p>{t("wizard.stageWind.lead")}</p>
          <ul className="mt-2 flex flex-col gap-1 text-xs">
            <li>
              <strong className="text-emerald-700 dark:text-emerald-300">
                {t("wizard.stageWind.sectors.offshoreLabel")}:
              </strong>{" "}
              {t("wizard.stageWind.sectors.offshoreDescription")}
            </li>
            <li>
              <strong className="text-amber-700 dark:text-amber-300">
                {t("wizard.stageWind.sectors.sideshoreLeftLabel")}:
              </strong>{" "}
              {t("wizard.stageWind.sectors.sideshoreLeftDescription")}
            </li>
            <li>
              <strong className="text-amber-700 dark:text-amber-300">
                {t("wizard.stageWind.sectors.sideshoreRightLabel")}:
              </strong>{" "}
              {t("wizard.stageWind.sectors.sideshoreRightDescription")}
            </li>
            <li>
              <strong className="text-rose-700 dark:text-rose-300">
                {t("wizard.stageWind.sectors.onshoreLabel")}:
              </strong>{" "}
              {t("wizard.stageWind.sectors.onshoreDescription")}
            </li>
          </ul>
        </>
      }
    >
      <div className="flex flex-col gap-3 pb-6">
        {/* Sektor-Tabs — EINE Reihe, 4 Tabs nebeneinander.
            Auf 320px: text-[11px], knappes Padding, min-h-[44px] fuer Touch. */}
        <div className="grid grid-cols-4 gap-1">
          {SECTOR_TAB_ORDER.map((key) => {
            const meta = SECTOR_META[key];
            const active = key === activeSector;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveSector(key)}
                aria-pressed={active}
                className={`flex flex-col items-center justify-center gap-0.5 px-1 py-2 rounded-md ring-1 ring-inset transition-colors text-center min-h-[44px] ${tabAccentClasses(meta.accent, active)}`}
              >
                {/* Sektorname — ggf. 2-zeilig bei langen Labels */}
                <span className="text-[11px] font-semibold leading-tight break-words hyphens-auto w-full text-center">
                  {meta.label}
                </span>
                {/* Aktueller Wert sehr kompakt */}
                <span className="text-[10px] font-mono opacity-70 leading-none">
                  {formatWindValue(sectorValues[key], displayUnit)}
                  <span className="font-sans">{" "}{windUnitLabel(displayUnit)}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Slider fuer den aktiven Sektor — direkt unter den Tabs, kein Scrollen */}
        <div
          className={`rounded-md ring-1 ring-inset px-4 py-4 transition-colors ${
            activeMeta.accent === "emerald"
              ? "ring-emerald-500/20 bg-emerald-50/60 dark:bg-emerald-950/20"
              : activeMeta.accent === "amber"
                ? "ring-amber-500/20 bg-amber-50/60 dark:bg-amber-950/20"
                : "ring-rose-500/20 bg-rose-50/60 dark:bg-rose-950/20"
          }`}
        >
          <SingleSlider
            label={activeMeta.label}
            value={activeValue}
            min={bounds.min}
            max={bounds.max}
            step={bounds.step}
            onChange={(v) =>
              patchSector({
                [activeSector]: displayUnit === "bft" ? Math.round(v) : v,
              })
            }
            formatValue={(v) => formatWindValue(v, displayUnit)}
            unit={windUnitLabel(displayUnit)}
          />
        </div>

        {/* Einheiten-Wahl — kompakt, sekundaer */}
        <div className="flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-wider text-zinc-400 dark:text-zinc-500 shrink-0">
            {t("wizard.stageWind.unitLabel")}
          </span>
          <div className="flex gap-1">
            {WIND_UNIT_OPTIONS.map((opt) => {
              const active = opt.value === displayUnit;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setUnit(opt.value)}
                  aria-pressed={active}
                  className={`text-[11px] font-semibold px-3 py-2 rounded ring-1 ring-inset transition-colors min-h-[40px] ${
                    active
                      ? "bg-[var(--surf-deep)] text-white ring-[var(--surf-deep)]"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 ring-zinc-200 dark:ring-zinc-700 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </StageBody>
  );
}

// ─── Final Save Button ──────────────────────────────────────────────────────

export function FinalSaveButton({
  onSave,
  isPending,
  label,
}: {
  onSave: () => void;
  isPending: boolean;
  label: string;
}) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onSave}
      disabled={isPending}
      className="ink-stamp ink-stamp-sm bg-[var(--volcom-yellow)] text-[var(--stone)] min-h-[44px]"
    >
      {isPending ? t("wizard.saving") : label}
    </button>
  );
}
