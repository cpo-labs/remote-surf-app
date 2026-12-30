"use client";

import { Check, LocateFixed } from "lucide-react";
import { useState } from "react";

import { Slider } from "@/components/ui/slider";
import { formatNumber } from "@/lib/format";
import type { LatLng } from "@/lib/geo";
import { useLocale, useT } from "@/lib/i18n/provider";
import {
  compassLabel,
  normalizeDeg,
  rangeMidpoint,
  rangeWidth,
} from "@/lib/match/angles";
import { convertWindSpeed } from "@/lib/match/units";
import type {
  ConditionsProfileJSON,
  TideSubState,
  WindSector,
  WindUnit,
} from "@/lib/profiles/types";

export interface SpotDraft {
  position: LatLng | null;
  name: string;
  coastFacingDeg: number;
  conditions: ConditionsProfileJSON;
}

interface StepProps {
  draft: SpotDraft;
  onChange: (patch: Partial<SpotDraft>) => void;
}

/** Sets one section of the conditions and keeps the others. */
function useConditions({ draft, onChange }: StepProps) {
  return (patch: Partial<ConditionsProfileJSON>) =>
    onChange({ conditions: { ...draft.conditions, ...patch } });
}

function MoreInfo({ children }: { children: string }) {
  const t = useT();
  return (
    <details className="mt-6 border-t border-line pt-3 text-sm">
      <summary className="font-medium">{t("wizard.more")}</summary>
      <p className="mt-2 text-muted">{children}</p>
    </details>
  );
}

export function LocationStep({
  draft,
  onChange,
  canMove,
  onLocate,
}: StepProps & {
  canMove: boolean;
  onLocate: (position: LatLng) => void;
}) {
  const t = useT();
  const [locateFailed, setLocateFailed] = useState(false);

  function locate() {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocateFailed(false);
        onLocate({ lat: coords.latitude, lng: coords.longitude });
      },
      () => setLocateFailed(true),
      { maximumAge: 60_000, timeout: 8_000 },
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {canMove ? (
        <>
          <p className="notice">
            {draft.position
              ? t("wizard.location.picked")
              : t("wizard.location.hint")}
          </p>
          <button
            type="button"
            onClick={locate}
            className="choice self-start normal-case"
          >
            <LocateFixed className="size-4" aria-hidden="true" />
            {t("wizard.location.locate")}
          </button>
          {locateFailed ? (
            <p className="text-sm text-danger" role="alert">
              {t("wizard.location.locateFailed")}
            </p>
          ) : null}
        </>
      ) : null}
      <label className="flex flex-col gap-2">
        <span className="label">{t("wizard.location.name")}</span>
        <input
          className="field"
          value={draft.name}
          maxLength={80}
          placeholder={t("wizard.location.namePlaceholder")}
          onChange={(event) => onChange({ name: event.target.value })}
        />
      </label>
    </div>
  );
}

export function WavesStep(props: StepProps) {
  const t = useT();
  const locale = useLocale();
  const change = useConditions(props);
  const { swellHeight, swellPeriod, swellEnergy } = props.draft.conditions;
  return (
    <div className="flex flex-col gap-6">
      <Slider
        label={t("wizard.waves.height")}
        value={[swellHeight.min, swellHeight.max]}
        onChange={([min = 0, max = 0]) =>
          change({ swellHeight: { ...swellHeight, min, max } })
        }
        format={(v) => formatNumber(v, 1, locale)}
        unit={swellHeight.unit}
        min={0}
        max={6}
        step={0.1}
      />
      <Slider
        label={t("wizard.waves.period")}
        value={[swellPeriod.min, swellPeriod.max]}
        onChange={([min = 0, max = 0]) => change({ swellPeriod: { min, max } })}
        format={String}
        unit="s"
        min={4}
        max={22}
        step={1}
      />
      <Slider
        label={t("wizard.waves.energy")}
        value={[swellEnergy.min, swellEnergy.max]}
        onChange={([min = 0, max = 0]) =>
          change({ swellEnergy: { ...swellEnergy, min, max } })
        }
        format={String}
        unit={swellEnergy.unit}
        min={0}
        max={4000}
        step={50}
      />
      <MoreInfo>{t("wizard.waves.info")}</MoreInfo>
    </div>
  );
}

export function DirectionStep(props: StepProps) {
  const t = useT();
  const { draft, onChange } = props;
  const { conditions, coastFacingDeg } = draft;
  const swellFrom = Math.round(rangeMidpoint(conditions.swellDirection));
  const spread = Math.round(rangeWidth(conditions.swellDirection) / 2);
  const swellWindow = (center: number, tolerance: number) => ({
    minDeg: normalizeDeg(center - tolerance),
    maxDeg: normalizeDeg(center + tolerance),
  });
  const withCompass = (deg: number) => `${deg}° ${compassLabel(deg)}`;

  return (
    <div className="flex flex-col gap-6">
      <Slider
        label={t("wizard.direction.beach")}
        value={coastFacingDeg}
        onChange={(next) =>
          onChange({
            coastFacingDeg: next,
            // Turning the beach turns the swell window with it.
            conditions: {
              ...conditions,
              swellDirection: swellWindow(
                swellFrom + next - coastFacingDeg,
                spread,
              ),
            },
          })
        }
        format={withCompass}
        min={0}
        max={355}
        step={5}
      />
      <Slider
        label={t("wizard.direction.swell")}
        value={swellFrom}
        onChange={(next) =>
          onChange({
            conditions: {
              ...conditions,
              swellDirection: swellWindow(next, spread),
            },
          })
        }
        format={withCompass}
        min={0}
        max={355}
        step={5}
      />
      <Slider
        label={t("wizard.direction.spread")}
        value={spread}
        onChange={(next) =>
          onChange({
            conditions: {
              ...conditions,
              swellDirection: swellWindow(swellFrom, next),
            },
          })
        }
        format={(v) => `± ${v}°`}
        min={10}
        max={90}
        step={5}
      />
      <MoreInfo>{t("wizard.direction.info")}</MoreInfo>
    </div>
  );
}

