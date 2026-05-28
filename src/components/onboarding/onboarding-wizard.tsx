"use client";

import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useState, useTransition } from "react";

import { LogoMark } from "@/components/brand/logo";
import { WizardDrawer } from "@/components/spot-wizard/wizard-drawer";
import { WIZARD_EVENT } from "@/components/spot-wizard/types";
import { createGoogleCalendarAction } from "@/lib/calendar/create";
import { useLocale, useT } from "@/lib/i18n";
import { updateSettingsAction } from "@/lib/settings/actions";
import { listGoogleCalendarsAction } from "@/lib/sync/actions";
import {
  ALL_TIME_SLOT_KEYS,
  type PrioritizedTimeWindowConfig,
  type TimeSlotKey,
} from "@/lib/db/schema";
import {
  buildTimeWindows,
  selectedSlotsFromConfig,
} from "@/lib/onboarding/time-windows";

type OnboardingStep = 1 | 2 | 3 | 4;

type Props = {
  /** Einstiegs-Schritt, abgeleitet aus dem DB-Zustand (Resume nach Reload). */
  initialStep: OnboardingStep;
  /**
   * Aktuelle Settings — der Zeitplan-Schritt belegt seine Auswahl daraus vor,
   * damit ein Reload (Resume auf Schritt 3) die gespeicherten Werte zeigt
   * statt sie beim naechsten "Weiter" mit Defaults zu ueberschreiben. Bei
   * einem frischen User sind das die DB-Defaults.
   */
  sessionDurationMinutes: number;
  prioritizedTimeWindows: PrioritizedTimeWindowConfig;
};

/**
 * Gefuehrter 4-Schritt-Onboarding-Wizard: Willkommen → Google-Kalender →
 * Zeitplan → erster Spot. Reload-frei bis zum Spot-Schritt — der Schritt-
 * Zustand lebt als Client-State.
 *
 * `onboardingCompletedAt` wird bewusst NICHT in den Schritt-Uebergaengen
 * gesetzt, sondern erst serverseitig (enrichNewSpot), sobald der erste Spot
 * existiert. So bleibt der Wizard stehen, bis wirklich ein Spot da ist —
 * ohne ersten Spot routet `AuthenticatedRouter` immer zurueck in den Wizard,
 * egal ob die Seite neu laedt oder der User irgendwo daneben tippt.
 */
export function OnboardingWizard({
  initialStep,
  sessionDurationMinutes,
  prioritizedTimeWindows,
}: Props) {
  const t = useT();
  const [step, setStep] = useState<OnboardingStep>(initialStep);

  return (
    <>
      <div className="w-full max-w-lg mx-auto px-5 py-10 sm:py-14">
        {/* Zurueck-Navigation — feste Hoehe, damit der Schritt-Inhalt beim
            Ein-/Ausblenden nicht springt. Schritt 1 (Start) und Schritt 4
            (Spot-Wizard-Drawer) tragen bewusst kein Zurueck: auf Schritt 4
            laege der Button hinter dem offenen Drawer — ein Klick wuerde
            den halb ausgefuellten Drawer-State verwerfen. */}
        <div className="flex h-7 items-center mb-3">
          {step > 1 && step < 4 && (
            <button
              type="button"
              onClick={() =>
                setStep((prev) =>
                  prev > 1 ? ((prev - 1) as OnboardingStep) : prev,
                )
              }
              className="inline-flex items-center gap-1 rounded-sm text-[11px] font-mono uppercase tracking-[0.16em] text-[var(--surf-deep)]/55 transition-colors hover:text-[var(--surf-deep)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)] dark:text-white/55 dark:hover:text-white"
            >
              <ChevronLeft
                className="size-3.5"
                strokeWidth={2.5}
                aria-hidden="true"
              />
              {t("onboarding.back")}
            </button>
          )}
        </div>
        <StepDots step={step} total={4} />
        {step === 1 && <WelcomeStep onNext={() => setStep(2)} />}
        {step === 2 && <CalendarStep onDone={() => setStep(3)} />}
        {step === 3 && (
          <ScheduleStep
            initialWindows={prioritizedTimeWindows}
            initialDuration={sessionDurationMinutes}
            onDone={() => setStep(4)}
          />
        )}
        {step === 4 && <FirstSpotStep />}
      </div>
      {step === 4 && <WizardDrawer />}
    </>
  );
}

// ─── Schritt-Punkte ──────────────────────────────────────────────────────────

type StepDotsProps = { step: OnboardingStep; total: number };

