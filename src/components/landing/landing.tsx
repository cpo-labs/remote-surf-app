import { t, type Locale } from "@/lib/i18n/dict";

import { DemoCard } from "./demo-card";
import { InstallHint } from "./install-hint";
import { LoginCard } from "./login-card";
import { WeekPreview } from "./week-preview";

export function Landing({
  locale,
  isDemo,
}: {
  locale: Locale;
  isDemo: boolean;
}) {
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-10 lg:grid-cols-[1fr_26rem] lg:gap-16 lg:px-6 lg:py-16">
      <div className="flex min-w-0 flex-col">
        <p className="label">{t(locale, "landing.eyebrow")}</p>
        <h1 className="mt-4 flex flex-col items-start gap-2">
          <span className="tape -rotate-1 text-[clamp(1.6rem,8.2vw,3.5rem)]">
            {t(locale, "landing.headline1")}
          </span>
          <span className="ml-2 -rotate-2 font-brush text-2xl sm:text-3xl">
            {t(locale, "landing.headline2")}
          </span>
          <span className="tape rotate-1 bg-sun text-[clamp(1.9rem,10vw,4.5rem)]">
            {t(locale, "landing.headline3")}
          </span>
        </h1>
        <p className="mt-7 max-w-xl text-lg leading-relaxed">
          {t(locale, "landing.intro")}
        </p>
        <div className="mt-9 max-w-md">
          {isDemo ? <DemoCard locale={locale} /> : <LoginCard />}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-8">
        <WeekPreview locale={locale} />
        <InstallHint />
      </div>
    </div>
  );
}
