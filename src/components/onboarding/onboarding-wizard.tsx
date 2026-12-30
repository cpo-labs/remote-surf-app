"use client";

import { Check, ChevronLeft } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { LogoMark } from "@/components/brand/logo";
import { SpotWizard } from "@/components/spot-wizard/spot-wizard";
import { Slider } from "@/components/ui/slider";
import type { ActionResult } from "@/lib/action-result";
import { signInWithGoogle } from "@/lib/auth-client";
import { isGoogleNotConnectedError } from "@/lib/calendar/errors";
import type { CalendarSummary } from "@/lib/calendar/types";
import { formatHours } from "@/lib/format";
import { useLocale, useT } from "@/lib/i18n/provider";
import {
  buildTimeWindows,
  selectedSlotsFromConfig,
} from "@/lib/onboarding/time-windows";
import { updateSettingsAction } from "@/lib/settings/actions";
import {
  ALL_TIME_SLOT_KEYS,
  type PrioritizedTimeWindowConfig,
  type TimeSlotKey,
} from "@/lib/settings/time-windows";
import { createCalendarAction, listCalendarsAction } from "@/lib/sync/actions";
import { cn } from "@/lib/utils";

const STEPS = ["welcome", "calendar", "schedule", "spot"] as const;

/**
 * Four steps from the first login to the first spot. There is no "finished"
 * button: the server closes the wizard once a spot exists, so leaving early
 * simply continues here next time.
 */
export function OnboardingWizard({
  hasCalendar,
  hasTideSource,
  sessionDurationMinutes,
  timeWindows,
}: {
  hasCalendar: boolean;
  hasTideSource: boolean;
  sessionDurationMinutes: number;
  timeWindows: PrioritizedTimeWindowConfig;
}) {
  const t = useT();
  const [stepIndex, setStepIndex] = useState(hasCalendar ? 2 : 0);
  const step = STEPS[stepIndex] ?? "welcome";
  const next = () => setStepIndex((index) => index + 1);

  return (
    <div className="mx-auto w-full max-w-lg px-4 py-10 sm:py-14">
      <div className="mb-8 flex h-9 items-center gap-4">
        {stepIndex > 0 ? (
          <button
            type="button"
            onClick={() => setStepIndex(stepIndex - 1)}
            className="-ml-1 flex items-center gap-1 text-sm font-medium"
          >
            <ChevronLeft className="size-4" strokeWidth={3} aria-hidden="true" />
            {t("onboarding.back")}
          </button>
        ) : null}
        <div
          role="img"
          aria-label={t("onboarding.progress", {
            step: stepIndex + 1,
            total: STEPS.length,
          })}
          className="ml-auto flex gap-1.5"
        >
          {STEPS.map((name, index) => (
            <span
              key={name}
              className={cn(
                "h-2 w-8 border-2 border-ink",
                index < stepIndex && "bg-ink",
                index === stepIndex && "bg-sun",
              )}
            />
          ))}
        </div>
      </div>

      <h1 className="block-title mb-6 text-3xl leading-[1.05] sm:text-4xl">
        {t(`onboarding.${step}.title`)}
      </h1>
      {step === "welcome" ? <WelcomeStep onNext={next} /> : null}
      {step === "calendar" ? <CalendarStep onDone={next} /> : null}
      {step === "schedule" ? (
        <ScheduleStep
          sessionDurationMinutes={sessionDurationMinutes}
          timeWindows={timeWindows}
          onDone={next}
        />
      ) : null}
      {step === "spot" ? <SpotStep hasTideSource={hasTideSource} /> : null}
    </div>
  );
}

function WelcomeStep({ onNext }: { onNext: () => void }) {
  const t = useT();
  return (
    <div className="flex flex-col items-start gap-8">
      <p className="text-lg leading-relaxed">{t("onboarding.welcome.body")}</p>
      <button type="button" onClick={onNext} className="stamp stamp-sun">
        {t("onboarding.welcome.next")}
      </button>
      <LogoMark className="size-24 self-center opacity-15" />
    </div>
  );
}

