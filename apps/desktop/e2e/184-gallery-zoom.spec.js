// One gallery, from ordinary cards down to a whole year.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const sharp = require("sharp");
const { execFileSync } = require("node:child_process");
const { launchApp, closeApp, galleryCards, callToolOk, escapeEditor } = require("./helpers/app");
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
const sortButton = () => window.locator(".gallery-toolbar .toolbar-sort");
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
      // The seed predates the migration that marks existing faces as people.
      execFileSync("sqlite3", [path.join(dir, "catalog.sqlite3"), `
        INSERT INTO face_models (model_id, model_version, kind, manifest_hash) VALUES ('zoom', '1', 'arcface', 'h');
        INSERT INTO asset_faces (face_id, asset_id, model_id, model_version, bbox_json, landmarks_json,
          quality, detection_confidence, embedding_blob)
        VALUES ('zoom-face', 'burst-099-3', 'zoom', '1', '[0,0,1,1]', '[]', 'standard', 0.9, x'00');
        INSERT INTO asset_tags (asset_id, tag, source) SELECT asset_id, 'zoomheadings', 'user' FROM assets
          WHERE stem IN ('0Y1A6707-9', 'B0016108', 'IMG_0695-Enhanced-NR-3');
      `]);
    },
  }));
  await app.evaluate(({ BrowserWindow, ipcMain }) => {
    BrowserWindow.getAllWindows()[0].setSize(1440, 900);
    globalThis.zoomReads = [];
    globalThis.zoomDelay = null;
    globalThis.zoomPending = 0;
    for (const channel of ["workspace:browse", "workspace:year-thumbnails", "workspace:locate-image-asset"]) {
      const invoke = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (event, options) => {
        const read = { channel, sort: options.sort, limit: options.limit, index: !!options.galleryIndex,
          ids: options.ids, fullWindow: options.fullWindow, cachedOnly: options.cachedOnly };
        globalThis.zoomReads.push(read);
        if (options.cachedOnly && globalThis.zoomSwatch) {
          const sheet = { jpeg: globalThis.zoomSwatch, missing: [] };
          return Array.from({ length: Math.ceil(options.ids.length / 128) }, () => sheet);
        }
        if (globalThis.zoomDelay !== channel || !options.ids || options.cachedOnly) return invoke(event, options);
        globalThis.zoomPending++;
        try {
          const result = await invoke(event, options);
          if (globalThis.holdZoom) await globalThis.holdZoom;
          else await new Promise((done) => setTimeout(done, 350));
          return result;
        } finally {
          globalThis.zoomPending--;
        }
      });
    }
  });
  await expect(galleryCards(window).first()).toBeVisible();
});
test.afterAll(async () => closeApp(app, userDataDir));

async function expectRedTile() {
  // The transition can draw a media:// card. Read the actual composited
  // screen pixel, even when the browser disallows a readback of that canvas.
  await expect.poll(async () => {
    const { x, y } = await sheet().boundingBox();
    const pixels = await window.screenshot({ scale: "css", clip: { x: x + 88, y: y + 32, width: 1, height: 1 } });
    const [r, g, b] = await sharp(pixels).raw().toBuffer();
    return r > g + 40 && r > b + 40;
  }).toBe(true);
}

