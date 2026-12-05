// The map on the built web page (#524 F3). The static web build once served
// /maplibre-worker.cjs only in development, so the published /try/ page's map
// stayed on "Loading map…" forever: the worker was a 404. This spec runs on
// the build (and on the dev server, like the rest of the web suite): open the
// sample library, press Show map, and the map must come ready — which it can
// only do if the worker file the page asks for is really there.
const { test, expect } = require("@playwright/test");

async function openSamples(page) {
  await page.goto("/web.html?lang=en");
  await page.getByRole("button", { name: "Browse Sample Library" }).click();
  await expect(page.locator('[data-gallery-item="true"]').first()).toBeVisible({ timeout: 30_000 });
}

test("the map comes ready on the built page", async ({ page }) => {
  await openSamples(page);
  await page.locator("[data-testid='map-toggle']").click();
  // The 22 MB base-map chunk can take a moment on first open; a missing
  // worker instead never gets past "Loading map…".
  await expect(page.locator(".photo-map-stage[data-map-ready='true']")).toBeVisible({ timeout: 30_000 });
});
