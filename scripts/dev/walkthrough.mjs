// Dev-Test-Login Walkthrough — faehrt den eingeloggten UI-Flow autonom ab
// und legt Screenshots + ein Konsolen-Fehler-Log in _output/dev-login-screens/.
//
// Voraussetzung: Dev-Server laeuft auf :3000 mit NEXT_PUBLIC_DEV_TEST_LOGIN=true.
// Aufruf:  node tests/dev/walkthrough.mjs

import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";

const BASE = "http://localhost:3000";
const OUT = "_output/dev-login-screens";

const findings = [];
let shotIndex = 0;

function attachListeners(page, tag) {
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      findings.push(`[console.error · ${tag}] ${msg.text()}`);
    }
  });
  page.on("pageerror", (err) => {
    findings.push(`[pageerror · ${tag}] ${err.message}`);
  });
  page.on("requestfailed", (req) => {
    const u = req.url();
    if (u.includes("localhost:3000")) {
      findings.push(`[requestfailed · ${tag}] ${u} — ${req.failure()?.errorText}`);
    }
  });
}

async function shot(page, name) {
  shotIndex += 1;
  const file = `${OUT}/${String(shotIndex).padStart(2, "0")}-${name}.png`;
  await page.screenshot({ path: file, fullPage: true });
  console.log("  shot:", file);
}

async function settle(page, ms = 900) {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForTimeout(ms);
  // Echten Next.js Dev-Error-Dialog erkennen (Runtime-/Hydration-Fehler).
  // Nicht `[data-nextjs-toast]` pruefen — das ist der Compile-Indikator
  // und in dev immer da. Runtime-Fehler loggen ohnehin `console.error`,
  // was die Listener oben separat einfangen.
  const dialog = await page
    .locator("[data-nextjs-dialog]")
    .count()
    .catch(() => 0);
  if (dialog > 0) {
    findings.push("[dev-overlay] Next.js Error-Dialog sichtbar");
  }
}

async function run() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();

  // ─── Mobile (iPhone 13 / 390x844) ───────────────────────────────────────
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

  // Dashboard-Zustand: 2 Spots + Forecast.
  {
    const page = await mobile.newPage();
    attachListeners(page, "mobile/dashboard");
    await page.goto(`${BASE}/api/dev-login?state=dashboard`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page, 1500);
    await shot(page, "mobile-dashboard-overview");

    // Bottom-Nav-Tabs durchklicken.
    const tabButtons = page.locator("nav[aria-label] button");
    const tabCount = await tabButtons.count();
    findings.push(`[info] Bottom-Nav: ${tabCount} Buttons (3 Tabs + Sync erwartet)`);
    for (let i = 0; i < Math.min(tabCount - 1, 3); i++) {
      await tabButtons
        .nth(i)
        .click({ force: true, timeout: 5000 })
        .catch((e) => {
          findings.push(`[click-fail] Tab ${i}: ${e.message.split("\n")[0]}`);
        });
      await settle(page, 700);
      await shot(page, `mobile-tab-${i}`);
    }

    // Spot-Wizard ueber den "+ Neuer Spot"-Button im Spots-Tab oeffnen.
    await tabButtons.nth(1).click({ force: true, timeout: 5000 }).catch(() => {});
    await settle(page, 700);
    const addSpot = page.getByRole("button", { name: /neuer spot/i }).first();
    if (await addSpot.count()) {
      await addSpot.click({ force: true, timeout: 5000 }).catch((e) => {
        findings.push(`[click-fail] Spot-Wizard oeffnen: ${e.message.split("\n")[0]}`);
      });
      await settle(page, 1200);
      await shot(page, "mobile-spot-wizard-from-dashboard");
    } else {
      findings.push("[info] '+ Neuer Spot'-Button im Spots-Tab nicht gefunden");
    }
    await page.close();
  }

  // Onboarding-Zustand: frischer User, Wizard ab Schritt 1.
  {
    const page = await mobile.newPage();
    attachListeners(page, "mobile/onboarding");
    await page.goto(`${BASE}/api/dev-login?state=onboarding`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page, 1500);
    await shot(page, "mobile-onboarding-step1");
    // Weiter zu Schritt 2 (Kalender) — die Wizard-CTA traegt `.ink-stamp`,
    // so treffen wir nicht versehentlich einen Header-Button.
    const next = page.locator("main button.ink-stamp").first();
    await next.click({ force: true, timeout: 5000 }).catch((e) => {
      findings.push(`[click-fail] Onboarding Schritt 1->2: ${e.message.split("\n")[0]}`);
    });
    await settle(page, 1200);
    await shot(page, "mobile-onboarding-step2-calendar");
    await page.close();
  }

  // Spot-Wizard-Zustand: Wizard ab Schritt 3.
  {
    const page = await mobile.newPage();
    attachListeners(page, "mobile/spot-wizard");
    await page.goto(`${BASE}/api/dev-login?state=spot-wizard`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page, 1500);
    await shot(page, "mobile-onboarding-step3");
    const openWizard = page.locator("main button.ink-stamp").first();
    await openWizard.click({ force: true, timeout: 5000 }).catch((e) => {
      findings.push(`[click-fail] Spot-Wizard oeffnen (Schritt 3): ${e.message.split("\n")[0]}`);
    });
    await settle(page, 1200);
    await shot(page, "mobile-spot-wizard-stage1");
    await page.close();
  }
  await mobile.close();

  // ─── Desktop (1440x900) ─────────────────────────────────────────────────
  const desktop = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  {
    const page = await desktop.newPage();
    attachListeners(page, "desktop/dashboard");
    await page.goto(`${BASE}/api/dev-login?state=dashboard`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page, 1500);
    await shot(page, "desktop-dashboard");
    await page.close();
  }
  {
    const page = await desktop.newPage();
    attachListeners(page, "desktop/onboarding");
    await page.goto(`${BASE}/api/dev-login?state=onboarding`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page, 1500);
    await shot(page, "desktop-onboarding");
    await page.close();
  }
  await desktop.close();
  await browser.close();

  const report = [
    `Dev-Login Walkthrough — ${new Date().toISOString()}`,
    `${shotIndex} Screenshots in ${OUT}/`,
    "",
    "Beobachtungen / Konsolen-Fehler:",
    ...(findings.length ? findings.map((f) => `  - ${f}`) : ["  (keine)"]),
    "",
  ].join("\n");
  await writeFile(`${OUT}/report.txt`, report);
  console.log("\n" + report);
}

run().catch((e) => {
  console.error("Walkthrough fehlgeschlagen:", e);
  process.exit(1);
});
