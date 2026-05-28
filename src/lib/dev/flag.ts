import "server-only";

/**
 * Dev-Test-Login — Schalter, Konstanten, State-Parsing.
 *
 * Dieser Modus erlaubt einen lokalen Login OHNE Google-OAuth, damit der
 * eingeloggte UI-Flow (Onboarding, Spot-Wizard, Dashboard, Bottom-Nav)
 * autonom getestet werden kann. Er greift NUR lokal und NIEMALS auf
 * Production — die drei Guards in `isDevLoginEnabled()` muessen alle
 * gleichzeitig erfuellt sein.
 *
 * `import "server-only"`: die server-only Variable `DEV_TEST_LOGIN` darf
 * nie ins Client-Bundle gelangen — ein versehentlicher Import dieses Moduls
 * in eine Client-Komponente schlaegt damit schon zur Build-Zeit fehl.
 *
 * Frei von schweren Imports gehalten: `auth.ts`, der Route-Handler und die
 * Welcome-Screen-Karte importieren `isDevLoginEnabled()` — eine schwere
 * Import-Kette (DB, Forecast-Sync) wuerde so in den Auth-Pfad lecken.
 * Die eigentliche Seed-Logik liegt deshalb getrennt in `seed.ts`.
 */

/** E-Mail des lokalen Test-Users. Bewusst eine offensichtlich falsche Adresse. */
export const TEST_USER_EMAIL = "dev-tester@example.com";

/** Passwort des Test-Users — nur lokal, nur dev. Kein Secret, kein Prod-Wert. */
export const TEST_USER_PASSWORD = "dev-test-login-local-only-2026";

/** Anzeigename des Test-Users. */
export const TEST_USER_NAME = "Dev Tester";

/**
 * Platzhalter-Kalender-ID. Der Test-User hat keinen echten Google-Kalender —
 * der Calendar-Sync (Events schreiben) ist mit diesem Login nicht testbar,
 * er braucht ein echtes Google-Token. Die ID erfuellt nur die
 * `defaultCalendarId !== null`-Bedingung im Routing (`page.tsx`).
 */
export const TEST_CALENDAR_ID = "dev-test-calendar";

/**
 * Einstiegs-Zustand des Test-Logins:
 *   - `dashboard`    voll onboardeter User mit 2 Spots + Forecast.
 *   - `onboarding`   frischer User -> Onboarding-Wizard ab Schritt 1.
 *   - `spot-wizard`  Kalender gesetzt, keine Spots -> Wizard ab Schritt 3.
 */
export type DevLoginState = "dashboard" | "onboarding" | "spot-wizard";

export function parseDevLoginState(raw: string | null): DevLoginState {
  if (raw === "onboarding" || raw === "spot-wizard") return raw;
  return "dashboard";
}

/**
 * `true` nur wenn ALLE drei Bedingungen erfuellt sind:
 *   1. DEV_TEST_LOGIN === "true"   (explizit aktiviert)
 *   2. NODE_ENV !== "production"   (kein Prod-Build)
 *   3. VERCEL !== "1"              (laeuft nicht auf Vercel)
 *
 * Selbst wenn die Env-Variable versehentlich auf Vercel gesetzt wird,
 * blocken Guard 2 + 3. Der Test-Login kann so nie public erreichbar werden.
 *
 * WICHTIG: `DEV_TEST_LOGIN` ist bewusst OHNE `NEXT_PUBLIC_`-Prefix — die
 * Variable darf nicht ins Client-Bundle gebacken werden. Diese Funktion
 * laeuft daher ausschliesslich server-seitig (Route-Handler, `auth.ts`,
 * RSC-Render in `page.tsx`). Client-Komponenten bekommen das Ergebnis als
 * Boolean-Prop durchgereicht, nie die Env-Variable selbst.
 */
export function isDevLoginEnabled(): boolean {
  return (
    process.env.DEV_TEST_LOGIN === "true" &&
    process.env.NODE_ENV !== "production" &&
    process.env.VERCEL !== "1"
  );
}