/** Schritt-Fortschritt als kompakte Dot-Reihe. */
function StepDots({ step, total }: StepDotsProps) {
  return (
    <div
      className="flex items-center justify-center gap-2.5 mb-10"
      aria-hidden="true"
    >
      {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
        <span
          key={n}
          className={`rounded-full transition-all duration-200 ${
            n === step
              ? "size-3 bg-[var(--volcom-yellow)] ring-2 ring-offset-1 ring-[var(--stone)]"
              : n < step
                ? "size-2.5 bg-[var(--surf-deep)] dark:bg-white"
                : "size-2.5 bg-[var(--surf-deep)]/20 dark:bg-white/20"
          }`}
        />
      ))}
    </div>
  );
}

// ─── Schritt 1: Willkommen ──────────────────────────────────────────────────

function WelcomeStep({ onNext }: { onNext: () => void }) {
  const t = useT();
  return (
    <div className="flex flex-col items-center text-center gap-6">
      <span className="inline-flex size-16 items-center justify-center bg-[var(--stone)] dark:bg-white text-white dark:text-[var(--stone)] rounded-sm animate-rs-stamp-pulse origin-center -rotate-3">
        <LogoMark size={36} color="currentColor" showStoneDot={false} />
      </span>
      <span className="tape-label font-tape text-[10px] tracking-[0.28em] uppercase">
        {t("onboarding.welcome.eyebrow")}
      </span>
      <h1 className="font-stencil text-3xl sm:text-4xl text-[var(--surf-deep)] dark:text-white leading-[0.95] tracking-wide max-w-sm">
        {t("onboarding.welcome.title")}
      </h1>
      <p className="font-brush text-xl text-[var(--surf-deep)] dark:text-white/90 leading-snug -rotate-1 max-w-sm">
        {t("onboarding.welcome.subtitle")}
      </p>
      <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-sm">
        {t("onboarding.welcome.body")}
      </p>
      <button type="button" onClick={onNext} className="ink-stamp mt-2">
        {t("onboarding.welcome.cta")}
      </button>
    </div>
  );
}

// ─── Schritt 2: Google-Kalender ─────────────────────────────────────────────

type CalendarEntry = { id: string; summary: string; primary?: boolean };

