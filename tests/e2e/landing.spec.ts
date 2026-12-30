import { expect, test } from "@playwright/test";

test("shows the landing page without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto("/");
  await expect(page).toHaveTitle("remote-surf");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("calendar");
  expect(errors).toEqual([]);
});

test("switches the language and remembers it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("radio", { name: "de" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Kalender");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
});

test("keeps sessions private and the cron endpoint closed", async ({ request }) => {
  const session = await request.get("/api/auth/get-session");
  expect(await session.json()).toBeNull();
  expect((await request.get("/api/cron/sync")).status()).toBe(401);
});

test("sends security headers", async ({ request }) => {
  const headers = async () => (await request.get("/")).headers();
  const first = await headers();
  expect(first).toMatchObject({
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-frame-options": "DENY",
  });
  expect(first).not.toHaveProperty("x-powered-by");

  const policy = first["content-security-policy"] ?? "";
  expect(policy).toContain("frame-ancestors 'none'");
  const scripts = policy.split("; ").find((rule) => rule.startsWith("script-src"));
  expect(scripts).toMatch(/'nonce-[^']+'/);
  expect(scripts).not.toContain("unsafe-inline");
  expect(policy).not.toBe((await headers())["content-security-policy"]);

  const api = await request.get("/api/auth/get-session");
  expect(api.headers()["x-content-type-options"]).toBe("nosniff");
});
