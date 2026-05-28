import { headers } from "next/headers";

import { Dashboard } from "@/components/dashboard/dashboard";
import { DevLoginCard } from "@/components/dev/dev-login-card";
import { Footer } from "@/components/layout/footer";
import { Header } from "@/components/layout/header";
import { LoginCard } from "@/components/auth/login-card";
import { InstallHint } from "@/components/pwa/install-hint";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { auth } from "@/lib/auth";
import { isDevLoginEnabled } from "@/lib/dev/flag";
import { t } from "@/lib/i18n";
import { getServerLocale } from "@/lib/i18n/server";
import {
  effectivePrioritizedWindows,
  getOrCreateSettings,
} from "@/lib/settings/repository";
import { listSpotsForUser } from "@/lib/spots/repository";

export default async function Home() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  const locale = await getServerLocale(session?.user?.id);
  const isAuthed = Boolean(session?.user);

  return (
    <div className="flex flex-col flex-1">
      <Header />
      <main className="flex-1 w-full">
        {session?.user ? (
          <AuthenticatedRouter userId={session.user.id} />
        ) : (
          <WelcomeScreen locale={locale} />
        )}
      </main>
      {/* Footer nur fuer Gast-User. Im eingeloggten App-Modus wuerde er mit
          der fixen Bottom-Nav kollidieren. */}
      {!isAuthed ? <Footer locale={locale} /> : null}
    </div>
  );
}

async function AuthenticatedRouter({ userId }: { userId: string }) {
  const settings = await getOrCreateSettings(userId);
  const spots = await listSpotsForUser(userId);

  // Onboarding gilt als erledigt, wenn der Wizard durchlaufen wurde
  // (`onboardingCompletedAt`) ODER — Bestandsuser-Bypass — bereits ein
  // Kalender UND mindestens ein Spot existieren. Sonst: gefuehrter Wizard,
  // Einstiegs-Schritt aus dem DB-Zustand abgeleitet.
  const onboardingDone =
    settings.onboardingCompletedAt !== null ||
    (settings.defaultCalendarId !== null && spots.length > 0);
  // `|| !defaultCalendarId`: ohne Kalender kann das Dashboard nicht syncen —
  // dann immer in den Wizard, auch wenn `onboardingCompletedAt` gesetzt waere.
  // Narrowt zugleich `defaultCalendarId` auf `string` fuer den Dashboard-Pfad.
  if (!onboardingDone || !settings.defaultCalendarId) {
    return (
      <OnboardingWizard
        initialStep={settings.defaultCalendarId ? 3 : 1}
        sessionDurationMinutes={settings.sessionDurationMinutes}
        prioritizedTimeWindows={effectivePrioritizedWindows(settings)}
      />
    );
  }

  return (
    <Dashboard
      userId={userId}
      defaultCalendarId={settings.defaultCalendarId}
      forecastHorizonDays={settings.forecastHorizonDays}
      autoSyncEnabled={settings.autoSyncEnabled}
      autoSyncIntervalHours={settings.autoSyncIntervalHours}
      lastAutoSyncAt={settings.lastAutoSyncAt?.getTime() ?? null}
      maxSessionsPerDay={settings.maxSessionsPerDay}
      sessionDurationMinutes={settings.sessionDurationMinutes}
      prioritizedTimeWindows={effectivePrioritizedWindows(settings)}
    />
  );
}

function WelcomeScreen({ locale }: { locale: "de" | "en" }) {
  return (
    <div className="relative w-full max-w-md mx-auto px-5 py-6 sm:py-10 flex flex-col items-center gap-5">
      {/* Hero-Background — Print-Texture (Volcom-Vibe) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-64 halftone-strong opacity-50"
      />

      {/* PWA-Install-Hinweis zuerst — "Wie hole ich mir die App" als erster
          Blick. Versteckt sich selbst, wenn die App schon installiert ist. */}
      <InstallHint />

      {/* Hero — ab `sm` sichtbar. Auf dem Handy bewusst ausgeblendet: dort
          traegt die Login-Karte (Logo + Titel) das Branding, damit
          Install-Hinweis + Karte ohne Scroll auf einen Viewport passen. */}
      <div className="relative hidden sm:flex flex-col gap-2.5 items-center text-center min-w-0">
        <span className="tape-label font-tape text-[9px] tracking-[0.3em] uppercase">
          <span className="inline-block w-1.5 h-1.5 bg-[var(--volcom-yellow)] rounded-full animate-pulse mr-2 align-middle" />
          {t(locale, "welcome.eyebrow")}
        </span>

        <h1 className="flex flex-col items-center gap-1.5 text-[var(--surf-deep)] dark:text-white break-words">
          <span className="tape-label font-stencil text-[clamp(1.5rem,7vw,3rem)] max-w-full">
            {t(locale, "welcome.headlineLine1")}
          </span>
          <span className="font-brush text-lg sm:text-xl text-[var(--stone)] dark:text-white/90 inline-block rotate-[-2deg]">
            {t(locale, "welcome.headlineLine2")}
          </span>
          <span className="tape-label tape-label-rotate-r font-stencil text-[clamp(1.8rem,8.5vw,3.75rem)] max-w-full bg-[var(--volcom-yellow)] text-[var(--surf-deep)]">
            {t(locale, "welcome.headlineLine3")}
          </span>
        </h1>

        <p className="font-brush text-base sm:text-lg text-[var(--surf-deep)] dark:text-white/90 leading-tight max-w-sm inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
          <span className="inline-block -rotate-1">
            {t(locale, "welcome.subtitleLeft")}
          </span>
          <span
            aria-hidden="true"
            className="inline-block size-2 bg-[var(--volcom-yellow)] rotate-45"
          />
          <span className="inline-block rotate-1">
            {t(locale, "welcome.subtitleRight")}
          </span>
        </p>
      </div>

      <LoginCard />

      {/* Dev-Test-Login — `enabled` server-seitig ausgewertet, damit die
          Env-Variable nicht ins Client-Bundle gelangt. Auf Prod immer false. */}
      <DevLoginCard enabled={isDevLoginEnabled()} />
    </div>
  );
}
