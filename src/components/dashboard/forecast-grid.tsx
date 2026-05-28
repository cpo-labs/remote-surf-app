"use client";

import { useEffect, useMemo, useState } from "react";

import { useLocale, useT } from "@/lib/i18n";

import type { DashboardBlock } from "./types";

type SpotPin = { id: string; name: string; lat: number; lng: number };

type Props = {
  spots: SpotPin[];
  blocks: DashboardBlock[];
  forecastHorizonDays: number;
};

export function ForecastGrid({
  spots,
  blocks,
  forecastHorizonDays,
}: Props) {
  const t = useT();
  const locale = useLocale();
  // Hydration-Bug-Fix: `generateDays` ruft `new Date()` + `setHours(0,0,0,0)`
  // — beides ist TZ-abhaengig und damit nicht deterministisch zwischen SSR
  // (Server-TZ, oft UTC) und Client (Browser-TZ). Wir markieren den initialen
  // SSR-Render als "leer" und befuellen `days` erst nach dem Client-Mount.
  // Das Polaroid-Empty-State (`blocks.length === 0`) bleibt davon unberuehrt
  // und rendert auf beiden Seiten identisch (kein Date-Aufruf).
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);
  const days = useMemo(
    () => (mounted ? generateDays(forecastHorizonDays, locale) : []),
    [mounted, forecastHorizonDays, locale],
  );
  const spotById = useMemo(
    () => new Map(spots.map((s) => [s.id, s])),
    [spots],
  );

  if (blocks.length === 0) {
    return (
      <section className="polaroid-card polaroid-card-rotate-r relative overflow-hidden p-10 pt-12 min-h-[320px] flex flex-col items-center justify-center gap-4 text-center">
        {/* Subtle halftone als Print-Texture im Empty-State */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 halftone opacity-40"
        />
        {/* Handwritten Brush statt Stencil — Stencil ist auf grosser Schrift
            in dem Cream-Polaroid schwer lesbar (verschwimmt mit der
            Halftone-Textur). Brush bleibt soulful UND lesbar. */}
        <p className="font-brush relative text-4xl text-[var(--surf-deep)] dark:text-white leading-tight max-w-sm">
          {t("forecastGrid.emptyTitle")}
        </p>
        <p className="relative text-sm text-slate-600 dark:text-slate-300 max-w-sm leading-relaxed">
          {t("forecastGrid.emptyHint")}
        </p>
      </section>
    );
  }

  return (
    <section className="polaroid-card polaroid-card-flat p-5 pt-9">
      <h2 className="font-stencil text-2xl text-[var(--surf-deep)] dark:text-white mb-4 px-1 leading-none tracking-wide">
        {t("forecastGrid.headingNextDays", { days: forecastHorizonDays })}
      </h2>
      <ol className="flex flex-col gap-2">
        {days.map((day) => {
          // Uebersicht zeigt bewusst ALLE Spots: jeder Block des Tages,
          // unabhaengig davon welcher Spot in der SpotList fokussiert ist.
          const dayBlocks = blocks.filter(
            (b) =>
              b.startMs >= day.startMs &&
              b.startMs < day.startMs + 24 * 60 * 60 * 1000,
          );
          return (
            <DayRow
              key={day.startMs}
              day={day}
              blocks={dayBlocks}
              spotById={spotById}
              locale={locale}
            />
          );
        })}
      </ol>
    </section>
  );
}

/**
 * Forecast-Horizont mit voller Detailgenauigkeit. Open-Meteo Marine liefert
 * ~7 Tage in stabiler Detailauflösung; danach werden Werte ungenauer und wir
 * markieren die Tage in der UI als vereinfacht.
 */
const DETAILED_FORECAST_HORIZON_DAYS = 7;
const DETAILED_FORECAST_HORIZON_MS =
  DETAILED_FORECAST_HORIZON_DAYS * 24 * 60 * 60 * 1000;

