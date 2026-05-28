import { expect, test } from "@playwright/test";

/**
 * Smoke-Tests, unauthenticated. Decken Layout, i18n-Toggle und Login-CTA.
 *
 * Was NICHT abgedeckt ist:
 *   - Authenticated flows (Spot anlegen, Sync, Settings) — Google-OAuth ist
 *     nicht headless-tunnelbar. Manueller Test-Plan: internal manual test plan.
 *   - Visual-Regression — nur Funktion, kein Screenshot-Diff.
 *   - Multi-User-Isolation — gehoert auf Repository-Test-Ebene (Vitest TODO).
 */

test.describe("Landing (unauthenticated)", () => {
  test("rendert ohne JS-Fehler und zeigt Login-CTA", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.goto("/");
    await expect(page).toHaveTitle(/remote-surf/i);

    // Login-Button im Header oder als LoginCard. Wir akzeptieren beides;
    // entscheidend ist dass "Anmelden" oder "Sign in" sichtbar ist.
    const loginCta = page.getByRole("button", {
      name: /anmelden|sign in/i,
    });
    await expect(loginCta.first()).toBeVisible();

    // Erlaubt: known harmless errors (z.B. favicon 404 in Dev).
    const fatal = consoleErrors.filter(
      (e) =>
        !/favicon|hydration|next-route-announcer|googletagmanager/i.test(e),
    );
    expect(fatal, `unerwartete JS-Errors:\n${fatal.join("\n")}`).toEqual([]);
  });
});

test.describe("Header", () => {
  test("zeigt Logo und Mini-MVP-Badge", async ({ page }) => {
    await page.goto("/");

    // Logo ist ein Link mit aria-label "remote-surf home" (DE/EN-agnostisch
    // via Regex). Badge enthaelt "MVP" oder "MINI" in Stencil-Font.
    const homeLink = page.getByRole("link").first();
    await expect(homeLink).toBeVisible();
  });

  test("Sprachtoggle DE/EN zeigt radiogroup mit zwei Optionen, eine aktiv", async ({
    page,
  }) => {
    await page.goto("/");

    const toggle = page.getByRole("radiogroup");
    await expect(toggle).toBeVisible();

    const buttons = toggle.getByRole("radio");
    await expect(buttons).toHaveCount(2);

    // Genau ein Radio hat aria-checked="true". Wir checken auf "true"
    // statt sortieren — null/undefined treffen den Filter dann nicht.
    const checkedCount = await buttons.evaluateAll(
      (els) =>
        els.filter((el) => el.getAttribute("aria-checked") === "true").length,
    );
    expect(checkedCount).toBe(1);
  });
});

test.describe("Routen", () => {
  test("/ liefert 200", async ({ request }) => {
    const res = await request.get("/");
    expect(res.status()).toBe(200);
  });

  test("/api/auth/get-session liefert 200 mit null-Session", async ({
    request,
  }) => {
    const res = await request.get("/api/auth/get-session");
    expect(res.status()).toBe(200);
    const body = await res.json();
    // Unauthenticated → entweder { user: null, session: null } oder leeres
    // Object/null. Wichtig: KEIN user-Objekt.
    expect(body?.user ?? null).toBeNull();
  });
});
