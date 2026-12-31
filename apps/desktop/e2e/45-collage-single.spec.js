// The collage overlay in SINGLE mode (coverage report B8). 25-collage-batch
// drives batch mode, 32 only hovers the cell menu; the single-page paths —
// the image picker (search, source, add), Replace / Remove from the cell
// menu, template switching and the single export through the native save
// dialog (stubbed in the main process, the same way 25 stubs the folder
// picker) — had never run under e2e.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callTool: mcpTool, galleryCards } = require("./helpers/app");

let ctx;
const cards = () => galleryCards(ctx.window);
const imageRows = () => ctx.window.getByTestId("collage-image-list").locator("> *");
const canvas = () => ctx.window.getByTestId("collage-canvas");
// The toast fires after saveImage + quickRegister, naming the file. Earlier
// exports' toasts last 20 s and can expire mid-wait, so counting them races.
const exportedToast = (file) => ctx.window.getByTestId("toast-card").filter({ hasText: "Collage exported" }).filter({ hasText: file });

const callTool = (name, args) => mcpTool(ctx.mcpPort, name, args);

async function openSingleCollage() {
  await cards().nth(0).click();
  await cards().nth(1).click({ modifiers: ["Shift"] });
  await cards().nth(0).click({ button: "right" });
  await ctx.window.getByText(/^Collage$/).click();
  await expect(ctx.window.getByRole("button", { name: "Single", exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(canvas()).toBeVisible();
}

async function openCellMenu(fx, fy) {
  const box = await canvas().boundingBox();
  await canvas().click({ button: "right", position: { x: box.width * fx, y: box.height * fy } });
  const menu = ctx.window.getByTestId("collage-cell-menu");
  await expect(menu).toBeVisible();
  return menu;
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "collage-single" });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
  await openSingleCollage();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("single mode opens with the selection and offers the two-image templates", async () => {
  await expect(imageRows()).toHaveCount(2);
  for (const name of ["Left / Right", "Top / Bottom", "Big Left"]) {
    await expect(ctx.window.getByTitle(name, { exact: true })).toBeVisible();
  }
  await ctx.window.getByTitle("Top / Bottom", { exact: true }).click();
  // Stacked layout: the two cells sit above each other, so a right-click at
  // the top and at the bottom of the canvas hit different cells.
  const top = await openCellMenu(0.5, 0.2);
  await expect(top).toContainText("Replace");
  // A left click on the canvas closes the cell menu too (Esc does as well,
  // tested below with the rest of what Esc closes).
  await canvas().click({ position: { x: 4, y: 4 } });
  await expect(top).toHaveCount(0);
  await expect(ctx.window.getByRole("button", { name: "Single", exact: true })).toBeVisible();
});

for (const pickerMode of ["add", "replace"]) {
  test(`${pickerMode} picker stays stable at the scrollbar threshold and still scrolls`, async () => {
    if (pickerMode === "add") {
      await ctx.window.getByRole("button", { name: "Add images", exact: true }).click();
    } else {
      const menu = await openCellMenu(0.5, 0.2);
      await menu.getByRole("button", { name: "Replace", exact: true }).click();
    }
    const scroller = ctx.window.getByTestId("collage-picker-scroll");
    const items = scroller.locator("[data-picker-item]");
    await expect.poll(() => items.count()).toBeGreaterThanOrEqual(10);

    // Choose a height between the grid's heights with and without a classic
    // scrollbar. Previously each ResizeObserver update toggled the scrollbar,
    // resizing every tile again on the next frame.
    const height = await scroller.evaluate((element) => {
      const css = getComputedStyle(element);
      const paddingX = parseFloat(css.paddingLeft) + parseFloat(css.paddingRight);
      const paddingY = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom);
      const rows = Math.ceil(element.querySelectorAll("[data-picker-item]").length / 4);
      const tileSize = (element.getBoundingClientRect().width - paddingX - 3 * 4) / 4;
      element.style.flex = "none";
      element.style.height = `${rows * tileSize + (rows - 1) * 4 + paddingY - 3}px`;
      return parseFloat(element.style.height);
    });
    // The new height is laid out and the grid has had a frame to react to it
    // (its ResizeObserver, then the render) before the samples start.
    await expect.poll(() => scroller.evaluate((element) => element.getBoundingClientRect().height)).toBeCloseTo(height, 0);
    await ctx.window.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const widths = await scroller.evaluate(async (element) => {
      const samples = [];
      for (let frame = 0; frame < 60; frame++) {
        await new Promise(requestAnimationFrame);
        samples.push(element.querySelector("[data-picker-item]").getBoundingClientRect().width);
      }
      return [...new Set(samples)];
    });
    expect(widths).toHaveLength(1);

    await scroller.evaluate((element) => { element.style.height = "200px"; });
    await expect.poll(() => scroller.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(items.last()).toBeInViewport();
    expect(await scroller.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    // Close only the picker, leaving the collage and its selection intact.
    await scroller.locator("..").locator("button").first().click();
    await expect(scroller).toHaveCount(0);
  });
}

test("the picker lists the rest of the catalog, narrows by search and source, and adds one image", async () => {
  await ctx.window.getByRole("button", { name: "Add images", exact: true }).click();
  await expect(ctx.window.getByText(/^Add Images/)).toBeVisible();
  const items = () => ctx.window.locator("[data-picker-item]");
  await expect.poll(async () => items().count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(10);

  const search = ctx.window.getByPlaceholder("Search").last();
  await search.fill("0Y1A");
  await expect.poll(async () => items().count(), { timeout: 10_000 }).toBe(1);
  await search.fill("");

  await ctx.window.getByRole("button", { name: "All", exact: true }).click();
  await ctx.window.getByRole("button", { name: "Rated", exact: true }).click();
  await expect.poll(async () => items().count(), { timeout: 10_000 }).toBeLessThanOrEqual(4);

  const first = ctx.window.locator("[data-picker-item]:not([disabled])").first();
  const picked = await first.getAttribute("data-picker-item");
  await first.click();
  await ctx.window.getByRole("button", { name: /^Add 1$/ }).click();
  await expect(ctx.window.getByText(/^Add Images/)).toHaveCount(0);
  await expect(imageRows()).toHaveCount(3);
  // Three images → the three-cell templates are offered.
  await expect(ctx.window.getByTitle("3 Columns", { exact: true })).toBeVisible();
  expect(picked).toBeTruthy();
});

test("the picker's order is picked from a list; Esc closes the list and not the picker", async () => {
  await ctx.window.getByRole("button", { name: "Add images", exact: true }).click();
  const heading = ctx.window.getByText(/^Add Images/);
  const items = ctx.window.locator("[data-picker-item]");
  const names = () => items.evaluateAll((els) => els.map((el) => el.querySelector("img")?.src.split("/").pop()));
  await expect.poll(() => items.count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(10);
  const newest = await names();
  const sort = ctx.window.getByTestId("collage-picker-sort");
  const list = sort.locator("xpath=following-sibling::div");

  await sort.click();
  await expect(list.locator("button")).toHaveCount(7);
  await expect(list.getByRole("button", { name: "Imported ↓", exact: true }).locator("svg")).toBeVisible();
  // Under the button, from its left side, and inside the picker.
  const [button, box] = [await sort.boundingBox(), await list.boundingBox()];
  expect(Math.abs(box.x - button.x)).toBeLessThan(1);
  expect(box.y).toBeGreaterThan(button.y + button.height);
  await ctx.window.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(heading).toBeVisible();

  await sort.click();
  await list.getByRole("button", { name: "Name Z-A", exact: true }).click();
  await expect(list).toHaveCount(0);
  await expect(sort).toHaveText("Name Z-A");
  await expect.poll(async () => {
    const shown = await names();
    return shown.length >= 10 && shown.join() !== newest.join();
  }, { timeout: 10_000 }).toBe(true);
  await ctx.window.keyboard.press("Escape");
  await expect(heading).toHaveCount(0);
});

test("the cell menu replaces one image through the picker; the image list removes another", async () => {
  await ctx.window.getByTitle("3 Columns", { exact: true }).click();
  const before = await ctx.window.getByTestId("collage-image-list").innerText();

  const menu = await openCellMenu(0.17, 0.5);
  await menu.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(ctx.window.getByText(/^Replace Image/)).toBeVisible();
  // The grid positions items absolutely with a transition; take a visible,
  // settled one rather than the first in DOM order.
  const candidate = ctx.window.locator("[data-picker-item]:not([disabled])").filter({ visible: true }).first();
  await expect(candidate).toBeVisible({ timeout: 10_000 });
  // Tiles scale on hover (CSS transition), which Playwright's stability check
  // reads as "still moving" once the pointer arrives; click without it.
  await candidate.click({ force: true });
  await ctx.window.getByRole("button", { name: "Replace", exact: true }).last().click();
  await expect(ctx.window.getByText(/^Replace Image/)).toHaveCount(0);
  await expect(imageRows()).toHaveCount(3);
  await expect.poll(async () => ctx.window.getByTestId("collage-image-list").innerText()).not.toBe(before);

  // The side panel's image list removes too; the row's button shows on hover.
  const lastRow = imageRows().last();
  await lastRow.hover();
  await lastRow.getByTitle("Remove", { exact: true }).click();
  await expect(imageRows()).toHaveCount(2);
  await expect(ctx.window.getByTitle("Left / Right", { exact: true })).toBeVisible();
});

// Esc closed the Replace picker but left it aimed at the cell, so the next
// Add images opened as Replace and the photo picked there overwrote that cell.
test("a Replace picker closed with Esc leaves Add images adding, not replacing", async () => {
  const names = () => imageRows().locator("span").allTextContents();
  await ctx.window.getByTitle("Top / Bottom", { exact: true }).click();
  const before = await names();
  expect(before).toHaveLength(2);

  const menu = await openCellMenu(0.5, 0.25);
  await menu.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(ctx.window.getByText(/^Replace Image/)).toBeVisible();
  await ctx.window.keyboard.press("Escape");
  await expect(ctx.window.getByText(/^Replace Image/)).toHaveCount(0);
  await expect(ctx.window.getByRole("button", { name: "Single", exact: true })).toBeVisible();

  await ctx.window.getByRole("button", { name: "Add images", exact: true }).click();
  await expect(ctx.window.getByText(/^Add Images/)).toBeVisible();
  const candidate = ctx.window.locator("[data-picker-item]:not([disabled])").filter({ visible: true }).first();
  await expect(candidate).toBeVisible({ timeout: 10_000 });
  await candidate.click({ force: true });
  await ctx.window.getByRole("button", { name: /^Add 1$/ }).click();
  // Added after the two, neither of them replaced.
  await expect(imageRows()).toHaveCount(3);
  expect((await names()).slice(0, 2)).toEqual(before);

  const lastRow = imageRows().last();
  await lastRow.hover();
  await lastRow.getByTitle("Remove", { exact: true }).click();
  await expect(imageRows()).toHaveCount(2);
  expect(await names()).toEqual(before);
});

test("Shuffle trades the two images' places", async () => {
  const names = () => imageRows().locator("span").allTextContents();
  const before = await names();
  expect(before).toHaveLength(2);
  await ctx.window.getByTestId("collage-shuffle").click();
  await expect.poll(names).toEqual([before[1], before[0]]);
});

test("the cell menu removes the photo under the pointer, no matching it to a list row", async () => {
  // Two photos, Left / Right: right-click the right cell, and the left one stays.
  // Back at two photos the collage restores the layout last picked for two,
  // Top / Bottom from the first test, where (0.75, 0.5) is the line between the
  // cells: an odd canvas height put the click in the top one.
  await expect(imageRows()).toHaveCount(2);
  await ctx.window.getByTitle("Left / Right", { exact: true }).click();
  const keep = await imageRows().first().innerText();
  const menu = await openCellMenu(0.75, 0.5);
  await menu.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(imageRows()).toHaveCount(1);
  expect(await imageRows().first().innerText()).toBe(keep);
  await expect(ctx.window.getByTestId("collage-cell-menu")).toHaveCount(0);
  // Back to a pair for the export below.
  await ctx.window.getByRole("button", { name: "Add images", exact: true }).click();
  const candidate = ctx.window.locator("[data-picker-item]:not([disabled])").filter({ visible: true }).first();
  await expect(candidate).toBeVisible({ timeout: 10_000 });
  await candidate.click({ force: true });
  await ctx.window.getByRole("button", { name: /^Add 1$/ }).click();
  await expect(imageRows()).toHaveCount(2);
  await expect(ctx.window.getByTitle("Left / Right", { exact: true })).toBeVisible();
});

// Mean colour of a patch of the single canvas, in display px.
const meanColor = (x, y, w, h) => canvas().evaluate((c, [px, py, pw, ph]) => {
  const dpr = window.devicePixelRatio || 1;
  const { data } = c.getContext("2d").getImageData(Math.round(px * dpr), Math.round(py * dpr), Math.max(1, Math.round(pw * dpr)), Math.max(1, Math.round(ph * dpr)));
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += data[i + k];
  return sum.map((v) => Math.round(v / (data.length / 4)));
}, [x, y, w, h]);

// The slider is the quick drag; the number field beside it takes an exact
// value, applied as it is typed and clamped to the remembered range on blur.
test("gap, padding and corner radius take a typed value", async () => {
  const field = (label) => ctx.window.getByText(label, { exact: true }).locator("xpath=../..");
  const gapInput = ctx.window.getByTestId("collage-gap-input");
  const gapSlider = field("Gap").locator('input[type="range"]');
  await gapInput.fill("37");
  await expect(gapSlider).toHaveValue("37");
  // Beyond the slider's range is fine up to the cap; past the cap it clamps when the field is left.
  await gapInput.fill("9999");
  await gapInput.press("Enter");
  await expect(gapInput).toHaveValue("2000");
  await expect(gapSlider).toHaveValue(String(await gapSlider.getAttribute("max")));
  await gapInput.fill("0");
  await expect(gapSlider).toHaveValue("0");

  const radiusInput = ctx.window.getByTestId("collage-radius-input");
  await radiusInput.fill("120");
  await expect(field("Border Radius").locator('input[type="range"]')).toHaveValue("120");
  await radiusInput.fill("0");
  await ctx.window.getByTestId("collage-padding-input").fill("8");
  await expect(field("Padding").locator('input[type="range"]')).toHaveValue("8");
  await ctx.window.getByTestId("collage-padding-input").fill("0");
  await expect(ctx.window.getByTestId("collage-canvas-reset")).toHaveCount(0);
});

// Edge blend cross-fades neighbouring photos across a band centred on their
// shared edge, a linear ramp: the two cells meet halfway at the seam and
// three quarters of the way in, a quarter. The page's outer edge, which no
// other cell meets, stays as it is. The colour fixtures are gentle
// gradients and the blend cover-fits each one to its wider reach, so the
// references are read after the blend, just outside the band on each side.
test("edge blend cross-fades neighbouring cells across a linear band", async () => {
  // Two solid-colour fixtures join the pair: cells 3 and 4, the bottom row
  // of the 2×2 grid, purple on the left and pink on the right.
  for (const name of ["007-purple", "008-pink"]) {
    await ctx.window.getByRole("button", { name: "Add images", exact: true }).click();
    const search = ctx.window.getByPlaceholder("Search").last();
    await search.fill(name);
    const items = ctx.window.locator("[data-picker-item]:not([disabled])");
    await expect.poll(() => items.count(), { timeout: 10_000 }).toBe(1);
    await items.first().click({ force: true });
    await ctx.window.getByRole("button", { name: /^Add 1$/ }).click();
    await expect(ctx.window.getByText(/^Add Images/)).toHaveCount(0);
  }
  await expect(imageRows()).toHaveCount(4);
  await ctx.window.getByTitle("2x2 Grid", { exact: true }).click();
  const size = await canvas().boundingBox();
  const seam = size.width / 2;
  const y = size.height * 0.75;
  const at = (x) => meanColor(x, y - 10, 2, 20);
  const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  const purple = await at(seam - 120);
  const pink = await at(seam + 120);
  expect(near(purple, pink, 30)).toBe(false);
  const brightness = ([r, g, b]) => (r + g + b) / 3;
  const edgeBefore = brightness(await meanColor(4, y - 10, 2, 20));
  const seamBefore = await at(seam - 1);

  const input = ctx.window.getByTestId("collage-edge-blend-input");
  await input.fill("400");
  await expect(ctx.window.getByText("Edge Blend", { exact: true }).locator("xpath=../..").locator('input[type="range"]')).toHaveValue("400");
  await expect(ctx.window.getByTestId("collage-canvas-reset")).toBeVisible();
  // 400 export px on a 4096 export: the band is a tenth of the canvas wide.
  const half = size.width * (400 / 4096) / 2;
  await expect.poll(async () => {
    const left = await at(seam - half - 6);
    const right = await at(seam + half + 6);
    const mix = (k) => left.map((v, i) => Math.round(v * (1 - k) + right[i] * k));
    const samples = [
      [await at(seam - 1), mix(0.5)],
      [await at(seam - half / 2), mix(0.25)],
      [await at(seam + half / 2), mix(0.75)],
      // The band's ends: where a mask on a fractional rect once left a bright line.
      [await at(seam - half), left],
      [await at(seam + half), right],
    ];
    return samples.map(([got, want]) => (near(got, want, 14) ? "ok" : `${got} vs ${want}`)).join("; ");
  }).toBe("ok; ok; ok; ok; ok");
  // Nothing fades at the page's edge: no cell meets it.
  expect(brightness(await meanColor(4, y - 10, 2, 20))).toBeGreaterThan(edgeBefore * 0.8);

  await input.fill("0");
  await expect.poll(async () => near(await at(seam - 1), seamBefore, 6)).toBe(true);
  await expect(ctx.window.getByTestId("collage-canvas-reset")).toHaveCount(0);
  // Back to the pair, Left / Right, for the tests below.
  for (let i = 0; i < 2; i++) {
    const lastRow = imageRows().last();
    await lastRow.hover();
    await lastRow.getByTitle("Remove", { exact: true }).click();
  }
  await expect(imageRows()).toHaveCount(2);
  await ctx.window.getByTitle("Left / Right", { exact: true }).click();
});

// A photo zoomed out or panned no longer fills its cell, and the export shows
// background there. The box marks those areas and counts the cells.
test("Highlight uncovered areas marks the cell its photo no longer fills", async () => {
  const box = ctx.window.getByTestId("collage-show-gaps");
  const count = ctx.window.getByTestId("collage-gap-count");
  await expect(box).not.toBeChecked();
  await expect(count).toHaveCount(0);
  await box.check();
  await expect(count).toHaveText("Every cell is covered");

  // Left / Right: select the left cell and zoom it out to 0.8.
  const size = await canvas().boundingBox();
  await canvas().click({ position: { x: size.width * 0.25, y: size.height * 0.5 } });
  const zoom = ctx.window.locator('input[type="range"][min="0.5"][max="5"]');
  await expect(zoom).toBeVisible();
  const band = [size.width * 0.1, 2, size.width * 0.3, 6]; // the top of the left cell
  const before = await meanColor(...band);
  await zoom.fill("0.8");
  await expect(count).toHaveText("1 cell not fully covered");
  // A landscape photo zoomed out leaves bands at the top and bottom: the top
  // band is now a warning red, which the photo was not.
  await expect.poll(async () => {
    const [r, g, b] = await meanColor(...band);
    return r > 120 && r - Math.max(g, b) > 40;
  }).toBe(true);
  expect(await meanColor(...band)).not.toEqual(before);

  // Off: the canvas shows the photo as it is, the count goes.
  await box.uncheck();
  await expect(count).toHaveCount(0);
  await expect.poll(async () => {
    const [r, g, b] = await meanColor(...band);
    return r - Math.max(g, b) > 40;
  }).toBe(false);

  // Back to a full cell for the exports below: on again, it says so.
  await ctx.window.getByRole("button", { name: "Reset", exact: true }).click();
  await box.check();
  await expect(count).toHaveText("Every cell is covered");
  await box.uncheck();
  await ctx.window.getByTitle("Deselect (Esc)").click();
});

test("Export writes the JPEG at the chosen path and registers it as a version", async () => {
  test.setTimeout(90_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-collage-single-"));
  const out = path.join(dir, "pair_collage.jpg");
  try {
    // register() keeps a reference to the same dialog module object, so this
    // stub reaches workspace:pick-save-path (same trick as 25's folder picker).
    await ctx.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, out);
    // The export waits for the HD previews it draws from itself
    // (CollageOverlay.waitForHdPreviews, CollageCanvas.exportToBlob).
    await expect(ctx.window.getByRole("button", { name: "Export", exact: true })).toBeEnabled();
    await ctx.window.getByRole("button", { name: "Export", exact: true }).click();
    // The toast fires after saveImage + quickRegister — only then is the file
    // complete (reading earlier caught a half-written JPEG).
    await expect(ctx.window.getByText("Collage exported")).toBeVisible({ timeout: 30_000 });
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(4096); // the default export width
    await expect.poll(async () => (await callTool("search_assets", { query: "pair_collage", limit: 5 })).count, { timeout: 15_000 }).toBe(1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The PNG choice in the save dialog used to write a lossless copy of a 0.92
// JPEG. The render is lossless now: the padding band around the photos is
// exactly the background colour, with none of the ringing a JPEG puts next
// to an edge, and an opaque render carries no alpha channel.
test("Export as PNG is a lossless render", async () => {
  test.setTimeout(90_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-collage-png-"));
  const out = path.join(dir, "pair_collage.png");
  const padding = ctx.window.getByText("Padding", { exact: true }).locator("xpath=../..").locator('input[type="range"]');
  const PAD = 40;
  try {
    await padding.fill(String(PAD));
    await ctx.window.getByTitle("#3b1a1a", { exact: true }).click();
    await ctx.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, out);
    await expect(ctx.window.getByRole("button", { name: "Export", exact: true })).toBeEnabled();
    await ctx.window.getByRole("button", { name: "Export", exact: true }).click();
    await expect(exportedToast(out)).toBeVisible({ timeout: 30_000 });

    const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    expect((await sharp(out).metadata()).format).toBe("png");
    expect([info.width, info.height, info.channels]).toEqual([4096, 4096, 3]);
    const off = [];
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (x >= PAD && x < info.width - PAD && y >= PAD && y < info.height - PAD) continue;
        const i = (y * info.width + x) * 3;
        if (data[i] !== 0x3b || data[i + 1] !== 0x1a || data[i + 2] !== 0x1a) off.push([x, y, data[i], data[i + 1], data[i + 2]]);
      }
    }
    expect(off.slice(0, 5), `${off.length} padding pixels are not #3b1a1a`).toEqual([]);
  } finally {
    await padding.fill("0");
    await ctx.window.getByTitle("#000000", { exact: true }).click();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The layouts' names (their tooltips), the Full ratio and the save dialog
// were English whatever the app's language.
test("in Chinese the layouts, the Full ratio and the save dialog are Chinese", async () => {
  test.setTimeout(60_000);
  await ctx.window.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
  try {
    await expect(ctx.window.getByTitle("左右", { exact: true })).toBeVisible({ timeout: 5_000 });
    await expect(ctx.window.getByTitle("上下", { exact: true })).toBeVisible();
    await expect(ctx.window.getByRole("button", { name: "全屏", exact: true })).toBeVisible();
    // The native dialog is stubbed to cancel, keeping what it was asked to show.
    await ctx.app.evaluate(({ dialog }) => {
      globalThis.__collageSaveDialog = null;
      dialog.showSaveDialog = async (...args) => {
        globalThis.__collageSaveDialog = args.at(-1);
        return { canceled: true };
      };
    });
    const exportButton = ctx.window.getByRole("button", { name: "导出", exact: true });
    await exportButton.click();
    await expect.poll(() => ctx.app.evaluate(() => {
      const shown = globalThis.__collageSaveDialog;
      return shown && [shown.title, shown.buttonLabel];
    }), { timeout: 30_000 }).toEqual(["保存拼图", "保存图片"]);
    await expect(exportButton).toBeEnabled();
  } finally {
    await ctx.window.evaluate(() => window.__afterframeTest.setLocale("en"));
  }
  await expect(ctx.window.getByTitle("Left / Right", { exact: true })).toBeVisible({ timeout: 5_000 });
});

// Esc used to close the whole collage whatever was open in it, so "Deselect
// (Esc)" never deselected. Now it takes one step back at a time.
test("Esc closes the menu, then the colour picker, leaves a field, deselects, and only then the collage", async () => {
  const single = ctx.window.getByRole("button", { name: "Single", exact: true });
  await expect(ctx.window.getByTitle("Left / Right", { exact: true })).toBeVisible();
  await ctx.window.getByTitle("Left / Right", { exact: true }).click();

  const menu = await openCellMenu(0.25, 0.5);
  await ctx.window.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(single).toBeVisible();

  // The background picker, with no opacity: the background is drawn opaque.
  await ctx.window.getByTitle("Custom color", { exact: true }).click();
  const picker = ctx.window.getByTestId("color-picker-popover");
  await expect(picker).toBeVisible();
  await expect(picker.getByTestId("color-picker-opacity")).toHaveCount(0);
  await expect(picker.getByTestId("color-picker-opacity-slider")).toHaveCount(0);
  await expect(picker.getByText("%", { exact: true })).toHaveCount(0);
  await ctx.window.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(single).toBeVisible();

  // In a field Esc leaves the field; the collage stays.
  const gap = ctx.window.getByTestId("collage-gap-input");
  await gap.click();
  await expect(gap).toBeFocused();
  await ctx.window.keyboard.press("Escape");
  await expect(gap).not.toBeFocused();
  await expect(single).toBeVisible();

  // A selected cell: Esc deselects, as its button says.
  const size = await canvas().boundingBox();
  await canvas().click({ position: { x: size.width * 0.25, y: size.height * 0.5 } });
  const deselect = ctx.window.getByTitle("Deselect (Esc)");
  await expect(deselect).toBeVisible();
  await ctx.window.keyboard.press("Escape");
  await expect(deselect).toHaveCount(0);
  await expect(single).toBeVisible();
});

test("Escape closes the overlay once nothing in it is open or selected", async () => {
  await ctx.window.keyboard.press("Escape");
  await expect(ctx.window.getByRole("button", { name: "Single", exact: true })).toHaveCount(0);
});

// Opened from inside a folder, the overlay offers to put the export there; the
// choice is remembered. Without it, a collage made for a folder had to be
// found in All Assets and dragged back by hand.
test("a collage made inside a folder joins that folder while the box is ticked", async () => {
  test.setTimeout(90_000);
  await ctx.window.getByTitle("New collection").click();
  const nameInput = ctx.window.getByRole("navigation").locator("input");
  await nameInput.fill("Collage home");
  await nameInput.press("Enter");
  await expect(ctx.window.getByRole("button", { name: /^Collage home/ })).toBeVisible();
  const folderId = await ctx.window.evaluate(async () => {
    const bridge = window.mediaWorkspace;
    const rows = (await bridge.browseImages({ status: "all", limit: 50 })).filter((r) => r.asset_type !== "video");
    const folder = (await bridge.listCollections()).find((c) => c.name === "Collage home");
    await bridge.collectionAddItems(folder.collection_id, rows.slice(0, 2).map((r) => r.asset_id));
    return folder.collection_id;
  });
  // By file name: the sidecar stores the resolved path (/private/var/… for a
  // macOS temp dir), which is not the string the dialog stub handed out.
  const folderFiles = () => ctx.window.evaluate((id) => window.mediaWorkspace.browseCollection(id, { limit: 50 })
    .then((rows) => rows.map((r) => r.image_path.split(/[\\/]/).pop())), folderId);
  await ctx.window.getByRole("button", { name: /^Collage home/ }).click();
  await expect(cards()).toHaveCount(2);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-collage-folder-"));
  const exportTo = async (name) => {
    const out = path.join(dir, name);
    await ctx.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, out);
    await expect(ctx.window.getByRole("button", { name: "Export", exact: true })).toBeEnabled();
    await ctx.window.getByRole("button", { name: "Export", exact: true }).click();
    await expect(exportedToast(out)).toBeVisible({ timeout: 30_000 });
    return out;
  };
  try {
    await openSingleCollage();
    const box = ctx.window.getByTestId("collage-add-to-folder");
    await expect(box).toBeChecked();
    await exportTo("home_collage.jpg");
    await expect.poll(folderFiles, { timeout: 15_000 }).toContain("home_collage.jpg");
    // The folder behind the overlay shows it too.
    await ctx.window.keyboard.press("Escape");
    await expect(cards()).toHaveCount(3);

    // Unticked: the export is registered but stays out of the folder, and the
    // choice is remembered the next time the overlay opens.
    await openSingleCollage();
    await box.uncheck();
    await exportTo("loose_collage.jpg");
    await expect.poll(async () => (await callTool("search_assets", { query: "loose_collage", limit: 5 })).count, { timeout: 15_000 }).toBe(1);
    expect(await folderFiles()).not.toContain("loose_collage.jpg");
    await ctx.window.keyboard.press("Escape");
    await expect(cards()).toHaveCount(3);
    await openSingleCollage();
    await expect(box).not.toBeChecked();
    await box.check();
    await ctx.window.keyboard.press("Escape");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Deterministic noise in 2 × 2 blocks: detail the HD preview, a third of the
// photo's size, can't keep. Rendered to pixels first: in one sharp pipeline a
// rotate runs before the resize, whatever the order of the calls.
async function noisePhoto(seed, width, height) {
  const w = width / 2;
  const h = height / 2;
  const buf = Buffer.alloc(w * h * 3);
  let s = seed >>> 0;
  for (let i = 0; i < buf.length; i++) {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    buf[i] = 40 + (s % 176);
  }
  const pixels = await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).resize(width, height, { kernel: "nearest" }).raw().toBuffer();
  return sharp(pixels, { raw: { width, height, channels: 3 } });
}

// How close two same-size RGB buffers are, in dB.
function psnr(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return 10 * Math.log10((255 * 255) / (sum / a.length));
}

// Mean step between horizontal neighbours: how much fine detail there is.
function detail(buf, width) {
  let sum = 0;
  let n = 0;
  for (let i = 3; i < buf.length; i++) {
    if ((i / 3) % width < 1) continue;
    sum += Math.abs(buf[i] - buf[i - 3]);
    n++;
  }
  return sum / n;
}

// The export drew every cell from its HD preview, 2000 px on the long edge:
// a 4096 Left / Right stretched it three times over. A cell the preview
// leaves short is drawn from the original now, framed as on screen and
// upright; a photo whose original has gone still exports, from its preview.
test("a 4096 export draws each cell its preview leaves short from the original, and from the preview once the original is gone", async () => {
  test.setTimeout(240_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-collage-originals-"));
  // A photo stored on its side (EXIF orientation 6, as a phone writes it) and
  // an upright one, both 6400 × 4096 as shown: in a 2048 × 4096 cell each is
  // drawn at exactly its own size, at x = -2176, so the cell is the original's
  // pixels one to one, where its 2000 × 1280 HD preview is stretched 3.2 times.
  const turned = path.join(dir, "turned-original.jpg");
  const upright = path.join(dir, "upright-original.jpg");
  const gone = `${turned}.away`;
  const logs = [];
  const onConsole = (msg) => { if (msg.text().startsWith("[Collage]")) logs.push(msg.text()); };
  ctx.window.on("console", onConsole);
  try {
    await (await noisePhoto(7, 6400, 4096)).rotate(270).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toFile(turned);
    await (await noisePhoto(11, 6400, 4096)).jpeg({ quality: 95 }).toFile(upright);
    expect(await sharp(turned).metadata()).toMatchObject({ width: 4096, height: 6400, orientation: 6 });
    const assetId = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), file);
    const ids = [];
    for (const file of [turned, upright]) {
      await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
      await expect.poll(() => assetId(file), { timeout: 15_000 }).toBeTruthy();
      ids.push(await assetId(file));
    }
    await ctx.window.getByTitle("New collection").click();
    const nameInput = ctx.window.getByRole("navigation").locator("input");
    await nameInput.fill("Big originals");
    await nameInput.press("Enter");
    await expect(ctx.window.getByRole("button", { name: /^Big originals/ })).toBeVisible();
    await ctx.window.evaluate(async (assetIds) => {
      const bridge = window.mediaWorkspace;
      const folder = (await bridge.listCollections()).find((c) => c.name === "Big originals");
      await bridge.collectionAddItems(folder.collection_id, assetIds);
    }, ids);
    await ctx.window.getByRole("button", { name: /^Big originals/ }).click();
    await expect(cards()).toHaveCount(2);
    await openSingleCollage();
    await ctx.window.getByTitle("Left / Right", { exact: true }).click();
    await expect(ctx.window.getByTestId("collage-canvas-reset")).toHaveCount(0);
    const order = await imageRows().allInnerTexts();
    const files = order.map((text) => [turned, upright].find((f) => text.includes(path.basename(f))));
    expect(files.every(Boolean)).toBe(true);

    const exportPng = async (name) => {
      const out = path.join(dir, name);
      await ctx.app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, out);
      await expect(ctx.window.getByRole("button", { name: "Export", exact: true })).toBeEnabled();
      await ctx.window.getByRole("button", { name: "Export", exact: true }).click();
      await expect(exportedToast(out)).toBeVisible({ timeout: 60_000 });
      const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
      expect([info.width, info.height, info.channels]).toEqual([4096, 4096, 3]);
      return data;
    };
    // A cell of the export, and the same cell cut from the original (sharp,
    // upright) and from its HD preview stretched to the original's size.
    // Compared away from the cell's edges.
    const inner = { left: 128, top: 256, width: 2048 - 256, height: 4096 - 512 };
    const cellOf = (png, i) => sharp(png, { raw: { width: 4096, height: 4096, channels: 3 } })
      .extract({ left: i * 2048 + inner.left, top: inner.top, width: inner.width, height: inner.height }).raw().toBuffer();
    const drawnFrom = (source) => sharp(source).rotate().resize(6400, 4096).extract({ left: 2176, top: 0, width: 2048, height: 4096 })
      .raw().toBuffer().then((buf) => sharp(buf, { raw: { width: 2048, height: 4096, channels: 3 } }).extract(inner).raw().toBuffer());
    const hdOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d.image_preview_hd_path || d.preview_hd_path), file);
    const report = [];
    const refs = [];
    const judge = async (png, i, label) => {
      const cell = await cellOf(png, i);
      const scores = {
        vsOriginal: psnr(cell, refs[i].original), vsHd: psnr(cell, refs[i].hd),
        detail: detail(cell, inner.width) / detail(refs[i].original, inner.width),
      };
      report.push(`${label} cell ${i} (${path.basename(files[i])}): ${scores.vsOriginal.toFixed(1)} dB vs original, ${scores.vsHd.toFixed(1)} dB vs HD, detail ${scores.detail.toFixed(2)}`);
      return scores;
    };

    const first = await exportPng("from-originals.png");
    expect(logs, logs.join("\n")).toContainEqual(expect.stringContaining("cells 0, 1 drawn from originals"));
    // The HD previews exist now: the export waited for them.
    for (const file of files) refs.push({ original: await drawnFrom(file), hd: await drawnFrom(await hdOf(file)) });
    for (const i of [0, 1]) {
      const s = await judge(first, i, "originals");
      // The original's own pixels, upright, where the photo lands on screen.
      expect(s.vsOriginal, report.join("\n")).toBeGreaterThan(40);
      expect(s.vsOriginal, report.join("\n")).toBeGreaterThan(s.vsHd + 10);
      expect(s.detail, report.join("\n")).toBeGreaterThan(0.95);
    }

    // The sideways photo's original is gone (an external drive unplugged):
    // that cell exports from its preview, the other still from its original.
    fs.renameSync(turned, gone);
    const missing = files.indexOf(turned);
    const mark = logs.length;
    const second = await exportPng("original-gone.png");
    expect(logs.slice(mark), logs.join("\n")).toContainEqual(expect.stringContaining(`cells ${1 - missing} drawn from originals`));
    const fromPreview = await judge(second, missing, "gone");
    expect(fromPreview.vsHd, report.join("\n")).toBeGreaterThan(fromPreview.vsOriginal + 10);
    expect(fromPreview.detail, report.join("\n")).toBeLessThan(0.5);
    const kept = await judge(second, 1 - missing, "gone");
    expect(kept.vsOriginal, report.join("\n")).toBeGreaterThan(40);
  } finally {
    ctx.window.off("console", onConsole);
    if (fs.existsSync(gone)) fs.renameSync(gone, turned);
    await ctx.window.keyboard.press("Escape");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
