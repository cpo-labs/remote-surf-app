"use client";

import { CalendarCheck, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { AutoSyncController } from "@/components/dashboard/auto-sync-controller";
import { SYNC_STATE_EVENT, SYNC_TRIGGER_EVENT } from "@/components/dashboard/dashboard-tabs";
import { useT } from "@/lib/i18n";
import { updateSettingsAction } from "@/lib/settings/actions";
import {
  refreshAllForecastsAction,
  syncCalendarAction,
  type CappedDaySummary,
  type DiagnosticSample,
} from "@/lib/sync/actions";

type Props = {
  calendarName: string;
  forecastHorizonDays: number;
  hasSpots: boolean;
  spotsCount: number;
  autoSyncEnabled: boolean;
  autoSyncIntervalHours: number;
  lastAutoSyncAt: number | null;
};

const INTERVAL_OPTIONS: readonly number[] = [1, 3, 6, 12, 24];
const HOUR_MS = 60 * 60 * 1000;

export function SyncBar({
  calendarName,
  forecastHorizonDays,
  hasSpots,
  spotsCount,
  autoSyncEnabled,
  autoSyncIntervalHours,
  lastAutoSyncAt,
}: Props) {
  const t = useT();
  const [isPending, startTransition] = useTransition();
  const [status, setStatus] = useState<
    | { kind: "idle" }
    | { kind: "running"; message: string }
    | { kind: "done"; message: string }
    | { kind: "error"; message: string }
  >({ kind: "idle" });
  const [diagnostics, setDiagnostics] = useState<DiagnosticSample[]>([]);
  const [cappedDays, setCappedDays] = useState<CappedDaySummary[]>([]);
  const [maxSessionsPerDayApplied, setMaxSessionsPerDayApplied] = useState<
    number | null
  >(null);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  // Auto-sync state is mirrored locally so the toggle/select feel instant.
  // Server is the source of truth — values flow back in on the next render
  // when settings change via other surfaces.
  const [autoEnabled, setAutoEnabled] = useState(autoSyncEnabled);
  const [intervalHours, setIntervalHours] = useState(autoSyncIntervalHours);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(lastAutoSyncAt);

  // Mirror props into optimistic state so toggle/select feel instant; the
  // server remains source of truth on next page render. React 19's
  // set-state-in-effect rule fires here but the pattern is intentional.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAutoEnabled(autoSyncEnabled);
  }, [autoSyncEnabled]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIntervalHours(autoSyncIntervalHours);
  }, [autoSyncIntervalHours]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLastSyncAt(lastAutoSyncAt);
  }, [lastAutoSyncAt]);

  // Keep a `now` clock in state so "vor Xh / in ca. Xh" subtexts refresh.
  // Date.now() in useMemo would violate React 19 purity rules; reading
  // `now` is pure (state value).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  function persistAutoSync(patch: {
    autoSyncEnabled?: boolean;
    autoSyncIntervalHours?: number;
  }): void {
    // Fire-and-forget — UI already updated optimistically. Errors only matter
    // on the next page load (server is the source of truth).
    void updateSettingsAction(patch);
  }

  function handleToggle(): void {
    const next = !autoEnabled;
    setAutoEnabled(next);
    persistAutoSync({ autoSyncEnabled: next });
  }

  function handleIntervalChange(value: number): void {
    setIntervalHours(value);
    persistAutoSync({ autoSyncIntervalHours: value });
  }

  function runFullSync() {
    setStatus({ kind: "running", message: t("syncBar.loadingForecast") });
    startTransition(async () => {
      const forecast = await refreshAllForecastsAction();
      if (!forecast.ok) {
        setStatus({
          kind: "error",
          message: t("syncBar.forecastError", { error: forecast.error }),
        });
        return;
      }
      setStatus({ kind: "running", message: t("syncBar.matchingCalendar") });
      const sync = await syncCalendarAction();
      if (!sync.ok) {
        setStatus({
          kind: "error",
          message: t("syncBar.syncError", { error: sync.error }),
        });
        return;
      }
      const {
        created,
        updated,
        topRedReasons,
        noSlotsBuiltReason,
        diagnosticSamples,
        cappedDays: nextCappedDays,
        maxSessionsPerDay: appliedCap,
      } = sync.data;
      setDiagnostics(diagnosticSamples);
      setCappedDays(nextCappedDays);
      setMaxSessionsPerDayApplied(appliedCap);
      const written = created + updated;
      if (written > 0) {
        const message =
          spotsCount === 1
            ? written === 1
              ? t("syncBar.doneOneSpotOneSession")
              : t("syncBar.doneOneSpotMany", { count: written })
            : written === 1
              ? t("syncBar.doneMultiSpotOneSession", { spots: spotsCount })
              : t("syncBar.doneMultiSpotMany", {
                  count: written,
                  spots: spotsCount,
                });
        setStatus({ kind: "done", message });
      } else if (topRedReasons[0]) {
        setStatus({
          kind: "done",
          message: t("syncBar.noWindowsTopReason", {
            days: forecastHorizonDays,
            reason: topRedReasons[0].reason,
          }),
        });
      } else if (noSlotsBuiltReason === "no-snapshots") {
        setStatus({ kind: "done", message: t("syncBar.noSnapshots") });
      } else if (noSlotsBuiltReason === "all-filtered-by-sun-times") {
        setStatus({ kind: "done", message: t("syncBar.noSunTimes") });
      } else if (noSlotsBuiltReason === "no-time-windows") {
        setStatus({ kind: "done", message: t("syncBar.noTimeWindows") });
      } else {
        setStatus({
          kind: "done",
          message: t("syncBar.syncRanWithoutForecast"),
        });
      }
    });
  }

  // Bottom-Nav-Sync: der Sync-Button der mobilen Navigation dispatcht
  // SYNC_TRIGGER_EVENT — wir fuehren denselben `runFullSync` aus wie der
  // eigene Button. Ref-Indirektion haelt den Listener stabil.
  const runFullSyncRef = useRef(runFullSync);
  useEffect(() => {
    runFullSyncRef.current = runFullSync;
  });
  useEffect(() => {
    function onTrigger() {
      runFullSyncRef.current();
    }
    window.addEventListener(SYNC_TRIGGER_EVENT, onTrigger);
    return () => window.removeEventListener(SYNC_TRIGGER_EVENT, onTrigger);
  }, []);

  // Lauf-Status an die Bottom-Nav broadcasten (Spinner / Ergebnis-Icon).
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent(SYNC_STATE_EVENT, { detail: { kind: status.kind } }),
    );
  }, [status.kind]);

  const lastSyncLabel = useMemo(() => {
    if (!lastSyncAt) return null;
    return formatRelativePast(lastSyncAt, now, t);
  }, [lastSyncAt, now, t]);

  const nextSyncLabel = useMemo(() => {
    if (!autoEnabled) return null;
    if (!lastSyncAt) {
      return t("syncBar.nextAutoSyncInHours", { hours: intervalHours });
    }
    const nextMs = lastSyncAt + intervalHours * HOUR_MS;
    const deltaMs = nextMs - now;
    if (deltaMs <= 0) return t("syncBar.nextAutoSyncDue");
    return t("syncBar.nextAutoSync", { value: formatRelativeFuture(deltaMs, t) });
  }, [autoEnabled, intervalHours, lastSyncAt, now, t]);

  return (
    <div className="polaroid-card polaroid-card-flat p-5 sm:p-6 pt-9 sm:pt-9 flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <span className="hidden sm:inline-flex size-10 shrink-0 items-center justify-center rounded-sm bg-[var(--stone)] text-white dark:bg-white dark:text-[var(--stone)] -rotate-3 shadow-[2px_2px_0_rgba(10,10,10,0.18)]">
            <CalendarCheck className="size-5" strokeWidth={2.25} />
          </span>
          <div className="flex flex-col min-w-0 gap-1.5">
            <span className="tape-label tape-label-flat font-tape text-[10px] tracking-[0.2em] uppercase max-w-fit">
              {calendarName}
            </span>
            <p className="font-stencil text-[11px] text-[var(--surf-deep)]/80 dark:text-white/70 tracking-wider">
              {t("syncBar.forecastDays", { days: forecastHorizonDays })}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={runFullSync}
          disabled={isPending || !hasSpots}
          className="ink-stamp ink-stamp-sm group relative overflow-hidden"
        >
          {/* Subtle wave-pattern overlay nur on hover */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-30 transition-opacity duration-300"
            style={{
              backgroundImage:
                "repeating-linear-gradient(135deg, rgba(255,255,255,0.18) 0 2px, transparent 2px 8px)",
            }}
          />
          <RefreshCw
            className={`relative size-4 ${isPending ? "animate-spin" : ""}`}
            strokeWidth={2.5}
          />
          <span className="relative">
            {isPending ? t("syncBar.syncing") : t("syncBar.syncNow")}
          </span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-3 border-t border-[var(--surf-deep)]/10 dark:border-white/10">
        <div className="flex items-center gap-2">
          <ToggleSwitch
            checked={autoEnabled}
            onChange={handleToggle}
            disabled={!hasSpots}
            label={t("syncBar.autoSyncLabel")}
          />
        </div>

        <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 font-oswald font-semibold uppercase tracking-wider">
          <span>{t("syncBar.every")}</span>
          <select
            value={intervalHours}
            onChange={(e) => handleIntervalChange(Number(e.target.value))}
            disabled={!autoEnabled}
            aria-label={t("syncBar.autoSyncIntervalAriaLabel")}
            className="h-7 rounded-md border-2 border-[var(--surf-deep)]/20 dark:border-white/20 bg-white dark:bg-zinc-900 px-2 text-xs font-semibold text-[var(--surf-deep)] dark:text-white focus:border-[var(--surf-deep)] focus:ring-2 focus:ring-[var(--volcom-yellow)] focus:outline-none disabled:opacity-50 transition-colors"
          >
            {INTERVAL_OPTIONS.map((h) => (
              <option key={h} value={h}>
                {h}h
              </option>
            ))}
          </select>
          <span>{t("syncBar.hours")}</span>
        </label>

        <div className="flex flex-col text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
          {nextSyncLabel ? <span>{nextSyncLabel}</span> : null}
          {lastSyncLabel ? (
            <span>{t("syncBar.lastSync", { ago: lastSyncLabel })}</span>
          ) : null}
        </div>
      </div>

      {status.kind === "running" && (
        <div className="flex flex-col gap-1.5 animate-rs-fade-up">
          <p className="text-xs text-[var(--surf-deep)] dark:text-white flex items-center gap-2 font-oswald font-semibold uppercase tracking-wider">
            <span className="inline-block size-1.5 rounded-full bg-[var(--volcom-yellow)] animate-pulse" />
            {status.message}
          </p>
          {/* Erklaerung warum der Sync dauert — der Forecast wird pro Spot
              geholt und jede Stunde gegen die Conditions geprueft. */}
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
            {t("syncBar.runningHint")}
          </p>
        </div>
      )}
      {status.kind === "done" && (
        <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          {status.message}
        </p>
      )}
      {status.kind === "error" && (
        <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">
          {status.message}
        </p>
      )}

      {diagnostics.length > 0 && (
        <details
          open={showDiagnostics}
          onToggle={(e) => setShowDiagnostics((e.target as HTMLDetailsElement).open)}
          className="text-xs text-slate-500 dark:text-slate-400 border-t border-sky-100/50 dark:border-sky-900/20 pt-3"
        >
          <summary className="cursor-pointer select-none font-medium">
            {t("syncBar.diagnostics.summary")}
            {cappedDays.length > 0 ? (
              <span className="ml-2 inline-flex items-center gap-1 rounded-sm bg-[var(--volcom-yellow)]/30 text-[var(--surf-deep)] dark:text-white px-1.5 py-0.5 font-mono uppercase tracking-wider text-[10px]">
                {cappedDays.length === 1
                  ? t("syncBar.diagnostics.capActive", { count: 1 })
                  : t("syncBar.diagnostics.capActivePlural", {
                      count: cappedDays.length,
                    })}
              </span>
            ) : null}
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            {diagnostics.map((d) => (
              <DiagnosticRow key={d.spotId} sample={d} />
            ))}
          </div>
          {cappedDays.length > 0 && maxSessionsPerDayApplied !== null && (
            <CappedDaysBlock
              days={cappedDays}
              cap={maxSessionsPerDayApplied}
            />
          )}
        </details>
      )}

      <AutoSyncController
        enabled={autoEnabled && hasSpots}
        intervalHours={intervalHours}
        onSyncCompleted={(ts) => setLastSyncAt(ts)}
        isSyncing={isPending}
      />
    </div>
  );
}

