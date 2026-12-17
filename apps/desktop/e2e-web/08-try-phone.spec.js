// The try page on a phone: the gallery fills the screen, the sidebar is a
// drawer, the lightbox goes by fingers and can always be left. And on a
// desktop nothing of it.
const { test, expect, devices } = require("@playwright/test");

const { defaultBrowserType, ...PHONE } = devices["iPhone 13"];
const { defaultBrowserType: _tablet, ...TABLET } = devices["iPad Mini"];
const NEWEST = "IMG20261101164913";
const SECOND = "B0037305";

const cards = (page) => page.locator('[data-gallery-item="true"]');
const lightbox = (page) => page.locator("[data-layer='lightbox']");
const viewport = (page) => page.locator("[data-lightbox-viewport]");
const drawer = (page) => page.locator("aside.border-r");

async function openSamples(page) {
  await page.goto("/web.html?lang=en");
  await page.getByRole("button", { name: "Browse Sample Library" }).tap();
  await expect(cards(page).first()).toBeVisible({ timeout: 30_000 });
}

async function openPhoto(page, index = 0) {
  await cards(page).nth(index).tap();
  await expect(lightbox(page)).toBeVisible();
  // Fitted, and so ready for fingers.
  await expect.poll(() => scale(page)).toBeGreaterThan(0);
  await page.waitForTimeout(250);
}

// Back, with so many layers open over the gallery: the entry in the history
// comes a few milliseconds after the layer does, too soon for a person to be
// before it, not for a spec.
async function goBack(page, layers) {
  await expect.poll(() => page.evaluate(() => window.history.state?.afterframeLayers || 0)).toBe(layers);
  await page.goBack();
}

const title = (page) => lightbox(page).locator("[data-lightbox-control]").first();
const scale = (page) => viewport(page).locator("img").first().evaluate((img) => {
  const match = /scale\(([\d.]+)\)/.exec(img.style.transform);
  return match ? Number(match[1]) : 0;
});

// Real touches (Chromium): each finger a list of [x, y], moved together.
async function fingers(page, ...paths) {
  const cdp = await page.context().newCDPSession(page);
  const at = (step) => paths.map((path, id) => ({ x: path[step][0], y: path[step][1], id }));
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let step = 1; step < paths[0].length; step += 1) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(step) });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

function path([x0, y0], [x1, y1], steps = 8) {
  return Array.from({ length: steps + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps]);
}

