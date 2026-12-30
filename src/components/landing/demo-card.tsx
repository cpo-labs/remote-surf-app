import { t, type Locale } from "@/lib/i18n/dict";

/** Takes the place of the Google login while demo mode is on. */
export function DemoCard({ locale }: { locale: Locale }) {
  // Plain links on purpose: /api/demo sets the session cookie, so the browser
  // has to go there itself instead of prefetching it.
  return (
    <div className="paper paper-taped flex flex-col gap-4 p-6 pt-8">
      <h2 className="block-title text-lg">{t(locale, "landing.demoTitle")}</h2>
      <p className="text-sm text-muted">{t(locale, "landing.demoBody")}</p>
      <a href="/api/demo" className="stamp stamp-sun">
        {t(locale, "landing.openDemo")}
      </a>
      <a
        href="/api/demo?state=onboarding"
        className="self-center text-sm font-medium underline decoration-sun decoration-2 underline-offset-4"
      >
        {t(locale, "landing.demoOnboarding")}
      </a>
    </div>
  );
}
