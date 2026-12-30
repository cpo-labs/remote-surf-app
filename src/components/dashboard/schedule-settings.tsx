"use client";

import { Minus, Plus } from "lucide-react";
import { useState, useTransition } from "react";

import { Slider } from "@/components/ui/slider";
import type { CalendarSummary } from "@/lib/calendar/types";
import { formatHours } from "@/lib/format";
import { useLocale, useT } from "@/lib/i18n/provider";
import { updateSettingsAction } from "@/lib/settings/actions";
import type {
  PrioritizedTimeWindowConfig,
  TimeSlotPriority,
  TimeWindowSlot,
} from "@/lib/settings/time-windows";
import { cn } from "@/lib/utils";

import type { DashboardSettings } from "./dashboard-shell";

const DAY_GROUPS = ["weekdays", "weekends"] as const;
const PRIORITIES = ["favorite", "alternative", "off"] as const;

/** Every change is saved right away. */
export function ScheduleSettings({
  settings,
  calendars,
}: {
  settings: DashboardSettings;
  calendars: CalendarSummary[] | null;
}) {
  const t = useT();
  const locale = useLocale();
  const [draft, setDraft] = useState(settings);
  const [saveFailed, setSaveFailed] = useState(false);
  const [, startSaving] = useTransition();

  type Patch = Parameters<typeof updateSettingsAction>[0];
  function save(patch: Patch) {
    startSaving(async () => {
      const result = await updateSettingsAction(patch);
      setSaveFailed(!result.ok);
    });
  }

  function changeSlot(
    group: keyof PrioritizedTimeWindowConfig,
    changed: TimeWindowSlot,
  ) {
    const timeWindows = {
      ...draft.timeWindows,
      [group]: draft.timeWindows[group].map((slot) =>
        slot.slot === changed.slot ? changed : slot,
      ),
    };
    setDraft({ ...draft, timeWindows });
    save({ timeWindows });
  }

  return (
    <section>
      <h2 className="block-title text-2xl">{t("schedule.title")}</h2>

      <div className="paper mt-4 grid gap-x-10 gap-y-6 p-4 sm:p-6 md:grid-cols-3">
        <label className="flex flex-col gap-2">
          <span className="label">{t("schedule.calendar")}</span>
          <select
            className="field"
            value={draft.calendarId}
            disabled={calendars === null}
            onChange={(event) => {
              const calendarId = event.target.value;
              setDraft({ ...draft, calendarId });
              save({ defaultCalendarId: calendarId });
            }}
          >
            {calendars === null ? (
              <option value={draft.calendarId}>
                {t("sync.calendarUnavailable")}
              </option>
            ) : (
              calendars.map((calendar) => (
                <option key={calendar.id} value={calendar.id}>
                  {calendar.summary}
                  {calendar.primary ? ` (${t("schedule.primary")})` : ""}
                </option>
              ))
            )}
          </select>
        </label>
        <div>
          <Slider
            label={t("schedule.perDay")}
            value={draft.maxSessionsPerDay}
            onChange={(maxSessionsPerDay) =>
              setDraft({ ...draft, maxSessionsPerDay })
            }
            onCommit={(maxSessionsPerDay) => save({ maxSessionsPerDay })}
            format={String}
            min={1}
            max={5}
            step={1}
          />
          <p className="text-sm text-muted">{t("schedule.perDayHint")}</p>
        </div>
        <div>
          <Slider
            label={t("schedule.duration")}
            value={draft.sessionDurationMinutes}
            onChange={(sessionDurationMinutes) =>
              setDraft({ ...draft, sessionDurationMinutes })
            }
            onCommit={(sessionDurationMinutes) =>
              save({ sessionDurationMinutes })
            }
            format={(minutes) => formatHours(minutes, locale)}
            unit="h"
            min={60}
            max={300}
            step={30}
          />
          <p className="text-sm text-muted">{t("schedule.durationHint")}</p>
        </div>
      </div>

      {saveFailed ? (
        <p className="notice notice-error mt-4" role="alert">
          {t("sync.saveFailed")}
        </p>
      ) : null}

      <div className="mt-6">
        <h3 className="font-semibold">{t("schedule.windows")}</h3>
        <p className="text-sm text-muted">{t("schedule.windowsHint")}</p>
      </div>
      <div className="mt-3 grid gap-4 lg:grid-cols-2 lg:gap-6">
        {DAY_GROUPS.map((group) => (
          <div key={group} className="paper">
            <h4 className="block-title border-b border-line px-4 py-3 text-sm">
              {t(`schedule.${group}`)}
            </h4>
            <ul className="divide-y divide-line">
              {draft.timeWindows[group].map((slot) => (
                <SlotRow
                  key={slot.slot}
                  slot={slot}
                  days={t(`schedule.${group}`)}
                  onChange={(changed) => changeSlot(group, changed)}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function SlotRow({
  slot,
  days,
  onChange,
}: {
  slot: TimeWindowSlot;
  days: string;
  onChange: (slot: TimeWindowSlot) => void;
}) {
  const t = useT();
  const isOff = slot.priority === "off";
  const label = (priority: TimeSlotPriority) =>
    priority === "off" ? t("schedule.off") : t(`spots.${priority}`);

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <span className={cn("font-medium", isOff && "text-muted")}>
        {t(`slots.${slot.slot}`)}
      </span>
      <div
        role="radiogroup"
        aria-label={t("schedule.priorityOf", {
          slot: t(`slots.${slot.slot}`),
          days,
        })}
        className="flex gap-1.5"
      >
        {PRIORITIES.map((priority) => (
          <button
            key={priority}
            type="button"
            role="radio"
            aria-checked={priority === slot.priority}
            onClick={() => onChange({ ...slot, priority })}
            className="choice px-2.5"
          >
            {label(priority)}
          </button>
        ))}
      </div>
      {isOff ? null : (
        <div className="flex basis-full flex-wrap gap-x-3 gap-y-1 sm:gap-x-6">
          <HourStepper
            label={t("schedule.from")}
            hour={slot.startHour}
            min={0}
            max={slot.endHour - 1}
            onChange={(startHour) => onChange({ ...slot, startHour })}
          />
          <HourStepper
            label={t("schedule.to")}
            hour={slot.endHour}
            min={slot.startHour + 1}
            max={24}
            onChange={(endHour) => onChange({ ...slot, endHour })}
          />
        </div>
      )}
    </li>
  );
}

function HourStepper({
  label,
  hour,
  min,
  max,
  onChange,
}: {
  label: string;
  hour: number;
  min: number;
  max: number;
  onChange: (hour: number) => void;
}) {
  const t = useT();
  return (
    <div className="flex items-center gap-1 text-sm">
      <span className="text-muted sm:mr-1">{label}</span>
      <button
        type="button"
        className="icon-button size-8"
        aria-label={t("schedule.hourEarlier", { label })}
        disabled={hour <= min}
        onClick={() => onChange(hour - 1)}
      >
        <Minus className="size-4" strokeWidth={3} aria-hidden="true" />
      </button>
      <span className="w-11 text-center font-semibold tabular-nums">
        {String(hour).padStart(2, "0")}:00
      </span>
      <button
        type="button"
        className="icon-button size-8"
        aria-label={t("schedule.hourLater", { label })}
        disabled={hour >= max}
        onClick={() => onChange(hour + 1)}
      >
        <Plus className="size-4" strokeWidth={3} aria-hidden="true" />
      </button>
    </div>
  );
}
