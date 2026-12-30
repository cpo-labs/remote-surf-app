import { expect, test, type Page } from "@playwright/test";

// The Content Security Policy must not get in the way of anything the tests do.
let violations: string[] = [];
test.beforeEach(({ page }) => {
  violations = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
});
test.afterEach(() => expect(violations).toEqual([]));

/** On small screens the dashboard is split into tabs. */
async function openTab(page: Page, name: string) {
  const tab = page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("button", { name, exact: true });
  if (await tab.isVisible()) await tab.click();
}

test("plans sessions and explains spots without one", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Open the demo" }).click();
  await expect(page.getByRole("heading", { name: "Next 10 days" })).toBeVisible();
  const week = page.getByRole("list").filter({ hasText: "Ribeira d'Ilhas" });
  await expect(week.first()).toBeVisible();

  await openTab(page, "Spots");
  const spot = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: "Carcavelos" }),
  });
  await expect(spot).toContainText("Wave height");
});

test("syncs again and removes the sessions of a deleted spot", async ({ page }) => {
  await page.goto("/api/demo");
  await openTab(page, "Spots");
  for (const name of ["Ribeira d'Ilhas", "Supertubos"]) {
    await page.getByRole("button", { name: `Delete ${name}` }).click();
    await page.getByRole("button", { name: "Delete spot" }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeHidden();
  }
  await openTab(page, "Week");
  await page.getByRole("button", { name: /^sync/i }).last().click();
  await expect(page.getByText("Nothing fits in the next 10 days")).toBeVisible();
  await expect(page.getByText("No session in sight")).toBeVisible();
});

test("leads a new user from the first step to a planned week", async ({ page }) => {
  await page.goto("/api/demo?state=onboarding");
  await page.getByRole("button", { name: "Let's go" }).click();
  await page.getByRole("button", { name: "Create surf calendar" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Add my first spot" }).click();

  const next = page.getByRole("button", { name: "Next" });
  await expect(next).toBeDisabled();
  await page.locator(".leaflet-container").click();
  await page.getByLabel("Name").fill("Home break");
  for (const title of ["waves", "way", "wind", "tide"]) {
    await next.click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  }
  await expect(page.locator(".leaflet-tile-loaded").first()).toBeAttached();
  await page.getByRole("button", { name: "Save spot" }).click();

  // The first sync starts by itself.
  await expect(page.getByText(/sessions planned for the next 10 days/)).toBeVisible();
  await expect(page.getByText("Home break").first()).toBeAttached();
});

test("keeps changes to priority and schedule", async ({ page }) => {
  await page.goto("/api/demo");
  await openTab(page, "Spots");
  const priority = page.getByRole("radiogroup", { name: "Priority of Supertubos" });
  await priority.getByRole("radio", { name: "Favorite" }).click();
  await openTab(page, "Schedule");
  const evening = page.getByRole("radiogroup", { name: "Evening, Mon to Fri" });
  await evening.getByRole("radio", { name: "Off" }).click();
  await page.waitForLoadState("networkidle");

  await page.reload();
  await openTab(page, "Spots");
  await expect(priority.getByRole("radio", { name: "Favorite" })).toBeChecked();
  await openTab(page, "Schedule");
  await expect(evening.getByRole("radio", { name: "Off" })).toBeChecked();
});

test("starts over", async ({ page }) => {
  await page.goto("/api/demo");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "Start over" }).click();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByRole("heading", { name: "Let's plan" })).toBeVisible();
});
