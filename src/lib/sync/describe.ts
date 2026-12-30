import type { ForecastPoint } from "@/lib/forecast/types";
import { t, type Locale } from "@/lib/i18n/dict";
import { compassLabel, meanDirection } from "@/lib/match/angles";

/** Text of the calendar event: what the forecast says for this session. */
export function describeSession(
  points: readonly ForecastPoint[],
  locale: Locale,
): string {
  const values = (key: "swellHeightM" | "swellPeriodS" | "swellDirectionDeg" | "windSpeedKts" | "windDirectionDeg" | "tideHeightM") =>
    points.map((p) => p[key]).filter((v): v is number => v !== undefined);
  const mean = (list: number[]) =>
    list.length > 0 ? list.reduce((a, b) => a + b, 0) / list.length : undefined;
  const from = (directions: number[]) => {
    const deg = meanDirection(directions);
    return deg === undefined
      ? ""
      : ` ${t(locale, "event.from", { deg: Math.round(deg), compass: compassLabel(deg) })}`;
  };

  const lines: string[] = [];
  const height = mean(values("swellHeightM"));
  const period = mean(values("swellPeriodS"));
  if (height !== undefined) {
    const suffix = period === undefined ? "" : ` @ ${period.toFixed(0)} s`;
    lines.push(
      `${t(locale, "event.swell")}: ${height.toFixed(1)} m${suffix}${from(values("swellDirectionDeg"))}`,
    );
  }
  const wind = mean(values("windSpeedKts"));
  if (wind !== undefined) {
    lines.push(
      `${t(locale, "event.wind")}: ${wind.toFixed(0)} kts${from(values("windDirectionDeg"))}`,
    );
  }
  const tides = values("tideHeightM");
  const first = tides[0];
  const last = tides[tides.length - 1];
  if (first !== undefined && last !== undefined) {
    const trend =
      Math.abs(last - first) < 0.1 ? "steady" : last > first ? "rising" : "falling";
    lines.push(
      `${t(locale, "event.tide")}: ${first.toFixed(1)} m, ${t(locale, `event.${trend}`)}`,
    );
  }
  lines.push("", t(locale, "event.footer"));
  return lines.join("\n");
}