function DiagnosticRow({ sample }: { sample: DiagnosticSample }) {
  const t = useT();
  if (sample.validAtIso === "") {
    return (
      <div className="rounded-md bg-[var(--volcom-yellow)]/12 border border-[var(--volcom-yellow)]/40 px-3 py-2">
        <div>
          <span className="font-semibold">{sample.spotName}</span>:{" "}
          {t("syncBar.diagnostics.noSnapshotsInHorizon")}
        </div>
        <NoMatchSampleDaysBlock days={sample.noMatchSampleDays} />
      </div>
    );
  }
  return (
    <div className="rounded-md bg-[var(--volcom-yellow)]/8 border border-[var(--volcom-yellow)]/30 px-3 py-2 font-mono text-[11px]">
      <div className="font-semibold font-sans text-slate-700 dark:text-slate-300">
        {sample.spotName} <span className="font-mono">@ {sample.validAtIso}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-3 mt-1 text-slate-600 dark:text-slate-400">
        <span>
          {t("syncBar.diagnostics.swellLabel")}: {fmt(sample.swellHeightM, "m")} @{" "}
          {fmt(sample.swellPeriodS, "s")} {fmt(sample.swellDirectionDeg, "°")}
        </span>
        <span>
          {t("syncBar.diagnostics.energyLabel")}:{" "}
          {fmt(sample.swellEnergyKjm2, "kJ/m²")}
        </span>
        <span>
          {t("syncBar.diagnostics.windLabel")}: {fmt(sample.windSpeedKts, "kts")}{" "}
          {fmt(sample.windDirectionDeg, "°")}
        </span>
        <span>
          {t("syncBar.diagnostics.tideLabel")}: {fmt(sample.tideHeightM, "m")} /{" "}
          {sample.tideState ?? "—"}
        </span>
      </div>
      {sample.nullFields.length > 0 && (
        <div className="mt-2 text-rose-600 dark:text-rose-400 font-sans">
          <span className="font-semibold uppercase tracking-wider text-[10px]">
            {t("syncBar.diagnostics.nullFromPrimary")}
          </span>{" "}
          <span className="font-mono text-[11px]">
            {sample.nullFields.join(", ")}
          </span>
        </div>
      )}
      <NoMatchSampleDaysBlock days={sample.noMatchSampleDays} />
    </div>
  );
}