const delayReads = (channel) => app.evaluate((_, name) => { globalThis.zoomDelay = name; }, channel);
const pendingReads = () => app.evaluate(() => globalThis.zoomPending);
test("slow thumbnail batches survive the end of the transition and changes of selection", async () => {
  // A blue 16px cache hit makes it possible to distinguish the red card
  // from a blurry intermediate image. Hold the full sheet past the flight.
  const first = galleryCards(window).first().locator("img").first();
  await expect.poll(() => first.evaluate((el) => el.naturalWidth)).toBeGreaterThan(96);
  const swatch = await sharp({ create: { width: 256, height: 128, channels: 3, background: "#0000ff" } })
    .jpeg().toBuffer();
  await app.evaluate((_, jpeg) => {
    globalThis.zoomSwatch = jpeg;
    globalThis.holdZoom = new Promise((resolve) => { globalThis.resumeZoom = resolve; });
  }, swatch.toString("base64"));
  const resume = () => app.evaluate(() => {
    globalThis.resumeZoom();
    globalThis.holdZoom = null;
    globalThis.zoomSwatch = null;
  });
  await delayReads("workspace:year-thumbnails");
  await requests();
  try {
    await resize(96);
    await expect.poll(pendingReads).toBeGreaterThan(0);
    await press("Home");
    for (let step = 0; step < 4; step++) {
      await press("ArrowRight");
      await window.waitForTimeout(65);
    }
    await expect(sheet().locator("..").locator("canvas[aria-hidden]")).toHaveCount(0);
    await expectRedTile();
    await resume();
    await expect.poll(pendingReads).toBe(0);
    await expectRedTile();
    const batches = (await requests()).filter((r) => r.channel.endsWith("thumbnails") && !r.cachedOnly);
    const ids = batches.flatMap((r) => r.ids);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBe(new Set(ids).size);
  } finally {
    await resume();
    await delayReads(null);
    await resize(180);
  }
});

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

test("full rows reach the right edge and the last photo is clickable after a resize", async () => {
  const width = (n) => app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 900), n);
  try {
    for (const [w, size] of [[1419, 40], [1303, 64], [1080, 96]]) {
      // Set the zoom while the slider is still visible in the wide toolbar.
      await width(1440);
      await firstRow(size);
      const before = await sheet().boundingBox();
      await width(w);
      await expect.poll(async () => (await sheet().boundingBox()).width).toBeLessThan(before.width);
      const box = await sheet().boundingBox();
      await sheet().click({ position: { x: Math.floor(box.width) - 3, y: 6 } });
      await expect(gallery()).not.toHaveAttribute("data-primary", "burst-099-3");
      const last = await primary();
      expect(last).toMatch(/^burst-/);
      await press("ArrowLeft");
      await expect(gallery()).not.toHaveAttribute("data-primary", last);
      await press("ArrowRight");
      await expect(gallery()).toHaveAttribute("data-primary", last);
    }
  } finally {
    await width(1440);
  }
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
  await escapeEditor(window);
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
  await expectRedTile();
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
  await escapeEditor(window);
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

test("scrolling between months covers both edges of the gallery", async () => {
  await firstRow(64);
  await gallery().evaluate((el) => { el.scrollTop = 511; });
  await expect.poll(() => sheet().evaluate((el) => parseFloat(el.style.top))).toBeGreaterThan(400);
  const viewport = await gallery().boundingBox();
  const canvas = await sheet().boundingBox();
  expect(canvas.y).toBe(viewport.y);
  expect(canvas.y + canvas.height).toBe(viewport.y + viewport.height);
});

test("overlapping scroll windows do not read the same pending cards twice", async () => {
  await firstRow(64);
  await sortBy("Captured ↑");
  await expect(gallery().getByTestId("year-label").first()).toHaveText("Undated");
  await press("End");
  await expect(gallery()).toHaveAttribute("data-primary", "burst-099-0");
  await requests();
  await delayReads("workspace:browse");
  try {
    await press("Enter");
    await expect(sheet()).toHaveCount(0);
    await expect.poll(pendingReads).toBeGreaterThan(0);
    await gallery().evaluate(async (el) => {
      for (let step = 0; step < 5; step++) {
        el.scrollTop -= 220;
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      }
    });
    await expect.poll(pendingReads).toBe(0);
    await window.waitForTimeout(150);
    await expect.poll(pendingReads).toBe(0);
    const reads = (await requests()).filter((r) => r.channel === "workspace:browse" && r.ids);
    const ids = reads.flatMap((r) => r.ids);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBe(new Set(ids).size);
  } finally {
    await delayReads(null);
  }
});

