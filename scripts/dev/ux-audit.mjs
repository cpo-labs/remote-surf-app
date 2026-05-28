// UX-Audit — Viewport-Screenshots des eingeloggten Mobile-Flows in echten
// Geraete-Groessen, mehrere Scroll-Positionen. Fuer den UI/UX-Review von
// Kopfzeile, Bottom-Nav, Scrollverhalten und Schrift-/Bild-Platzierung.
//
// Voraussetzung: Dev-Server auf :3000 mit DEV_TEST_LOGIN=true.
// Aufruf:  node tests/dev/ux-audit.mjs [outDir]

import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

const BASE = "http://localhost:3000";
const OUT = process.argv[2] ?? "_output/ux-audit";

const DEVICES = [
  { tag: "se", width: 375, height: 667 }, // iPhone SE — kleinster gaengiger
  { tag: "13", width: 390, height: 844 }, // iPhone 13/14/15 — Mainstream
];

let n = 0;
async function shot(page, name) {
  n += 1;
  const file = `${OUT}/${String(n).padStart(2, "0")}-${name}.png`;
  await page.screenshot({ path: file });
  console.log("  ", file);
}

async function settle(page, ms = 1100) {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForTimeout(ms);
}

async function run() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();

  for (const dev of DEVICES) {
    const ctx = await browser.newContext({
      viewport: { width: dev.width, height: dev.height },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();

    // ─── Dashboard ────────────────────────────────────────────────────────
    await page.goto(`${BASE}/api/dev-login?state=dashboard`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page, 1600);
    await shot(page, `${dev.tag}-dashboard-top`);

    // Runterscrollen — sieht man Header verschwinden, Bottom-Nav fix bleiben?
    await page.evaluate(() => window.scrollTo(0, 9999));
    await page.waitForTimeout(500);
    await shot(page, `${dev.tag}-dashboard-bottom`);

    // Tab-Wechsel bei runtergescrolltem Viewport — bleibt der Scroll stehen?
    const tabs = page.locator("nav[aria-label] button");
    await tabs.nth(1).click({ force: true }).catch(() => {});
    await page.waitForTimeout(700);
    await shot(page, `${dev.tag}-spots-after-tabswitch`);

    // Spots-Tab sauber von oben.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);
    await shot(page, `${dev.tag}-spots-top`);

    // Zeitplan-Tab.
    await tabs.nth(2).click({ force: true }).catch(() => {});
    await page.waitForTimeout(700);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);
    await shot(page, `${dev.tag}-schedule-top`);

    // ─── Onboarding ───────────────────────────────────────────────────────
    await page.goto(`${BASE}/api/dev-login?state=onboarding`, {
      waitUntil: "domcontentloaded",
    });
    await settle(page, 1600);
    await shot(page, `${dev.tag}-onboarding-top`);

    await ctx.close();
  }
  await browser.close();
  console.log(`\n${n} Screenshots in ${OUT}/`);
}

run().catch((e) => {
  console.error("UX-Audit fehlgeschlagen:", e);
  process.exit(1);
});
