// What Split cuts is the artboard (R3), which is the crop, left by Done or
// straight for Split: its default region is the largest one of the artboard, with as
// many panels as go into that, and so it stays through another panel ratio or count.
// A dragged region stays on the artboard (it cannot be dragged off it) and stays where
// it was dragged until the artboard's shape changes by more than 0.5%: then it is the
// default one again, in the same step. (The split itself is in 33-split, the slices
// against the file in 164-split-artboard.)

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, openEditorOn, pickTool, waitForEditor } = require("./helpers/app");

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

// The editor just opened on the photo, in Crop.
async function open(photo) {
  if (await ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen())) await closeEditor(ctx.window);
  // The panel ratio is remembered: without the one another test picked.
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  await openEditorOn(ctx.window, photo);
  await expect.poll(async () => (await state()).panel).toBe("crop");
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

// In Crop: the panel's button, on to Properties, which has no panel with nothing selected.
async function clickDone() {
  await ctx.window.getByTestId("crop-done").click();
  await expect.poll(async () => (await state()).panel).toBeNull();
  return rendered();
}

// In Split: its region on the artboard, and how many panels.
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

// In Crop: drags the box's right edge in until it holds `width` of the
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
  await pickTool(ctx.window, "split");
  const s = await splitShown();
  expect([s.x, s.y, s.right, s.height, s.count]).toEqual([0, 0, 1, 1, 4].map((v) => expect.closeTo(v, 2)));
  expect((await split()).board).toEqual({ w: W, h: H });
});

