"use client";

import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import dynamic from "next/dynamic";
import { useState, useTransition } from "react";

import type { Wedge } from "@/components/map/leaflet-map";
import type { LatLng } from "@/lib/geo";
import { useT } from "@/lib/i18n/provider";
import { normalizeDeg } from "@/lib/match/angles";
import { DEFAULT_COAST_FACING_DEG } from "@/lib/match/engine";
import { DEFAULT_PROFILE } from "@/lib/profiles/defaults";
import type { ConditionsProfileJSON, WindSector } from "@/lib/profiles/types";
import { createSpotAction, editSpotAction } from "@/lib/spots/actions";
import { cn } from "@/lib/utils";

import {
  DirectionStep,
  LocationStep,
  TideStep,
  WavesStep,
  WindStep,
  type SpotDraft,
} from "./steps";

const LeafletMap = dynamic(() => import("@/components/map/leaflet-map"), {
  ssr: false,
  loading: () => <div className="size-full animate-pulse bg-line" />,
});

const STEPS = ["location", "waves", "direction", "wind", "tide"] as const;
type Step = (typeof STEPS)[number];
const STEPS_WITH_MAP: readonly Step[] = ["location", "direction", "wind"];

/** Bearing of each wind sector's middle, relative to where the beach looks. */
const SECTOR_OFFSET: Record<WindSector, number> = {
  offshore: 180,
  sideshoreRight: 270,
  onshore: 0,
  sideshoreLeft: 90,
};
const SECTOR_COLOR: Record<WindSector, string> = {
  offshore: "#5eead4",
  sideshoreLeft: "#fbbf24",
  sideshoreRight: "#fbbf24",
  onshore: "#fb7185",
};

export interface EditableSpot extends LatLng {
  id: string;
  name: string;
  coastFacingDeg: number | null;
  conditions: ConditionsProfileJSON;
}

/** Full-screen form for a new spot, or for an existing one if given. */
export function SpotWizard({
  spot,
  hasTideSource,
  onClose,
}: {
  spot?: EditableSpot;
  hasTideSource: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<SpotDraft>(() => ({
    position: spot ? { lat: spot.lat, lng: spot.lng } : null,
    name: spot?.name ?? "",
    coastFacingDeg: spot?.coastFacingDeg ?? DEFAULT_COAST_FACING_DEG,
    conditions: spot?.conditions ?? DEFAULT_PROFILE,
  }));
  const [stepIndex, setStepIndex] = useState(0);
  const [sector, setSector] = useState<WindSector>("offshore");
  const [focus, setFocus] = useState<LatLng | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, startSaving] = useTransition();

  const step = STEPS[stepIndex] ?? "location";
  const isLast = stepIndex === STEPS.length - 1;
  const isPlaced = draft.position !== null && draft.name.trim() !== "";
  const showMap = STEPS_WITH_MAP.includes(step);
  const change = (patch: Partial<SpotDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));

  function save() {
    const { position, name, coastFacingDeg, conditions } = draft;
    if (!position) return;
    startSaving(async () => {
      const result = spot
        ? await editSpotAction({
            spotId: spot.id,
            name,
            coastFacingDeg,
            conditions,
          })
        : await createSpotAction({
            name,
            ...position,
            coastFacingDeg,
            conditions,
          });
      if (result.ok) onClose();
      else setError(result.error);
    });
  }

  const stepProps = { draft, onChange: change };
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Popup className="fixed inset-0 z-50 flex flex-col bg-paper md:grid md:grid-cols-[28rem_1fr] md:grid-rows-[auto_1fr_auto]">
          <header className="flex items-center gap-4 border-b-3 border-ink bg-ink px-5 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3 text-paper">
            <Dialog.Title className="block-title flex-1 text-lg">
              {spot ? t("wizard.edit") : t("wizard.create")}
            </Dialog.Title>
            <Dialog.Close
              className="icon-button -mr-2 text-paper hover:text-paper"
              aria-label={t("common.close")}
            >
              <X className="size-5" strokeWidth={3} aria-hidden="true" />
            </Dialog.Close>
          </header>

          <div
            className={cn(
              "h-[38dvh] shrink-0 border-b-3 border-ink md:col-start-2 md:row-span-3 md:row-start-1 md:h-auto md:border-b-0 md:border-l-3",
              !showMap && "max-md:hidden",
            )}
          >
            <LeafletMap
              pin={draft.position}
              // The cones are only a few kilometres wide.
              focus={step === "location" ? focus : draft.position}
              onPick={
                step === "location" && !spot
                  ? (position) => change({ position })
                  : undefined
              }
              wedges={wedgesFor(step, draft, sector)}
            />
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-5">
            <ol className="mb-6 flex gap-1.5">
              {STEPS.map((name, index) => (
                <li key={name} className="flex-1">
                  <button
                    type="button"
                    aria-current={index === stepIndex ? "step" : undefined}
                    disabled={!isPlaced && index > 0}
                    onClick={() => setStepIndex(index)}
                    className={cn(
                      "w-full border-t-4 pt-1.5 text-left font-label text-xs font-semibold tracking-wide uppercase",
                      index === stepIndex
                        ? "border-sun text-ink"
                        : index < stepIndex
                          ? "border-ink text-muted"
                          : "border-line text-muted",
                    )}
                  >
                    {t(`wizard.steps.${name}`)}
                  </button>
                </li>
              ))}
            </ol>

            <h2 className="mb-5 text-2xl leading-tight font-semibold tracking-tight">
              {t(`wizard.${step}.title`)}
            </h2>
            {step === "location" ? (
              <LocationStep
                {...stepProps}
                canMove={!spot}
                onLocate={setFocus}
              />
            ) : null}
            {step === "waves" ? <WavesStep {...stepProps} /> : null}
            {step === "direction" ? <DirectionStep {...stepProps} /> : null}
            {step === "wind" ? (
              <WindStep
                {...stepProps}
                sector={sector}
                onSectorChange={setSector}
              />
            ) : null}
            {step === "tide" ? (
              <TideStep {...stepProps} hasTideSource={hasTideSource} />
            ) : null}
            {error ? (
              <p className="notice notice-error mt-5" role="alert">
                {t("common.error", { error })}
              </p>
            ) : null}
          </div>

          <footer className="flex justify-between gap-3 border-t border-line px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
            <button
              type="button"
              className="stamp stamp-outline"
              disabled={stepIndex === 0 || isSaving}
              onClick={() => setStepIndex(stepIndex - 1)}
            >
              {t("wizard.back")}
            </button>
            {isLast || spot ? (
              <button
                type="button"
                className="stamp stamp-sun"
                disabled={isSaving || !isPlaced}
                onClick={save}
              >
                {isSaving ? t("wizard.saving") : t("wizard.save")}
              </button>
            ) : (
              <button
                type="button"
                className="stamp"
                disabled={!isPlaced}
                onClick={() => setStepIndex(stepIndex + 1)}
              >
                {t("wizard.next")}
              </button>
            )}
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function wedgesFor(step: Step, draft: SpotDraft, sector: WindSector): Wedge[] {
  if (step === "direction") {
    const { minDeg, maxDeg } = draft.conditions.swellDirection;
    return [{ startDeg: minDeg, endDeg: maxDeg, color: "#38bdf8" }];
  }
  if (step === "wind") {
    const middle = draft.coastFacingDeg + SECTOR_OFFSET[sector];
    return [
      {
        startDeg: normalizeDeg(middle - 45),
        endDeg: normalizeDeg(middle + 45),
        color: SECTOR_COLOR[sector],
      },
    ];
  }
  return [];
}
