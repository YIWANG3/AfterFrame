// What the split tool starts with is the crop, left by Done or straight for Split:
// its default region is the largest one of the photo that is in the crop box, with
// as many panels as go into that, and so it stays through another panel ratio or
// count. It is only where the region starts: it can be dragged out of the crop, and
// a dragged one no longer goes with the crop. (The split itself is in 33-split.)

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, openEditorOn } = require("./helpers/app");

const W = 2400;
const H = 800;
// Four flat columns of 600 px, left to right.
const COLUMNS = [10, 90, 170, 250];

let ctx;
let tmp;
const photos = {};
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const split = () => ctx.window.evaluate(() => window.__afterframeTest.getSplitState());
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");

async function rendered() {
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  return state();
}

// A photo of the catalog, so the editor may read it and its panels can join it.
async function writePhoto(name, at) {
  const pixels = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) pixels.set(at(x, y), (y * W + x) * 3);
  }
  photos[name] = path.join(tmp, `${name}.jpg`);
  await sharp(pixels, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 95 }).toFile(photos[name]);
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photos[name]);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), photos[name]),
    { timeout: 20_000 },
  ).toBeTruthy();
}

// An export's toast stays 20 s over the panel's buttons. One may expire as it is
// clicked: the loop counts again.
async function clearToasts() {
  const toasts = ctx.window.getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  }
}

// The editor just opened on the photo, in the crop tool.
async function open(photo) {
  if (await ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen())) await closeEditor(ctx.window);
  // The panel ratio is remembered: without the one another test picked.
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  await openEditorOn(ctx.window, photo);
  await expect.poll(async () => (await state()).tool).toBe("crop");
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

async function pickTool(tool) {
  await ctx.window.getByTestId(`tool-${tool}`).click();
  await expect.poll(async () => (await state()).tool).toBe(tool);
  return rendered();
}

// In the crop tool: the panel's button, on to the tool from before (Text, with
// none used on this photo).
async function clickDone(tool = "text") {
  await ctx.window.getByTestId("crop-done").click();
  await expect.poll(async () => (await state()).tool).toBe(tool);
  return rendered();
}

// In the split tool: its region on the photo, and how many panels.
async function splitShown() {
  await rendered();
  const { rect, count } = await split();
  await expect(ctx.window.getByTestId("split-count")).toHaveText(String(count));
  return { ...rect, right: rect.x + rect.width, count };
}

async function drag(from, to) {
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps: 12 });
  await ctx.window.mouse.up();
}

// In the crop tool: drags the box's right edge in until it holds `width` of the
// photo, from the photo's left edge. The box stays centred.
async function cropTo(width) {
  const { cropRectRendered: box, imageRect: photo } = await rendered();
  const at = await viewport().boundingBox();
  const y = at.y + box.y + box.height / 2;
  const middle = at.x + box.x + box.width / 2;
  await drag({ x: middle + box.width / 2 - 12, y }, { x: middle + (photo.width / 2) * width, y });
  await expect.poll(async () => {
    const s = await state();
    return Math.abs(s.cropRectRendered.width / s.imageRect.width - width);
  }, { timeout: 5_000 }).toBeLessThan(0.01);
  return rendered();
}

// The panels written to a folder of their own, in order, as pixels.
async function exportPanels(folder) {
  const dir = path.join(tmp, folder);
  fs.mkdirSync(dir);
  const results = await ctx.window.evaluate((d) => window.__afterframeTest.exportSplit(d, false), dir);
  expect(results).toHaveLength((await split()).count);
  await clearToasts();
  return Promise.all(results.map((panel) => readPixels(panel.path)));
}

