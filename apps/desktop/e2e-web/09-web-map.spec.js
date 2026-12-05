// The map on the built web page (#524 F3). The static web build once served
// the MapLibre worker only in development, so the published /try/ page's map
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
  const worker = page.waitForResponse((response) => response.url().includes("maplibre-worker"));
  await page.locator("[data-testid='map-toggle']").click();
  // Chromium starts a worker whatever its type; Firefox only one served as
  // JavaScript. Static hosts (GitHub Pages, vite preview) serve a .cjs file
  // as application/node, so the worker has to be a .js.
  expect((await worker).headers()["content-type"]).toMatch(/javascript/);
  // The 22 MB base-map chunk can take a moment on first open; a missing
  // worker instead never gets past "Loading map…".
  await expect(page.locator(".photo-map-stage[data-map-ready='true']")).toBeVisible({ timeout: 30_000 });
  // The sample photos that have a place (web-photos/manifest.json) are on it.
  await expect(page.locator(".photo-map-marker").first()).toBeVisible({ timeout: 15_000 });
});