function CappedDaysBlock({
  days,
  cap,
}: {
  days: CappedDaySummary[];
  cap: number;
}) {
  const t = useT();
  return (
    <div className="mt-3 flex flex-col gap-1">
      <div className="font-semibold font-sans text-slate-700 dark:text-slate-300 text-[11px] uppercase tracking-wider">
        {t("syncBar.diagnostics.capLimitTitle", { cap })}
      </div>
      <ul className="flex flex-col gap-1 font-mono text-[11px] text-slate-600 dark:text-slate-400 max-h-40 overflow-y-auto pr-1">
        {days.slice(0, 14).map((d) => (
          <li
            key={d.dateKey}
            className="rounded-sm bg-[var(--volcom-yellow)]/15 px-2 py-1"
          >
            <span className="font-sans font-semibold text-slate-700 dark:text-slate-300">
              {d.dateKey}
            </span>
            :{" "}
            {d.available === 1
              ? t("syncBar.diagnostics.capLineSingular", {
                  date: "",
                  available: d.available,
                  kept: d.kept,
                })
                  .replace(/^:\s*/, "")
              : t("syncBar.diagnostics.capLinePlural", {
                  date: "",
                  available: d.available,
                  kept: d.kept,
                })
                  .replace(/^:\s*/, "")}
          </li>
        ))}
      </ul>
    </div>
  );
}

