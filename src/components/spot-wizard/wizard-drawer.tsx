"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { useT } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { DEFAULT_PROFILE } from "@/lib/profiles/defaults";
import { updateSpotProfileAction } from "@/lib/profiles/actions";
import {
  createSpotAction,
  renameSpotAction,
} from "@/lib/spots/actions";
import type { OsmSurfSpot } from "@/lib/spots/osm";
// OsmSurfSpot nur noch fuer Props-Typ-Kompatibilitaet mit WizardMap.
// searchNearbySurfSpotsAction nicht mehr importiert — OSM-Suche entfernt.

import {
  FinalSaveButton,
  StageLocation,
  StageName,
  StageSwellDirection,
  StageSwellEnergy,
  StageSwellHeight,
  StageSwellPeriod,
  StageTide,
  StageWind,
} from "./stages";
import {
  STAGE_LABEL_KEYS,
  STAGE_ORDER,
  WIZARD_EVENT,
  type WindSectorKey,
  type WizardDraft,
  type WizardEventDetail,
  type WizardMode,
  type WizardStage,
} from "./types";
import { WizardMap } from "./wizard-map";

// Stages, auf denen die Karte sinnvoll ist: Ortswahl + die zwei Cone-Stages.
// Auf diesen Stages wird auf Mobile die Karte als festes Panel oben angezeigt.
const MAP_STAGES: ReadonlySet<WizardStage> = new Set([
  "location",
  "swell-direction",
  "wind",
]);

// Nutzer-sichtbarer Status der Browser-Geolocation-Anfrage.
export type GeoStatus =
  | "idle"
  | "requesting"
  | "granted"
  | "denied"
  | "unavailable";