function CalendarStep({ onDone }: { onDone: () => void }) {
  const t = useT();
  const [calendars, setCalendars] =
    useState<ActionResult<CalendarSummary[]> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, startWork] = useTransition();

  useEffect(() => {
    let isCurrent = true;
    void listCalendarsAction().then((result) => {
      if (isCurrent) setCalendars(result);
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  function choose(pick: () => Promise<ActionResult<{ id: string }>>) {
    startWork(async () => {
      const picked = await pick();
      const saved = picked.ok
        ? await updateSettingsAction({ defaultCalendarId: picked.data.id })
        : picked;
      if (saved.ok) onDone();
      else setError(saved.error);
    });
  }

  const problem = error ?? (calendars?.ok === false ? calendars.error : null);
  return (
    <div className="flex flex-col gap-6">
      <div className="paper paper-taped flex flex-col items-start gap-3 p-6 pt-8">
        <h2 className="text-lg font-semibold">
          {t("onboarding.calendar.createTitle")}
        </h2>
        <p className="text-sm text-muted">{t("onboarding.calendar.createBody")}</p>
        <button
          type="button"
          disabled={isBusy}
          className="stamp stamp-sun mt-1"
          onClick={() =>
            choose(() =>
              createCalendarAction({
                summary: t("onboarding.calendar.newName"),
                description: t("onboarding.calendar.newDescription"),
              }),
            )
          }
        >
          {isBusy
            ? t("onboarding.calendar.creating")
            : t("onboarding.calendar.create")}
        </button>
      </div>

      {problem ? (
        <div className="notice notice-error flex flex-col items-start gap-3" role="alert">
          {isGoogleNotConnectedError(problem) ? (
            <>
              <p>{t("common.googleNotConnected")}</p>
              <button type="button" onClick={signInWithGoogle} className="stamp">
                {t("common.reconnect")}
              </button>
            </>
          ) : (
            <p>{t("common.error", { error: problem })}</p>
          )}
        </div>
      ) : null}

      <div className="paper">
        <h2 className="border-b border-line px-6 py-4 text-lg font-semibold">
          {t("onboarding.calendar.existingTitle")}
        </h2>
        {calendars === null ? (
          <p className="px-6 py-4 text-sm text-muted">
            {t("onboarding.calendar.loading")}
          </p>
        ) : null}
        {calendars?.ok && calendars.data.length === 0 ? (
          <p className="px-6 py-4 text-sm text-muted">
            {t("onboarding.calendar.empty")}
          </p>
        ) : null}
        <ul className="divide-y divide-line">
          {(calendars?.ok ? calendars.data : []).map((calendar) => (
            <li key={calendar.id}>
              <button
                type="button"
                disabled={isBusy}
                onClick={() =>
                  choose(async () => ({ ok: true, data: calendar }))
                }
                className="flex min-h-12 w-full items-center justify-between gap-4 px-6 py-3 text-left text-sm font-medium hover:bg-sun/25"
              >
                {calendar.summary}
                {calendar.primary ? (
                  <span className="label">{t("schedule.primary")}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ScheduleStep({
  sessionDurationMinutes,
  timeWindows,
  onDone,
}: {
  sessionDurationMinutes: number;
  timeWindows: PrioritizedTimeWindowConfig;
  onDone: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [slots, setSlots] = useState(() => selectedSlotsFromConfig(timeWindows));
  const [duration, setDuration] = useState(sessionDurationMinutes);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, startSaving] = useTransition();

  function toggle(slot: TimeSlotKey) {
    const next = new Set(slots);
    if (!next.delete(slot)) next.add(slot);
    setSlots(next);
  }

  function save() {
    startSaving(async () => {
      const result = await updateSettingsAction({
        sessionDurationMinutes: duration,
        timeWindows: buildTimeWindows(slots),
      });
      if (result.ok) onDone();
      else setError(result.error);
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="paper paper-taped flex flex-col gap-7 p-6 pt-8">
        <fieldset>
          <legend className="label">{t("onboarding.schedule.slots")}</legend>
          <p className="mt-1 text-sm text-muted">
            {t("onboarding.schedule.slotsHint")}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {ALL_TIME_SLOT_KEYS.map((slot) => (
              <button
                key={slot}
                type="button"
                aria-pressed={slots.has(slot)}
                onClick={() => toggle(slot)}
                className="choice min-h-12"
              >
                {slots.has(slot) ? (
                  <Check className="size-4" strokeWidth={3} aria-hidden="true" />
                ) : null}
                {t(`slots.${slot}`)}
              </button>
            ))}
          </div>
        </fieldset>
        <Slider
          label={t("onboarding.schedule.duration")}
          value={duration}
          onChange={setDuration}
          format={(minutes) => formatHours(minutes, locale)}
          unit="h"
          min={60}
          max={300}
          step={30}
        />
      </div>
      {slots.size === 0 ? (
        <p className="notice">{t("onboarding.schedule.noSlot")}</p>
      ) : null}
      {error ? (
        <p className="notice notice-error" role="alert">
          {t("common.error", { error })}
        </p>
      ) : null}
      <button
        type="button"
        onClick={save}
        disabled={isSaving || slots.size === 0}
        className="stamp self-end"
      >
        {isSaving ? t("onboarding.schedule.saving") : t("onboarding.schedule.next")}
      </button>
    </div>
  );
}

function SpotStep({ hasTideSource }: { hasTideSource: boolean }) {
  const t = useT();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div className="flex flex-col items-start gap-8">
      <p className="text-lg leading-relaxed">{t("onboarding.spot.body")}</p>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="stamp stamp-sun"
      >
        {t("onboarding.spot.create")}
      </button>
      {isOpen ? (
        <SpotWizard
          hasTideSource={hasTideSource}
          onClose={() => setIsOpen(false)}
        />
      ) : null}
    </div>
  );
}