function CalendarStep({ onDone }: { onDone: () => void }) {
  const t = useT();
  const [showExisting, setShowExisting] = useState(false);
  const [calendars, setCalendars] = useState<CalendarEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, startCreating] = useTransition();
  const [isPicking, startPicking] = useTransition();
  const [isLoadingList, setIsLoadingList] = useState(false);

  async function loadCalendars() {
    setIsLoadingList(true);
    setError(null);
    const result = await listGoogleCalendarsAction();
    setIsLoadingList(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setCalendars(result.data);
  }

  function handleToggleExisting() {
    setShowExisting((prev) => {
      const next = !prev;
      if (next && calendars === null) void loadCalendars();
      return next;
    });
  }

  function handleCreate() {
    setError(null);
    startCreating(async () => {
      const created = await createGoogleCalendarAction({
        summary: t("onboarding.calendar.newCalendarSummary"),
        description: t("onboarding.calendar.newCalendarDescription"),
      });
      if (!created.ok) {
        setError(created.error);
        return;
      }
      const setDefault = await updateSettingsAction({
        defaultCalendarId: created.data.calendarId,
      });
      if (!setDefault.ok) {
        setError(setDefault.error);
        return;
      }
      onDone();
    });
  }

  function handlePick(id: string) {
    setError(null);
    startPicking(async () => {
      const result = await updateSettingsAction({ defaultCalendarId: id });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onDone();
    });
  }

  const isBusy = isCreating || isPicking;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3 text-center">
        <h1 className="font-stencil text-3xl sm:text-4xl text-[var(--surf-deep)] dark:text-white leading-[0.95] tracking-wide">
          {t("onboarding.calendar.title")}
        </h1>
        <p className="font-brush text-xl text-[var(--surf-deep)] dark:text-white/90 leading-tight -rotate-1">
          {t("onboarding.calendar.subtitle")}
        </p>
      </header>

      {/* Karte 1: Neuen Kalender erstellen */}
      <div className="polaroid-card polaroid-card-rotate-l p-6 pt-10 flex flex-col gap-4">
        <div>
          <span className="stamp-badge stamp-badge-mint">
            {t("onboarding.calendar.createBadge")}
          </span>
          <h2 className="mt-3 font-stencil text-xl text-[var(--surf-deep)] dark:text-white leading-none tracking-wide">
            {t("onboarding.calendar.createTitle")}
          </h2>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
            {t("onboarding.calendar.createDescription")}
          </p>
        </div>

        <button
          type="button"
          onClick={handleCreate}
          disabled={isBusy}
          className="ink-stamp ink-stamp-sm self-start"
        >
          {isCreating
            ? t("onboarding.calendar.creating")
            : t("onboarding.calendar.createButton")}
        </button>

        {/* Fehler nahe am ausloesenden Button — klar sichtbar, nicht am Seitenrand */}
        {error && (
          <p
            role="alert"
            className="mt-1 text-sm font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-sm px-3 py-2 leading-snug"
          >
            {error}
          </p>
        )}
      </div>

      {/* Divider */}
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="flex-1 h-px bg-[var(--surf-deep)]/10 dark:bg-white/10" />
        <span className="font-tape text-[9px] tracking-[0.2em] uppercase text-[var(--stone)]/40 dark:text-white/30">
          {t("onboarding.calendar.orDivider")}
        </span>
        <span className="flex-1 h-px bg-[var(--surf-deep)]/10 dark:bg-white/10" />
      </div>

      {/* Karte 2: Bestehenden Kalender waehlen */}
      <div className="polaroid-card polaroid-card-rotate-r polaroid-card-no-tape overflow-hidden p-0">
        <div className="p-6 flex flex-col gap-4">
          <div>
            <h3 className="font-stencil text-lg text-[var(--surf-deep)] dark:text-white leading-none tracking-wide">
              {t("onboarding.calendar.pickTitle")}
            </h3>
            <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400 leading-relaxed">
              {t("onboarding.calendar.pickDescription")}
            </p>
          </div>
          <button
            type="button"
            onClick={handleToggleExisting}
            disabled={isBusy}
            aria-expanded={showExisting}
            className="ink-stamp ink-stamp-sm ink-stamp-outline inline-flex items-center gap-2 self-start"
          >
            {showExisting ? (
              <ChevronDown strokeWidth={2} className="size-3.5" />
            ) : (
              <ChevronRight strokeWidth={2} className="size-3.5" />
            )}
            {showExisting
              ? t("onboarding.calendar.hideList")
              : t("onboarding.calendar.showList")}
          </button>
        </div>

        {showExisting && (
          <div className="border-t border-[var(--surf-deep)]/15 dark:border-zinc-800 p-3 animate-rs-fade-up">
            {isLoadingList && (
              <p className="px-3 py-4 text-sm text-zinc-500">
                {t("onboarding.calendar.loadingList")}
              </p>
            )}
            {!isLoadingList && calendars && calendars.length === 0 && (
              <p className="px-3 py-4 text-sm text-zinc-500">
                {t("onboarding.calendar.emptyList")}
              </p>
            )}
            {!isLoadingList && calendars && calendars.length > 0 && (
              <ul className="space-y-1">
                {calendars.map((cal) => (
                  <li key={cal.id}>
                    <button
                      type="button"
                      onClick={() => handlePick(cal.id)}
                      disabled={isBusy}
                      className="w-full text-left px-3 py-2.5 rounded-sm text-sm hover:bg-[var(--volcom-yellow)]/15 dark:hover:bg-zinc-800 disabled:opacity-60 flex items-center justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)] transition-colors min-h-[44px]"
                    >
                      <span className="text-zinc-900 dark:text-zinc-100">
                        {cal.summary}
                      </span>
                      {cal.primary && (
                        <span className="text-[10px] font-oswald font-semibold uppercase tracking-[0.18em] text-zinc-500 border border-zinc-300 dark:border-zinc-700 px-1.5 py-0.5 rounded shrink-0">
                          {t("onboarding.calendar.primaryLabel")}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Schritt 3: Zeitplan ────────────────────────────────────────────────────

const SLOT_LABEL_KEYS: Record<TimeSlotKey, string> = {
  morning: "onboarding.schedule.slotMorning",
  lunch: "onboarding.schedule.slotLunch",
  afternoon: "onboarding.schedule.slotAfternoon",
  evening: "onboarding.schedule.slotEvening",
};
const MIN_SESSION_MINUTES = 30;
const MAX_SESSION_MINUTES = 480;
const SESSION_STEP_MINUTES = 30;

/**
 * Schlanker Zeitplan-Schritt: vier antippbare Tageszeiten + Session-Dauer-
 * Slider. Persistiert beim "Weiter" einmalig via `updateSettingsAction` —
 * kein Sofort-Speichern pro Klick. Die Detail-Einstellungen (Wochenende,
 * exakte Uhrzeiten) bleiben dem Zeitplan-Tab vorbehalten.
 */
function ScheduleStep({
  initialWindows,
  initialDuration,
  onDone,
}: {
  initialWindows: PrioritizedTimeWindowConfig;
  initialDuration: number;
  onDone: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  // Vorbelegung aus den aktuellen Settings: bei einem frischen User sind das
  // die DB-Defaults (alle Tageszeiten aktiv), bei einem Resume nach Reload
  // die zuvor gespeicherte Auswahl — so ueberschreibt ein erneutes "Weiter"
  // keine bewusste Abwahl.
  const [selected, setSelected] = useState<ReadonlySet<TimeSlotKey>>(() =>
    selectedSlotsFromConfig(initialWindows),
  );
  const [duration, setDuration] = useState(initialDuration);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, startSaving] = useTransition();

  function toggleSlot(slot: TimeSlotKey) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(slot)) next.delete(slot);
      else next.add(slot);
      return next;
    });
  }

  function handleContinue() {
    if (selected.size === 0) {
      setError(t("onboarding.schedule.noSlotError"));
      return;
    }
    setError(null);
    startSaving(async () => {
      const result = await updateSettingsAction({
        sessionDurationMinutes: duration,
        timeWindows: buildTimeWindows(selected),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onDone();
    });
  }

  const durationHours = (duration / 60).toLocaleString(
    locale === "de" ? "de-DE" : "en-US",
    { maximumFractionDigits: 1 },
  );

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3 text-center">
        <h1 className="font-stencil text-3xl sm:text-4xl text-[var(--surf-deep)] dark:text-white leading-[0.95] tracking-wide">
          {t("onboarding.schedule.title")}
        </h1>
        <p className="font-brush text-xl text-[var(--surf-deep)] dark:text-white/90 leading-tight -rotate-1">
          {t("onboarding.schedule.subtitle")}
        </p>
      </header>

      <div className="polaroid-card polaroid-card-rotate-l p-6 pt-10 flex flex-col gap-6">
        {/* Tageszeiten */}
        <div className="flex flex-col gap-3">
          <div>
            <span className="stamp-badge stamp-badge-mint">
              {t("onboarding.schedule.slotsBadge")}
            </span>
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              {t("onboarding.schedule.slotsHint")}
            </p>
          </div>
          <div
            role="group"
            aria-label={t("onboarding.schedule.slotsBadge")}
            className="grid grid-cols-2 gap-2.5"
          >
            {ALL_TIME_SLOT_KEYS.map((slot) => {
              const active = selected.has(slot);
              return (
                <button
                  key={slot}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleSlot(slot)}
                  className={`ink-stamp min-h-[48px] ${
                    active ? "ink-stamp-on" : "ink-stamp-off"
                  }`}
                >
                  {active && (
                    <Check
                      className="size-4 shrink-0"
                      strokeWidth={3}
                      aria-hidden="true"
                    />
                  )}
                  {t(SLOT_LABEL_KEYS[slot])}
                </button>
              );
            })}
          </div>
        </div>

        {/* Divider */}
        <span
          aria-hidden="true"
          className="h-px bg-[var(--surf-deep)]/10 dark:bg-white/10"
        />

        {/* Session-Dauer */}
        <div className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <span className="stamp-badge stamp-badge-mint">
              {t("onboarding.schedule.durationBadge")}
            </span>
            <span className="font-stencil text-lg text-[var(--surf-deep)] dark:text-white tabular-nums">
              {t("onboarding.schedule.durationValue", { hours: durationHours })}
            </span>
          </div>
          <input
            type="range"
            min={MIN_SESSION_MINUTES}
            max={MAX_SESSION_MINUTES}
            step={SESSION_STEP_MINUTES}
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
            aria-label={t("onboarding.schedule.durationBadge")}
            className="w-full accent-[var(--volcom-yellow)]"
          />
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-snug">
            {t("onboarding.schedule.durationHint")}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={handleContinue}
        disabled={isSaving}
        className="ink-stamp self-center"
      >
        {isSaving
          ? t("onboarding.schedule.saving")
          : t("onboarding.schedule.continue")}
      </button>

      {error && (
        <p
          role="alert"
          className="text-sm font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-sm px-3 py-2 leading-snug"
        >
          {error}
        </p>
      )}
    </div>
  );
}

// ─── Schritt 4: Erster Spot ─────────────────────────────────────────────────

function FirstSpotStep() {
  const t = useT();

  function openWizard() {
    // Spot-Wizard wird ueber CustomEvent ausgeloest — WizardDrawer hoert darauf.
    // Diese Mechanik bleibt unveraendert.
    window.dispatchEvent(new CustomEvent(WIZARD_EVENT));
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3 text-center">
        <h1 className="font-stencil text-3xl sm:text-4xl text-[var(--surf-deep)] dark:text-white leading-[0.95] tracking-wide">
          {t("onboarding.firstSpot.title")}
        </h1>
        <p className="font-brush text-xl text-[var(--surf-deep)] dark:text-white/90 leading-tight -rotate-1">
          {t("onboarding.firstSpot.subtitle")}
        </p>
      </header>

      <div className="polaroid-card polaroid-card-rotate-l p-7 pt-12 flex flex-col items-center text-center gap-6">
        <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-sm leading-relaxed">
          {t("onboarding.firstSpot.description")}
        </p>
        <button
          type="button"
          onClick={openWizard}
          className="ink-stamp w-full max-w-xs"
        >
          {t("onboarding.firstSpot.createButton")}
        </button>
      </div>
    </div>
  );
}
