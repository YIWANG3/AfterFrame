// The test back door, window.__afterframeTest, in the web build: there with the flag these
// specs' pages have (playwright.web.config.js, project "dev"), never on a visitor's page.
const { test, expect } = require("@playwright/test");

// testApi.js of the dev server, testApi-<hash>.js of the build.
const CHUNK = /\/testApi[-.][^/]*$/;
test.use({ storageState: { cookies: [], origins: [] } });

async function openWelcome(page) {
  const asked = [];
  page.on("request", (request) => { if (CHUNK.test(new URL(request.url()).pathname)) asked.push(request.url()); });
  await page.goto("/web.html?lang=en");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible({ timeout: 30_000 });
  return asked;
}

test("a visitor's page has none, and does not ask for its chunk", async ({ page }) => {
  const asked = await openWelcome(page);
  await page.getByRole("button", { name: "Browse Sample Library" }).click();
  await expect(page.locator('[data-gallery-item="true"]').first()).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => window.__afterframeTest)).toBe(undefined);
  expect(asked).toEqual([]);
});

// The home page's demos keep a storage of their own (src/demo/storage.js), which takes the
// flag over (12-web-layer-canvas reads the back door there); without it there is none.
test("a demo of the home page has none", async ({ page }) => {
  const asked = [];
  page.on("request", (request) => { if (CHUNK.test(new URL(request.url()).pathname)) asked.push(request.url()); });
  await page.goto("/demo.html?lang=en&tour=none");
  await expect(page.locator('[data-gallery-item="true"]').first()).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => window.__afterframeTest)).toBe(undefined);
  expect(asked).toEqual([]);
});

test("a page with the flag has it", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("afterframe.testApi", "1"));
  const asked = await openWelcome(page);
  expect(asked).toHaveLength(1);
  expect(await page.evaluate(() => typeof window.__afterframeTest?.openEditor)).toBe("function");
});
