/**
 * Dev-Test-Login-Karte auf dem Welcome-Screen.
 *
 * Bewusst KEIN eigener Env-Check: `enabled` wird vom Server-Component-
 * Parent (`page.tsx`) per `isDevLoginEnabled()` ermittelt und als Prop
 * durchgereicht. So landet die server-only Variable `DEV_TEST_LOGIN`
 * nie im Client-Bundle — auf Production / Vercel ist `enabled` immer
 * `false` und die Karte rendert kein Markup.
 *
 * Bewusst betont haesslich (gestrichelter Amber-Rahmen, Monospace-Hinweis):
 * der Test-Login darf nie mit dem echten Google-Login verwechselt werden.
 */
export function DevLoginCard({ enabled }: { enabled: boolean }) {
  if (!enabled) return null;

  const options: ReadonlyArray<{ state: string; label: string; hint: string }> =
    [
      {
        state: "dashboard",
        label: "Dashboard",
        hint: "Onboardeter User, 2 Spots + Forecast",
      },
      {
        state: "onboarding",
        label: "Onboarding",
        hint: "Frischer User, Wizard ab Schritt 1",
      },
      {
        state: "spot-wizard",
        label: "Spot-Wizard",
        hint: "Kalender gesetzt, Wizard ab Schritt 3",
      },
    ];

  return (
    <div className="w-full max-w-sm rounded-md border-2 border-dashed border-amber-500/70 bg-amber-50/85 dark:bg-amber-950/30 p-4 flex flex-col gap-3">
      <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-amber-700 dark:text-amber-400">
        Dev-Test-Login · nur lokal
      </p>
      <p className="text-xs leading-relaxed text-amber-900/80 dark:text-amber-200/80">
        Login ohne Google, fuer UI-Tests. Einstiegs-Zustand waehlen:
      </p>
      <div className="flex flex-col gap-1.5">
        {options.map((opt) => (
          <a
            key={opt.state}
            href={`/api/dev-login?state=${opt.state}`}
            className="group flex items-baseline justify-between gap-3 rounded-sm border border-amber-500/40 bg-white/70 dark:bg-amber-950/40 px-3 py-2 transition-colors hover:bg-amber-100 dark:hover:bg-amber-900/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            <span className="font-oswald text-sm font-semibold text-amber-900 dark:text-amber-100">
              {opt.label}
            </span>
            <span className="text-[10px] text-amber-700/70 dark:text-amber-300/70 text-right">
              {opt.hint}
            </span>
          </a>
        ))}
      </div>
      <p className="text-[10px] leading-relaxed text-amber-700/70 dark:text-amber-300/60">
        Calendar-Sync (Events schreiben) ist hiermit nicht testbar — er
        braucht ein echtes Google-Token.
      </p>
    </div>
  );
}
