// One gallery, from ordinary cards down to a whole year.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const sharp = require("sharp");
const { execFileSync } = require("node:child_process");
const { launchApp, closeApp, galleryCards, callToolOk } = require("./helpers/app");
const { lightbox, clickLightboxControl } = require("./helpers/lightbox");
const { devPython } = require("../electron/sidecar/transport");

let app, window, userDataDir, mcpPort;
const gallery = () => window.getByTestId("gallery-scroll");
const sheet = () => window.getByTestId("contact-sheet");
const slider = () => window.getByLabel("Thumbnail size");
const press = (key) => window.keyboard.press(key);
const primary = () => gallery().getAttribute("data-primary");
const count = (n) => expect(gallery()).toHaveAttribute("data-selected-count", String(n));
const selected = () => callToolOk(mcpPort, "get_selection", {});
const requests = () => app.evaluate(() => globalThis.zoomReads.splice(0));
const sortButton = () => window.getByRole("button", { name: /^(Imported|Captured|Added|Name|Rating)/ }).first();
async function sortBy(name) {
  if (await sortButton().textContent() === name) return;
  await sortButton().click();
  await window.getByRole("button", { name, exact: true }).click();
  await expect(sortButton()).toHaveText(name);
}
async function resize(size) {
  await slider().fill(String(size));
  await slider().blur();
  if (size < 120) {
    await expect(sheet()).toBeVisible();
    await expect(gallery()).toHaveAttribute("data-count", "414");
  } else await expect(sheet()).toHaveCount(0);
}
async function firstRow(size) {
  await sortBy("Captured ↓");
  await resize(size);
  await expect(gallery().getByTestId("year-label").first()).toHaveText("2031");
  await press("Home");
  await expect(gallery()).toHaveAttribute("data-primary", "burst-099-3");
  await gallery().evaluate((el) => { el.scrollTop = 0; });
  await window.waitForTimeout(260); // land the animated cells before targeting a pixel
}

test.beforeAll(async () => {
  ({ app, window, userDataDir, mcpPort } = await launchApp({
    testName: "gallery-zoom",
    prepareCatalog(dir) {
      execFileSync(devPython(process.platform), [path.resolve("e2e/fixtures/seed-show-in-all-assets.py"), dir]);
    },
  }));
  await app.evaluate(({ BrowserWindow, ipcMain }) => {
    BrowserWindow.getAllWindows()[0].setSize(1440, 900);
    globalThis.zoomReads = [];
    for (const channel of ["workspace:browse", "workspace:year-thumbnails", "workspace:locate-image-asset"]) {
      const invoke = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (event, options) => {
        globalThis.zoomReads.push({ channel, sort: options.sort, limit: options.limit, index: !!options.galleryIndex });
        return invoke(event, options);
      });
    }
  });
  await expect(galleryCards(window).first()).toBeVisible();
});
test.afterAll(async () => closeApp(app, userDataDir));

test("clear, select all and return keep every ID without reading the entire library again", async () => {
  await galleryCards(window).first().click();
  await expect(window.getByTestId("zoom-fit")).toBeHidden();
  const scroller = await gallery().elementHandle();
  for (const withPrimary of [false, true]) {
    await resize(64);
    if (!withPrimary) await press("ControlOrMeta+d");
    await press("ControlOrMeta+a");
    await count(414);
    const before = (await selected()).assets.map((item) => item.asset_id);
    expect(before).toHaveLength(414);
    await requests();
    if (withPrimary) await resize(160);
    else await press("Escape");
    await expect(sheet()).toHaveCount(0);
    await expect(galleryCards(window).first()).toBeVisible();
    await count(414);
    expect((await selected()).assets.map((item) => item.asset_id)).toEqual(before);
    expect(await scroller.evaluate((node) => node.isConnected)).toBe(true);
    // Discover independently prefetches a 400-photo memory strip by capture
    // time at startup. Measure the current (import order) gallery, including
    // any unscoped ID lookups, rather than timing the test around that read.
    const reads = (await requests()).filter((r) => !(r.sort === "captured-desc" && r.limit === 400 && !r.index));
    expect(reads.filter((r) => r.index || r.limit > 180 || r.channel.endsWith("locate-image-asset"))).toEqual([]);
  }
});

test("narrow windows expose the fit button only while the slider is hidden", async () => {
  const toggle = window.getByTestId("zoom-fit");
  const width = (n) => app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 900), n);
  const size = await slider().inputValue();
  try {
    await width(1080);
    await expect(slider()).toBeHidden();
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(sheet()).toBeVisible();
    await expect(toggle).toHaveAccessibleName("Back to gallery");
    await toggle.click();
    await expect(sheet()).toHaveCount(0);
  } finally {
    await width(1440);
  }
  await expect(toggle).toBeHidden();
  await expect(slider()).toHaveValue(size);
});

