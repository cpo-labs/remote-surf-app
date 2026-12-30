import "server-only";

/**
 * Demo mode runs the whole app without a Google account and without keys:
 * generated forecasts, a local-only calendar and one shared demo user.
 *
 * It opens a login without credentials, so it must never be reachable on a
 * real instance. All three conditions have to hold: the flag is set, the
 * server is a development server, and it does not run on Vercel.
 */
export function isDemoMode(): boolean {
  return (
    process.env.DEMO_MODE === "true" &&
    process.env.NODE_ENV !== "production" &&
    process.env.VERCEL !== "1"
  );
}

/** Which screen the demo login leads to. */
export type DemoScenario = "dashboard" | "onboarding";

export function parseDemoScenario(raw: string | null): DemoScenario {
  return raw === "onboarding" ? "onboarding" : "dashboard";
}
