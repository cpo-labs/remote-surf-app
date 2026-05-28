"use client";

import {
  CalendarRange,
  Calendar as CalendarIcon,
  Check,
  Clock,
} from "lucide-react";
import { useEffect, useMemo, useState, useTransition } from "react";

import { useT } from "@/lib/i18n/provider";
import { updateSettingsAction } from "@/lib/settings/actions";
import {
  ALL_TIME_SLOT_KEYS,
  type PrioritizedTimeWindowConfig,
  type TimeSlotKey,
  type TimeSlotPriority,
  type TimeWindowSlot,
} from "@/lib/db/schema";
import { listGoogleCalendarsAction } from "@/lib/sync/actions";

type CalendarOption = {
  id: string;
  summary: string;
  primary?: boolean;
};

type BucketKey = "weekdays" | "weekends";

type Props = {
  defaultCalendarId: string;
  defaultCalendarName: string;
  maxSessionsPerDay: number;
  /** Globale Session-Dauer in Minuten (30..480). */
  sessionDurationMinutes: number;
  /**
   * Aktuelle 2-Bucket Time-Windows aus `user_settings.timeWindows`. Pro Bucket
   * 4 Slots (morning/lunch/afternoon/evening) mit eigener Priority.
   */
  prioritizedTimeWindows: PrioritizedTimeWindowConfig;
  /** Hartes UI-Limit fuer den Slider. Backend toleriert 1..5 — UI 1..3. */
  sliderMax?: number;
  sliderMin?: number;
};

const DEFAULT_SLIDER_MIN = 1;
const DEFAULT_SLIDER_MAX = 3;

/**
 * Reihenfolge + Metadaten fuer die 4 Zeitfenster-Karten.
 */
const TIME_SLOT_META: ReadonlyArray<{
  key: TimeSlotKey;
  labelKey: string;
  hintKey: string;
  defaultStart: number;
  defaultEnd: number;
}> = [
  {
    key: "morning",
    labelKey: "calendarSettings.slots.morningLabel",
    hintKey: "calendarSettings.slots.morningHint",
    defaultStart: 6,
    defaultEnd: 11,
  },
  {
    key: "lunch",
    labelKey: "calendarSettings.slots.lunchLabel",
    hintKey: "calendarSettings.slots.lunchHint",
    defaultStart: 11,
    defaultEnd: 14,
  },
  {
    key: "afternoon",
    labelKey: "calendarSettings.slots.afternoonLabel",
    hintKey: "calendarSettings.slots.afternoonHint",
    defaultStart: 14,
    defaultEnd: 18,
  },
  {
    key: "evening",
    labelKey: "calendarSettings.slots.eveningLabel",
    hintKey: "calendarSettings.slots.eveningHint",
    defaultStart: 18,
    defaultEnd: 22,
  },
];

const BUCKET_META_KEYS: Record<
  BucketKey,
  { labelKey: string; sublabelKey: string }
> = {
  weekdays: {
    labelKey: "calendarSettings.buckets.weekdaysLabel",
    sublabelKey: "calendarSettings.buckets.weekdaysSubLabel",
  },
  weekends: {
    labelKey: "calendarSettings.buckets.weekendsLabel",
    sublabelKey: "calendarSettings.buckets.weekendsSubLabel",
  },
};

const PRIORITY_BUTTONS: ReadonlyArray<{
  value: TimeSlotPriority;
  labelKey: string;
  tooltipKey: string;
}> = [
  {
    value: "favorite",
    labelKey: "calendarSettings.priorityFavorite",
    tooltipKey: "calendarSettings.priorityFavoriteTooltip",
  },
  {
    value: "alternative",
    labelKey: "calendarSettings.priorityAlternative",
    tooltipKey: "calendarSettings.priorityAlternativeTooltip",
  },
  {
    value: "off",
    labelKey: "calendarSettings.priorityOff",
    tooltipKey: "calendarSettings.priorityOffTooltip",
  },
];