test("individual cards move from different origins and respect reduced motion", async () => {
  await resize(160);
  try {
    for (const preference of ["no-preference", "reduce"]) {
      await window.emulateMedia({ reducedMotion: preference });
      const transforms = await slider().evaluate(async (el) => {
        const cards = () => [...document.querySelectorAll("[data-gallery-item]")];
        const motions = () => cards().flatMap((card) => card.parentElement.getAnimations());
        await Promise.allSettled(motions().filter((a) => a.playState === "running").map((a) => a.finished));
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        set.call(el, el.value === "160" ? "220" : "160");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise(requestAnimationFrame);
        return motions().map((a) => a.effect.getKeyframes()[0].transform);
      });
      if (preference === "reduce") expect(transforms).toEqual([]);
      else expect(new Set(transforms).size).toBeGreaterThan(2);
    }
  } finally {
    await window.emulateMedia({ reducedMotion: null });
  }
});

test("pinching across the card boundary keeps the same selection and scroll container", async () => {
  await firstRow(96);
  const id = await primary();
  const node = await gallery().elementHandle();
  const pinch = (dy) => node.evaluate((el, deltaY) => {
    const rect = el.getBoundingClientRect();
    el.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY, bubbles: true, cancelable: true,
      clientX: rect.left + 76, clientY: rect.top + 20 }));
  }, dy);
  await pinch(-30);
  await expect(slider()).toHaveValue("120");
  await expect(gallery().locator('[data-selected="true"]').first()).toBeVisible();
  await pinch(30);
  await expect(slider()).toHaveValue("96");
  await expect(sheet()).toBeVisible();
  await expect(gallery()).toHaveAttribute("data-primary", id);
  await press("Escape");
  await expect(sheet()).toHaveCount(0);
});

test("tiny cells select without zooming, double-click opens the ordinary editable lightbox", async () => {
  await firstRow(8);
  const pitch = Number(await sheet().getAttribute("data-pitch"));
  const at = { x: 56 + pitch + 3, y: 4 };
  await sheet().click({ position: at });
  await expect(gallery()).toHaveAttribute("data-primary", "burst-099-2");
  await expect(window.getByTestId("inspector-asset-title")).toHaveText("DSC_0162.jpg");
  await sheet().hover({ position: { x: 60, y: 4 } });
  expect(await primary()).toBe("burst-099-2");
  await expect(slider()).toHaveValue("8");
  await sheet().dblclick({ position: at });
  const box = lightbox(window);
  await expect(box).toBeVisible();
  const title = box.locator("[data-lightbox-title]");
  await expect(title).toContainText("DSC_0162");
  await press("ArrowDown");
  await expect(title).not.toContainText("DSC_0162");
  await press("ArrowUp");
  await expect(title).toContainText("DSC_0162");
  await clickLightboxControl(window, box.getByRole("button", { name: /^Edit\b/, includeHidden: true }));
  await expect(window.locator('[data-layer="editor"]')).toContainText("DSC_0162");
  await press("Escape");
  await expect(box).toBeVisible();
  await press("Escape");
  await expect(box).toHaveCount(0);
  await expect(slider()).toHaveValue("8");
  await press("Space");
  await expect(box).toBeVisible();
  await press("Space");
  await expect(box).toHaveCount(0);
  await press("Enter");
  await expect(sheet()).toHaveCount(0);
  await expect(gallery().locator('[data-selected="true"]')).toHaveAttribute("data-asset-id", "burst-099-2");
});

test("a second Home and Enter reveal the selected photo after scrolling away", async () => {
  await firstRow(64);
  async function scrollAway() {
    await gallery().evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect.poll(() => sheet().evaluate((el) => parseFloat(el.style.top))).toBeGreaterThan(0);
  }
  await scrollAway();
  await press("Home");
  await expect(sheet()).toHaveCSS("top", "0px");
  await scrollAway();
  await press("Enter");
  await expect(gallery().locator('[data-asset-id="burst-099-3"]')).toBeInViewport();
  await expect(sheet()).toHaveCount(0);
});

test("stars, flags and the ordinary inspector keep the same canvas and cached pixels", async () => {
  await firstRow(64);
  const node = await sheet().elementHandle();
  // The transition can draw a media:// card. Read the actual composited
  // screen pixel, even when the browser disallows a readback of that canvas.
  await expect.poll(async () => {
    const { x, y } = await sheet().boundingBox();
    const pixels = await window.screenshot({ scale: "css", clip: { x: x + 88, y: y + 32, width: 1, height: 1 } });
    const [r, g, b] = await sharp(pixels).raw().toBuffer();
    return r > g + 40 && r > b + 40;
  }).toBe(true);
  await requests();
  await press("4");
  await expect(window.getByTestId("inspector-rating")).toHaveAttribute("data-value", "4");
  await press("p");
  await expect(window.getByTestId("inspector-flag")).toHaveAttribute("data-value", "pick");
  await expect(window.getByTestId("description-add")).toBeVisible();
  await window.waitForTimeout(450);
  expect(await node.evaluate((el) => el.isConnected)).toBe(true);
  expect((await requests()).filter((r) => r.index || r.channel.endsWith("thumbnails"))).toEqual([]);
  await press("u");
  await press("0");
});

