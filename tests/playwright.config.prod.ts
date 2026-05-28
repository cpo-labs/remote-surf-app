import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke-test config for a deployed instance.
 *
 * Set `E2E_BASE_URL` to the URL of your deployed instance, e.g.:
 *   E2E_BASE_URL=https://your-instance.example.com npx playwright test --config=playwright.config.prod.ts
 *
 * No webServer spawn — tests run against the live deployment.
 */
const baseURL = process.env.E2E_BASE_URL;
if (!baseURL) {
  throw new Error(
    "E2E_BASE_URL must be set when using playwright.config.prod.ts (e.g. https://your-instance.example.com)",
  );
}

export default defineConfig({
  testDir: "./e2e",
  reporter: "list",
  forbidOnly: !!process.env.CI,
  retries: 1,
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
