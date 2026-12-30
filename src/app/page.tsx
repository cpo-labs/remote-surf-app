import { Dashboard } from "@/components/dashboard/dashboard";
import { Landing } from "@/components/landing/landing";
import { Footer } from "@/components/layout/footer";
import { Header } from "@/components/layout/header";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { getCurrentUser } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/demo/mode";
import { hasTideSource } from "@/lib/forecast/providers";
import { getServerLocale } from "@/lib/i18n/server";
import { getOrCreateSettings, timeWindowsOf } from "@/lib/settings/repository";

export default async function Home() {
  const [user, locale] = await Promise.all([getCurrentUser(), getServerLocale()]);
  const isDemo = isDemoMode();
  return (
    <>
      <Header locale={locale} user={user} isDemo={isDemo} />
      <main className="w-full">
        {user ? (
          <SignedIn userId={user.id} />
        ) : (
          <Landing locale={locale} isDemo={isDemo} />
        )}
      </main>
      {user ? null : <Footer />}
    </>
  );
}

async function SignedIn({ userId }: { userId: string }) {
  const settings = await getOrCreateSettings(userId);
  if (settings.onboardingCompletedAt && settings.defaultCalendarId) {
    return (
      <Dashboard settings={settings} calendarId={settings.defaultCalendarId} />
    );
  }
  return (
    <OnboardingWizard
      hasCalendar={settings.defaultCalendarId !== null}
      hasTideSource={hasTideSource()}
      sessionDurationMinutes={settings.sessionDurationMinutes}
      timeWindows={timeWindowsOf(settings)}
    />
  );
}