const SECTORS: readonly WindSector[] = [
  "offshore",
  "sideshoreLeft",
  "sideshoreRight",
  "onshore",
];

const WIND_UNITS: ReadonlyArray<{ unit: WindUnit; label: string; max: number }> = [
  { unit: "kts", label: "kts", max: 40 },
  { unit: "kmh", label: "km/h", max: 75 },
  { unit: "m/s", label: "m/s", max: 20 },
  { unit: "bft", label: "Bft", max: 9 },
];

export function WindStep({
  sector,
  onSectorChange,
  ...props
}: StepProps & {
  /** The sector shown on the map. */
  sector: WindSector;
  onSectorChange: (sector: WindSector) => void;
}) {
  const t = useT();
  const change = useConditions(props);
  const { wind } = props.draft.conditions;
  const scale = WIND_UNITS.find(({ unit }) => unit === wind.unit);

  function changeUnit(unit: WindUnit, max: number) {
    const convert = (value: number) =>
      Math.min(max, Math.round(convertWindSpeed(value, wind.unit, unit)));
    change({
      wind: {
        unit,
        maxBySector: {
          offshore: convert(wind.maxBySector.offshore),
          sideshoreLeft: convert(wind.maxBySector.sideshoreLeft),
          sideshoreRight: convert(wind.maxBySector.sideshoreRight),
          onshore: convert(wind.maxBySector.onshore),
        },
      },
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div
        role="radiogroup"
        aria-label={t("wizard.wind.unit")}
        className="flex gap-1.5"
      >
        {WIND_UNITS.map(({ unit, label, max }) => (
          <button
            key={unit}
            type="button"
            role="radio"
            aria-checked={unit === wind.unit}
            onClick={() => changeUnit(unit, max)}
            className="choice normal-case"
          >
            {label}
          </button>
        ))}
      </div>
      {SECTORS.map((key) => (
        <div
          key={key}
          // Working on a sector shows it on the map, by touch and keyboard.
          onPointerDownCapture={() => onSectorChange(key)}
          onFocusCapture={() => onSectorChange(key)}
          className={
            key === sector
              ? "border-l-4 border-sun pl-4"
              : "border-l-4 border-line pl-4"
          }
        >
          <Slider
            label={t(`wizard.wind.${key}`)}
            value={wind.maxBySector[key]}
            onChange={(next) =>
              change({
                wind: {
                  ...wind,
                  maxBySector: { ...wind.maxBySector, [key]: next },
                },
              })
            }
            format={(v) => `${t("wizard.wind.limit")} ${v}`}
            unit={scale?.label}
            min={0}
            max={scale?.max ?? 40}
            step={1}
          />
          <p className="text-sm text-muted">{t(`wizard.wind.${key}Hint`)}</p>
        </div>
      ))}
    </div>
  );
}

const TIDES = [
  { state: "low-low", key: "lowLow" },
  { state: "low-mid", key: "lowMid" },
  { state: "mid", key: "mid" },
  { state: "mid-high", key: "midHigh" },
  { state: "high-high", key: "highHigh" },
] as const satisfies ReadonlyArray<{ state: TideSubState; key: string }>;

export function TideStep({
  hasTideSource,
  ...props
}: StepProps & { hasTideSource: boolean }) {
  const t = useT();
  const change = useConditions(props);
  const wanted = props.draft.conditions.tide.preferredSubStates;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted">{t("wizard.tide.hint")}</p>
      {/* Listed like water in a harbour, high tide on top. */}
      <ul className="flex flex-col-reverse gap-2">
        {TIDES.map(({ state, key }, index) => {
          const isWanted = wanted.includes(state);
          return (
            <li key={state}>
              <button
                type="button"
                aria-pressed={isWanted}
                onClick={() =>
                  change({
                    tide: {
                      preferredSubStates: isWanted
                        ? wanted.filter((other) => other !== state)
                        : [...wanted, state],
                    },
                  })
                }
                className="choice min-h-12 w-full justify-start gap-4 text-sm normal-case"
              >
                <span
                  className="flex h-6 w-9 items-end border-2 border-current"
                  aria-hidden="true"
                >
                  <span
                    className="w-full bg-current"
                    style={{ height: `${(index + 1) * 20}%` }}
                  />
                </span>
                {t(`wizard.tide.${key}`)}
                {isWanted ? (
                  <Check
                    className="ml-auto size-4"
                    strokeWidth={3}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      {hasTideSource ? null : (
        <p className="notice">{t("wizard.tide.noData")}</p>
      )}
    </div>
  );
}