test("cropped to its left half: the panels are of that, and so are square ones", async () => {
  await open(photos.columns);
  await cropTo(0.48);
  await clickDone();
  await pickTool(ctx.window, "split");
  // An artboard of about 1152 × 800 px: two 3:4 panels, as wide as all of it.
  let s = await splitShown();
  expect(s.count).toBe(2);
  expect(s.x).toBeCloseTo(0, 2);
  expect(s.right).toBeCloseTo(1, 2);
  expect(s.y + s.height / 2).toBeCloseTo(0.5, 2);
  const { board, windows } = await split();
  expect(board.h).toBe(H);
  expect(Math.abs(board.w - 0.48 * W)).toBeLessThan(30);
  expect(windows).toHaveLength(2);
  expect(windows.reduce((sum, at) => sum + at.width, 0)).toBe(board.w);

  // By the button, into <stem>_split.
  await ctx.window.getByTestId("split-export").click();
  const files = [1, 2].map((i) => path.join(tmp, "columns_split", `columns_split_0${i}.jpg`));
  await expect.poll(() => files.every((file) => fs.existsSync(file)), { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => (await split()).exporting, { timeout: 30_000 }).toBe(false);
  await clearToasts();
  const width = expectLeftHalf(await Promise.all(files.map(readPixels)), 3 / 4);
  expect(width).toBe(board.w);

  await ctx.window.getByRole("button", { name: "1:1", exact: true }).click();
  await expect.poll(async () => (await split()).aspectKey).toBe("1:1");
  s = await splitShown();
  expect(s.x).toBeCloseTo(0, 2);
  expect(s.right).toBeCloseTo(1, 2);
  const square = expectLeftHalf(await exportPanels("square"), 1);
  expect(square).toBe(board.w);

  // Four panels would be 2400 px wide at the photo's height: they go into the artboard.
  for (const _ of [3, 4]) await ctx.window.getByRole("button", { name: "More panels" }).click();
  await expect(ctx.window.getByTestId("split-count")).toHaveText("4");
  s = await splitShown();
  expect(s.x).toBeCloseTo(0, 2);
  expect(s.right).toBeCloseTo(1, 2);
  expect(s.height).toBeLessThan(0.4);
});

test("the region goes with the crop through an undo and a redo of it", async () => {
  await open(photos.columns);
  await cropTo(0.48);
  await pickTool(ctx.window, "split");
  const cropped = await splitShown();
  const { board } = await split();
  expect(Math.abs(board.w - 0.48 * W)).toBeLessThan(30);
  expect([cropped.x, cropped.right, cropped.count]).toEqual([0, 1, 2].map((v) => expect.closeTo(v, 2)));

  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(0);
  await expect.poll(async () => (await split()).board).toEqual({ w: W, h: H });
  const whole = await splitShown();
  expect([whole.x, whole.right, whole.count]).toEqual([0, 1, 4].map((v) => expect.closeTo(v, 2)));
  await expect(ctx.window.getByTestId("split-export")).toBeEnabled();

  await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(1);
  await expect.poll(async () => (await split()).board).toEqual(board);
  const again = await splitShown();
  for (const side of Object.keys(cropped)) expect(again[side]).toBeCloseTo(cropped[side], 4);
});

// The default region of two 3:4 panels is all of this artboard's width: of 9:16 it is
// narrower, and can be moved.
test("dragged, the region stays on the artboard; a crop of another shape gives the default one back, and one undo both", async () => {
  await open(photos.columns);
  await cropTo(0.48);
  await clickDone();
  await pickTool(ctx.window, "split");
  await ctx.window.getByRole("button", { name: "9:16", exact: true }).click();
  await expect.poll(async () => (await split()).aspectKey).toBe("9:16");
  const start = await splitShown();
  expect(start.width).toBeLessThan(0.85);
  const { rectPx, boardRect } = await split();
  const at = await viewport().boundingBox();
  const middle = { x: at.x + rectPx.x + rectPx.width / 2, y: at.y + rectPx.y + rectPx.height / 2 };
  // Far past the artboard's right edge: the region stops at it.
  await drag(middle, { x: middle.x + boardRect.width, y: middle.y });
  await expect.poll(async () => (await split()).rect.x).toBeGreaterThan(start.x + 0.05);
  const dragged = await splitShown();
  expect(dragged.right).toBeCloseTo(1, 4);
  expect(dragged.width).toBeCloseTo(start.width, 3);
  expect((await split()).auto).toBe(false);
  // Of the artboard only: none of the photo's 170 or 250, which the crop left out.
  const panels = await exportPanels("dragged");
  for (const panel of panels) expect(panel.data.reduce((max, value) => Math.max(max, value), 0)).toBeLessThan(130);
  expect(Math.abs(greyAt(panels[panels.length - 1], 0.95, 0.5) - COLUMNS[1])).toBeLessThan(8);

  // Another shape of crop: the default region again, in the crop's step.
  await pickTool(ctx.window, "crop");
  const steps = (await state()).historyLength;
  await cropTo(0.3);
  await clickDone();
  expect((await state()).historyLength).toBe(steps + 1);
  await pickTool(ctx.window, "split");
  await expect.poll(async () => (await split()).auto).toBe(true);
  const fresh = await splitShown();
  expect([fresh.x + fresh.width / 2, fresh.y + fresh.height / 2]).toEqual([0.5, 0.5].map((v) => expect.closeTo(v, 3)));

  // One undo: the crop and the dragged region.
  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await split()).auto).toBe(false);
  expect(Math.abs((await split()).board.w - 0.48 * W)).toBeLessThan(30);
  const back = await splitShown();
  for (const side of Object.keys(dragged)) expect(back[side]).toBeCloseTo(dragged[side], 4);

  // The footer's reset (D10), by its name: the default region, a step of its own.
  const before = (await state()).historyIndex;
  await expect(ctx.window.getByTestId("split-reset")).toHaveAttribute("title", "Reset region");
  await ctx.window.getByRole("button", { name: "Reset region", exact: true }).click();
  await expect.poll(async () => (await split()).auto).toBe(true);
  expect((await state()).historyIndex).toBe(before + 1);
  const reset = await splitShown();
  expect(reset.x + reset.width / 2).toBeCloseTo(0.5, 3);
});

