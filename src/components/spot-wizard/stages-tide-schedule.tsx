"use client";

import { useT } from "@/lib/i18n/provider";
import { Label } from "@/components/ui/label";
import {
  ALL_TIDE_SUB_STATES,
  type TideSubState,
} from "@/lib/db/schema";

import { RangeSlider, StageBody } from "./stage-controls";
import type { WizardDraft } from "./types";

// ─── Stage — Tide ───────────────────────────────────────────────────────────

const TIDE_SUB_STATE_KEYS: ReadonlyArray<{
  value: TideSubState;
  labelKey: string;
}> = [
  { value: "low-low", labelKey: "wizard.stageTide.subStates.lowLow" },
  { value: "low-mid", labelKey: "wizard.stageTide.subStates.lowMid" },
  { value: "mid", labelKey: "wizard.stageTide.subStates.mid" },
  { value: "mid-high", labelKey: "wizard.stageTide.subStates.midHigh" },
  { value: "high-high", labelKey: "wizard.stageTide.subStates.highHigh" },
];

/**
 * Approximative Hoehen-Bandbreite pro Sub-Stufe. Wird genutzt um den
 * Slider an die selektierten Pills zu koppeln, solange noch keine echten
 * WorldTides-Quartile vorliegen. Werte spiegeln die Stufen aus
 * `TIDE_SUB_STATE_APPROX_M` (engine.ts), aber als Bandbreite statt Punkt.
 */
const TIDE_SUB_STATE_RANGES_M: Record<TideSubState, { min: number; max: number }> = {
  "low-low": { min: 0.0, max: 0.4 },
  "low-mid": { min: 0.4, max: 0.9 },
  mid: { min: 0.9, max: 1.5 },
  "mid-high": { min: 1.5, max: 2.2 },
  "high-high": { min: 2.2, max: 3.5 },
};

/**
 * Aggregiert die approximativen Hoehen-Bandbreiten aller aktiven Pills zu
 * einer einzigen Min/Max-Spanne. Leerer Input → null.
 */
function aggregateRange(
  subs: TideSubState[],
): { min: number; max: number } | null {
  if (subs.length === 0) return null;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const s of subs) {
    const r = TIDE_SUB_STATE_RANGES_M[s];
    if (r.min < min) min = r.min;
    if (r.max > max) max = r.max;
  }
  return { min, max };
}

/**
 * Liefert genau die Pills, deren approximative Range den uebergebenen
 * Slider-Bereich noch sinnvoll trifft (Overlap >= 50% der Pill-Spannweite).
 */
function pillsInsideRange(
  current: TideSubState[],
  rangeMin: number,
  rangeMax: number,
): TideSubState[] {
  return current.filter((s) => {
    const r = TIDE_SUB_STATE_RANGES_M[s];
    const overlap = Math.max(0, Math.min(r.max, rangeMax) - Math.max(r.min, rangeMin));
    const span = r.max - r.min;
    if (span <= 0) return overlap > 0;
    return overlap / span >= 0.5;
  });
}

export function StageTide({
  draft,
  setDraft,
}: {
  draft: WizardDraft;
  setDraft: (patch: Partial<WizardDraft>) => void;
}) {
  const t = useT();
  const tide = draft.conditions.tide;
  const range = tide.preferredHeightRange ?? {
    min: 0.5,
    max: 4.0,
    unit: "m" as const,
  };
  // preferredSubStates kann nach normalizeProfile defaults haben; defensive
  // fallback wenn ein altes Profil ohne migrate hier landet.
  const subStates: TideSubState[] =
    tide.preferredSubStates ?? [...ALL_TIDE_SUB_STATES];

  /**
   * Spiegelt das 5-state Set auf das Legacy-3-state-Feld. low-low/low-mid →
   * low, mid → mid, mid-high/high-high → high.
   */
  function liftLegacyStates(
    nextSub: TideSubState[],
  ): Array<"low" | "mid" | "high"> {
    const out: Array<"low" | "mid" | "high"> = [];
    for (const sub of nextSub) {
      if ((sub === "low-low" || sub === "low-mid") && !out.includes("low")) {
        out.push("low");
      }
      if (sub === "mid" && !out.includes("mid")) {
        out.push("mid");
      }
      if ((sub === "mid-high" || sub === "high-high") && !out.includes("high")) {
        out.push("high");
      }
    }
    return out;
  }

  function toggleSubState(s: TideSubState) {
    const has = subStates.includes(s);
    const nextSub = has
      ? subStates.filter((x) => x !== s)
      : [...subStates, s];
    const liftedLegacy = liftLegacyStates(nextSub);
    // Pill-Click steuert die Slider-Range: aggregierte Spanne aller aktiven
    // Pills. Leere Selection → Range bleibt unveraendert.
    const agg = aggregateRange(nextSub);
    const nextRange = agg
      ? { min: agg.min, max: agg.max, unit: "m" as const }
      : range;
    setDraft({
      conditions: {
        ...draft.conditions,
        tide: {
          ...tide,
          preferredSubStates: nextSub,
          preferredStates: liftedLegacy,
          preferredHeightRange: nextRange,
        },
      },
    });
  }

  function setSliderRange(a: number, b: number) {
    // Manueller Slider-Move: Pills die nicht mehr im Range liegen deselektieren.
    const nextSub = pillsInsideRange(subStates, a, b);
    const liftedLegacy = liftLegacyStates(nextSub);
    setDraft({
      conditions: {
        ...draft.conditions,
        tide: {
          ...tide,
          preferredHeightRange: { min: a, max: b, unit: "m" },
          preferredSubStates: nextSub,
          preferredStates: liftedLegacy,
        },
      },
    });
  }

  return (
    <StageBody
      headline={t("wizard.stageTide.headline")}
      info={<p>{t("wizard.stageTide.lead")}</p>}
    >
      <div className="flex flex-col gap-5">
        <RangeSlider
          label={t("wizard.stageTide.waterLevelLabel")}
          value={[range.min, range.max]}
          min={-2.0}
          max={4.0}
          step={0.1}
          onChange={([a, b]) => setSliderRange(a, b)}
          formatValue={(v) => v.toFixed(1)}
          unit="m"
        />
        <div className="flex flex-col gap-3">
          <Label className="text-xs">
            {t("wizard.stageTide.phaseLabel")}
          </Label>
          {/* Pills — groessere Touch-Ziele (min-h-[52px], mehr Padding) */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {TIDE_SUB_STATE_KEYS.map((opt) => {
              const active = subStates.includes(opt.value);
              const pillRange = TIDE_SUB_STATE_RANGES_M[opt.value];
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => toggleSubState(opt.value)}
                  className={`text-xs px-4 py-3 rounded-md ring-1 ring-inset transition-colors flex flex-col items-start leading-tight min-h-[52px] ${
                    active
                      ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-sky-500/30"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 ring-zinc-200 dark:ring-zinc-700"
                  }`}
                  title={`${pillRange.min.toFixed(1)}m–${pillRange.max.toFixed(1)}m`}
                >
                  <span className="font-semibold">{t(opt.labelKey)}</span>
                  <span className="text-[10px] opacity-70 font-mono mt-0.5">
                    {pillRange.min.toFixed(1)}–{pillRange.max.toFixed(1)}m
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-[10px] text-zinc-500 leading-snug">
            {t("wizard.stageTide.phaseHelp")}
          </p>
        </div>
      </div>
    </StageBody>
  );
}