test("a refresh after zoom keeps a visible card's face badge in place", async () => {
  await firstRow(64);
  await press("Enter");
  const card = gallery().locator('[data-asset-id="burst-099-3"]');
  const badge = card.getByTitle("Contains a detected face");
  await expect(badge).toBeVisible();
  const original = await badge.elementHandle();
  await requests();
  await callToolOk(mcpPort, "update_assets", { asset_ids: ["burst-099-3"], rating: 2 });
  await expect(window.getByTestId("inspector-rating")).toHaveAttribute("data-value", "2");
  await expect(badge).toBeVisible();
  expect(await original.evaluate((el) => el.isConnected)).toBe(true);
  const refresh = (await requests()).filter((r) => r.channel === "workspace:browse");
  expect(refresh.some((r) => r.fullWindow?.count > 0 && r.limit === -1)).toBe(true);
  expect(refresh.filter((r) => r.index && !r.ids)).toEqual([]);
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
  for (const text of ["tinytrip182", "tinytrip182 ", " tinytrip182", "tinytrip182"]) {
    await search.fill(text);
    await expect(gallery()).toHaveAttribute("data-count", "2");
  }
  await expect(sheet()).toBeVisible();
  await search.blur();
  await press("ControlOrMeta+a");
  expect((await selected()).assets.map((item) => item.asset_id).sort()).toEqual(["burst-099-2", "burst-099-3"]);
  await search.fill("");
  await search.blur();
  await expect(gallery()).toHaveAttribute("data-count", "414");
});

test("overlapping edits refresh both offscreen ratings without reading the whole index", async () => {
  await firstRow(64);
  await sortBy("Rating");
  const labels = gallery().getByTestId("rating-label");
  await expect(labels.first()).toHaveText("5 stars");
  const first = "burst-000-0", second = "burst-000-1";
  await requests();
  await delayReads("workspace:browse");
  try {
    await callToolOk(mcpPort, "update_assets", { asset_ids: [first], rating: 4 });
    await expect.poll(pendingReads).toBeGreaterThan(0);
    await callToolOk(mcpPort, "update_assets", { asset_ids: [second], rating: 5 });
    await expect.poll(() => app.evaluate(() => globalThis.zoomReads.some((r) =>
      r.index && r.ids?.includes("burst-000-1")))).toBe(true);
    await expect.poll(pendingReads).toBe(0);
    const reads = (await requests()).filter((r) => r.channel === "workspace:browse");
    expect(reads.filter((r) => r.index && !r.ids)).toEqual([]);
    expect(new Set(reads.filter((r) => r.index).flatMap((r) => r.ids))).toEqual(new Set([first, second]));
    // A stale unrated row among the stars splits the labels in two.
    await expect.poll(async () => {
      const headings = await labels.allTextContents();
      return headings.length === new Set(headings).size && headings.at(-1) === "Unrated";
    }).toBe(true);
    await press("Home");
    await expect(window.getByTestId("inspector-rating")).toHaveAttribute("data-value", "5");
  } finally {
    await delayReads(null);
    await callToolOk(mcpPort, "update_assets", { asset_ids: [first, second], rating: 0 });
  }
});

// Where the headings are, measured from the line they stick at: where the
// gallery's space for the toolbar ends. `section` is the box a heading may move
// in, `controls` the lower edge of the toolbar and the filter bar.
const headings = () => gallery().evaluate((el) => {
  const line = el.getBoundingClientRect().top + parseFloat(getComputedStyle(el).paddingTop);
  const box = (node) => {
    const { top, bottom } = node.getBoundingClientRect();
    return { top: Math.round(top - line), bottom: Math.round(bottom - line) };
  };
  return {
    labels: [...el.querySelectorAll("[data-group-labels] .sticky")].map((node) =>
      ({ text: node.textContent, ...box(node), section: box(node.parentElement) })),
    photos: box(el.querySelector('[data-testid="contact-sheet"]')).top,
    controls: Math.max(...[...document.querySelectorAll(".gallery-toolbar, [data-filter-bar]")].map((node) => box(node).bottom)),
  };
});