function DayRow({
  day,
  blocks,
  spotById,
  locale,
}: {
  day: { startMs: number; label: string; isWeekend: boolean };
  blocks: DashboardBlock[];
  spotById: Map<string, SpotPin>;
  locale: "de" | "en";
}) {
  const t = useT();
  const sortedBlocks = [...blocks].sort((a, b) => a.startMs - b.startMs);
  // Tage jenseits der Detail-Forecast-Reichweite (~7 Tage) markieren wir als
  // vereinfacht — die zugrundeliegenden Wetter-/Wellen-Modelle werden dahinter
  // unzuverlässig. Heuristik per Date-Vergleich:
  // (day.startMs - today.startMs) >= 7d → vereinfacht. Differenz inline statt
  // mounted-Guard, weil `day.startMs` bereits client-only ist (siehe
  // generateDays + mounted-Guard im Parent) — keine Hydration-Risiken.
  const dayOffsetMs = day.startMs - new Date().setHours(0, 0, 0, 0);
  const isSimplifiedForecast = dayOffsetMs >= DETAILED_FORECAST_HORIZON_MS;
  const tooltip = t("forecastGrid.simplifiedBadgeTooltip", {
    days: DETAILED_FORECAST_HORIZON_DAYS,
  });
  return (
    <li
      className={`grid grid-cols-[92px_1fr] gap-4 items-start py-2 px-2 rounded-sm transition-colors ${
        day.isWeekend
          ? "bg-[var(--surf-mint)]/10 border-l-2 border-l-[var(--surf-mint)]/50"
          : ""
      }`}
    >
      <div className="flex flex-col">
        <span className="font-stencil text-[15px] tracking-wider text-[var(--surf-deep)] dark:text-white">
          {day.label}
        </span>
        <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 mt-0.5 font-mono flex items-center gap-1">
          {sortedBlocks.length === 0
            ? t("forecastGrid.free")
            : sortedBlocks.length === 1
              ? t("forecastGrid.sessionsSingular")
              : t("forecastGrid.sessionsPlural", { count: sortedBlocks.length })}
          {isSimplifiedForecast ? (
            <span
              aria-label={tooltip}
              title={tooltip}
              className="inline-flex items-center rounded-sm bg-slate-200 dark:bg-zinc-800 text-slate-600 dark:text-slate-300 px-1 py-px text-[9px] normal-case tracking-normal font-sans"
            >
              {t("forecastGrid.simplifiedBadge")}
            </span>
          ) : null}
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        {sortedBlocks.length === 0 ? (
          <div className="h-9 rounded-sm border border-dashed border-slate-300/70 dark:border-zinc-800/80" />
        ) : (
          sortedBlocks.map((block) => {
            const spot = spotById.get(block.spotId);
            return (
              <div
                key={`${block.spotId}-${block.startMs}`}
                className={`rounded-sm px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 border-l-[3px] animate-rs-fade-up shadow-[1px_2px_0_rgba(10,10,10,0.08)] ${
                  block.status === "green"
                    ? "bg-[var(--surf-deep)] text-white border-l-[var(--surf-mint)] dark:bg-white dark:text-[var(--surf-deep)] dark:border-l-[var(--surf-mint)]"
                    : "bg-[var(--surf-coral)]/15 text-[var(--surf-deep)] border-l-[var(--surf-coral)] dark:bg-[var(--surf-coral)]/20 dark:text-white"
                }`}
              >
                <span className="font-stencil text-[12px] tracking-wider">
                  {spot?.name ?? t("forecastGrid.spotFallback")}
                </span>
                <span className="font-stencil text-[12px] tabular-nums tracking-wider">
                  {formatTime(block.startMs, locale)}–
                  {formatTime(block.endMs, locale)}
                </span>
              </div>
            );
          })
        )}
      </div>
    </li>
  );
}

function generateDays(
  count: number,
  locale: "de" | "en",
): Array<{ startMs: number; label: string; isWeekend: boolean }> {
  const intlLocale = locale === "de" ? "de-DE" : "en-US";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const fmt = new Intl.DateTimeFormat(intlLocale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(today.getTime() + i * 24 * 60 * 60 * 1000);
    const dow = d.getDay();
    return {
      startMs: d.getTime(),
      label: fmt.format(d),
      isWeekend: dow === 0 || dow === 6,
    };
  });
}

function formatTime(ms: number, locale: "de" | "en"): string {
  const intlLocale = locale === "de" ? "de-DE" : "en-US";
  return new Intl.DateTimeFormat(intlLocale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
}
