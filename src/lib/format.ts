import type { Locale } from "@/lib/i18n/dict";

const INTL_LOCALE: Record<Locale, string> = { de: "de-DE", en: "en-GB" };

/** "Thu, 1 Jan" for a `YYYY-MM-DD` key. */
export function formatDay(dayKey: string, locale: Locale): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${dayKey}T00:00:00Z`));
}

/** "08:00–10:00" on the clock at the spot. */
export function formatTimeRange(
  startMs: number,
  endMs: number,
  timeZone: string,
  locale: Locale,
): string {
  const format = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
  return `${format.format(startMs)}–${format.format(endMs)}`;
}

export function formatNumber(
  value: number,
  digits: number,
  locale: Locale,
): string {
  return value.toLocaleString(INTL_LOCALE[locale], {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/** "1.5" for 90 minutes. */
export function formatHours(minutes: number, locale: Locale): string {
  return formatNumber(minutes / 60, minutes % 60 === 0 ? 0 : 1, locale);
}