const BUCKET_ORDER: BucketKey[] = ["weekdays", "weekends"];

/**
 * Kalender-Picker + Sessions-Cap-Slider + 2-Bucket-Zeitfenster.
 *
 * Mobile-Layout (< lg):
 * - Drei klar getrennte Sektionen mit visueller Hierarchie.
 * - Zeitfenster-Buckets ueber einen Tab-Umschalter: ein Bucket zur Zeit
 *   sichtbar — halbiert den Scroll-Aufwand gegenueber dem alten Stapel.
 * - Stunden-Inputs mit inputMode="numeric" und Stepper-Buttons (±1h) fuer
 *   komfortables Touch-Handling.
 *
 * Desktop-Layout (>= lg):
 * - Beide Buckets nebeneinander in zwei Spalten — identisch zum alten Verhalten.
 */
export function CalendarSettings({
  defaultCalendarId,
  defaultCalendarName,
  maxSessionsPerDay,
  sessionDurationMinutes,
  prioritizedTimeWindows,
  sliderMin = DEFAULT_SLIDER_MIN,
  sliderMax = DEFAULT_SLIDER_MAX,
}: Props) {
  const t = useT();
  const [calendars, setCalendars] = useState<CalendarOption[] | null>(null);
  const [loadingCalendars, setLoadingCalendars] = useState(false);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [selectedCalendarId, setSelectedCalendarId] =
    useState<string>(defaultCalendarId);
  const [sessionsValue, setSessionsValue] = useState<number>(maxSessionsPerDay);
  const [durationValue, setDurationValue] = useState<number>(
    sessionDurationMinutes,
  );
  const [config, setConfig] = useState<PrioritizedTimeWindowConfig>(
    prioritizedTimeWindows,
  );
  // Aktiver Bucket im Mobile-Tab-Umschalter. Desktop zeigt beide parallel.
  const [activeBucket, setActiveBucket] = useState<BucketKey>("weekdays");
  const [, startTransition] = useTransition();

  // Server bleibt source of truth. Wenn das Page-Render neue Props liefert
  // (z.B. nach revalidatePath), synchronisieren wir die lokalen State-Werte.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedCalendarId(defaultCalendarId);
  }, [defaultCalendarId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSessionsValue(maxSessionsPerDay);
  }, [maxSessionsPerDay]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDurationValue(sessionDurationMinutes);
  }, [sessionDurationMinutes]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setConfig(prioritizedTimeWindows);
  }, [prioritizedTimeWindows]);

  function persistConfig(next: PrioritizedTimeWindowConfig): void {
    startTransition(async () => {
      await updateSettingsAction({ timeWindows: next });
    });
  }

  function updateSlot(
    bucket: BucketKey,
    key: TimeSlotKey,
    patch: Partial<TimeWindowSlot>,
  ): void {
    const meta = TIME_SLOT_META.find((m) => m.key === key)!;
    const currentBucket = config[bucket];
    const existing = currentBucket.find((s) => s.slot === key);
    const updated: TimeWindowSlot = existing
      ? { ...existing, ...patch }
      : {
          slot: key,
          startHour: meta.defaultStart,
          endHour: meta.defaultEnd,
          priority: "off",
          ...patch,
        };
    // Defensive: endHour muss > startHour. Sonst produziert der Sync 0-Slot-
    // Diagnosen und kein Block wird angelegt.
    if (updated.endHour <= updated.startHour) {
      updated.endHour = updated.startHour + 1;
    }
    const nextBucket = existing
      ? currentBucket.map((s) => (s.slot === key ? updated : s))
      : [...currentBucket, updated];
    const next: PrioritizedTimeWindowConfig = {
      ...config,
      [bucket]: nextBucket,
    };
    setConfig(next);
    persistConfig(next);
  }

  function setSlotPriority(
    bucket: BucketKey,
    key: TimeSlotKey,
    priority: TimeSlotPriority,
  ): void {
    updateSlot(bucket, key, { priority });
  }

  function setSlotHour(
    bucket: BucketKey,
    key: TimeSlotKey,
    field: "startHour" | "endHour",
    value: number,
  ): void {
    updateSlot(bucket, key, { [field]: value });
  }

  const calendarDisplayLabel = useMemo(() => {
    if (!calendars) return defaultCalendarName;
    const selected = calendars.find((c) => c.id === selectedCalendarId);
    return selected?.summary ?? defaultCalendarName;
  }, [calendars, selectedCalendarId, defaultCalendarName]);

  async function ensureCalendarsLoaded(): Promise<void> {
    if (calendars !== null || loadingCalendars) return;
    setLoadingCalendars(true);
    const result = await listGoogleCalendarsAction();
    setLoadingCalendars(false);
    if (!result.ok) {
      setCalendarError(result.error);
      return;
    }
    setCalendars(result.data);
    setCalendarError(null);
  }

  function handleCalendarChange(nextId: string): void {
    setSelectedCalendarId(nextId);
    startTransition(async () => {
      await updateSettingsAction({ defaultCalendarId: nextId });
    });
  }

  function persistSessionsValue(next: number): void {
    if (next === maxSessionsPerDay) return;
    startTransition(async () => {
      await updateSettingsAction({ maxSessionsPerDay: next });
    });
  }

  function persistDurationValue(next: number): void {
    if (next === sessionDurationMinutes) return;
    startTransition(async () => {
      await updateSettingsAction({ sessionDurationMinutes: next });
    });
  }

  const sliderTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let n = sliderMin; n <= sliderMax; n += 1) ticks.push(n);
    return ticks;
  }, [sliderMin, sliderMax]);

  // Gemeinsame Callback-Props fuer BucketSection
  function makeBucketCallbacks(bucket: BucketKey) {
    return {
      onPriorityChange: (slot: TimeSlotKey, priority: TimeSlotPriority) =>
        setSlotPriority(bucket, slot, priority),
      onHourChange: (
        slot: TimeSlotKey,
        field: "startHour" | "endHour",
        value: number,
      ) => setSlotHour(bucket, slot, field, value),
    };
  }

  return (
    <div className="flex flex-col gap-0">
      {/* ── Sektion 1: Kalender-Karte ─────────────────────────────────────── */}
      <div className="polaroid-card polaroid-card-flat polaroid-card-no-tape p-4 sm:p-5 pt-7 sm:pt-7 flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <span className="hidden sm:inline-flex size-8 shrink-0 items-center justify-center rounded-sm bg-[var(--volcom-yellow)] text-[var(--surf-deep)] -rotate-2 shadow-[2px_2px_0_rgba(10,10,10,0.18)]">
            <CalendarRange className="size-4" strokeWidth={2.5} />
          </span>
          <span className="tape-label tape-label-flat font-tape text-[10px] tracking-[0.22em] uppercase">
            {t("calendarSettings.title")}
          </span>
        </div>

        {/* Kalender + Session-Sliders — 2-spaltig auf sm+, 1-spaltig auf xs */}
        <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
          {/* Kalender-Picker */}
          <label className="flex flex-col gap-1.5">
            <span className="font-oswald text-[11px] uppercase tracking-[0.18em] text-[var(--surf-deep)]/70 dark:text-white/70">
              {t("calendarSettings.writeIntoLabel")}
            </span>
            <div className="relative">
              <CalendarIcon
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-[var(--surf-deep)]/60 dark:text-white/60"
                strokeWidth={2.25}
              />
              <select
                value={selectedCalendarId}
                onMouseDown={() => {
                  void ensureCalendarsLoaded();
                }}
                onFocus={() => {
                  void ensureCalendarsLoaded();
                }}
                onChange={(e) => handleCalendarChange(e.target.value)}
                disabled={loadingCalendars}
                className="w-full h-10 rounded-sm border-2 border-[var(--surf-deep)]/20 dark:border-white/20 bg-white dark:bg-zinc-900 pl-8 pr-3 text-sm font-medium text-[var(--surf-deep)] dark:text-white focus:border-[var(--surf-deep)] focus:ring-2 focus:ring-[var(--volcom-yellow)] focus:outline-none transition-colors disabled:opacity-50"
              >
                {calendars === null ? (
                  <option value={selectedCalendarId}>{calendarDisplayLabel}</option>
                ) : (
                  calendars.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.summary}
                      {c.primary ? t("calendarSettings.primarySuffix") : ""}
                    </option>
                  ))
                )}
              </select>
            </div>
            {loadingCalendars ? (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-oswald uppercase tracking-wider">
                {t("calendarSettings.loadingCalendars")}
              </span>
            ) : null}
            {calendarError ? (
              <span className="text-[11px] text-rose-600 dark:text-rose-400" role="alert">
                {calendarError}
              </span>
            ) : null}
          </label>

          {/* Sessions-Cap-Slider */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-oswald text-[11px] uppercase tracking-[0.18em] text-[var(--surf-deep)]/70 dark:text-white/70">
                {t("calendarSettings.maxSessionsLabel")}
              </span>
              <span className="font-stencil text-[20px] leading-none text-[var(--surf-deep)] dark:text-white">
                {sessionsValue}
                <span className="font-oswald text-[10px] uppercase tracking-wider text-[var(--surf-deep)]/60 dark:text-white/60 ml-1">
                  {t("calendarSettings.perDaySuffix")}
                </span>
              </span>
            </div>
            <input
              type="range"
              min={sliderMin}
              max={sliderMax}
              step={1}
              value={sessionsValue}
              onChange={(e) => setSessionsValue(Number(e.target.value))}
              onPointerUp={() => persistSessionsValue(sessionsValue)}
              onKeyUp={(e) => {
                if (
                  e.key === "ArrowLeft" ||
                  e.key === "ArrowRight" ||
                  e.key === "ArrowUp" ||
                  e.key === "ArrowDown"
                ) {
                  persistSessionsValue(sessionsValue);
                }
              }}
              onBlur={() => persistSessionsValue(sessionsValue)}
              aria-label={t("calendarSettings.maxSessionsAriaLabel")}
              aria-valuemin={sliderMin}
              aria-valuemax={sliderMax}
              aria-valuenow={sessionsValue}
              className="rs-sessions-slider h-2 w-full cursor-pointer appearance-none rounded-full bg-[var(--surf-deep)]/10 dark:bg-white/10 accent-[var(--volcom-yellow)]"
            />
            <div className="flex justify-between px-0.5 text-[10px] font-oswald uppercase tracking-[0.18em] text-[var(--surf-deep)]/50 dark:text-white/50">
              {sliderTicks.map((n) => (
                <span
                  key={n}
                  className={
                    n === sessionsValue
                      ? "text-[var(--surf-deep)] dark:text-white font-semibold"
                      : ""
                  }
                >
                  {n}
                </span>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
              {t("calendarSettings.maxSessionsHelp")}
            </p>
          </div>

          {/* Session-Dauer-Slider */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-oswald text-[11px] uppercase tracking-[0.18em] text-[var(--surf-deep)]/70 dark:text-white/70">
                {t("calendarSettings.sessionDurationLabel")}
              </span>
              <span className="font-stencil text-[20px] leading-none text-[var(--surf-deep)] dark:text-white">
                {durationValue}
                <span className="font-oswald text-[10px] uppercase tracking-wider text-[var(--surf-deep)]/60 dark:text-white/60 ml-1">
                  {t("calendarSettings.minutesSuffix")}
                </span>
              </span>
            </div>
            <input
              type="range"
              min={30}
              max={240}
              step={15}
              value={durationValue}
              onChange={(e) => setDurationValue(Number(e.target.value))}
              onPointerUp={() => persistDurationValue(durationValue)}
              onKeyUp={(e) => {
                if (
                  e.key === "ArrowLeft" ||
                  e.key === "ArrowRight" ||
                  e.key === "ArrowUp" ||
                  e.key === "ArrowDown"
                ) {
                  persistDurationValue(durationValue);
                }
              }}
              onBlur={() => persistDurationValue(durationValue)}
              aria-label={t("calendarSettings.sessionDurationLabel")}
              aria-valuemin={30}
              aria-valuemax={240}
              aria-valuenow={durationValue}
              className="rs-sessions-slider h-2 w-full cursor-pointer appearance-none rounded-full bg-[var(--surf-deep)]/10 dark:bg-white/10 accent-[var(--volcom-yellow)]"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
              {t("calendarSettings.sessionDurationHelp")}
            </p>
          </div>
        </div>
      </div>

      {/* ── Sektion 2: Zeitfenster ───────────────────────────────────────── */}
      <div className="polaroid-card polaroid-card-flat polaroid-card-no-tape mt-4 p-4 sm:p-5 pt-6 sm:pt-6 flex flex-col gap-4">
        {/* Section-Header */}
        <div className="flex items-center gap-2">
          <Clock
            aria-hidden="true"
            className="size-4 text-[var(--surf-deep)]/60 dark:text-white/60 shrink-0"
            strokeWidth={2.25}
          />
          <span className="font-oswald text-[11px] uppercase tracking-[0.18em] text-[var(--surf-deep)]/70 dark:text-white/70">
            {t("calendarSettings.timeWindowsHeading")}
          </span>
        </div>

        {/* Mobile: Tab-Umschalter (< lg). Desktop: beide Spalten (>= lg). */}

        {/* Mobile Tab-Umschalter — nur sichtbar unter lg */}
        <div
          className="lg:hidden flex rounded-sm border-2 border-[var(--surf-deep)]/20 dark:border-white/20 overflow-hidden"
          role="tablist"
          aria-label={t("calendarSettings.bucketTabsAriaLabel")}
        >
          {BUCKET_ORDER.map((bucket) => {
            const meta = BUCKET_META_KEYS[bucket];
            const isActive = bucket === activeBucket;
            return (
              <button
                key={bucket}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`bucket-panel-${bucket}`}
                id={`bucket-tab-${bucket}`}
                onClick={() => setActiveBucket(bucket)}
                className={`flex-1 py-2.5 font-stencil text-[13px] tracking-wider uppercase transition-colors ${
                  isActive
                    ? "bg-[var(--surf-deep)] text-white dark:bg-white dark:text-[var(--surf-deep)]"
                    : "bg-white dark:bg-zinc-950 text-[var(--surf-deep)]/60 dark:text-white/60 hover:text-[var(--surf-deep)] dark:hover:text-white"
                }`}
              >
                {t(meta.labelKey)}
                <span className="block font-oswald text-[9px] uppercase tracking-[0.18em] opacity-70 leading-none mt-0.5">
                  {t(meta.sublabelKey)}
                </span>
              </button>
            );
          })}
        </div>

        {/* Mobile: sichtbares Panel fuer den aktiven Bucket */}
        <div className="lg:hidden">
          {BUCKET_ORDER.map((bucket) => (
            <div
              key={bucket}
              role="tabpanel"
              id={`bucket-panel-${bucket}`}
              aria-labelledby={`bucket-tab-${bucket}`}
              hidden={bucket !== activeBucket}
            >
              <BucketSection
                bucket={bucket}
                slots={config[bucket]}
                {...makeBucketCallbacks(bucket)}
              />
            </div>
          ))}
        </div>

        {/* Desktop: beide Buckets nebeneinander (unveraendert) */}
        <div className="hidden lg:grid lg:grid-cols-2 lg:gap-4">
          {BUCKET_ORDER.map((bucket) => (
            <BucketSection
              key={bucket}
              bucket={bucket}
              slots={config[bucket]}
              {...makeBucketCallbacks(bucket)}
            />
          ))}
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
          {t("calendarSettings.timeWindowsHelp")}
        </p>
      </div>
    </div>
  );
}

// ─── BucketSection ────────────────────────────────────────────────────────

function BucketSection({
  bucket,
  slots,
  onPriorityChange,
  onHourChange,
}: {
  bucket: BucketKey;
  slots: TimeWindowSlot[];
  onPriorityChange: (slot: TimeSlotKey, priority: TimeSlotPriority) => void;
  onHourChange: (
    slot: TimeSlotKey,
    field: "startHour" | "endHour",
    value: number,
  ) => void;
}) {
  const t = useT();
  const metaKeys = BUCKET_META_KEYS[bucket];
  // Map slot-key → config fuer schnellen Lookup. Schema garantiert alle 4
  // Keys (Repository normalisiert) — der Fallback ist defensive.
  const slotByKey = useMemo(() => {
    const map = new Map<TimeSlotKey, TimeWindowSlot>();
    for (const s of slots) {
      if (ALL_TIME_SLOT_KEYS.includes(s.slot)) map.set(s.slot, s);
    }
    return map;
  }, [slots]);

  return (
    <section className="rounded-sm border border-[var(--surf-deep)]/15 dark:border-white/15 bg-zinc-50 dark:bg-zinc-900/40 p-3">
      {/* Bucket-Header — nur auf Desktop sichtbar, Mobile nutzt den Tab-Reiter */}
      <div className="hidden lg:flex items-baseline justify-between gap-2 mb-3 px-1">
        <span className="font-stencil text-[16px] tracking-wider text-[var(--surf-deep)] dark:text-white leading-none">
          {t(metaKeys.labelKey)}
        </span>
        <span className="font-oswald text-[10px] uppercase tracking-wider text-[var(--surf-deep)]/60 dark:text-white/60">
          {t(metaKeys.sublabelKey)}
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {TIME_SLOT_META.map((m) => {
          const cfg = slotByKey.get(m.key) ?? {
            slot: m.key,
            startHour: m.defaultStart,
            endHour: m.defaultEnd,
            priority: "off" as const,
          };
          return (
            <li
              key={m.key}
              className={`rounded-sm border px-3 py-2.5 transition-colors ${
                cfg.priority === "favorite"
                  ? "border-[var(--surf-deep)]/30 bg-[var(--volcom-yellow)]/15 dark:border-white/30 dark:bg-white/5"
                  : cfg.priority === "alternative"
                    ? "border-[var(--surf-deep)]/20 bg-white dark:border-white/20 dark:bg-zinc-900"
                    : "border-[var(--surf-deep)]/10 bg-zinc-50 dark:border-white/10 dark:bg-zinc-900/40"
              }`}
            >
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-semibold text-[var(--surf-deep)] dark:text-white">
                    {t(m.labelKey)}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {t(m.hintKey)}
                  </span>
                </div>
                <PriorityTripleToggle
                  bucket={bucket}
                  slot={m.key}
                  current={cfg.priority}
                  onChange={(p) => onPriorityChange(m.key, p)}
                />
              </div>
              {cfg.priority !== "off" ? (
                <div className="mt-2.5 grid grid-cols-2 gap-2">
                  <HourField
                    label={t("calendarSettings.fromLabel")}
                    value={cfg.startHour}
                    min={0}
                    max={23}
                    onChange={(v) => onHourChange(m.key, "startHour", v)}
                  />
                  <HourField
                    label={t("calendarSettings.toLabel")}
                    value={cfg.endHour}
                    min={1}
                    max={24}
                    onChange={(v) => onHourChange(m.key, "endHour", v)}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ─── HourField ────────────────────────────────────────────────────────────

/**
 * Touch-freundliches Stunden-Feld: Minus/Plus-Stepper-Buttons flankieren das
 * Input fuer komfortables Erhoehen/Reduzieren ohne Tipptastatur. Das Input
 * selbst nutzt `inputMode="numeric"` damit iOS den Zahlen-Numpad oeffnet.
 */
function HourField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  const t = useT();
  function decrement(): void {
    if (value > min) onChange(value - 1);
  }
  function increment(): void {
    if (value < max) onChange(value + 1);
  }

  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10px] font-oswald uppercase tracking-wider text-[var(--surf-deep)]/60 dark:text-white/60">
        {label}
      </span>
      <div className="flex items-stretch h-10 rounded-sm border border-[var(--surf-deep)]/20 dark:border-white/20 overflow-hidden bg-white dark:bg-zinc-900">
        {/* Minus-Stepper */}
        <button
          type="button"
          aria-label={t("calendarSettings.hourDecrease", { label })}
          onClick={decrement}
          disabled={value <= min}
          className="w-9 shrink-0 flex items-center justify-center text-base font-bold text-[var(--surf-deep)] dark:text-white border-r border-[var(--surf-deep)]/15 dark:border-white/15 disabled:opacity-30 active:bg-[var(--surf-deep)]/5"
        >
          −
        </button>
        {/* Eingabefeld */}
        <input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(e) =>
            onChange(clampHour(e.target.value, min, max))
          }
          className="flex-1 min-w-0 text-center text-sm tabular-nums font-medium text-[var(--surf-deep)] dark:text-white bg-transparent focus:outline-none"
        />
        {/* Plus-Stepper */}
        <button
          type="button"
          aria-label={t("calendarSettings.hourIncrease", { label })}
          onClick={increment}
          disabled={value >= max}
          className="w-9 shrink-0 flex items-center justify-center text-base font-bold text-[var(--surf-deep)] dark:text-white border-l border-[var(--surf-deep)]/15 dark:border-white/15 disabled:opacity-30 active:bg-[var(--surf-deep)]/5"
        >
          +
        </button>
      </div>
    </div>
  );
}

// ─── PriorityTripleToggle ──────────────────────────────────────────────────

function PriorityTripleToggle({
  bucket,
  slot,
  current,
  onChange,
}: {
  bucket: BucketKey;
  slot: TimeSlotKey;
  current: TimeSlotPriority;
  onChange: (next: TimeSlotPriority) => void;
}) {
  const t = useT();
  return (
    <div
      role="radiogroup"
      aria-label={t("calendarSettings.priorityGroupAriaLabel", { slot, bucket })}
      className="flex items-center gap-1 flex-wrap"
    >
      {PRIORITY_BUTTONS.map((btn) => {
        const isActive = btn.value === current;
        // Aktiv: ink-stamp-on (gelb-Fill + Haken). Inaktiv: ink-stamp-off
        // (gedaempfter Rahmen) — klarer Kontrast, welche Prioritaet gilt.
        const cls = isActive
          ? "ink-stamp ink-stamp-sm ink-stamp-on"
          : "ink-stamp ink-stamp-sm ink-stamp-off";
        const tooltip = t(btn.tooltipKey);
        return (
          <button
            key={`${bucket}-${slot}-${btn.value}`}
            type="button"
            role="radio"
            aria-checked={isActive}
            aria-label={tooltip}
            title={tooltip}
            disabled={isActive}
            onClick={() => {
              if (!isActive) onChange(btn.value);
            }}
            className={`${cls} !gap-1 !px-2.5 !py-0.5 !text-[10px] !tracking-[0.08em] !whitespace-nowrap`}
          >
            {isActive && (
              <Check
                className="size-3 shrink-0"
                strokeWidth={3.5}
                aria-hidden="true"
              />
            )}
            {t(btn.labelKey)}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Strict number-input parser fuer Stunden-Felder. Verhindert dass "25" als
 * 25 Uhr persistiert wird und der Sync still kaputt geht.
 */
function clampHour(raw: string, min: number, max: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return min;
  return Math.max(min, Math.min(max, parsed));
}
