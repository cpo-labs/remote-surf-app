import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;

/**
 * Runs against the demo, which it starts itself. Set E2E_BASE_URL to check a
 * deployed instance instead. There only the public pages are tested.
 */
const deployedUrl = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: deployedUrl ? "landing.spec.ts" : undefined,
  // All tests share the demo user, so they have to take turns.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    baseURL: deployedUrl ?? `http://localhost:${PORT}`,
    locale: "en-GB",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: devices["Desktop Chrome"] },
    { name: "mobile", use: devices["Pixel 7"] },
  ],
  webServer: deployedUrl
    ? undefined
    : {
        command: `npm run demo -- --port ${PORT}`,
        url: `http://localhost:${PORT}`,
        timeout: 120_000,
      },
});
