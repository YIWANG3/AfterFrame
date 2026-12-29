// The home page's demos (demo.html?tour=): each tour plays to its end on the
// app's own code, and a click hands the app to the visitor.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");

// The size the home page gives the app at 1440 × 900.
test.use({ viewport: { width: 1120, height: 700 } });

// Where each tour starts: in the feature, with nothing left to open.
const STARTS = {
  tags: (page) => page.locator("button[title]", { hasText: /^fog$/ }),
  "find-by-list": (page) => page.locator("[data-toolbar-search]"),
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
  // What the page's progress goes by (LENGTHS in the director).
  const [played, length] = (await page.locator("html").getAttribute("data-demo-played")).split("/").map(Number);
  expect(played / length, `the ${tour || "overview"} tour now takes ${played} (${lang})`).toBeCloseTo(1, 1);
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

// The home page's own script (site/demo.js) round one demo.
async function openSitePage(page, tour) {
  const site = path.resolve(__dirname, "../../../site");
  await page.route("**/site/demo.js", (route) => route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(site, "demo.js"), "utf8") }));
  await page.route("**/site/page.html", (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html lang="en" data-theme="dark"><body style="margin:0">
      <figure data-demo="/demo.html?lang=en&tour=${tour}" style="position:relative;margin:0;width:1100px;height:680px"></figure>
      <style>.demo-frame{position:absolute;inset:0;overflow:hidden}.demo-frame iframe{position:absolute;left:0;top:0;border:0;transform-origin:0 0}
      .demo-cover{position:absolute;inset:0}.demo-controls{position:absolute;bottom:0}[hidden]{display:none}</style>
      <script type="module" src="/site/demo.js"></script></body></html>`,
  }));
  await page.goto("/site/page.html");
  const progress = () => page.locator(".demo-ring").evaluate((el) => Number(el.style.getPropertyValue("--progress")));
  await expect.poll(progress, { timeout: 40_000 }).toBeGreaterThan(0.05);
  return progress;
}

test("the round button shows the progress, pauses and goes on", async ({ page }) => {
  const progress = await openSitePage(page, "tags");
  const demo = page.frameLocator("iframe.is-shown");
  await page.getByRole("button", { name: "Pause" }).click();
  await page.waitForTimeout(300);
  const held = await progress();
  expect(held).toBeLessThan(0.9);
  await page.waitForTimeout(2500);
  expect(await progress()).toBeCloseTo(held, 2);
  // Held, not handed over.
  await expect(page.locator(".demo-cover")).toBeVisible();
  await page.getByRole("button", { name: "Resume" }).click();
  await expect.poll(progress, { timeout: 40_000 }).toBe(1);
  await expect(demo.locator(".af-demo-caption")).toHaveText("Your turn");
  // Played to its end, the same button plays it again.
  await page.getByRole("button", { name: "Replay" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible({ timeout: 40_000 });
  await expect.poll(progress).toBeGreaterThan(0);
  expect(await progress()).toBeLessThan(0.9);
});

test("clicking into a paused demo hands it to the visitor", async ({ page }) => {
  await openSitePage(page, "tags");
  const demo = page.frameLocator("iframe.is-shown");
  await page.getByRole("button", { name: "Pause" }).click();
  await page.locator(".demo-cover").click({ position: { x: 500, y: 300 } });
  await expect(page.locator(".demo-cover")).toBeHidden();
  await expect(page.getByRole("button", { name: "Try it yourself" })).toBeHidden();
  await expect(demo.locator(".af-demo-cursor")).toHaveCSS("opacity", "0");
  // The app is theirs.
  await demo.getByRole("button", { name: "All Assets" }).first().click();
  await expect(demo.locator('img[alt="sample-03"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Replay" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible({ timeout: 40_000 });
});

test("taking over from the tour playing keeps it from going on", async ({ page }) => {
  await openSitePage(page, "library");
  const demo = page.frameLocator("iframe.is-shown");
  await page.getByRole("button", { name: "Try it yourself" }).click();
  const caption = await demo.locator(".af-demo-caption").textContent();
  await page.waitForTimeout(3000);
  expect(await demo.locator(".af-demo-caption").textContent()).toBe(caption);
  await expect(page.getByRole("button", { name: "Replay" })).toBeVisible();
});