test("range and toggle, contextual actions, and switching layouts share the selected group", async () => {
  await firstRow(64);
  const pos = (col) => ({ x: 70 + col * 64, y: 10 });
  await sheet().click({ position: pos(0) });
  await sheet().click({ position: pos(2), modifiers: ["Shift"] });
  await count(3);
  await sheet().click({ position: pos(1), modifiers: ["ControlOrMeta"] });
  await count(2);
  await sheet().click({ position: pos(2), button: "right" });
  const menu = window.getByTestId("gallery-context-menu");
  await expect(menu.getByText("Compare", { exact: true })).toBeVisible();
  await expect(menu.getByText("Collage", { exact: true })).toBeVisible();
  await press("Escape");
  await expect(menu).toHaveCount(0);
  await press("t");
  await expect(window.getByTestId("tag-batch-dialog")).toContainText("Add Tags to 2 Photos");
  await press("Escape");
  await press("Backspace");
  await expect(window.getByText("Remove these 2 assets from the catalog?", { exact: true })).toBeVisible();
  await press("Escape");
  await window.getByTestId("display-mode-trigger").click();
  await window.getByTestId("display-mode-waterfall").click();
  await expect(sheet()).toHaveCount(0);
  await count(2);
  await expect(gallery().locator('[data-selected="true"]')).toHaveCount(2);
});

test("off-page photos remain editable and exportable after a zoom", async () => {
  await firstRow(0);
  await press("End");
  for (let i = 0; i < 14; i++) await press("ArrowLeft");
  await expect(gallery()).toHaveAttribute("data-primary", "burst-000-1");
  await press("e");
  await expect(window.locator('[data-layer="editor"]')).toContainText("DSC_0319.jpg");
  await press("Escape");
  await gallery().evaluate((el) => { el.scrollTop = 0; });
  await expect(sheet()).toHaveCSS("top", "0px");
  await sheet().click({ position: { x: 59, y: 3 }, modifiers: ["ControlOrMeta"] });
  await count(2);
  const ids = (await selected()).assets.map((a) => a.asset_id);
  expect(ids).toEqual(["burst-000-1", "burst-099-3"]);
  await press("ControlOrMeta+Shift+e");
  await expect(window.getByRole("dialog", { name: "Export 2 photos" })).toBeVisible();
  await press("Escape");
  await resize(160);
  expect((await selected()).assets.map((a) => a.asset_id)).toEqual(ids);
});

test("a tag-only search finds the exact photos tagged at small scale", async () => {
  await firstRow(64);
  await sheet().click({ position: { x: 67, y: 9 } });
  await sheet().click({ position: { x: 131, y: 9 }, modifiers: ["Shift"] });
  await count(2);
  await press("t");
  const input = window.getByTestId("tag-batch-input");
  await input.fill("tinytrip182");
  await input.press("Enter");
  await window.getByTestId("tag-batch-apply").click();
  await expect(window.getByTestId("tag-batch-dialog")).toHaveCount(0);
  const search = window.locator("[data-toolbar-search]");
  await search.fill("tinytrip182");
  await expect(gallery()).toHaveAttribute("data-count", "2");
  await expect(sheet()).toBeVisible();
  await search.blur();
  await press("ControlOrMeta+a");
  expect((await selected()).assets.map((item) => item.asset_id).sort()).toEqual(["burst-099-2", "burst-099-3"]);
  await search.fill("");
  await search.blur();
  await expect(gallery()).toHaveAttribute("data-count", "414");
});

test("left labels follow the existing sort and the gallery's search", async () => {
  await firstRow(64);
  for (const [sort, kind, first] of [["Name A-Z", "name", "0–9"], ["Rating", "rating", "5 stars"],
    ["Captured ↑", "year", "Undated"], ["Captured ↓", "year", "2031"]]) {
    await sortBy(sort);
    await expect(gallery().getByTestId(kind + "-label").first()).toHaveText(first);
    await expect(gallery()).toHaveAttribute("data-count", "414");
  }
  const search = window.locator("[data-toolbar-search]");
  await search.fill("never-a-match-182");
  await expect(window.getByText("No assets in this view", { exact: true })).toBeVisible();
  await search.fill("DSC_0000");
  await expect(gallery()).toHaveAttribute("data-count", "1");
  await expect(sheet()).toBeVisible();
});
