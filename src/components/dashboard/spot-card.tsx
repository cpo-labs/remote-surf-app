"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, GripVertical, Pencil, Trash2 } from "lucide-react";

import { formatDay, formatNumber, formatTimeRange } from "@/lib/format";
import { useLocale, useT } from "@/lib/i18n/provider";
import { localTimeAt } from "@/lib/match/local-time";
import type { ValueRange } from "@/lib/spots/insight-core";
import { cn } from "@/lib/utils";

import type { DashboardSpot } from "./types";

const PRIORITIES = ["favorite", "alternative"] as const;
const SHOWN_REASONS = 3;

export function SpotCard({
  spot,
  onPriorityChange,
  onEdit,
  onDelete,
}: {
  spot: DashboardSpot;
  onPriorityChange: (priority: DashboardSpot["priority"]) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const { name, priority, insight } = spot;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: spot.id });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("paper", isDragging && "z-10 shadow-stamp")}
    >
      <div className="flex items-center pt-2 pr-2 pl-1">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={t("spots.move", { name })}
          className="icon-button w-8 cursor-grab touch-none active:cursor-grabbing"
        >
          <GripVertical className="size-4" aria-hidden="true" />
        </button>
        <h3 className="min-w-0 flex-1 truncate text-lg font-semibold">{name}</h3>
        <button
          type="button"
          onClick={onEdit}
          aria-label={t("spots.edit", { name })}
          className="icon-button"
        >
          <Pencil className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onDelete}
          aria-label={t("spots.delete", { name })}
          className="icon-button hover:bg-danger/10 hover:text-danger"
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex flex-col gap-4 px-4 pt-1 pb-4">
        <Outlook insight={insight} />
        {insight.forecast ? (
          <dl className="grid grid-cols-3 gap-2 border-t border-line pt-3">
            <Range
              label={t("spots.swell")}
              range={insight.forecast.swellM}
              digits={1}
              unit="m"
            />
            <Range
              label={t("spots.period")}
              range={insight.forecast.periodS}
              digits={0}
              unit="s"
            />
            <Range
              label={t("spots.wind")}
              range={insight.forecast.windKts}
              digits={0}
              unit="kts"
            />
          </dl>
        ) : null}
        <div
          role="radiogroup"
          aria-label={t("spots.priority", { name })}
          className="flex gap-2"
        >
          {PRIORITIES.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={option === priority}
              onClick={() => onPriorityChange(option)}
              className="choice flex-1"
            >
              {option === priority ? (
                <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
              ) : null}
              {t(`spots.${option}`)}
            </button>
          ))}
        </div>
      </div>
    </li>
  );
}

/** The next session, or the reason why there is none. */
function Outlook({ insight }: { insight: DashboardSpot["insight"] }) {
  const t = useT();
  const locale = useLocale();
  const { forecast, sessions, topReasons, ratedDays, hasMatch, timezone } =
    insight;

  const next = sessions[0];
  if (next) {
    const { dayKey } = localTimeAt(new Date(next.startMs), timezone);
    return (
      <p className="text-sm">
        <span className="mr-2 inline-block bg-mint px-1.5 py-0.5 font-label text-xs font-semibold tracking-wide uppercase">
          {t("spots.next")}
        </span>
        <span className="font-semibold">
          {formatDay(dayKey, locale)},{" "}
          {formatTimeRange(next.startMs, next.endMs, timezone, locale)}
        </span>
        {sessions.length > 1 ? (
          <span className="ml-2 text-muted">
            {t("spots.more", { count: sessions.length - 1 })}
          </span>
        ) : null}
      </p>
    );
  }
  if (!forecast) {
    return <p className="text-sm text-muted">{t("spots.noForecast")}</p>;
  }
  if (ratedDays === 0) {
    return <p className="text-sm text-muted">{t("spots.noSlots")}</p>;
  }
  if (hasMatch) {
    return <p className="text-sm text-muted">{t("spots.notChosen")}</p>;
  }
  return (
    <div className="text-sm">
      <p className="text-muted">{t("spots.noMatchWhy")}</p>
      <ul className="mt-2 flex flex-col gap-2">
        {topReasons.slice(0, SHOWN_REASONS).map(({ reason, days }) => (
          <li key={reason}>
            <div className="flex justify-between gap-3">
              <span className="font-medium">{t(`reasons.${reason}`)}</span>
              <span className="text-muted tabular-nums">
                {t("spots.reasonDays", { days, total: ratedDays })}
              </span>
            </div>
            <div className="mt-1 h-1.5 bg-line" aria-hidden="true">
              <div
                className="h-full bg-coral"
                style={{ width: `${(days / ratedDays) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Range({
  label,
  range,
  digits,
  unit,
}: {
  label: string;
  range: ValueRange | null;
  digits: number;
  unit: string;
}) {
  const locale = useLocale();
  const format = (value: number) => formatNumber(value, digits, locale);
  return (
    <div>
      <dt className="label">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold whitespace-nowrap tabular-nums">
        {range ? `${format(range.min)}–${format(range.max)}` : "?"}{" "}
        <span className="font-normal text-muted">{unit}</span>
      </dd>
    </div>
  );
}