function NoMatchSampleDaysBlock({
  days,
}: {
  days: DiagnosticSample["noMatchSampleDays"];
}) {
  const t = useT();
  if (!days || days.length === 0) return null;
  return (
    <div className="mt-2 font-sans text-[11px] text-slate-600 dark:text-slate-400 flex flex-col gap-1">
      <div className="font-semibold uppercase tracking-wider text-[10px] text-rose-600 dark:text-rose-400">
        {t("syncBar.diagnostics.whyRedTitle")}
      </div>
      <ul className="flex flex-col gap-0.5">
        {days.map((d) => (
          <li key={d.dateIsoUtc} className="font-mono text-[11px]">
            <span className="text-slate-700 dark:text-slate-300">
              {d.dateIsoUtc}
            </span>
            : {d.failedReasons.join(" · ")}
          </li>
        ))}
      </ul>
    </div>
  );
}

function fmt(value: number | null, unit: string): string {
  if (value === null) return "—";
  return `${value.toFixed(1)}${unit}`;
}

type ToggleSwitchProps = {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  label: string;
};

function ToggleSwitch({ checked, onChange, disabled, label }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className="group inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 disabled:opacity-50"
    >
      <span
        className={`relative inline-flex h-[18px] w-8 items-center rounded-sm transition-colors duration-150 ${
          checked
            ? "bg-[var(--surf-deep)] dark:bg-white"
            : "bg-slate-300 dark:bg-zinc-700"
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-sm transition-transform duration-150 ${
            checked
              ? "translate-x-[15px] bg-[var(--volcom-yellow)]"
              : "translate-x-0.5 bg-white"
          }`}
        />
      </span>
      <span className="font-medium">{label}</span>
    </button>
  );
}

type TFn = (
  key: string,
  params?: Record<string, string | number>,
) => string;

function formatRelativePast(timestampMs: number, nowMs: number, t: TFn): string {
  const deltaMs = Math.max(0, nowMs - timestampMs);
  return formatRelativeFuture(deltaMs, t);
}

function formatRelativeFuture(deltaMs: number, t: TFn): string {
  const minutes = Math.floor(deltaMs / 60_000);
  if (minutes < 1) return t("syncBar.relativeLessOneMin");
  if (minutes < 60) return t("syncBar.relativeMinutes", { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const remMin = minutes % 60;
    if (remMin === 0) return t("syncBar.relativeHours", { hours });
    return t("syncBar.relativeHoursMin", { hours, minutes: remMin });
  }
  const days = Math.floor(hours / 24);
  return t("syncBar.relativeDays", { days });
}
