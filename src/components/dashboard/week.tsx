"use client";

import { formatDay, formatNumber, formatTimeRange } from "@/lib/format";
import { useLocale, useT } from "@/lib/i18n/provider";
import { localTimeAt } from "@/lib/match/local-time";
import type { PlannedSession } from "@/lib/spots/insights";
import { cn } from "@/lib/utils";

import type { DashboardSpot } from "./types";

/** From here on wave models disagree a lot. */
const RELIABLE_DAYS = 7;

interface SessionRow extends PlannedSession {
  spotName: string;
  timezone: string;
}

/** Planned sessions of all spots, one row per day. Times are spot times. */
export function Week({
  spots,
  days,
}: {
  spots: DashboardSpot[];
  days: string[];
}) {
  const t = useT();
  const byDay = new Map<string, SessionRow[]>(days.map((day) => [day, []]));
  for (const { name, insight } of spots) {
    for (const session of insight.sessions) {
      const { dayKey } = localTimeAt(new Date(session.startMs), insight.timezone);
      byDay
        .get(dayKey)
        ?.push({ ...session, spotName: name, timezone: insight.timezone });
    }
  }
  const isEmpty = [...byDay.values()].every((sessions) => sessions.length === 0);

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h2 className="block-title text-2xl">
          {t("week.title", { days: days.length })}
        </h2>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <li className="flex items-center gap-1.5">
            <span className="h-3 w-5 border-l-4 border-mint bg-ink" />
            {t("week.legendGreen")}
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-3 w-5 border border-l-4 border-coral bg-paper" />
            {t("week.legendYellow")}
          </li>
        </ul>
      </div>

      {isEmpty ? (
        <div className="paper paper-taped mt-4 flex flex-col items-center gap-3 px-6 py-14 text-center">
          <p className="font-brush text-3xl leading-tight">{t("week.emptyTitle")}</p>
          <p className="max-w-sm text-sm text-muted">{t("week.emptyBody")}</p>
        </div>
      ) : (
        <ol className="paper mt-4 divide-y divide-line">
          {[...byDay].map(([dayKey, sessions], index) => (
            <Day
              key={dayKey}
              dayKey={dayKey}
              sessions={sessions}
              isTrend={index >= RELIABLE_DAYS}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function Day({
  dayKey,
  sessions,
  isTrend,
}: {
  dayKey: string;
  sessions: SessionRow[];
  isTrend: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const weekday = new Date(`${dayKey}T00:00:00Z`).getUTCDay();
  const isWeekend = weekday === 0 || weekday === 6;

  return (
    <li
      className={cn(
        "grid min-h-14 grid-cols-[5.5rem_1fr] items-center gap-3 px-3 py-2 sm:grid-cols-[7rem_1fr] sm:px-4",
        isWeekend && "bg-mint/15",
      )}
    >
      <div>
        <p
          className={cn(
            "font-label text-sm font-semibold tracking-wide uppercase",
            sessions.length === 0 && "text-muted",
          )}
        >
          {formatDay(dayKey, locale)}
        </p>
        {isTrend ? (
          <p
            className="text-xs text-muted"
            title={t("week.trendHint", { days: RELIABLE_DAYS })}
          >
            {t("week.trend")}
          </p>
        ) : null}
      </div>
      <ul className="grid gap-2 md:grid-cols-2">
        {sessions
          .sort((a, b) => a.startMs - b.startMs)
          .map((session) => (
            <SessionBlock key={session.startMs} session={session} />
          ))}
      </ul>
    </li>
  );
}

function SessionBlock({ session }: { session: SessionRow }) {
  const locale = useLocale();
  const values = [
    session.swellM !== null && `${formatNumber(session.swellM, 1, locale)} m`,
    session.periodS !== null && `${formatNumber(session.periodS, 0, locale)} s`,
    session.windKts !== null && `${formatNumber(session.windKts, 0, locale)} kts`,
  ].filter(Boolean);
  const isGreen = session.status === "green";

  return (
    <li
      className={cn(
        "flex animate-rise flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-l-6 px-3 py-2",
        isGreen
          ? "border-mint bg-ink text-paper"
          : "border-coral bg-paper ring-1 ring-coral ring-inset",
      )}
    >
      <span className="text-sm font-semibold">{session.spotName}</span>
      <span className="font-block text-sm tabular-nums">
        {formatTimeRange(
          session.startMs,
          session.endMs,
          session.timezone,
          locale,
        )}
      </span>
      {values.length > 0 ? (
        <span
          className={cn(
            "basis-full text-xs tabular-nums",
            isGreen ? "text-paper/75" : "text-muted",
          )}
        >
          {values.join(" · ")}
        </span>
      ) : null}
    </li>
  );
}
