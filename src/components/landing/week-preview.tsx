import { t, type Locale } from "@/lib/i18n/dict";
import { cn } from "@/lib/utils";

interface PreviewDay {
  /** 0 = Sunday. */
  weekday: number;
  session?: { spot: string; time: string; values: string; isGreen: boolean };
}

/** Fixed example data, so visitors see the result before they sign in. */
const WEEK: readonly PreviewDay[] = [
  { weekday: 1 },
  {
    weekday: 2,
    session: {
      spot: "Ribeira d'Ilhas",
      time: "08:00–10:00",
      values: "1.6 m · 13 s · 5 kts",
      isGreen: true,
    },
  },
  { weekday: 3 },
  {
    weekday: 4,
    session: {
      spot: "Supertubos",
      time: "15:00–17:00",
      values: "1.1 m · 10 s · 11 kts",
      isGreen: false,
    },
  },
  { weekday: 5 },
  {
    weekday: 6,
    session: {
      spot: "Ribeira d'Ilhas",
      time: "09:00–11:00",
      values: "1.9 m · 14 s · 4 kts",
      isGreen: true,
    },
  },
  { weekday: 0 },
];

export function WeekPreview({ locale }: { locale: Locale }) {
  const weekdayName = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  });
  return (
    <section className="lg:rotate-1">
      <div className="paper paper-taped p-5 pt-8 sm:p-7 sm:pt-9">
        <h2 className="block-title text-lg">{t(locale, "landing.previewTitle")}</h2>
        <ol className="mt-4 flex flex-col gap-2">
          {WEEK.map(({ weekday, session }) => (
            <li
              key={weekday}
              className="grid grid-cols-[3rem_1fr] items-center gap-2"
            >
              <span className="font-label text-sm font-semibold uppercase">
                {/* 4 January 1970 was a Sunday. */}
                {weekdayName.format(Date.UTC(1970, 0, 4 + weekday))}
              </span>
              {session ? (
                <div
                  className={cn(
                    "border-l-6 px-3 py-2",
                    session.isGreen
                      ? "border-mint bg-ink text-paper"
                      : "border-coral ring-1 ring-coral ring-inset",
                  )}
                >
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <span className="text-sm font-semibold">{session.spot}</span>
                    <span className="font-block text-sm">{session.time}</span>
                  </div>
                  <span
                    className={cn(
                      "text-xs",
                      session.isGreen ? "text-paper/75" : "text-muted",
                    )}
                  >
                    {session.values}
                  </span>
                </div>
              ) : (
                <div className="h-8 border border-dashed border-line" />
              )}
            </li>
          ))}
        </ol>
      </div>
      <p className="mt-3 px-1 text-sm text-muted">
        {t(locale, "landing.previewNote")}
      </p>
    </section>
  );
}