test.describe("a phone", () => {
  test.use(PHONE);

  test("the gallery fills the screen, two photos across, and nothing is wider than it", async ({ page }) => {
    await openSamples(page);
    const boxes = await Promise.all([0, 1, 2].map((i) => cards(page).nth(i).boundingBox()));
    expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(2);
    expect(boxes[2].y).toBeGreaterThan(boxes[0].y + 40);
    expect(boxes[1].x + boxes[1].width).toBeLessThanOrEqual(390);
    expect(boxes[0].width).toBeGreaterThan(160);
    await expect(drawer(page)).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });

  test("the drawer opens, goes to a view, and closes by a tap beside it or Back", async ({ page }) => {
    await openSamples(page);
    await page.getByTestId("drawer-open").tap();
    await expect(drawer(page)).toBeVisible();
    await page.locator("aside button", { hasText: "Rated" }).first().tap();
    await expect(drawer(page)).toBeHidden();
    await expect(page.getByTestId("gallery-title")).toHaveText("Rated");

    await page.getByTestId("drawer-open").tap();
    await expect(drawer(page)).toBeVisible();
    await page.touchscreen.tap(380, 400);
    await expect(drawer(page)).toBeHidden();

    await page.getByTestId("drawer-open").tap();
    await expect(drawer(page)).toBeVisible();
    await goBack(page, 1);
    await expect(drawer(page)).toBeHidden();
    await expect(page.getByTestId("gallery-title")).toHaveText("Rated");
  });

  test("the search box is behind its button", async ({ page }) => {
    await openSamples(page);
    await page.getByTestId("toolbar-search-open").tap();
    const box = page.getByPlaceholder("Search");
    await expect(box).toBeFocused();
    await box.fill(SECOND);
    await expect(cards(page)).toHaveCount(1);
    await page.getByTestId("toolbar-search-close").tap();
    await expect(page.getByTestId("gallery-title")).toBeVisible();
    await expect.poll(() => cards(page).count()).toBeGreaterThan(5);
  });

  test("one tap opens a photo, and the way back is always there", async ({ page }) => {
    await openSamples(page);
    await openPhoto(page);
    const back = page.getByTestId("lightbox-back");
    await expect(back).toBeVisible();
    const box = await viewport(page).boundingBox();
    const middle = [box.x + box.width / 2, box.y + box.height / 2];

    // A tap puts the bars away, another brings them back; Back stays.
    await expect(lightbox(page)).not.toHaveAttribute("data-lightbox-controls-hidden", "true");
    await page.touchscreen.tap(...middle);
    await expect(lightbox(page)).toHaveAttribute("data-lightbox-controls-hidden", "true");
    await expect(back).toBeVisible();
    await page.waitForTimeout(400);
    await page.touchscreen.tap(...middle);
    await expect(lightbox(page)).not.toHaveAttribute("data-lightbox-controls-hidden", "true");

    await back.tap();
    await expect(lightbox(page)).toHaveCount(0);
    await expect(cards(page).first()).toBeVisible();

    // The phone's own Back as well, and it does not leave the page.
    await openPhoto(page, 1);
    await goBack(page, 1);
    await expect(lightbox(page)).toHaveCount(0);
    expect(page.url()).toContain("web.html");
    await expect(cards(page).first()).toBeVisible();
  });

  test("the phone can play, pause and end a slideshow from the top right", async ({ page }) => {
    await openSamples(page);
    await openPhoto(page);
    const action = (name) => lightbox(page).getByRole("button", { name, exact: true });
    const play = action("Play slideshow");
    const box = await play.boundingBox();
    expect(box.x).toBeGreaterThan(page.viewportSize().width / 2);
    expect(box.y).toBeLessThan(64);
    await play.tap();
    await action("Pause").tap();
    await expect(action("Resume")).toBeInViewport();
    await expect(page.getByTestId("lightbox-pass-on")).toBeInViewport();
    await action("End slideshow").tap();
    await expect(lightbox(page)).toHaveCount(0);
    await expect(cards(page).first()).toBeVisible();
  });

  test("a swipe goes to the next photo and back, and down closes it", async ({ page }) => {
    await openSamples(page);
    await openPhoto(page);
    await expect(title(page)).toContainText(NEWEST);
    await fingers(page, path([320, 420], [90, 424]));
    await expect(title(page)).toContainText(SECOND);
    await page.waitForTimeout(300);
    await fingers(page, path([90, 420], [320, 424]));
    await expect(title(page)).toContainText(NEWEST);
    await page.waitForTimeout(300);
    // Nothing before the first one.
    await fingers(page, path([90, 420], [320, 424]));
    await page.waitForTimeout(400);
    await expect(title(page)).toContainText(NEWEST);
    await fingers(page, path([195, 360], [198, 640]));
    await expect(lightbox(page)).toHaveCount(0);
  });

  test("two fingers zoom, a double tap does and undoes it, one finger moves what is zoomed", async ({ page }) => {
    await openSamples(page);
    await openPhoto(page);
    const fit = await scale(page);
    await fingers(page, path([180, 400], [80, 400]), path([210, 440], [330, 440]));
    await expect.poll(() => scale(page)).toBeGreaterThan(fit * 2);
    // Zoomed, a sideways finger moves the photo instead of leaving it.
    await page.waitForTimeout(300);
    await fingers(page, path([300, 420], [120, 420]));
    await page.waitForTimeout(400);
    await expect(title(page)).toContainText(NEWEST);

    await page.touchscreen.tap(195, 420);
    await page.touchscreen.tap(195, 420);
    await expect.poll(() => scale(page)).toBeCloseTo(fit, 3);
    await page.waitForTimeout(500);
    await page.touchscreen.tap(195, 420);
    await page.touchscreen.tap(195, 420);
    await expect.poll(() => scale(page)).toBeGreaterThan(fit * 1.5);
  });

  test("each photo swiped to can be zoomed, also one the filmstrip has drawn", async ({ page }) => {
    await openSamples(page);
    await page.getByTestId("drawer-open").tap();
    await page.locator("aside button", { hasText: "Rated" }).first().tap();
    await expect(page.getByTestId("gallery-title")).toHaveText("Rated");
    await openPhoto(page);
    await page.waitForLoadState("networkidle");
    for (let i = 0; i < 4; i += 1) {
      const before = await title(page).textContent();
      await fingers(page, path([320, 420], [90, 424]));
      await expect.poll(() => title(page).textContent()).not.toBe(before);
      await page.waitForTimeout(600);
      await expect(lightbox(page).getByText(/^Loading/)).toHaveCount(0);
      const fit = await scale(page);
      await fingers(page, path([180, 400], [80, 400]), path([210, 440], [330, 440]));
      await expect.poll(() => scale(page)).toBeGreaterThan(fit * 1.8);
      await page.waitForTimeout(400);
      await fingers(page, path([80, 400], [185, 400]), path([330, 440], [205, 440]));
      await expect.poll(() => scale(page)).toBeCloseTo(fit, 3);
      await page.waitForTimeout(400);
    }
  });

  test("the details come up from the bottom, under the photo", async ({ page }) => {
    await openSamples(page);
    await openPhoto(page);
    await page.getByTestId("lightbox-info-toggle").tap();
    const sheet = page.getByTestId("lightbox-info");
    await expect(sheet).toBeVisible();
    const box = await sheet.boundingBox();
    expect(box.x).toBeLessThan(1);
    expect(box.width).toBeGreaterThan(388);
    const photo = await viewport(page).boundingBox();
    expect(photo.y + photo.height).toBeLessThanOrEqual(box.y + 1);
    await expect(sheet.getByText("2400", { exact: false }).first()).toBeVisible();
    await page.getByTestId("lightbox-sheet-grip").tap();
    await expect(sheet).toHaveCount(0);
    await expect(lightbox(page)).toBeVisible();
  });

  test("no editor: the page is passed on to a computer instead", async ({ page }) => {
    // What a phone without a share sheet does: the address is copied.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
      window.__copied = null;
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.__copied = text; } }, configurable: true });
    });
    await openSamples(page);
    await openPhoto(page);
    await expect(lightbox(page).getByRole("button", { name: /^Edit/ })).toHaveCount(1);
    await page.getByTestId("lightbox-pass-on").tap();
    await expect.poll(() => page.evaluate(() => window.__copied)).toContain("web.html");
    await expect(page.locator("[data-layer='editor']")).toHaveCount(0);
    await expect(page.getByText("Link copied")).toBeVisible();
  });
});

