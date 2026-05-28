import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright-Smoke-Tests fuer remote-surf.
 *
 * Strategie: nur unauthenticated Pfade. Google-OAuth ist nicht durch
 * Playwright tunnelbar (Google blockt Headless), und ein Mock der better-auth
 * Session ist fuer einen ersten Smoke-Set Overkill. Authenticated Flows
 * (Spots, Sync, Multi-User) deckt der User manuell via internal manual test plan.
 *
 * Der Dev-Server wird automatisch hochgefahren; wenn schon einer auf :3000
 * laeuft (z.B. via `npm run dev`), reusen wir den.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "github" : "list",

  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
