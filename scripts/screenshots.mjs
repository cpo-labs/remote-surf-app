// Takes the screenshots for the README. Needs a running demo:
//   npm run demo
//   npm run screenshots [-- --url http://localhost:3000 --out docs/images]
import { mkdir, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { chromium } from "@playwright/test";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:3000" },
    out: { type: "string", default: "docs/images" },
  },
});

const VIEWPORTS = {
  desktop: { width: 1280, height: 900 },
  mobile: { width: 390, height: 844 },
};

await mkdir(values.out, { recursive: true });
const browser = await chromium.launch();

for (const [device, viewport] of Object.entries(VIEWPORTS)) {
  const context = await browser.newContext({
    baseURL: values.url,
    viewport,
    deviceScaleFactor: 1.5,
    locale: "en-GB",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    const path = `${values.out}/${name}-${device}.png`;
    await page.screenshot({ path });
    console.log(path);
  };

  await page.goto("/api/demo");
  await page.getByText("Last sync just now").waitFor();
  await shot("week");

  if (device === "mobile") {
    await page.getByRole("button", { name: "Spots", exact: true }).click();
    await shot("spots");
    await page.getByRole("button", { name: "Schedule", exact: true }).click();
    await shot("schedule");
  } else {
    await page.getByRole("button", { name: "Edit Supertubos" }).click();
    await page.getByRole("button", { name: "Direction" }).click();
    await page.locator(".leaflet-tile-loaded").first().waitFor();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(600); // Map tiles fade in.
    await shot("spot");
  }

  await context.close();
}

// Desktop and phone side by side, for the top of the README.
const image = async (name) =>
  `data:image/png;base64,${await readFile(`${values.out}/${name}.png`, "base64")}`;
const hero = await browser.newPage({
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 1.5,
});
await hero.setContent(`
  <style>
    body { margin: 0; height: 100vh; overflow: hidden; background: #fbbf24
      radial-gradient(circle, rgb(10 25 41 / 0.13) 1.2px, transparent 1.4px) 0 0 / 11px 11px; }
    img { position: absolute; border: 4px solid #0a1929; box-shadow: 10px 10px 0 #0a1929; }
    .desktop { width: 980px; left: 56px; top: 64px; }
    .phone { width: 290px; right: 56px; top: 118px; }
  </style>
  <img class="desktop" src="${await image("week-desktop")}">
  <img class="phone" src="${await image("spots-mobile")}">
`);
await hero.screenshot({ path: `${values.out}/hero.png` });
console.log(`${values.out}/hero.png`);

await browser.close();
