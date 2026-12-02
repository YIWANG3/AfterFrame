// The home page's demos (demo.html?tour=): each tour plays to its end on the
// app's own code, and a click hands the app to the visitor.
const { test, expect } = require("@playwright/test");

// The size the home page gives the app at 1440 × 900.
test.use({ viewport: { width: 1120, height: 700 } });

// Where each tour starts: in the feature, with nothing left to open.
const STARTS = {
  tags: (page) => page.locator("button[title]", { hasText: /^fog$/ }),
  "find-by-list": (page) => page.getByTestId("find-list-input"),
  collage: (page) => page.getByTestId("collage-canvas"),
  tools: (page) => page.getByRole("button", { name: "Stacked" }),
  ai: (page) => page.getByRole("button", { name: "Generate", exact: true }),
  people: (page) => page.locator('[data-person-group="breeze"]'),
  handwriting: (page) => page.getByTestId("handwriting-text-input"),
  agent: (page) => page.locator(".af-term"),
};

for (const [tour, start] of Object.entries(STARTS)) {
  test(`the ${tour} tour starts in its feature`, async ({ page }) => {
    await page.goto(`/demo.html?lang=en&tour=${tour}`);
    // The curtain is up until the starting point is ready.
    await expect(page.locator(".af-demo-curtain")).toHaveCSS("opacity", "0", { timeout: 20_000 });
    await expect(start(page).first()).toBeVisible();
    await expect(page.locator(".af-demo-caption")).toContainText(/^1\//);
  });
}

// Plays a tour to the end; a step whose control is gone warns "demo: …".
async function playTour(page, tour, lang = "en") {
  const problems = [];
  page.on("console", (message) => { if (message.text().includes("demo:")) problems.push(message.text()); });
  page.on("pageerror", (error) => problems.push(String(error)));
  await page.goto(`/demo.html?lang=${lang}${tour ? `&tour=${tour}` : ""}`);
  await expect(page.locator(".af-demo-caption")).toHaveText(/^(Your turn|轮到你了)$/, { timeout: 80_000 }).catch((error) => {
    throw new Error(`${problems.join("\n")}\n${error.message}`);
  });
  expect(problems).toEqual([]);
}

test.describe.configure({ timeout: 100_000 });

for (const tour of ["", "library", "tags", "find-by-list", "collage", "tools", "ai", "agent"]) {
  test(`the ${tour || "overview"} tour plays to the end`, async ({ page }) => {
    await playTour(page, tour);
  });
}

test("the collections tour files the foggy photos", async ({ page }) => {
  await playTour(page, "collections");
  await expect(page.locator(".sidebar-folder-row", { hasText: "Foggy mornings" })).toContainText("4");
});

test("the people tour names people, and opens one person's photos", async ({ page }) => {
  await playTour(page, "people", "zh-CN");
  const gallery = page.getByTestId("gallery-scroll");
  await expect(gallery.locator('img[alt^="IMG_20"]')).toHaveCount(4);
  await expect(gallery.locator('img[alt^="sample-"]')).toHaveCount(0);
});

for (const lang of ["en", "zh-CN"]) {
  test(`the handwriting tour puts the words on the photo (${lang})`, async ({ page }) => {
    await playTour(page, "handwriting", lang);
    await expect(page.getByText(lang === "en" ? "Golden Hour" : "山野晚风").first()).toBeVisible();
  });
}

test("a click stops the tour where it is and gives the app to the visitor", async ({ page }) => {
  await page.goto("/demo.html?lang=en&tour=library");
  await expect(page.locator(".af-demo-caption")).toContainText("1/");
  await page.locator('img[alt="sample-03"]').first().click();
  await expect(page.locator(".af-demo-replay")).toBeVisible();
  // Still, so nothing more is clicked by the tour.
  const caption = await page.locator(".af-demo-caption").textContent();
  await page.waitForTimeout(3000);
  expect(await page.locator(".af-demo-caption").textContent()).toBe(caption);
  await page.keyboard.press("5");
  await page.locator("aside button", { hasText: "Rated" }).first().click();
  await expect(page.locator('img[alt="sample-03"]').first()).toBeVisible();
});

test("the page around a demo can hand it over", async ({ page }) => {
  await page.goto("/demo.html?lang=en&tour=library");
  await expect(page.locator(".af-demo-caption")).toBeAttached();
  await page.evaluate(() => window.postMessage("afterframe-demo:takeover", "*"));
  await expect(page.locator(".af-demo-replay")).toBeVisible();
});

test("a demo in a page waits to be played, never scrolls the page, and leaves the buttons to it", async ({ page }) => {
  // A page around it, as the home page is, with the demo half off the top.
  await page.goto("/demo.html");
  await page.setContent(`
    <div style="height: 1500px"></div>
    <iframe src="/demo.html?lang=en&tour=handwriting" style="width: 1120px; height: 700px; border: 0"></iframe>
    <div style="height: 2000px"></div>`);
  await page.evaluate(() => {
    window.heard = [];
    window.addEventListener("message", (event) => window.heard.push(event.data));
    window.scrollTo(0, 1500 + 400);
  });
  const demo = page.frameLocator("iframe");
  await expect.poll(() => page.evaluate(() => window.heard.includes("afterframe-demo:ready")), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(1500);
  await expect(demo.locator(".af-demo-caption")).toHaveText("");
  await page.evaluate(() => document.querySelector("iframe").contentWindow.postMessage("afterframe-demo:play", "*"));
  await expect(demo.locator(".af-demo-caption")).toHaveText("Your turn", { timeout: 80_000 });
  expect(await page.evaluate(() => window.scrollY)).toBe(1900);
  await expect(demo.locator(".af-demo-caption")).toBeHidden();
  await page.evaluate(() => document.querySelector("iframe").contentWindow.postMessage("afterframe-demo:takeover", "*"));
  await expect.poll(() => page.evaluate(() => window.heard.includes("afterframe-demo:stopped"))).toBe(true);
  await expect(demo.locator(".af-demo-replay")).toHaveCount(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(1900);
});
