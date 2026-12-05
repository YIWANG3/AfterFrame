// The map on the built web page (#524 F3). The static web build once served
// the MapLibre worker only in development, so the published /try/ page's map
// stayed on "Loading map…" forever: the worker was a 404. This spec runs on
// the build (and on the dev server, like the rest of the web suite): open the
// sample library, press Show map, and the map must come ready — which it can
// only do if the worker file the page asks for is really there.
const { test, expect } = require("@playwright/test");
const MANIFEST = require("../web-photos/manifest.json");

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
  // The sample photos that have a place (web-photos/manifest.json) are on it,
  // every one on screen: the map opens framed on them, not on the world view
  // that leaves California off its left edge.
  const placed = Object.values(MANIFEST).filter((entry) => entry.gps_latitude != null).length;
  await expect(page.locator(".photo-map-marker").first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => {
    const stage = document.querySelector(".photo-map-stage").getBoundingClientRect();
    let photos = 0;
    for (const marker of document.querySelectorAll(".photo-map-marker")) {
      const box = marker.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (x > stage.left && x < stage.right && y > stage.top && y < stage.bottom) {
        photos += Number(marker.querySelector(".photo-map-marker__count")?.textContent || 1);
      }
    }
    return photos;
  }), { timeout: 15_000 }).toBe(placed);
});