async function readPixels(file) {
  const { data, info } = await sharp(file).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

const greyAt = ({ data, width, height, channels }, fx, fy) =>
  data[(Math.floor(fy * height) * width + Math.floor(fx * width)) * channels];

// Two panels, all of the left half of the columns photo: none of its 170 or 250.
function expectLeftHalf(panels, ratio) {
  expect(panels).toHaveLength(2);
  for (const panel of panels) {
    expect(panel.width / panel.height).toBeCloseTo(ratio, 1);
    expect(panel.data.reduce((max, value) => Math.max(max, value), 0)).toBeLessThan(130);
  }
  const [first, second] = panels;
  expect(Math.abs(greyAt(first, 0.5, 0.5) - COLUMNS[0])).toBeLessThan(8);
  expect(Math.abs(greyAt(second, 0.5, 0.5) - COLUMNS[1])).toBeLessThan(8);
  return first.width + second.width;
}

test.beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-split-crop-")));
  ctx = await launchApp({ testName: "split-starts-at-crop" });
  await writePhoto("columns", (x) => Array(3).fill(COLUMNS[Math.floor(x / 600)]));
  // Every place of it another colour.
  await writePhoto("slope", (x, y) => [Math.round((x / W) * 255), Math.round((y / H) * 255), 60 + Math.round((x / W) * 120)]);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("a photo that is not cropped is split whole", async () => {
  await open(photos.columns);
  await pickTool("split");
  const s = await splitShown();
  expect([s.x, s.y, s.right, s.height, s.count]).toEqual([0, 0, 1, 1, 4].map((v) => expect.closeTo(v, 2)));
});

test("cropped to its left half: the panels are of that, and so are square ones", async () => {
  await open(photos.columns);
  await cropTo(0.48);
  await clickDone();
  await pickTool("split");
  // About 1152 × 800 px: two 3:4 panels, as wide as that.
  let s = await splitShown();
  expect(s.count).toBe(2);
  expect(s.x).toBeCloseTo(0, 2);
  expect(Math.abs(s.width - 0.48)).toBeLessThan(0.012);
  expect(s.y + s.height / 2).toBeCloseTo(0.5, 2);

  // By the button, into <stem>_split.
  await ctx.window.getByTestId("split-export").click();
  const files = [1, 2].map((i) => path.join(tmp, "columns_split", `columns_split_0${i}.jpg`));
  await expect.poll(() => files.every((file) => fs.existsSync(file)), { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => (await split()).exporting, { timeout: 30_000 }).toBe(false);
  await clearToasts();
  const width = expectLeftHalf(await Promise.all(files.map(readPixels)), 3 / 4);
  expect(Math.abs(width - 0.48 * W)).toBeLessThan(30);

  await ctx.window.getByRole("button", { name: "1:1", exact: true }).click();
  await expect.poll(async () => (await split()).aspectKey).toBe("1:1");
  s = await splitShown();
  expect(s.x).toBeCloseTo(0, 2);
  expect(s.right).toBeLessThan(0.5);
  const square = expectLeftHalf(await exportPanels("square"), 1);
  expect(Math.abs(square - 0.48 * W)).toBeLessThan(30);

  // Four panels would be 2400 px wide at the photo's height: they go into the crop.
  for (const _ of [3, 4]) await ctx.window.getByRole("button", { name: "More panels" }).click();
  await expect(ctx.window.getByTestId("split-count")).toHaveText("4");
  s = await splitShown();
  expect(s.x).toBeCloseTo(0, 2);
  expect(s.right).toBeLessThan(0.5);
});

test("the region goes with the crop through an undo and a redo of it", async () => {
  await open(photos.columns);
  await cropTo(0.48);
  await pickTool("split");
  const cropped = await splitShown();
  expect(cropped.right).toBeLessThan(0.5);

  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(0);
  const whole = await splitShown();
  expect([whole.x, whole.right, whole.count]).toEqual([0, 1, 4].map((v) => expect.closeTo(v, 2)));
  await expect(ctx.window.getByTestId("split-export")).toBeEnabled();

  await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(1);
  const again = await splitShown();
  for (const side of Object.keys(cropped)) expect(again[side]).toBeCloseTo(cropped[side], 4);
});

test("dragged out of the crop, the region stays there when the crop changes; Reset puts it back", async () => {
  await open(photos.columns);
  await cropTo(0.48);
  await clickDone();
  await pickTool("split");
  const start = await splitShown();
  const { rectPx, splitImageRect } = await split();
  const at = await viewport().boundingBox();
  const middle = { x: at.x + rectPx.x + rectPx.width / 2, y: at.y + rectPx.y + rectPx.height / 2 };
  await drag(middle, { x: middle.x + splitImageRect.width * 0.4, y: middle.y });
  await expect.poll(async () => (await split()).rect.x).toBeGreaterThan(start.x + 0.35);
  const dragged = await splitShown();
  expect(dragged.right).toBeGreaterThan(0.8);
  expect(dragged.width).toBeCloseTo(start.width, 3);
  const [first] = await exportPanels("dragged");
  // 0.64 of the photo's width.
  expect(Math.abs(greyAt(first, 0.95, 0.5) - COLUMNS[2])).toBeLessThan(8);

  await pickTool("crop");
  await cropTo(0.3);
  await clickDone("split");
  const kept = await splitShown();
  for (const side of Object.keys(dragged)) expect(kept[side]).toBeCloseTo(dragged[side], 4);

  await ctx.window.getByRole("button", { name: "Reset to full height" }).click();
  await expect.poll(async () => (await split()).rect.x).toBeLessThan(0.01);
  const reset = await splitShown();
  expect(reset.right).toBeLessThan(0.32);
});

test("a drag of the region is over once the editor closes: on the next photo the mouse moves nothing", async () => {
  await open(photos.columns);
  await cropTo(0.48);
  await pickTool("split");
  const start = await splitShown();
  const { rectPx } = await split();
  const at = await viewport().boundingBox();
  const middle = { x: at.x + rectPx.x + rectPx.width / 2, y: at.y + rectPx.y + rectPx.height / 2 };
  await ctx.window.mouse.move(middle.x, middle.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(middle.x + 60, middle.y, { steps: 6 });
  await expect.poll(async () => (await split()).rect.x).toBeGreaterThan(start.x + 0.02);
  await ctx.window.keyboard.press("Escape");
  await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen())).toBe(false);
  await ctx.window.mouse.up();

  await open(photos.slope);
  await pickTool("split");
  const shown = async () => {
    const region = await splitShown();
    const { cropRect, imageOffsetX, historyLength, historyIndex } = await state();
    return { region, cropRect, imageOffsetX, historyLength, historyIndex };
  };
  const opened = await shown();
  expect(opened.region.width).toBeCloseTo(1, 2);
  await ctx.window.mouse.move(middle.x, middle.y);
  await ctx.window.mouse.move(middle.x + 40, middle.y, { steps: 6 });
  expect(await shown()).toEqual(opened);
});

test("of a straightened crop, the panels are its middle, turned as it is", async () => {
  await open(photos.slope);
  await cropTo(0.6);
  // The ruler: 600 px over ±45°, so +80 px is 12°.
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  await drag(zero, { x: zero.x + 80, y: zero.y });
  await expect.poll(async () => (await state()).freeAngle).toBeCloseTo(12, 0);
  await clickDone();
  const saved = path.join(tmp, "straight.jpg");
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), saved);
  await expect.poll(() => fs.existsSync(saved), { timeout: 20_000 }).toBe(true);
  const crop = await readPixels(saved);

  await pickTool("split");
  await splitShown();
  const panels = await exportPanels("straight");
  const width = panels.reduce((sum, panel) => sum + panel.width, 0);
  const { height } = panels[0];
  expect(width).toBeLessThanOrEqual(crop.width + 1);
  expect(height).toBeLessThanOrEqual(crop.height + 1);
  expect(Math.max(width / crop.width, height / crop.height)).toBeGreaterThan(0.99);

  // Against the same place of the saved crop, 10 × 10 points of each panel.
  let left = (crop.width - width) / 2;
  const top = (crop.height - height) / 2;
  for (const [index, panel] of panels.entries()) {
    let sum = 0;
    for (let j = 0; j < 10; j++) {
      for (let i = 0; i < 10; i++) {
        const x = Math.floor(((i + 0.5) / 10) * panel.width);
        const y = Math.floor(((j + 0.5) / 10) * panel.height);
        const p = (y * panel.width + x) * panel.channels;
        const c = (Math.round(top + y) * crop.width + Math.round(left + x)) * crop.channels;
        for (let k = 0; k < 3; k++) sum += Math.abs(panel.data[p + k] - crop.data[c + k]);
      }
    }
    expect(sum / 300, `panel ${index + 1}`).toBeLessThan(3);
    left += panel.width;
  }
});