export function WizardDrawer() {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<WizardMode>({ kind: "create" });
  const [stageIdx, setStageIdx] = useState(0);
  const [draft, setDraft] = useState<WizardDraft>({
    location: null,
    name: "",
    conditions: DEFAULT_PROFILE,
  });
  // suggestions: Props-Kompatibilitaet zu WizardMap + StageLocation.
  // OSM-Suche entfernt — State bleibt permanent leer.
  const [suggestions, setSuggestions] = useState<OsmSurfSpot[]>([]);
  const [pendingIsCustom, setPendingIsCustom] = useState(false);
  const [geoStatus, setGeoStatus] = useState<GeoStatus>("idle");
  const [activeWindSector, setActiveWindSector] =
    useState<WindSectorKey>("offshore");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Geolocation: nur noch fuer GeoStatusNotice + initiale Kartenzentrierung.
  // OSM-Spot-Suche wurde entfernt — nur Status setzen + ggf. Retry anbieten.
  const requestGeolocation = useCallback(() => {
    if (typeof window === "undefined" || !navigator.geolocation) {
      setGeoStatus("unavailable");
      return;
    }
    setGeoStatus("requesting");
    navigator.geolocation.getCurrentPosition(
      () => {
        setGeoStatus("granted");
      },
      (err) => {
        setGeoStatus(err.code === 1 ? "denied" : "unavailable");
      },
      { enableHighAccuracy: false, maximumAge: 60_000, timeout: 8_000 },
    );
  }, []);

  // Lauscht auf "Wizard oeffnen"-Events von ueberall im Dashboard.
  useEffect(() => {
    function handler(e: Event) {
      const detail = (e as CustomEvent<WizardEventDetail>).detail ?? {};
      const nextMode: WizardMode = detail.spotId
        ? { kind: "edit", spotId: detail.spotId }
        : { kind: "create" };
      setMode(nextMode);

      const initialStage: WizardStage = detail.initialStage ?? "location";
      setStageIdx(STAGE_ORDER.indexOf(initialStage));

      const prefilledLocation =
        detail.prefilled?.lat !== undefined &&
        detail.prefilled?.lng !== undefined
          ? {
              lat: detail.prefilled.lat,
              lng: detail.prefilled.lng,
              suggestedName: detail.prefilled.name,
            }
          : null;
      setDraft({
        location: prefilledLocation,
        name: detail.prefilled?.name ?? "",
        conditions: detail.prefilled?.conditions ?? DEFAULT_PROFILE,
      });
      setSuggestions([]);
      setPendingIsCustom(prefilledLocation !== null);
      setActiveWindSector("offshore");
      setError(null);
      setOpen(true);
    }
    window.addEventListener(WIZARD_EVENT, handler);
    return () => window.removeEventListener(WIZARD_EVENT, handler);
  }, []);

  // Geolocation beim Oeffnen auf Location-Stage anfordern — nur fuer Status-
  // Badge und Kartenzentrierung (leaflet-map holt sich den Browser-Standort
  // selbst). OSM-Suche nicht mehr ausfuehren.
  useEffect(() => {
    if (!open) return;
    if (STAGE_ORDER[stageIdx] !== "location") return;
    // requestGeolocation setzt geoStatus einmalig beim Oeffnen der Location-Stage.
    // geoStatus ist absichtlich NICHT in den Deps — kein Render-Loop.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    requestGeolocation();
  }, [open, stageIdx, requestGeolocation]);

  function close() {
    setOpen(false);
    setSuggestions([]);
    setPendingIsCustom(false);
    setGeoStatus("idle");
    setError(null);
  }

  function patchDraft(patch: Partial<WizardDraft>) {
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  function next() {
    // Fehler beim Stage-Wechsel zuruecksetzen — sonst klebt ein Location-
    // Fehler noch auf der Name-Stage.
    setError(null);
    setStageIdx((i) => Math.min(i + 1, STAGE_ORDER.length - 1));
  }
  function back() {
    setError(null);
    setStageIdx((i) => Math.max(i - 1, 0));
  }

  function handleSave() {
    if (!draft.location) {
      setError(t("wizard.noLocation"));
      setStageIdx(STAGE_ORDER.indexOf("location"));
      return;
    }
    const finalName =
      draft.name.trim() ||
      `${draft.location.lat.toFixed(2)},${draft.location.lng.toFixed(2)}`;

    const location = draft.location;

    startTransition(async () => {
      if (mode.kind === "create") {
        // Spot + Conditions profile are created atomically in one server call.
        // Discovery + forecast preload run server-side via after(); the wizard
        // does not wait on them.
        const create = await createSpotAction({
          name: finalName,
          lat: location.lat,
          lng: location.lng,
          conditions: draft.conditions,
        });
        if (!create.ok) {
          setError(create.error);
          return;
        }
        close();
        router.refresh();
      } else {
        // Edit: name + conditions profile are independent writes — run them in
        // parallel to save a roundtrip.
        const results = await Promise.all([
          renameSpotAction({ spotId: mode.spotId, name: finalName }),
          updateSpotProfileAction({
            spotId: mode.spotId,
            data: draft.conditions,
          }),
        ]);
        const failed = results.find((r) => !r.ok);
        if (failed && !failed.ok) {
          setError(failed.error);
          return;
        }
        close();
        router.refresh();
      }
    });
  }

  if (!open) return null;

  const currentStage: WizardStage = STAGE_ORDER[stageIdx];
  const isLast = stageIdx === STAGE_ORDER.length - 1;
  const isFirst = stageIdx === 0;
  const showSwellCone = currentStage === "swell-direction";
  const showWindCones = currentStage === "wind";
  const activeSectorForMap: WindSectorKey | undefined = showWindCones
    ? activeWindSector
    : undefined;
  const acceptMapClicks = currentStage === "location";
  // Karte-Stages: location, swell-direction, wind.
  const stageUsesMap = MAP_STAGES.has(currentStage);

  const canContinue =
    currentStage === "location"
      ? Boolean(draft.location)
      : currentStage === "name"
        ? draft.name.trim().length > 0
        : true;

  // Map-Props — geteilt zwischen Desktop-Spalte und Mobile-Strip. Bewusst KEIN
  // gemeinsames Element mit wechselndem `key`: das liess die immer sichtbare
  // Desktop-Karte bei jedem Wechsel zwischen Map- und Nicht-Map-Stage
  // remounten (sichtbares Flackern + Tile-Reload). Stattdessen rendern Desktop
  // und Mobile je eine eigene WizardMap mit STABILEM Key:
  //  - Desktop-Karte: immer sichtbar (eigene Spalte) → Key konstant, nie Remount.
  //  - Mobile-Strip: wird ohnehin nur auf Map-Stages gemountet (`stageUsesMap`)
  //    → frischer Mount im sichtbaren Container, kein Leaflet-Grau.
  // OSM-Props (suggestions, selectedSuggestionId, onSuggestionPick,
  // onMapMoveEnd) nicht mehr benoetigt — WizardMap ignoriert sie ohnehin.
  // Typen-Kompatibilitaet: WizardMap-Props verlangen die Felder noch; leer
  // uebergeben reicht.
  const mapProps = {
    pendingLocation: draft.location,
    pendingIsCustom,
    conditions: draft.conditions,
    showSwellCone,
    showWindCones,
    activeSector: activeSectorForMap,
    suggestions,
    selectedSuggestionId: null as string | null,
    acceptClicks: acceptMapClicks,
    onMapClick: (loc: { lat: number; lng: number }) => {
      patchDraft({ location: { ...loc, suggestedName: undefined } });
      setPendingIsCustom(true);
    },
    onSuggestionPick: () => { /* OSM-Auswahl deaktiviert */ },
    onMapMoveEnd: undefined as ((center: { lat: number; lng: number }) => void) | undefined,
  };

  return (
    <div
      className="fixed inset-0 z-50 flex bg-[var(--surf-deep)]/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      {/* ── Linkes/mittleres Panel ───────────────────────────────────────────
          Desktop: 460px breites Sidebar-Panel, Karte separat rechts.
          Mobile: volle Breite, Karte NICHT als separates Overlay — stattdessen
          auf Map-Stages als fixer Streifen oben eingebaut (siehe unten). */}
      <aside
        className={`
          w-full md:w-[460px]
          flex flex-col h-full
          bg-white dark:bg-zinc-950
          border-r-2 border-[var(--surf-deep)] dark:border-white/20
          z-10
          ${stageUsesMap ? "md:overflow-hidden" : ""}
        `}
      >
        {/* Header — fix oben, safe-area-inset-top fuer iPhone Notch / Dynamic Island */}
        <header
          className="relative px-6 py-5 border-b-2 border-[var(--surf-deep)] dark:border-white/20 flex items-center justify-between bg-[var(--surf-deep)] text-white dark:bg-zinc-950 overflow-hidden flex-shrink-0"
          style={{ paddingTop: "max(1.25rem, calc(env(safe-area-inset-top) + 0.75rem))" }}
        >
          {/* Halftone-Overlay — Print-Feel */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-40"
            style={{
              backgroundImage:
                "radial-gradient(circle, rgba(255,255,255,0.12) 1.5px, transparent 1.5px)",
              backgroundSize: "6px 6px",
            }}
          />
          <div className="relative flex flex-col gap-2">
            <span className="tape-label tape-label-flat font-tape text-[10px] tracking-[0.22em] uppercase max-w-fit text-[var(--stone)]">
              {mode.kind === "create"
                ? t("wizard.modeCreate")
                : t("wizard.modeEdit")}
            </span>
            <p className="font-stencil text-xl tracking-wide text-white leading-none">
              {t("wizard.stepHeader", {
                current: stageIdx + 1,
                total: STAGE_ORDER.length,
                label: t(STAGE_LABEL_KEYS[currentStage]),
              })}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={close}
            aria-label={t("wizard.close")}
            className="relative text-white hover:bg-white/10"
          >
            ✕
          </Button>
        </header>

        <StepperBar stageIdx={stageIdx} />

        {/* ── Mobile Map-Strip (nur auf Map-Stages, nur auf < md) ────────────
            Karte ist immer sichtbar — kein Overlay, kein Button. Feste Hoehe
            ~42vh, Leaflet wird direkt in diesem Container gemountet. Auf
            Desktop ist dieser Strip komplett ausgeblendet (md:hidden), weil
            dort die Karte als eigene Spalte rechts daneben laeuft. */}
        {stageUsesMap && (
          <div
            className="md:hidden relative flex-shrink-0 border-b-2 border-[var(--surf-deep)]/20"
            style={{
              // 42vh passt auf grosse Phones (390+). Auf kleinen Viewports
              // (320px, 568px Hoehe) bliebe sonst zu wenig Raum fuer Headline +
              // Slider + Footer → Slider landet hinter dem Footer-Overlap.
              // min() haelt die Karte kleiner sobald das Layout es erfordert:
              // 42vh bleibt bis ~730px Viewport-Hoehe, darunter schrumpft die
              // Karte so weit, dass mindestens ~440px fuer den Rest uebrig bleiben
              // (Header + Stepper + ausreichende ScrollArea + Footer).
              // max(140px, ...) ist der Boden: auf extrem niedrigen Viewports
              // (DevTools, Landscape) wuerde die Karte sonst auf 0px kollabieren
              // und Leaflet rendert grau — 140px bleiben mindestens stehen.
              height: "max(140px, min(42vh, calc(100vh - 440px)))",
            }}
          >
            <WizardMap key="wizard-map-mobile" {...mapProps} />
          </div>
        )}

        {/* ── Scrollbarer Stage-Inhalt ─────────────────────────────────────── */}
        <div className="flex-1 overflow-y-auto px-6 py-6 min-h-0">
          {/* Key erzwingt Re-Mount pro Stage — Animation triggert sauber. */}
          <div key={stageIdx} className="animate-rs-fade-up">
            {renderStage({
              stage: currentStage,
              draft,
              patchDraft,
              selectionMeta: {
                selectedSuggestionId: null,
                pendingIsCustom,
                autoSearching: false,
                suggestionsCount: 0,
                geoStatus,
                onRetryGeolocation: requestGeolocation,
              },
              activeWindSector,
              setActiveWindSector,
              onContinue: next,
            })}
          </div>

          {error && (
            <p className="mt-4 text-sm text-rose-600 dark:text-rose-400" role="alert">
              {error}
            </p>
          )}
        </div>

        {/* Footer — fix unten, safe-area-inset-bottom fuer iPhone Home-Indicator */}
        <footer
          className="px-6 py-4 border-t-2 border-[var(--surf-deep)]/15 dark:border-white/15 bg-slate-50 dark:bg-zinc-900/40 flex items-center justify-between gap-3 flex-shrink-0"
          style={{ paddingBottom: "max(1rem, calc(env(safe-area-inset-bottom) + 0.75rem))" }}
        >
          <Button
            variant="ghost"
            size="lg"
            onClick={back}
            disabled={isFirst || isPending}
            className="h-11 uppercase tracking-wider font-stencil text-[13px] min-w-[80px]"
          >
            {t("wizard.back")}
          </Button>
          {isLast ? (
            <FinalSaveButton
              onSave={handleSave}
              isPending={isPending}
              label={
                mode.kind === "create"
                  ? t("wizard.saveCreate")
                  : t("wizard.saveEdit")
              }
            />
          ) : (
            <button
              type="button"
              onClick={next}
              disabled={!canContinue}
              className="ink-stamp ink-stamp-sm min-h-[44px]"
            >
              {t("wizard.next")}
            </button>
          )}
        </footer>
      </aside>

      {/* ── Desktop-Karte: flex-1-Spalte rechts neben dem Panel ─────────────
          Auf Mobile komplett versteckt (hidden md:block) — die Karte wird dort
          als fixer Strip direkt im Panel gerendert (siehe oben). */}
      <div className="hidden md:block md:flex-1 h-full">
        <WizardMap key="wizard-map-desktop" {...mapProps} />
      </div>
    </div>
  );
}

type SelectionMeta = {
  selectedSuggestionId: string | null;
  pendingIsCustom: boolean;
  autoSearching: boolean;
  suggestionsCount: number;
  geoStatus: GeoStatus;
  onRetryGeolocation: () => void;
};

function renderStage(args: {
  stage: WizardStage;
  draft: WizardDraft;
  patchDraft: (p: Partial<WizardDraft>) => void;
  selectionMeta: SelectionMeta;
  activeWindSector: WindSectorKey;
  setActiveWindSector: (s: WindSectorKey) => void;
  onContinue: () => void;
}) {
  const {
    stage,
    draft,
    patchDraft,
    selectionMeta,
    activeWindSector,
    setActiveWindSector,
    onContinue,
  } = args;
  switch (stage) {
    case "location":
      return (
        <StageLocation
          draft={draft}
          setDraft={patchDraft}
          selectionMeta={selectionMeta}
        />
      );
    case "name":
      return (
        <StageName draft={draft} setDraft={patchDraft} onContinue={onContinue} />
      );
    case "swell-height":
      return <StageSwellHeight draft={draft} setDraft={patchDraft} />;
    case "swell-period":
      return <StageSwellPeriod draft={draft} setDraft={patchDraft} />;
    case "swell-energy":
      return <StageSwellEnergy draft={draft} setDraft={patchDraft} />;
    case "swell-direction":
      return <StageSwellDirection draft={draft} setDraft={patchDraft} />;
    case "wind":
      return (
        <StageWind
          draft={draft}
          setDraft={patchDraft}
          activeSector={activeWindSector}
          setActiveSector={setActiveWindSector}
        />
      );
    case "tide":
      return <StageTide draft={draft} setDraft={patchDraft} />;
  }
}

function StepperBar({ stageIdx }: { stageIdx: number }) {
  return (
    <div className="px-6 pt-3 pb-3 bg-white dark:bg-zinc-950 border-b border-[var(--surf-deep)]/10 dark:border-white/10 flex-shrink-0">
      <div className="flex flex-wrap gap-1.5 items-center">
        {STAGE_ORDER.map((_, i) => {
          const isActive = i === stageIdx;
          const isDone = i < stageIdx;
          return (
            <span
              key={i}
              className={`inline-flex items-center justify-center w-6 h-6 font-stencil text-[10px] tracking-wider border-2 transition-all duration-200 ${
                isActive
                  ? "bg-[var(--volcom-yellow)] text-[var(--stone)] border-[var(--stone)] rotate-[-4deg] shadow-[1px_2px_0_rgba(10,10,10,0.18)]"
                  : isDone
                    ? "bg-[var(--stone)] text-white border-[var(--stone)] dark:bg-white dark:text-[var(--stone)] dark:border-white"
                    : "bg-transparent text-slate-400 dark:text-zinc-600 border-slate-300 dark:border-zinc-700"
              }`}
              aria-current={isActive ? "step" : undefined}
            >
              {i + 1}
            </span>
          );
        })}
      </div>
    </div>
  );
}
