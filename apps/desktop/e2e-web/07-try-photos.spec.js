// The try page's sample library is the author's 57 photos (web-photos/), with
// their stars, camera and tags. The grid is drawn from the small previews; a
// photo's own file is fetched when it is opened. The scripted demos (and the
// desktop app) keep the 15 of sample-photos/.
const { test, expect } = require("@playwright/test");

const card = (page, stem) => page.locator(`img[alt="${stem}"]`).first();
const cards = (page) => page.locator('[data-gallery-item="true"]');
const NEWEST = "IMG20261101164913";
const CAMERA = "Canon EOS R5m2";

// The photo files a page has asked for, as "web-photos/previews/x.jpg".
function photosAsked(page) {
  const asked = new Set();
  page.on("request", (request) => {
    const match = /\/((?:web|sample)-photos\/.+\.jpg)(?:$|\?)/.exec(request.url());
    if (match && request.resourceType() === "image") asked.add(match[1]);
  });
  return asked;
}

async function openSamples(page, lang = "en") {
  await page.goto(`/web.html?lang=${lang}`);
  await openSamplesHere(page, lang);
}

async function openSamplesHere(page, lang = "en") {
  await page.getByRole("button", { name: lang === "en" ? "Browse Sample Library" : "浏览示例图库" }).click();
  await expect(card(page, NEWEST)).toBeVisible({ timeout: 30_000 });
}

test("the welcome page fetches no photos; the grid, the small ones; the lightbox, the photo itself", async ({ page }) => {
  const asked = photosAsked(page);
  await page.goto("/web.html?lang=en");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  expect([...asked]).toEqual([]);

  await openSamples(page);
  await expect.poll(() => card(page, NEWEST).evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByText("57", { exact: true }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect([...asked].filter((file) => !file.startsWith("web-photos/previews/"))).toEqual([]);

  await card(page, NEWEST).click();
  await page.keyboard.press("Space");
  await expect(page.locator("[data-layer='lightbox']")).toBeVisible();
  await expect.poll(() => asked.has(`web-photos/${NEWEST}.jpg`)).toBe(true);
  await expect.poll(() => page.locator("[data-layer='lightbox'] img").evaluateAll((images) => Math.max(...images.map((img) => img.naturalWidth)))).toBe(2400);
  // Only what is near it, not the library.
  expect([...asked].filter((file) => !file.includes("/previews/")).length).toBeLessThan(6);
});

test("the newest photo comes first, with the stars and the camera it has in the author's library", async ({ page }) => {
  await openSamples(page);
  await expect(cards(page).first().locator("img")).toHaveAttribute("alt", NEWEST);
  await card(page, "_81A1372").click();
  await expect(page.getByText(CAMERA).first()).toBeVisible();
  await expect(page.getByText("ISO 100")).toBeVisible();
  await page.locator("aside button", { hasText: "Rated" }).first().click();
  // Photos without stars are gone from the view.
  await expect(card(page, "_81A0652")).toBeVisible();
  await expect(card(page, "B0034354")).toBeVisible();
  await expect(card(page, "B0031600")).toHaveCount(0);
});

for (const [lang, tag, search] of [["en", "forest", "Search"], ["zh-CN", "森林", "搜索"]]) {
  test(`the photos are tagged in the page's language, and found by it (${lang})`, async ({ page }) => {
    await openSamples(page, lang);
    await card(page, "B0037305").click();
    await expect(page.getByText(tag, { exact: true }).first()).toBeVisible();
    await page.getByPlaceholder(search).first().fill(tag);
    await expect(cards(page)).toHaveCount(6);
    for (const stem of ["0Y1A1776", "B0037305", NEWEST, "_MG_0835", "_MG_1298", "_MG_1385"]) await expect(card(page, stem)).toBeVisible();
  });
}

test("the demos keep the desktop app's sample photos", async ({ page }) => {
  const asked = photosAsked(page);
  await page.goto("/demo.html?lang=en&tour=library");
  await expect(card(page, "sample-03")).toBeVisible({ timeout: 30_000 });
  await expect(cards(page)).toHaveCount(15);
  expect([...asked].filter((file) => file.startsWith("web-photos/"))).toEqual([]);
});

// A tab left open across a redeploy names a file the site no longer has.
test("a list of photos that is gone reloads the page once, and the next click opens it", async ({ page }) => {
  let refused = 0;
  await page.route("**/samples/tryPhotos.js*", (route) => (refused++ ? route.continue() : route.fulfill({ status: 404 })));
  await page.goto("/web.html?lang=en");
  const reloaded = page.waitForEvent("load");
  await page.getByRole("button", { name: "Browse Sample Library" }).click();
  await reloaded;
  await openSamplesHere(page);
  expect(refused).toBe(2);
});

test("a list of photos that is still gone after the reload is an error, not another reload", async ({ page }) => {
  let loads = 0;
  page.on("load", () => { loads += 1; });
  await page.route("**/samples/tryPhotos.js*", (route) => route.fulfill({ status: 404 }));
  await page.goto("/web.html?lang=en");
  const reloaded = page.waitForEvent("load");
  await page.getByRole("button", { name: "Browse Sample Library" }).click();
  await reloaded;
  await page.getByRole("button", { name: "Browse Sample Library" }).click();
  await expect(page.getByText("Sample library action failed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeEnabled();
  expect(loads).toBe(2);
});