test("at the top of the gallery each heading starts at its own first row and covers no other", async () => {
  await firstRow(64);
  const search = window.locator("[data-toolbar-search]");
  async function check(sort, texts) {
    await sortBy(sort);
    for (const size of [40, 64, 84, 112]) {
      await slider().fill(String(size));
      await slider().blur();
      await expect(sheet()).toHaveAttribute("data-pitch", String(size));
      await gallery().evaluate((el) => { el.scrollTop = 0; });
      await expect.poll(async () => {
        const { labels, photos, controls } = await headings();
        return {
          texts: labels.map((label) => label.text), first: labels[0]?.top, photos, clear: controls <= 0,
          moved: labels.filter((label) => label.top !== label.section.top),
          covered: labels.filter((label, i) => i && label.top < labels[i - 1].bottom),
        };
      }, { message: `${sort} at ${size}` })
        .toEqual({ texts, first: 0, photos: 0, clear: true, moved: [], covered: [] });
    }
  }
  try {
    await check("Captured ↑", ["Undated", "2018", "Feb", "2025", "May", "Oct", "2031", "Jan"]);
    // One photo in each of three months, so the first month is a single row.
    // A search also shows the filter bar, which takes more room at the top.
    await search.fill("zoomheadings");
    await search.blur();
    await expect(gallery()).toHaveAttribute("data-count", "3");
    await expect(window.locator("[data-filter-bar]")).toBeVisible();
    await check("Captured ↓", ["2025", "Oct", "May", "2018", "Feb"]);
    await check("Name A-Z", ["0–9", "B", "I"]);
    await check("Rating", ["5 stars", "Unrated"]);
  } finally {
    await search.fill("");
    await search.blur();
  }
  await expect(gallery()).toHaveAttribute("data-count", "414");
});

test("headings stay below the toolbar while scrolling until the next section pushes them away", async () => {
  await firstRow(84);
  await sortBy("Captured ↑");
  await expect(gallery().getByTestId("year-label")).toHaveText(["Undated", "2018", "2025", "2031"]);
  const find = async (text) => (await headings()).labels.find((label) => label.text === text);
  // Scrolls until the section of this heading starts `gap` pixels below the line.
  const bring = async (text, gap) => {
    const { section } = await find(text);
    await gallery().evaluate((el, by) => { el.scrollTop += by; }, section.top - gap);
    await expect.poll(async () => (await find(text)).section.top).toBe(gap);
  };
  try {
    // Well into 2031: the year is at the line, with its month right below.
    await bring("2031", -500);
    expect((await headings()).controls).toBeLessThanOrEqual(0);
    expect(await find("2031")).toMatchObject({ top: 0, bottom: 16 });
    expect(await find("Jan")).toMatchObject({ top: 16, bottom: 32 });
    // 2025 is 10 px short of the line and has pushed 2018 most of the way out.
    await bring("2025", 10);
    expect((await find("2025")).top).toBe(10);
    const pushed = await find("2018");
    expect(pushed.top).toBeLessThan(0);
    expect(pushed.bottom).toBe(pushed.section.bottom);
    expect(pushed.bottom).toBeLessThan(10);
    // May gives way to October in the same manner, while the year stays.
    await bring("Oct", 24);
    expect(await find("2025")).toMatchObject({ top: 0, bottom: 16 });
    expect((await find("Oct")).top).toBe(24);
    const may = await find("May");
    expect(may.bottom).toBe(may.section.bottom);
    expect(may.bottom).toBeLessThanOrEqual(24);
  } finally {
    await gallery().evaluate((el) => { el.scrollTop = 0; });
  }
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
  const miss = window.getByTestId("gallery-empty-search");
  await expect(miss.getByText("No matches for “never-a-match-182”", { exact: true })).toBeVisible();
  await expect(miss.getByRole("button", { name: "Clear search" })).toBeVisible();
  await expect(sheet()).toHaveCount(0);
  await expect(galleryCards(window)).toHaveCount(0);
  await search.fill("DSC_0000");
  await expect(gallery()).toHaveAttribute("data-count", "1");
  await expect(sheet()).toBeVisible();
});