test.describe("a tablet held upright", () => {
  test.use(TABLET);

  test("the gallery fills the screen and the lightbox can be left", async ({ page }) => {
    await openSamples(page);
    await expect(drawer(page)).toBeHidden();
    const last = await cards(page).nth(4).boundingBox();
    expect(last.x + last.width).toBeLessThanOrEqual(768);
    await openPhoto(page);
    await page.getByTestId("lightbox-back").tap();
    await expect(lightbox(page)).toHaveCount(0);
  });
});

test.describe("a tablet held sideways", () => {
  test.use({ ...TABLET, viewport: { width: 1180, height: 820 } });

  test("Back leaves the editor for the photo, and the photo for the gallery", async ({ page }) => {
    await openSamples(page);
    await openPhoto(page);
    await lightbox(page).getByRole("button", { name: /^Edit/ }).tap();
    await expect(page.getByRole("button", { name: "Crop" }).first()).toBeVisible();
    await goBack(page, 2);
    await expect(page.getByRole("button", { name: "Crop" })).toHaveCount(0);
    await expect(lightbox(page)).toBeVisible();
    await goBack(page, 1);
    await expect(lightbox(page)).toHaveCount(0);
    await expect(cards(page).first()).toBeVisible();
  });

  test("a drawer left open when the tablet is turned stays away", async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await openSamples(page);
    await page.getByTestId("drawer-open").tap();
    await expect(page.getByTestId("drawer-open")).toHaveAttribute("aria-expanded", "true");
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(page.getByTestId("drawer-open")).toHaveCount(0);
    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(page.getByTestId("drawer-open")).toHaveAttribute("aria-expanded", "false");
    await openPhoto(page);
    await goBack(page, 1);
    await expect(lightbox(page)).toHaveCount(0);
    await expect(cards(page).first()).toBeVisible();
  });

  test("the site's demos are the desktop's there too", async ({ page }) => {
    await page.setViewportSize({ width: 1120, height: 820 });
    await page.goto("/demo.html?lang=en&tour=none");
    await expect(drawer(page)).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => document.documentElement.matches("[data-compact], [data-touch]"))).toBe(false);
  });
});

test("a narrow desktop window: Find opens the search box, the details stay beside the photo", async ({ page }) => {
  await page.setViewportSize({ width: 620, height: 800 });
  await page.goto("/web.html?lang=en");
  await page.getByRole("button", { name: "Browse Sample Library" }).click();
  await expect(cards(page).first()).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByPlaceholder("Search")).toBeFocused();
  await page.getByTestId("toolbar-search-close").click();
  await cards(page).first().dblclick();
  await expect(lightbox(page)).toBeVisible();
  await page.keyboard.press("i");
  const box = await page.getByTestId("lightbox-info").boundingBox();
  expect(box.x).toBeGreaterThan(200);
});

test("a desktop has none of it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/web.html?lang=en");
  await page.getByRole("button", { name: "Browse Sample Library" }).click();
  await expect(cards(page).first()).toBeVisible({ timeout: 30_000 });
  await expect(drawer(page)).toBeVisible();
  await expect(page.getByTestId("drawer-open")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.matches("[data-compact], [data-touch]"))).toBe(false);
  // A click selects, it does not open.
  await cards(page).first().click();
  await expect(lightbox(page)).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(lightbox(page)).toBeVisible();
  await expect(page.getByTestId("lightbox-back")).toHaveCount(0);
  await expect(page.getByTestId("lightbox-pass-on")).toHaveCount(0);
});