test("Escape in the middle of a drag leaves Split alone, one gone into and one the editor opened in; closed in the middle of it, on the next photo the mouse moves nothing", async () => {
  // The region taken by its middle and moved a little to the right.
  const holdRegion = async () => {
    const start = await splitShown();
    const { rectPx } = await split();
    const at = await viewport().boundingBox();
    const middle = { x: at.x + rectPx.x + rectPx.width / 2, y: at.y + rectPx.y + rectPx.height / 2 };
    await ctx.window.mouse.move(middle.x, middle.y);
    await ctx.window.mouse.down();
    await ctx.window.mouse.move(middle.x + 60, middle.y, { steps: 6 });
    await expect.poll(async () => (await split()).rect.x).toBeGreaterThan(start.x + 0.02);
    return middle;
  };
  // Escape with the region held at `middle` + 60: still Split's, and it goes with the mouse.
  const escapeWhileHeld = async (middle) => {
    const held = (await split()).rect;
    await ctx.window.keyboard.press("Escape");
    await ctx.window.mouse.move(middle.x + 30, middle.y, { steps: 6 });
    await expect.poll(async () => (await split()).rect.x).toBeLessThan(held.x);
    expect((await state()).panel).toBe("split");
  };
  await open(photos.columns);
  await cropTo(0.48);
  await pickTool(ctx.window, "split");
  // Narrower than the artboard, so that it moves (two 3:4 panels are all of its width).
  await ctx.window.getByRole("button", { name: "9:16", exact: true }).click();
  await expect.poll(async () => (await split()).aspectKey).toBe("9:16");
  // Let go of where it was taken: a narrow artboard has little room for it, and it is taken
  // to the right again below.
  const taken = await holdRegion();
  await escapeWhileHeld(taken);
  await ctx.window.mouse.move(taken.x, taken.y, { steps: 6 });
  await ctx.window.mouse.up();

  // A panel of it opens in Split.
  const folder = path.join(tmp, "held");
  fs.mkdirSync(folder);
  const [panel] = await ctx.window.evaluate((d) => window.__afterframeTest.exportSplit(d, false), folder);
  await closeEditor(ctx.window);
  await clearToasts();
  expect(await ctx.window.evaluate((p) => window.__afterframeTest.openEditor(p, { from: "original" }), panel.path)).toMatchObject({ opened: true, editing: "original" });
  await waitForEditor(ctx.window, { preview: true });
  await expect.poll(async () => (await state()).panel).toBe("split");
  const middle = await holdRegion();
  await escapeWhileHeld(middle);
  await closeEditor(ctx.window);
  await ctx.window.mouse.up();

  await open(photos.slope);
  await pickTool(ctx.window, "split");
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

// The artboard is the straightened crop, as Save As writes it: the panels are windows of
// it, not turned themselves.
test("of a straightened crop, the panels are the middle of the artboard Save As writes", async () => {
  await open(photos.slope);
  await cropTo(0.6);
  // The ruler: 600 px over ±45°, so +80 px is 12°.
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  await drag(zero, { x: zero.x + 80, y: zero.y });
  await expect.poll(async () => (await state()).photo.geometry.angle).toBeCloseTo(12, 0);
  await clickDone();
  const saved = path.join(tmp, "straight.jpg");
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), saved);
  await expect.poll(() => fs.existsSync(saved), { timeout: 20_000 }).toBe(true);
  const crop = await readPixels(saved);

  await pickTool(ctx.window, "split");
  await splitShown();
  const { board, windows } = await split();
  expect(board).toEqual({ w: crop.width, h: crop.height });
  const panels = await exportPanels("straight");
  expect(panels.map(({ width, height }) => ({ width, height }))).toEqual(windows.map(({ width, height }) => ({ width, height })));
  const width = panels.reduce((sum, panel) => sum + panel.width, 0);
  const { height } = panels[0];
  expect(width).toBeLessThanOrEqual(crop.width + 1);
  expect(height).toBeLessThanOrEqual(crop.height + 1);
  expect(Math.max(width / crop.width, height / crop.height)).toBeGreaterThan(0.99);

  // In the middle of the artboard: worked out here, not read from the windows.
  expect(Math.abs(windows[0].left - (crop.width - width) / 2), "in the middle across").toBeLessThanOrEqual(1);
  expect(Math.abs(windows[0].top - (crop.height - height) / 2), "in the middle down").toBeLessThanOrEqual(1);

  // Against the same place of the saved crop, 10 × 10 points of each panel.
  let { left } = windows[0];
  const { top } = windows[0];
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
