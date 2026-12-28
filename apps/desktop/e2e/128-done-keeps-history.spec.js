// The crop is a window on the photo, not a cut. Done, or Return, leaves the crop
// for the panel of what is selected, for none if nothing is, and that is all:
// nothing is baked, no step is taken and none is lost. Out of the crop the panels
// and the LUT's page show what the crop leaves, fitted to the stage. So what is laid
// out in there (a new text, a pasted one, a template, a depth mask, a LUT's
// thumbnails) goes by the crop, what is on screen is what is saved, and an undo past
// the crop brings the rest of the photo back. And out of the crop the hand moves the
// view, not the photo under the crop. What it shows of a tight crop is as sharp as
// the photo is, not as the preview.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, openEditorOn, expectSoundDocument, lacks, openTool, pickTool, insertText, wideStage, layersPanelAsLaunched } = require("./helpers/app");
const { captureComposed } = require("./helpers/screenshot");
const { previewRaw } = require("./helpers/parity");
const { stageBox } = require("./helpers/stage");
const { mockupOf, comparable, leafOf, ofFrame, laidOnPhoto } = require("./helpers/document");

// Four flat columns, left to right.
const COLUMNS = [10, 90, 170, 250];
const GREY = 128;
// The white disc on the marker photo, in its pixels.
const DISC = { x: 990, y: 400, r: 70 };
// The photo that looks like no turn or mirror of itself: lighter to the right and
// less so downwards, white and black discs on it, some off the crop that is made.
const RAMP_SIZE = [4800, 3200];
const RAMP_DISCS = [
  { x: 900, y: 700, r: 120, grey: 255 }, { x: 2050, y: 1500, r: 90, grey: 255 },
  { x: 1700, y: 620, r: 100, grey: 0 }, { x: 700, y: 1550, r: 130, grey: 0 },
  { x: 3300, y: 900, r: 150, grey: 255 }, { x: 4100, y: 2600, r: 150, grey: 0 }, { x: 1500, y: 2850, r: 120, grey: 255 },
];
// The photo of detail the preview cannot hold: stripes 4 px from one to the next
// along both axes, and in the middle a disc without any.
const DETAIL_SIZE = [6000, 4000];
const STRIPES = [60, 200];
const DETAIL_DISC = { x: 3000, y: 2000, r: 40 };
const inDisc = (x, y, disc) => (x - disc.x) ** 2 + (y - disc.y) ** 2 < disc.r ** 2;

let ctx;
let tmp;
const photos = {};
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");
const wrapper = (id) => ctx.window.locator(`[data-editor-layer-wrapper="${id}"]`);
const undo = () => ctx.window.keyboard.press("ControlOrMeta+z");
const redo = () => ctx.window.keyboard.press("ControlOrMeta+Shift+z");

async function rendered() {
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  return state();
}

async function writeGrey(name, width, height, at, { exif } = {}) {
  const pixels = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels[y * width + x] = at(x, y);
  let image = sharp(pixels, { raw: { width, height, channels: 1 } }).toColourspace("srgb");
  if (exif) image = image.withExif(exif);
  photos[name] = path.join(tmp, `${name}.jpg`);
  await image.jpeg({ quality: 95 }).toFile(photos[name]);
  // In the catalog, so the editor may read it (it opens by path).
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photos[name]);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), photos[name]),
    { timeout: 20_000 },
  ).toBeTruthy();
}

async function clearToasts() {
  const toasts = ctx.window.getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click();
  }
}

// The editor just opened on the photo, in Crop.
async function open(item) {
  if (await ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen())) {
    await expectSoundDocument(ctx.window);
    await closeEditor(ctx.window);
  }
  await clearToasts();
  await openEditorOn(ctx.window, item);
  await expect.poll(async () => (await state()).panel).toBe("crop");
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

async function inPanel(panel) {
  await expect.poll(async () => (await state()).panel).toBe(panel);
  return rendered();
}

// In Crop: the panel's button, on to no panel where nothing is selected.
async function clickDone(panel = null) {
  await ctx.window.getByTestId("crop-done").click();
  return inPanel(panel);
}

async function drag(from, to) {
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps: 12 });
  await ctx.window.mouse.up();
}

// How much of the photo's width the crop takes.
const cropWidth = (s) => s.cropRectRendered.width / s.imageRect.width;

// In Crop, with the whole photo in the box: drags the box's right edge
// (left: its left one) in until it holds `width` of the photo, from the photo's
// left (right) edge. The box stays centred, the photo glued to its other edge.
async function cropTo(width, side = "left") {
  const { cropRectRendered: full } = await rendered();
  const at = await viewport().boundingBox();
  const y = at.y + full.y + full.height / 2;
  const toward = side === "left" ? 1 : -1;
  const middle = at.x + full.x + full.width / 2;
  await drag({ x: middle + toward * (full.width / 2 - 12), y }, { x: middle + toward * (full.width / 2) * width, y });
  await expect.poll(async () => Math.abs(cropWidth(await state()) - width), { timeout: 5_000 }).toBeLessThan(0.01);
  return rendered();
}

// Likewise its bottom edge, until it holds `height` of the photo.
async function cropToHeight(height) {
  const { cropRectRendered: full } = await rendered();
  const at = await viewport().boundingBox();
  const x = at.x + full.x + full.width / 2;
  const middle = at.y + full.y + full.height / 2;
  await drag({ x, y: middle + full.height / 2 - 12 }, { x, y: middle + (full.height / 2) * height });
  await expect.poll(async () => {
    const s = await state();
    return Math.abs(s.cropRectRendered.height / s.imageRect.height - height);
  }, { timeout: 5_000 }).toBeLessThan(0.01);
  return rendered();
}

// In Crop: turned about 12°.
async function straighten() {
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  // 600 px track over ±45°: +80 px is 12°.
  await drag(zero, { x: zero.x + 80, y: zero.y });
  await expect.poll(async () => (await state()).photo.geometry.angle).toBeCloseTo(12, 0);
  return rendered();
}

// In Crop: a notch of the wheel in on the crop box. The view's alone, no step.
async function wheelIn() {
  const { cropRectRendered: box, imageZoom, historyLength } = await rendered();
  const at = await viewport().boundingBox();
  await ctx.window.mouse.move(at.x + box.x + box.width / 2, at.y + box.y + box.height / 2);
  await ctx.window.mouse.wheel(0, -120);
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(imageZoom * 1.2);
  // A pan by the wheel would be a step by now.
  await ctx.window.waitForTimeout(300);
  expect((await state()).historyLength).toBe(historyLength);
  return rendered();
}

// What is on screen fills the stage, in its middle.
async function expectFitted() {
  await expect.poll(async () => {
    const { outputRect: r, stageBounds, placement } = await state();
    return {
      fill: Math.round(Math.max(r.width / stageBounds.width, r.height / stageBounds.height) * 1000) / 1000,
      off: Math.round(Math.hypot(r.x + r.width / 2 - placement.centerX, r.y + r.height / 2 - placement.centerY)),
    };
  }, { timeout: 5_000 }).toEqual({ fill: 0.94, off: 0 });
  return rendered();
}

// The saved file, read like captureComposed: (fx, fy) => [r, g, b].
async function save(name) {
  const file = path.join(tmp, name);
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  const { data, info } = await sharp(file).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const at = (fx, fy) => {
    const i = (Math.floor(fy * info.height) * info.width + Math.floor(fx * info.width)) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { width: info.width, height: info.height, at, pixels: data };
}

// The pixels that `pick` takes: how many, and the middle of them, 0..1 across
// the picture. Of `nx` × `ny` samples over the box, n × n unless given.
function find(at, pick, { x0 = 0, x1 = 1, y0 = 0, y1 = 1, n = 320, nx = n, ny = n } = {}) {
  let count = 0, sx = 0, sy = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const fx = x0 + ((i + 0.5) / nx) * (x1 - x0), fy = y0 + ((j + 0.5) / ny) * (y1 - y0);
      if (!pick(at(fx, fy))) continue;
      count += 1;
      sx += fx;
      sy += fy;
    }
  }
  return { count, x: sx / count, y: sy / count };
}

const isGrey = ([r, g, b], grey, tolerance = 8) => [r, g, b].every((v) => Math.abs(v - grey) <= tolerance);

test.beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-done-")));
  ctx = await launchApp({ testName: "done-keeps-history" });
  await writeGrey("columns", 1200, 800, (x) => COLUMNS[Math.floor(x / 300)]);
  await writeGrey("marker", 1600, 1000, (x, y) => (Math.hypot(x - DISC.x, y - DISC.y) < DISC.r ? 255 : GREY));
  await writeGrey("large", 4200, 2800, () => GREY);
  await writeGrey("ramp", ...RAMP_SIZE, (x, y) => (
    RAMP_DISCS.find((disc) => inDisc(x, y, disc))?.grey ?? 60 + (80 * x) / RAMP_SIZE[0] + (60 * y) / RAMP_SIZE[1]
  ));
  await writeGrey("detail", ...DETAIL_SIZE, (x, y) => (
    inDisc(x, y, DETAIL_DISC) ? GREY : STRIPES[(x + y) % 4 < 2 ? 0 : 1]
  ));
  await writeGrey("exif", 2400, 1600, () => GREY, {
    exif: { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } },
  });
});

test.afterEach(async () => {
  await expectSoundDocument(ctx.window);
  await layersPanelAsLaunched(ctx.window);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ── Done ─────────────────────────────────────────────────────────────────────

const edited = () => ctx.window.getByText("Edited", { exact: true });
const scaleSlider = () => ctx.window.getByRole("slider", { name: /image scale/i });
const focused = () => ctx.window.evaluate(() => (
  document.activeElement === document.body ? "the page" : document.activeElement.dataset.testid ?? document.activeElement.tagName
));
// Everything there is to change by accident.
const work = ({ leaves, board: { size: { pad: canvasPad, aspect: canvasAspect }, fill: canvasBg }, ...s }) => ({ ...edit(s), leaves: comparable({ leaves }), canvasPad, canvasBg, canvasAspect });
async function withCamera() {
  const detail = () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photos.exif);
  await expect.poll(async () => (await detail())?.image_metadata?.camera_model, { timeout: 20_000 }).toBeTruthy();
  return detail();
}
async function frameIt() {
  await pickTool(ctx.window, "frame");
  // Its logo and its texts come with it.
  await expect(ctx.window.locator('[data-frame-template="bar-id"] img')).toBeVisible({ timeout: 15_000 });
  await ctx.window.locator('[data-frame-template="bar-id"] > button').click();
  await expect.poll(async () => (await state()).board.size.pad.bottom).toBeGreaterThan(0.05);
  return rendered();
}

test("Done is no step and no cut: the history, the crop and the photo stay, saved from the photo's own file", async () => {
  await open(photos.columns);
  const cropped = await cropTo(0.5);
  expect([cropped.historyIndex, cropped.historyLength]).toEqual([1, 2]);
  await expect(edited()).toHaveCount(1);

  // Nothing was selected, and nothing is.
  expect(cropped.selectedIds).toEqual([]);
  const finished = await clickDone();
  expect(work(finished)).toEqual(work(cropped));
  expect(finished).toMatchObject({ mode: "properties", page: null, selectedIds: [] });
  await expect(edited()).toHaveCount(1);
  await expectFitted();
  const greys = await ctx.window.evaluate(() => [0.125, 0.375, 0.625, 0.875].map((x) => window.__afterframeTest.sampleSourcePixel(x, 0.5)[0]));
  greys.forEach((grey, i) => expect(Math.abs(grey - COLUMNS[i]), `column ${i}: ${grey}`).toBeLessThan(6));

  // By sharp, from the file: no canvas was encoded.
  const encodes = () => ctx.window.evaluate(() => window.__afterframeTest.getLastEncode().count);
  const before = await encodes();
  const saved = await save("done.jpg");
  expect(await encodes()).toBe(before);
  expect(Math.abs(saved.width - 600)).toBeLessThan(6);
  expect(saved.height).toBe(800);
  expect(isGrey(saved.at(0.25, 0.5), 10), `${saved.at(0.25, 0.5)}`).toBe(true);
  expect(isGrey(saved.at(0.75, 0.5), 90), `${saved.at(0.75, 0.5)}`).toBe(true);

  // The crop is the step to undo, and no panel comes with it.
  await undo();
  await expect.poll(async () => cropWidth(await state())).toBeCloseTo(1, 3);
  await expect(edited()).toHaveCount(0);
  expect((await state()).panel).toBe(null);
  await expectFitted();
  await redo();
  await expect.poll(async () => cropWidth(await state())).toBeLessThan(0.6);
  expect(work(await inPanel(null))).toEqual(work(cropped));

  // Reset goes back to the whole photo, not to what was there at Done.
  await pickTool(ctx.window, "crop");
  await ctx.window.getByRole("button", { name: "Reset", exact: true }).click();
  await expect.poll(async () => cropWidth(await state())).toBeCloseTo(1, 3);
  await expect(edited()).toHaveCount(0);
  expect((await state()).historyLength).toBe(3);
});

// Return is Done as well, with the focus on the page or on the panel's slider: on to the panel
// of what was selected as Crop was opened, and the keys' focus to the rail's button for Crop.
// The photo's pages select the photo; the frame's panel is closed for Crop.
async function expectReturnIsDone(panel, before = null) {
  await open(photos.columns);
  if (before) {
    await pickTool(ctx.window, before);
    await pickTool(ctx.window, "crop");
  }
  const cropped = await cropTo(0.5);
  expect(await focused()).toBe("the page");
  await ctx.window.keyboard.press("Enter");
  expect(work(await inPanel(panel))).toEqual(work(cropped));
  expect(await focused()).toBe("the page");

  await pickTool(ctx.window, "crop");
  await scaleSlider().focus();
  await ctx.window.keyboard.press("Enter");
  expect(work(await inPanel(panel))).toEqual(work(cropped));
  expect(await focused()).toBe("tool-crop");
}
test("Return is Done: to no panel, in the crop it opened in", () => expectReturnIsDone(null));
for (const [before, panel] of [["frame", null], ["artboard", "artboard"], ["photo", "photo"], ["repaint", "photo"]]) {
  test(`Return is Done: to ${panel ? `the ${panel}'s panel` : "no panel"}, ${before} open before the crop`, () => expectReturnIsDone(panel, before));
}
for (const [before, cap] of [["lut", "lut"], ["cutout", "stickerExtract"]]) {
  test(`Return is Done: to the photo's panel, ${before} open before the crop`, async () => {
    test.skip(lacks(cap), `${before} is macOS-only for now`);
    await expectReturnIsDone("photo", before);
  });
}

test("a layer selected during the crop stays selected at Done, with its panel", async () => {
  await open(photos.columns);
  const cropped = await cropTo(0.5);
  await openTool(ctx.window, "none");
  const { id } = await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("Kept"));
  for (const focus of [null, scaleSlider]) {
    await openTool(ctx.window, "crop");
    await ctx.window.evaluate((x) => window.__afterframeTest.selectLayers([x]), id);
    await expect.poll(async () => (await state()).selectedIds).toEqual([id]);
    const before = await inPanel("crop");
    await focus?.().focus();
    await ctx.window.keyboard.press("Enter");
    const finished = await inPanel("layer");
    expect(finished.selectedIds).toEqual([id]);
    expect(work(finished)).toEqual(work(before));
    expect(finished.cropRect).toEqual(cropped.cropRect);
  }
  // The keys go to the button that leads to Crop, not into the layer's panel.
  expect(await focused()).toBe("tool-crop");
});

test("the photo opened next has a Done of its own: no panel, not what the last one had open", async () => {
  await open(photos.columns);
  await pickTool(ctx.window, "repaint");
  await open(photos.marker);
  await cropTo(0.5);
  await clickDone();
});

// The two drags on the crop: where each takes hold, and what it moves.
const cropDrags = [
  ["the photo", () => middle(), (s) => s.imageOffsetX],
  ["a handle of the box", async () => {
    const box = await ctx.window.locator('[data-crop-handle="e"]').boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }, (s) => s.cropRect.width],
];
// The mouse down on one, moved, and not let go of.
async function holdCropDrag(grab, moved) {
  const from = moved(await state());
  const { x, y } = await grab();
  await ctx.window.mouse.move(x, y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(x - 20, y, { steps: 6 });
  await expect.poll(async () => Math.abs(moved(await state()) - from)).toBeGreaterThan(5);
}

test("what is still going on when Return comes is a step of its own; a drag on the crop has to end first", async () => {
  await open(photos.columns);
  await cropTo(0.5);

  // A wheel, and Return in one go with it.
  const wheelThenReturn = (wheel) => ctx.window.evaluate((init) => {
    const before = window.__afterframeTest.getState();
    const stage = document.querySelector("[data-editor-viewport='true']");
    stage.dispatchEvent(new WheelEvent("wheel", { ...init, bubbles: true, cancelable: true }));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    return { before, after: window.__afterframeTest.getState() };
  }, wheel);

  // A pan by it is recorded a moment after it rests, and the moment has not passed.
  const panned = await wheelThenReturn({ deltaX: 40 });
  expect(panned.after.imageOffsetX - panned.before.imageOffsetX).toBeCloseTo(-40, 6);
  expect(panned.after.historyLength).toBe(panned.before.historyLength + 1);
  await inPanel(null);
  await ctx.window.waitForTimeout(300);
  expect(edit(await rendered())).toEqual(edit(panned.after));

  // A zoom by it is no step, then or later.
  await pickTool(ctx.window, "crop");
  const zoomed = await wheelThenReturn({ deltaY: -120 });
  expect(zoomed.after.imageZoom / zoomed.before.imageZoom).toBeGreaterThan(1.2);
  expect(zoomed.after.historyLength).toBe(zoomed.before.historyLength);
  let last = await inPanel(null);
  await ctx.window.waitForTimeout(300);
  expect(work(await rendered())).toEqual(work(last));
  const oneStep = async (gesture) => {
    const s = await gesture();
    expect(s.historyLength).toBe(last.historyLength + 1);
    expect(s.historyIndex).toBe(s.historyLength - 1);
    await ctx.window.waitForTimeout(300);
    expect(work(await rendered())).toEqual(work(s));
    last = s;
  };

  // The slider, an arrow key held on it.
  await oneStep(async () => {
    await pickTool(ctx.window, "crop");
    await scaleSlider().focus();
    await ctx.window.keyboard.down("ArrowRight");
    await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(last.imageZoom);
    await ctx.window.keyboard.press("Enter");
    const s = await inPanel(null);
    await ctx.window.keyboard.up("ArrowRight");
    expect(s.imageZoom).toBeGreaterThan(last.imageZoom);
    return s;
  });

  // The angle ruler, the mouse still down on it.
  await oneStep(async () => {
    await pickTool(ctx.window, "crop");
    const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
    await ctx.window.mouse.move(ruler.x + ruler.width / 2, ruler.y + 8);
    await ctx.window.mouse.down();
    await ctx.window.mouse.move(ruler.x + ruler.width / 2 + 40, ruler.y + 8, { steps: 6 });
    await expect.poll(async () => (await state()).photo.geometry.angle).toBeGreaterThan(3);
    await ctx.window.keyboard.press("Enter");
    const s = await inPanel(null);
    await ctx.window.mouse.up();
    expect(s.photo.geometry.angle).toBeGreaterThan(3);
    return s;
  });

  // The photo under the box, or a handle of the box: not yet.
  for (const [what, grab, moved] of cropDrags) {
    await oneStep(async () => {
      await pickTool(ctx.window, "crop");
      await holdCropDrag(grab, moved);
      await ctx.window.keyboard.press("Enter");
      expect((await rendered()).panel, what).toBe("crop");
      expect((await state()).historyLength, what).toBe(last.historyLength);
      await ctx.window.mouse.up();
      await expect.poll(async () => (await state()).historyLength).toBe(last.historyLength + 1);
      await ctx.window.keyboard.press("Enter");
      return inPanel(null);
    });
  }
});

for (const [what, grab, moved] of cropDrags) {
  test(`a drag on ${what} is over once the editor closes: on the next photo the mouse moves nothing and Return is Done`, async () => {
    await open(photos.columns);
    const cropped = await cropTo(0.5);
    await holdCropDrag(grab, moved);
    await expectSoundDocument(ctx.window);
    // Escape does nothing in the middle of it.
    await ctx.window.keyboard.press("Escape");
    expect(await rendered()).toMatchObject({ panel: "crop", historyLength: cropped.historyLength });
    await closeEditor(ctx.window);
    await ctx.window.mouse.up();

    const opened = await open(photos.marker);
    const { x, y } = await middle();
    await ctx.window.mouse.move(x, y);
    await ctx.window.mouse.move(x + 40, y, { steps: 6 });
    expect(work(await rendered())).toEqual(work(opened));
    await ctx.window.keyboard.press("Enter");
    expect(work(await inPanel(null))).toEqual(work(opened));
  });
}

test("Return held down is Done once: it neither presses the button it goes to nor exports the split open before", async () => {
  const panels = path.join(tmp, "columns_split");
  const splitState = () => ctx.window.evaluate(() => window.__afterframeTest.getSplitState());
  await open(photos.columns);
  await pickTool(ctx.window, "split");
  await expect.poll(async () => !!(await splitState()).rect).toBe(true);
  await pickTool(ctx.window, "crop");
  const cropped = await cropTo(0.5);
  await scaleSlider().focus();
  await ctx.window.keyboard.down("Enter");
  try {
    await inPanel(null);
    expect(await focused()).toBe("tool-crop");
    for (let i = 0; i < 3; i++) await ctx.window.keyboard.down("Enter"); // the key repeating
  } finally {
    await ctx.window.keyboard.up("Enter");
  }
  expect((await rendered()).panel).toBe(null);
  // An export that had started would still be running, or be done and have
  // written its panels: look in that order.
  expect((await splitState()).exporting).toBe(false);
  expect(fs.existsSync(panels)).toBe(false);
  expect((await state()).cropRect).toEqual(cropped.cropRect);
  // Pressed in Split, it does.
  await pickTool(ctx.window, "split");
  await expect(ctx.window.getByTestId("split-export")).toBeEnabled();
  await ctx.window.keyboard.press("Enter");
  await expect.poll(() => fs.existsSync(panels) && fs.readdirSync(panels).length, { timeout: 30_000 }).toBe((await splitState()).count);
  await expect.poll(async () => (await splitState()).exporting, { timeout: 30_000 }).toBe(false);
});

test("Return does nothing in the panels, on the insert bar's pages and in AI Repaint: the frame stays, a step to undo", async () => {
  await open(await withCamera());
  const bare = await rendered();
  const framed = await frameIt();
  const own = framed.leaves.filter((l) => l.kind !== "attached");
  expect(own.length).toBeGreaterThan(0);
  expect(framed.historyLength).toBe(bare.historyLength + 1);
  for (const panel of ["frame", "artboard", "stickers", "photo", "repaint", "layer"]) {
    if (panel === "layer") await ctx.window.evaluate((id) => window.__afterframeTest.selectLayers([id]), own[0].id);
    else await openTool(ctx.window, panel);
    await inPanel(panel);
    await ctx.window.keyboard.press("Enter");
    expect(work(await rendered()), panel).toEqual(work(framed));
    expect((await state()).panel).toBe(panel);
  }
  await undo();
  await expect.poll(async () => (await state()).leaves).toEqual([]);
  expect(work(await rendered())).toEqual({ ...work(bare), historyLength: framed.historyLength });
});

for (const [page, cap] of [["lut", "lut"], ["cutout", "stickerExtract"]]) {
  test(`Return does nothing in ${page}`, async () => {
    test.skip(lacks(cap), `${page} is macOS-only for now`);
    await open(await withCamera());
    const framed = await frameIt();
    await pickTool(ctx.window, page);
    await ctx.window.keyboard.press("Enter");
    expect(work(await rendered())).toEqual(work(framed));
    expect((await state()).panel).toBe(page);
  });
}

// A control the keyboard is on is pressed by Return; one the mouse is on is not
// (docs/focus-design.md).
test("Return does not press a control the pointer has the focus on", async () => {
  await open(photos.columns);
  await pickTool(ctx.window, "artboard");
  const button = ctx.window.getByTestId("tool-frame");
  const box = await button.boundingBox();
  await ctx.window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await ctx.window.mouse.down();
  try {
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("data-pointer-focus", "");
    await ctx.window.keyboard.press("Enter");
    expect((await rendered()).panel).toBe("artboard");
  } finally {
    // Let go of beside it, so it is not clicked either.
    const { x, y } = await corner();
    await ctx.window.mouse.move(x, y);
    await ctx.window.mouse.up();
  }
  expect((await rendered()).panel).toBe("artboard");
});

test("a crop of a framed photo keeps the frame at Done, which is shown fitted, saved around the crop and undone by itself", async () => {
  await open(await withCamera());
  const framed = await frameIt();
  await pickTool(ctx.window, "crop");
  const cropped = await cropTo(0.3);
  const finished = await clickDone();
  expect(work(finished)).toEqual(work(cropped));
  expect(finished.board.size.pad).toEqual(framed.board.size.pad);
  expect(finished.board.fill).toEqual(framed.board.fill);
  expect(finished.leaves.map((l) => l.id)).toEqual(framed.leaves.map((l) => l.id));
  expect(finished.historyLength).toBe(framed.historyLength + 1);
  const s = await expectFitted();
  expect(s.outputRect.height).toBeGreaterThan(s.outputContentRect.height + 10);

  const saved = await save("framed-done.jpg");
  const photo = { width: Math.round(cropWidth(cropped) * 2400), height: 1600 };
  const short = Math.min(photo.width, photo.height);
  const { top, right, bottom, left } = finished.board.size.pad;
  expect(Math.abs(saved.width - (photo.width + (left + right) * short))).toBeLessThan(3);
  expect(Math.abs(saved.height - (photo.height + (top + bottom) * short))).toBeLessThan(3);

  await undo();
  await expect.poll(async () => cropWidth(await state())).toBeCloseTo(1, 3);
  const uncropped = await rendered();
  expect(uncropped.board.size.pad).toEqual(framed.board.size.pad);
  expect(comparable(uncropped)).toEqual(comparable(framed));
  expect(uncropped.panel).toBe(null);
  await undo();
  await expect.poll(async () => (await state()).leaves).toEqual([]);
  expect((await rendered()).board.size.pad.bottom).toBe(0);
});

test("no panel and no page has an Apply; every one that opens has a Done, Crop's takes the keyboard's focus on to the rail's button for Crop, and the mouse's nowhere", async () => {
  await open(photos.columns);
  const apply = ctx.window.getByRole("button", { name: /^Apply$/ });
  const { id } = await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("A layer"));
  // Every one this build has, and its Done; the photo and a layer have none.
  const dones = ["crop-done", "split-done", "panel-done"];
  for (const [panel, done] of [
    ["layer", null], ["photo", null], ["artboard", "panel-done"], ["frame", "panel-done"], ["stickers", "panel-done"], ["split", "split-done"],
    ...(lacks("lut") ? [] : [["lut", "panel-done"]]), ...(lacks("stickerExtract") ? [] : [["cutout", "panel-done"]]), ["repaint", "panel-done"], ["crop", "crop-done"],
  ]) {
    if (panel === "layer") {
      await openTool(ctx.window, "none");
      await ctx.window.evaluate((x) => window.__afterframeTest.selectLayers([x]), id);
      await inPanel(panel);
    } else {
      await pickTool(ctx.window, panel);
    }
    // It is there with its controls: an Apply would be one of them.
    const shown = ctx.window.locator(`[data-editor-panel="${panel}"]`);
    await expect(shown.getByRole("button").or(shown.getByRole("slider")).first(), panel).toBeVisible();
    await expect(apply).toHaveCount(0);
    for (const testId of dones) await expect(ctx.window.getByTestId(testId), `${testId} in ${panel}`).toHaveCount(testId === done ? 1 : 0);
  }
  await expect(ctx.window.getByTestId("crop-done")).toHaveText("Done");

  // AI Repaint had selected the photo.
  for (const key of ["Enter", "Space"]) {
    if (key === "Space") await pickTool(ctx.window, "crop");
    await scaleSlider().focus();
    for (let i = 0; i < 6 && (await focused()) !== "crop-done"; i++) await ctx.window.keyboard.press("Tab");
    expect(await focused()).toBe("crop-done");
    await ctx.window.keyboard.press(key);
    await inPanel("photo");
    expect(await focused(), key).toBe("tool-crop");
  }

  await pickTool(ctx.window, "crop");
  await clickDone("photo");
  await expect.poll(focused).toBe("the page");
  // Nothing of the key is left in the editor: Space is the hand again.
  await holdingSpace(async () => {});
});

// (More of the region and the crop is in 129-split-starts-at-crop.) The region is the
// artboard's (R3), which is the crop: past the crop it is on the whole photo, of the
// same place on the artboard, which is as wide as the photo again.
test("a split after Done: an undo past the crop has a region on the whole photo, and the crop can be redone", async () => {
  await open(photos.columns);
  const cropped = await cropTo(0.5);
  await clickDone();
  await pickTool(ctx.window, "split");
  // The default region, all of the artboard: 1200 × 800 cut to a half is one 3:4 panel,
  // the whole of it two.
  const exportable = async (width) => {
    await expect.poll(async () => {
      const { rect, board } = await ctx.window.evaluate(() => window.__afterframeTest.getSplitState());
      return rect && board ? [rect.x, rect.x + rect.width, board.w] : [];
    }).toEqual([expect.closeTo(0, 2), expect.closeTo(1, 2), expect.closeTo(width * 1200, -1)]);
    await expect(ctx.window.getByTestId("split-overlay")).toBeVisible();
    await expect(ctx.window.getByTestId("split-export")).toBeEnabled();
  };
  await exportable(cropWidth(cropped));
  await undo();
  await expect.poll(async () => cropWidth(await state())).toBeCloseTo(1, 3);
  await exportable(1);
  expect((await state()).panel).toBe("split");
  await redo();
  await expect.poll(async () => cropWidth(await state())).toBeLessThan(0.6);
  await exportable(cropWidth(cropped));
  expect((await rendered()).cropRect).toEqual(cropped.cropRect);
});

// ── What is on screen ────────────────────────────────────────────────────────

test("out of the crop there is the cropped half, fitted to the stage, and nothing of the other", async () => {
  await open(photos.columns);
  await cropTo(0.5);
  await pickTool(ctx.window, "none");
  const s = await expectFitted();
  expect(s.outputRect).toEqual(s.outputContentRect);
  expect(s.outputRect.width / s.outputRect.height).toBeCloseTo(600 / 800, 1);

  const at = await captureComposed(ctx.app, ctx.window);
  for (const [fx, fy, grey] of [[0.25, 0.1, 10], [0.25, 0.9, 10], [0.75, 0.1, 90], [0.75, 0.9, 90]]) {
    expect(isGrey(at(fx, fy), grey), `${fx}, ${fy}: ${at(fx, fy)} for ${grey}`).toBe(true);
  }
  // Just outside, left and right: the stage, not the photo.
  const stage = await viewport().evaluate((el) => getComputedStyle(el).backgroundColor.match(/[\d.]+/g).slice(0, 3).map(Number));
  for (const px of [-12, s.outputRect.width + 12]) {
    const pixel = at(px / s.outputRect.width, 0.5);
    expect(pixel.every((v, i) => Math.abs(v - stage[i]) <= 8), `${px}: ${pixel} for ${stage}`).toBe(true);
  }
  const saved = await save("half.jpg");
  expect(Math.abs(saved.width - 600)).toBeLessThan(6);
  expect(saved.height).toBe(800);
});

test("another crop, another window size, an undo past the crop: fitted again each time; a panned view stays between the photo's panel and the artboard's", async () => {
  await open(photos.columns);
  await pickTool(ctx.window, "none");
  // Not cropped: the photo where Crop has it.
  const whole = await expectFitted();
  for (const key of ["x", "y", "width", "height"]) expect(whole.outputRect[key]).toBeCloseTo(whole.imageRect[key], 3);

  await pickTool(ctx.window, "crop");
  await cropTo(0.5);
  await pickTool(ctx.window, "none");
  await expectFitted();

  const size = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  const minimum = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize());
  const stageBefore = (await state()).stageBounds.height;
  try {
    await ctx.app.evaluate(({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(800, 480);
      win.setSize(w, h);
    }, [size[0], size[1] - 120]);
    await expect.poll(async () => (await state()).stageBounds.height).toBeLessThan(stageBefore - 60);
    await expectFitted();
  } finally {
    await ctx.app.evaluate(({ BrowserWindow }, { size, minimum }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(...minimum);
      win.setSize(...size);
    }, { size, minimum });
  }
  await expect.poll(async () => Math.abs((await state()).stageBounds.height - stageBefore)).toBeLessThan(2);
  await expectFitted();

  await undo();
  await expect.poll(async () => cropWidth(await state())).toBeCloseTo(1, 3);
  expect((await state()).panel).toBe(null);
  await expectFitted();
  await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => cropWidth(await state())).toBeLessThan(0.6);
  const fitted = (await expectFitted()).viewTransform;

  const hotspot = await ctx.window.locator("[data-editor-photo-pan-hotspot='true']").boundingBox();
  await drag({ x: hotspot.x + 30, y: hotspot.y + 30 }, { x: hotspot.x + 70, y: hotspot.y + 55 });
  const panned = (await rendered()).viewTransform;
  expect(panned.x - fitted.x).toBeCloseTo(40, 0);
  expect(panned.y - fitted.y).toBeCloseTo(25, 0);
  expect((await pickTool(ctx.window, "artboard")).viewTransform).toEqual(panned);
  expect((await pickTool(ctx.window, "photo")).viewTransform).toEqual(panned);
  await pickTool(ctx.window, "crop");
  await pickTool(ctx.window, "none");
  await expectFitted();
});

test("a crop zoomed in on, undone and redone from out of it: fitted all the same, a panned view where it was", async () => {
  await open(photos.columns);
  const cropped = await cropTo(0.5);
  // The same box on another part, which the zoom is of.
  await dragBy(await middle(), -60, 0);
  await expect.poll(async () => (await state()).historyLength).toBe(cropped.historyLength + 1);
  const zoomed = await wheelIn();
  expect(zoomed.photo.geometry.crop.cx).toBeGreaterThan(cropped.photo.geometry.crop.cx + 0.02);
  expect([zoomed.photo.geometry.crop.w, zoomed.photo.geometry.crop.h]).toEqual([cropped.photo.geometry.crop.w, cropped.photo.geometry.crop.h]);
  await pickTool(ctx.window, "none");
  await expectFitted();
  const undoPan = async () => {
    await undo();
    await expect.poll(async () => (await state()).imageZoom).toBeCloseTo(cropped.imageZoom, 6);
  };
  const redoPan = async () => {
    await redo();
    await expect.poll(async () => (await state()).imageZoom).toBeCloseTo(zoomed.imageZoom, 6);
  };
  await undoPan();
  expect((await state()).photo.geometry.crop).toEqual(cropped.photo.geometry.crop);
  await expectFitted();
  await redoPan();
  expect((await state()).photo.geometry.crop).toEqual(zoomed.photo.geometry.crop);
  await expectFitted();

  const hotspot = await ctx.window.locator("[data-editor-photo-pan-hotspot='true']").boundingBox();
  await drag({ x: hotspot.x + 30, y: hotspot.y + 30 }, { x: hotspot.x + 70, y: hotspot.y + 55 });
  const panned = (await rendered()).outputRect;
  for (const step of [undoPan, redoPan]) {
    await step();
    const { outputRect } = await rendered();
    for (const key of ["x", "y", "width", "height"]) expect(outputRect[key], key).toBeCloseTo(panned[key], 0);
  }
});

test("a straightened photo keeps its place in the window when the view is panned, and it is the saved one", async () => {
  await open(photos.marker);
  await straighten();
  await pickTool(ctx.window, "none");
  const before = await expectFitted();
  const white = ([r, g, b]) => Math.min(r, g, b) > 200;
  const still = find(await captureComposed(ctx.app, ctx.window), white);
  expect(still.count).toBeGreaterThan(200);

  const hotspot = await ctx.window.locator("[data-editor-photo-pan-hotspot='true']").boundingBox();
  await drag({ x: hotspot.x + 60, y: hotspot.y + 30 }, { x: hotspot.x + 30, y: hotspot.y + 80 });
  const after = await rendered();
  expect(after.outputRect.x - before.outputRect.x).toBeCloseTo(-30, 0);
  expect(after.outputRect.y - before.outputRect.y).toBeCloseTo(50, 0);
  const panned = find(await captureComposed(ctx.app, ctx.window), white);
  const saved = find((await save("straight.jpg")).at, white);
  // Turned about another point than the window's middle, it was 12 px off.
  for (const [label, other] of [["panned", panned], ["saved", saved]]) {
    expect(Math.abs(other.x - still.x) * after.outputRect.width, `${label}: ${other.x} for ${still.x}`).toBeLessThan(3);
    expect(Math.abs(other.y - still.y) * after.outputRect.height, `${label}: ${other.y} for ${still.y}`).toBeLessThan(3);
  }
});

// ── How sharp it is ──────────────────────────────────────────────────────────

const roi = () => ctx.window.evaluate(() => window.__afterframeTest.getRoi());
const twoFrames = () => ctx.window.evaluate(() => new Promise((done) => {
  requestAnimationFrame(() => requestAnimationFrame(() => done()));
}));

// The raster is what is seen, graded by this LUT or by none: over the preview, or on
// the artboard, in a frame.
async function expectRoi(gradedId = null) {
  await expect.poll(async () => {
    const { shown, gradedId: by } = await roi();
    return shown ? by : "the preview";
  }, { timeout: 15_000 }).toBe(gradedId);
  await twoFrames();
  return roi();
}

// In Crop: the photo zoomed all the way in, by the slider. It alone gets
// larger, so less of it is in the box (a wheel zooms the box with it, and what is
// cropped stays the same).
async function zoomAllIn() {
  await ctx.window.getByRole("slider", { name: /image scale/i }).focus();
  await ctx.window.keyboard.press("End");
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(19.9);
  return rendered();
}

// Likewise from the whole photo, so a twentieth of its width and height is in the box.
async function cropTight() {
  const s = await zoomAllIn();
  expect(cropWidth(s)).toBeCloseTo(0.05, 4);
  return s;
}

// How much the stripes show, beside the disc: the variance of the greys.
function contrast(at, n = 120) {
  const greys = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) greys.push(at(0.03 + (0.3 * (i + 0.5)) / n, 0.05 + (0.9 * (j + 0.5)) / n)[0]);
  const mean = greys.reduce((sum, grey) => sum + grey, 0) / greys.length;
  return greys.reduce((sum, grey) => sum + (grey - mean) ** 2, 0) / greys.length;
}

test("a tight crop shows the photo's own detail, not the preview's", async () => {
  await open(photos.detail);
  await cropTight();
  await pickTool(ctx.window, "none");
  await expectFitted();
  const { box } = await expectRoi();
  expect(box.w).toBeLessThan(DETAIL_SIZE[0] / 10);

  const shown = contrast(await captureComposed(ctx.app, ctx.window));
  const saved = await save("detail.png");
  expect([saved.width, saved.height]).toEqual([300, 200]);
  const inFile = contrast(saved.at);
  // The same part of the preview, as it was blown up before: its own pixels of what the
  // crop keeps (about 110 × 73), read nearest-neighbour. Not the file's 300 × 200 drawn
  // from it, which would smooth it.
  const preview = await previewRaw(ctx.window, null, { tier: "preview", raw: true });
  expect(preview.width).toBeLessThan(150);
  const inPreview = contrast((fx, fy) => [preview.data[(Math.floor(fy * preview.height) * preview.width + Math.floor(fx * preview.width)) * 4]]);
  const label = `shown ${shown}, in the file ${inFile}, in the preview ${inPreview}`;
  expect(inPreview, label).toBeLessThan(0.15 * inFile);
  expect(shown, label).toBeGreaterThan(0.3 * inFile);
  expect(shown, label).toBeGreaterThan(5 * inPreview);

  // In Crop, where the whole photo is shown, there is none.
  await pickTool(ctx.window, "crop");
  expect((await roi()).shown).toBe(false);
  expect((await state()).planTier).toBe("preview");
  await expect(ctx.window.locator('[data-plan-tier="roi"]')).toHaveCount(0);
});

// With the view held by the pointer, which moved it a little.
async function holdingTheView(gesture) {
  const { x, y } = await middle();
  const { viewTransform } = await rendered();
  await ctx.window.mouse.move(x, y);
  await ctx.window.mouse.down();
  try {
    await ctx.window.mouse.move(x + 3, y, { steps: 3 });
    await expect.poll(async () => (await state()).viewTransform.x - viewTransform.x).toBeGreaterThan(1);
    await gesture();
  } finally {
    await ctx.window.mouse.up();
  }
}

test("no sharp picture is made while the pointer holds the view", async () => {
  await open(photos.detail);
  await cropTo(0.5);
  expect(cropWidth(await zoomAllIn())).toBeLessThan(0.03);
  await pickTool(ctx.window, "none");
  await expectFitted();
  const tight = await expectRoi();
  await holdingTheView(async () => {
    // Back to a crop past it, never shown sharp so far.
    await ctx.window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(async () => cropWidth(await state())).toBeCloseTo(0.5, 1);
    await ctx.window.waitForTimeout(800); // made by now, were it not held
    expect(await roi()).toMatchObject({ shown: false, key: null });
  });
  const { box } = await expectRoi();
  expect(box.w).toBeGreaterThan(tight.box.w);
});

// The artboard is drawn as it is asked for, at the size it has on screen.
async function expectArtboard() {
  await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getArtboard()?.settled)).toBe(true);
}

// The middle of two discs goes by how many samples each gets: a small one on a small
// screen must not gain or lose a twentieth of its own with the row they happen to start
// in. Not up to the edges, where a sample can be of what is beside the photo.
const FINE = { x0: 0.02, x1: 0.98, y0: 0.02, y1: 0.98, n: 960 };

// What the crop keeps of the photo, on screen and in the file.
async function expectShownAsSaved(name, { framed = false } = {}) {
  await expectFitted();
  await expectRoi();
  if (framed) await expectArtboard();
  const { outputRect: out, outputContentRect: content } = await state();
  const within = (at) => (fx, fy) => at(
    (content.x - out.x + fx * content.width) / out.width, (content.y - out.y + fy * content.height) / out.height,
  );
  const shown = within(await captureComposed(ctx.app, ctx.window));
  const saved = within((await save(`${name}.jpg`)).at);
  const points = Array.from({ length: 225 }, (_, i) => [((i % 15) + 0.5) / 15, (Math.floor(i / 15) + 0.5) / 15]);
  const off = points.map(([fx, fy]) => Math.abs(shown(fx, fy)[0] - saved(fx, fy)[0]));
  expect(off.reduce((sum, d) => sum + d, 0) / off.length, `${name}: how far off`).toBeLessThan(4);
  for (const [disc, pick] of [["white", ([r]) => r > 230], ["black", ([r]) => r < 28]]) {
    const [a, b] = [find(shown, pick, FINE), find(saved, pick, FINE)];
    expect(Math.min(a.count, b.count), `${name}: the ${disc} discs`).toBeGreaterThan(2000);
    expect(Math.abs(a.x - b.x), `${name}: the ${disc} discs, across: ${a.x} for ${b.x}`).toBeLessThan(0.005);
    expect(Math.abs(a.y - b.y), `${name}: the ${disc} discs, down: ${a.y} for ${b.y}`).toBeLessThan(0.005);
  }
}

// Back, or on again, to a step of the history.
async function stepTo(index) {
  for (let s = await rendered(); s.historyIndex !== index; s = await rendered()) {
    await ctx.window.evaluate((step) => window.__afterframeTest[step](), s.historyIndex > index ? "undo" : "redo");
  }
}

for (const [name, steps] of [
  ["upright", []],
  ["turned", ["90° R"]],
  ["mirrored", ["Flip H"]],
  ["straightened", ["straighten"]],
  ["turned, mirrored and straightened", ["90° R", "Flip H", "straighten"]],
]) {
  test(`the sharp picture is the part of the photo that is saved, where it is saved, in a frame too: ${name}`, async () => {
    await open(photos.ramp);
    await cropTo(0.5);
    await cropToHeight(0.6);
    await dragBy(await middle(), -40, -25); // off the photo's edges
    const cropped = await rendered();
    expect(cropped.cropRectRendered.x - cropped.imageRect.x).toBeGreaterThan(20);
    expect(cropped.cropRectRendered.y - cropped.imageRect.y).toBeGreaterThan(12);
    let turned = null; // the step that is the last turn or mirror
    for (const step of steps) {
      if (step === "straighten") {
        await straighten();
        continue;
      }
      const { historyIndex } = await state();
      await ctx.window.getByRole("button", { name: step, exact: true }).click();
      turned = historyIndex + 1;
      await expect.poll(async () => (await state()).historyIndex).toBe(turned);
    }
    await pickTool(ctx.window, "none");
    await expectShownAsSaved(name);

    await pickTool(ctx.window, "artboard");
    await ctx.window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(async () => (await state()).board.size.pad.bottom).toBeGreaterThan(0.05);
    await expectShownAsSaved(`${name}, framed`, { framed: true });

    // Turned back, and on again, while it is on screen: the same pixels, put another
    // way round.
    if (turned === null) return;
    await stepTo(turned);
    const { key } = await expectRoi();
    await stepTo(turned - 1);
    await expectShownAsSaved(`${name}, undone`);
    await stepTo(turned);
    await expectShownAsSaved(`${name}, redone`);
    expect((await roi()).key).toBe(key);
  });
}

// ── Moving the view ──────────────────────────────────────────────────────────

// All of the edit and of Crop's view a gesture could move, and the history.
const edit = ({ photo: { geometry: { crop } }, cropRect, imageZoom, imageOffsetX, imageOffsetY, historyIndex, historyLength }) => (
  { crop, cropRect, imageZoom, imageOffsetX, imageOffsetY, historyIndex, historyLength }
);

// Where the photo's own canvas is on screen: the box around it, straightened.
async function photoBox() {
  await rendered();
  return viewport().locator("[data-plan-canvas]").evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  });
}

// `to` is `from`, moved.
function expectMoved(from, to, dx, dy) {
  for (const [key, by] of [["x", dx], ["y", dy], ["width", 0], ["height", 0]]) {
    expect(Math.abs(to[key] - from[key] - by), `${key}: ${from[key]} to ${to[key]}`).toBeLessThan(1.5);
  }
}

// The middle of the stage, which the crop is in wherever the view has not been
// moved, and the same point once it has been.
async function middle(dx = 0, dy = 0) {
  const { placement } = await state();
  const at = await viewport().boundingBox();
  return { x: at.x + placement.centerX + dx, y: at.y + placement.centerY + dy };
}
const dragBy = (from, dx, dy) => drag(from, { x: from.x + dx, y: from.y + dy });

async function holdingSpace(gesture) {
  await ctx.window.keyboard.down("Space");
  try {
    await expect(viewport()).toHaveCSS("cursor", "grab");
    await gesture();
  } finally {
    await ctx.window.keyboard.up("Space");
  }
  await expect(viewport()).toHaveCSS("cursor", "default");
}

// Beside the picture, and not on the layers panel.
async function corner() {
  const { clear } = await stageBox(ctx.window);
  return { x: clear.x + 20, y: clear.y + clear.height / 2 };
}

async function wheelSideways(by) {
  const at = await middle();
  await ctx.window.mouse.move(at.x, at.y);
  await ctx.window.mouse.wheel(by, 0);
}

test("in AI Repaint a drag, Space and a sideways wheel move the view, never the crop; a double click fits it", async () => {
  await open(photos.columns);
  await cropTo(0.5);
  const before = await pickTool(ctx.window, "repaint");
  const fitted = await photoBox();

  await dragBy(await middle(), 60, 40);
  const dragged = await photoBox();
  expectMoved(fitted, dragged, 60, 40);
  await holdingSpace(async () => dragBy(await corner(), 30, -25));
  const spaced = await photoBox();
  expectMoved(dragged, spaced, 30, -25);
  for (const [by, off] of [[40, -40], [-40, 0], [-40, 40]]) {
    await wheelSideways(by);
    await expect.poll(async () => Math.round((await photoBox()).x - spaced.x)).toBe(off);
    expectMoved(spaced, await photoBox(), off, 0);
  }
  expect(edit(await rendered())).toEqual(edit(before));

  const { x, y } = await middle(50, 15);
  await ctx.window.mouse.dblclick(x, y);
  await expect.poll(async () => Math.abs((await photoBox()).x - fitted.x)).toBeLessThan(1);
  expectMoved(fitted, await photoBox(), 0, 0);
  expect(edit(await rendered())).toEqual(edit(before));

  // What Crop shows is where it was.
  const crop = await pickTool(ctx.window, "crop");
  expectMoved(fitted, await photoBox(), 0, 0);
  expect(edit(crop)).toEqual(edit(before));
});

test("a straightened photo moves straight with the view in AI Repaint", async () => {
  await open(photos.marker);
  await straighten();
  const before = await pickTool(ctx.window, "repaint");
  const fitted = await photoBox();
  await dragBy(await middle(), 60, 40);
  // Turned about the crop where Crop has it, it went (50, 52).
  expectMoved(fitted, await photoBox(), 60, 40);
  expect(edit(await rendered())).toEqual(edit(before));
});

test("out of the crop Space moves the view from beside the picture too; a double click fits it", async () => {
  await open(photos.columns);
  await cropTo(0.5);
  await pickTool(ctx.window, "none");
  const before = await expectFitted();
  await holdingSpace(async () => dragBy(await corner(), 60, 40));
  const moved = await rendered();
  expectMoved(before.outputRect, moved.outputRect, 60, 40);
  expect(edit(moved)).toEqual(edit(before));
  const { x, y } = await middle(60, 40);
  await ctx.window.mouse.dblclick(x, y);
  expect(edit(await expectFitted())).toEqual(edit(before));
});

test("out of the crop a sideways wheel pans the view and a wheel out zooms it, down to 48 px; Crop's zoom is its own", async () => {
  await open(photos.columns);
  await cropTo(0.25);
  await cropToHeight(0.3);
  await pickTool(ctx.window, "none");
  const before = await expectFitted();
  const saved = await save("tight.png");
  for (const [by, off] of [[-40, 40], [40, 0], [40, -40]]) {
    await wheelSideways(by);
    await expect.poll(async () => Math.round((await state()).outputRect.x - before.outputRect.x)).toBe(off);
  }
  const panned = await rendered();
  expectMoved(before.outputRect, panned.outputRect, -40, 0);
  expect(edit(panned)).toEqual(edit(before));
  const after = await save("tight-panned.png");
  expect([after.width, after.height]).toEqual([saved.width, saved.height]);
  expect(after.pixels.equals(saved.pixels)).toBe(true);

  const shortSide = ({ width, height }) => Math.min(width, height);
  const notchesOut = async (count) => {
    for (let i = 0; i < count; i++) await ctx.window.mouse.wheel(0, 120);
  };
  await notchesOut(1);
  await expect.poll(async () => (await state()).outputRect.width).toBeLessThan(panned.outputRect.width * 0.8);
  expect(edit(await rendered())).toEqual(edit(before));
  await notchesOut(14);
  await expect.poll(async () => shortSide((await state()).outputRect)).toBeCloseTo(48, 6);
  await ctx.window.waitForTimeout(300);
  expect(edit(await rendered())).toEqual(edit(before));

  // Crop has the zoom it was left at. Its box is made no smaller than that
  // either, and what it holds is the same.
  const crop = await pickTool(ctx.window, "crop");
  expect(edit(crop)).toEqual(edit(before));
  const { x, y } = await middle();
  await ctx.window.mouse.move(x, y);
  await notchesOut(15);
  await expect.poll(async () => shortSide((await state()).cropRect)).toBeCloseTo(48, 6);
  await ctx.window.waitForTimeout(300);
  const smallest = await rendered();
  expect([smallest.photo.geometry.crop, smallest.historyLength]).toEqual([before.photo.geometry.crop, before.historyLength]);
  expect(smallest.imageRect.width).toBeLessThan(crop.imageRect.width * 0.9);

  // AI Repaint and the cut-out have the photo where Crop has it, at its zoom.
  for (const page of lacks("stickerExtract") ? ["repaint"] : ["repaint", "cutout"]) {
    const { imageRect } = await pickTool(ctx.window, page);
    for (const key of ["x", "y", "width", "height"]) expect(imageRect[key], `${page}: ${key}`).toBeCloseTo(smallest.imageRect[key], 3);
  }
});

// The part of what is on screen that is in sight, on the page: not past the edges of
// the stage, nor under either panel.
async function inSight(label) {
  const { outputRect: r } = await rendered();
  const at = await viewport().boundingBox();
  const { clear } = await stageBox(ctx.window);
  const panel = await ctx.window.locator("[data-editor-wheel-scope='panel']").boundingBox();
  const left = Math.max(at.x + r.x, clear.x);
  const top = Math.max(at.y + r.y, at.y);
  const width = Math.min(at.x + r.x + r.width, panel.x) - left;
  const height = Math.min(at.y + r.y + r.height, at.y + at.height) - top;
  expect(Math.min(width, height), label).toBeGreaterThan(60);
  return { x: left + width / 2, y: top + height / 2 };
}

for (const [side, by] of [["right", -3000], ["left", 3000]]) {
  test(`a flick to the ${side}, and a zoom out after it, leave the picture where it can be taken hold of`, async () => {
    await open(photos.columns);
    await cropTo(0.5);
    await pickTool(ctx.window, "photo"); // with a panel on the right
    const { outputRect: fitted } = await expectFitted();
    await wheelSideways(by);
    await expect.poll(async () => Math.sign(Math.round((await state()).outputRect.x - fitted.x))).toBe(-Math.sign(by));
    await inSight("the flick");
    let last = await rendered();
    for (let i = 1; i <= 4; i++) {
      await ctx.window.mouse.wheel(0, 120);
      await expect.poll(async () => (await state()).outputRect.width).toBeLessThan(last.outputRect.width * 0.8);
      last = await rendered();
      await inSight(`${i} out`);
    }
    // By the hand it goes on from where it is.
    const dx = Math.sign(by) * 50;
    await dragBy(await inSight("to drag"), dx, 0);
    expectMoved(last.outputRect, (await rendered()).outputRect, dx, 0);
  });
}

test("in Crop a drag, Space and a sideways wheel still move the photo under the box, a step each", async () => {
  await open(photos.columns);
  let last = await cropTo(0.5);
  const gestures = {
    drag: async () => dragBy(await middle(), -60, 0),
    space: () => holdingSpace(async () => dragBy(await corner(), -30, 0)),
    wheel: () => wheelSideways(40),
    "wheel back": () => wheelSideways(-40),
  };
  for (const [name, by] of [["drag", -60], ["space", -30], ["wheel", -40], ["wheel back", 40]]) {
    await gestures[name]();
    await expect.poll(async () => (await state()).historyLength, name).toBe(last.historyLength + 1);
    const s = await rendered();
    expect(s.imageOffsetX - last.imageOffsetX, name).toBeCloseTo(by, 0);
    expect(s.cropRect, name).toEqual(last.cropRect);
    expect(s.viewTransform, name).toEqual(last.viewTransform);
    last = s;
  }
});

test("Space let go of in another window is not held any more", async () => {
  await open(photos.columns);
  await pickTool(ctx.window, "repaint");
  await ctx.window.keyboard.down("Space");
  await expect(viewport()).toHaveCSS("cursor", "grab");
  await ctx.window.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(viewport()).toHaveCSS("cursor", "default");
  await ctx.window.keyboard.up("Space");
});

test.describe("Cut Out Subject", () => {
  test.skip(lacks("stickerExtract"), "cutting a subject out is macOS-only for now");

  // The box drawn for the detection, on screen, and what the panel says of it.
  const marquee = () => viewport().locator('div[style*="dashed"]');
  const unlimited = () => ctx.window.getByText("Detects the cropped photo. Drag a box on the canvas to limit it.");
  async function expectMarquee(from, dx, dy) {
    await expect(ctx.window.getByText("Only inside the selection")).toBeVisible();
    const box = await marquee().boundingBox();
    expectMoved({ ...from, width: dx, height: dy }, box, 0, 0);
    return box;
  }

  test("a drag draws the box to detect in; with Space it moves the view; a double click fits it", async () => {
    await wideStage(ctx.window); // the box is drawn beside the middle of a photo that was moved
    await open(photos.columns);
    await cropTo(0.5);
    const before = await pickTool(ctx.window, "cutout");
    const fitted = await photoBox();
    await expect(unlimited()).toBeVisible();

    // Space: the view, and no box.
    await holdingSpace(async () => dragBy(await middle(), 60, 40));
    const moved = await photoBox();
    expectMoved(fitted, moved, 60, 40);
    await expect(unlimited()).toBeVisible();
    await expect(marquee()).toHaveCount(0);

    // Without it, a box where it was drawn, and no other view.
    const from = await middle(-40, -30);
    await dragBy(from, 80, 90);
    const drawn = await expectMarquee(from, 80, 90);
    expectMoved(moved, await photoBox(), 0, 0);

    // It stays on the photo as the view moves, and is not drawn over by a double
    // click with Space, which fits the view.
    await holdingSpace(async () => dragBy(await middle(), -25, 10));
    expectMoved(drawn, await marquee().boundingBox(), -25, 10);
    await holdingSpace(async () => {
      const { x, y } = await middle();
      await ctx.window.mouse.dblclick(x, y);
    });
    expectMoved(fitted, await photoBox(), 0, 0);
    expectMoved(drawn, await marquee().boundingBox(), -60, -40);

    // Nor is a double click without it a box: a click clears the one there is.
    await holdingSpace(async () => dragBy(await corner(), 30, 20));
    expectMoved(fitted, await photoBox(), 30, 20);
    const { x, y } = await middle();
    await ctx.window.mouse.dblclick(x, y);
    await expect(unlimited()).toBeVisible();
    expectMoved(fitted, await photoBox(), 0, 0);
    expect(edit(await rendered())).toEqual(edit(before));
  });
});

// ── What is put on it ────────────────────────────────────────────────────────

// The layer that `how` adds, as it is stored.
async function added(how) {
  const before = (await state()).leaves.length;
  await how();
  await expect.poll(async () => (await state()).leaves.length).toBe(before + 1);
  return (await rendered()).leaves.at(-1);
}
const textByButton = () => insertText(ctx.window);
const textByApi = () => ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("By the test"));
const fontSizeField = () => ctx.window.locator('[data-editor-section="Font"] input[type="number"]').first();

test("a new text lands in the middle of the crop, as large against it as on a whole photo", async () => {
  await open(photos.columns);
  const width = cropWidth(await cropTo(0.5));
  await pickTool(ctx.window, "none");
  await expectFitted();

  const byButton = await added(textByButton);
  const byApi = await added(textByApi);
  for (const layer of [byButton, byApi]) {
    expect(layer.anchor.u).toBeCloseTo(width / 2, 3);
    expect(Math.abs(layer.anchor.u - 0.25)).toBeLessThan(0.006);
    expect(layer.anchor.v).toBeCloseTo(0.5, 3);
    expect(layer.fontSize).toBeCloseTo(120 * width, 1);
    const s = await state();
    const at = await viewport().boundingBox();
    const box = await wrapper(layer.id).locator("div").first().boundingBox();
    expect(Math.abs(box.x + box.width / 2 - (at.x + s.outputRect.x + s.outputRect.width / 2))).toBeLessThan(2);
    expect(Math.abs(box.y + box.height / 2 - (at.y + s.outputRect.y + s.outputRect.height / 2))).toBeLessThan(2);
  }
  // The panel says 120, as it would on a whole photo.
  await ctx.window.evaluate((id) => window.__afterframeTest.selectLayers([id]), byButton.id);
  await expect(fontSizeField()).toHaveValue("120");
});

// Around what is on the stage, which is fitted to it with them.
async function setMargins(pad) {
  const margins = { top: 0, right: 0, bottom: 0, left: 0, ...pad };
  await ctx.window.evaluate((m) => window.__afterframeTest.setPad(m), margins);
  await expect.poll(async () => (await state()).board.size.pad).toEqual(margins);
  return expectFitted();
}

// The layer is seen in the middle of what the crop keeps of the photo, which with these
// margins is not the output's.
async function expectInThePhoto(id) {
  const { outputRect, outputContentRect } = await rendered();
  const at = await viewport().boundingBox();
  const box = await wrapper(id).locator("div").first().boundingBox();
  const offMiddle = (r) => Math.hypot(
    box.x + box.width / 2 - (at.x + r.x + r.width / 2), box.y + box.height / 2 - (at.y + r.y + r.height / 2),
  );
  expect(offMiddle(outputContentRect)).toBeLessThan(3);
  expect(offMiddle(outputRect)).toBeGreaterThan(20);
}

test("with a margin below it a new text lands in the middle of the photo, however it is added", async () => {
  await open(photos.columns);
  await pickTool(ctx.window, "none");
  await setMargins({ bottom: 0.3 });
  for (const how of [textByButton, textByApi]) {
    const { historyIndex } = await state();
    const layer = await added(how);
    expect(layer.anchor).toEqual({ u: 0.5, v: 0.5 });
    await expectInThePhoto(layer.id);
    const s = await state();
    expect(s.selectedIds).toEqual([layer.id]);
    expect(s.historyIndex).toBe(historyIndex + 1);
  }
  // A preset is a look for the text selected, which stays where it is.
  const { leaves: layers, historyIndex, selectedIds: [id] } = await state();
  await ctx.window.locator('[data-text-preset="Noir"]').click();
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
  const s = await rendered();
  expect(s.leaves).toHaveLength(layers.length);
  // Noir's own look (textState.js).
  expect(leafOf(s, id)).toMatchObject({ anchor: { u: 0.5, v: 0.5 }, fontFamily: "Playfair Display", italic: true, fillColor: "#efe8da" });
  await expectInThePhoto(id);
  // Taken back: the next new text starts from the look chosen last (text/textStyleMemory.js).
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect(fontSizeField()).toHaveValue("120");
});

test("with margins around a crop that is off centre a new text lands in the crop's middle, as large against the output as ever", async () => {
  await open(photos.columns);
  await cropTo(0.5);
  await pickTool(ctx.window, "none");
  const { photo: { geometry: { crop } } } = await setMargins({ left: 0.4, bottom: 0.3 });
  expect(Math.abs(crop.cx - 0.25)).toBeLessThan(0.006);
  const layer = await added(textByButton);
  expect(layer.anchor.u).toBeCloseTo(crop.cx, 9);
  expect(layer.anchor.v).toBeCloseTo(crop.cy, 9);
  await expectInThePhoto(layer.id);
  await expect(fontSizeField()).toHaveValue("120");
});

test("with margins around a straightened crop a new text lands in the crop's middle, on screen and in the file", async () => {
  await open(photos.large);
  await cropTo(0.5);
  await cropToHeight(0.6);
  await dragBy(await middle(), -40, -25); // off the photo's edges
  await straighten();
  await pickTool(ctx.window, "none");
  const s = await setMargins({ left: 0.4, bottom: 0.3 });
  expect(Math.hypot(s.photo.geometry.crop.cx - 0.5, s.photo.geometry.crop.cy - 0.5)).toBeGreaterThan(0.02);
  const layer = await added(() => insertText(ctx.window, "New Text"));
  // The photo is turned about the crop's middle, which is on the same of its px at any angle.
  expect(layer.anchor.u).toBeCloseTo(s.photo.geometry.crop.cx, 9);
  expect(layer.anchor.v).toBeCloseTo(s.photo.geometry.crop.cy, 9);
  await expectInThePhoto(layer.id);

  // White on grey there; the margins are white too.
  const { outputRect: out, outputContentRect: content } = await state();
  const x0 = (content.x - out.x) / out.width, x1 = x0 + content.width / out.width;
  const y0 = (content.y - out.y) / out.height, y1 = y0 + content.height / out.height;
  const saved = await save("text-in-margins.jpg");
  const ink = find(saved.at, ([r, g, b]) => Math.min(r, g, b) > 200, { x0: x0 + 0.02, x1: x1 - 0.02, y0: y0 + 0.02, y1: y1 - 0.02 });
  expect(ink.count).toBeGreaterThan(50);
  expect(Math.abs(ink.x - (x0 + x1) / 2)).toBeLessThan(0.03);
  expect(Math.abs(ink.y - (y0 + y1) / 2)).toBeLessThan(0.03);
});

test("a pasted text stays on the output: beside the copied one, or in the middle of another crop", async () => {
  await open(photos.columns);
  await cropTo(0.5);
  await pickTool(ctx.window, "none");
  const { id } = await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("Copied"));
  await expect.poll(async () => (await state()).selectedIds).toEqual([id]);
  await ctx.window.keyboard.press("ControlOrMeta+c");
  const paste = async () => {
    const before = (await state()).leaves.length;
    await ctx.window.keyboard.press("ControlOrMeta+v");
    await expect.poll(async () => (await state()).leaves.length).toBe(before + 1);
    const s = await rendered();
    return s.displayLayers.at(-1);
  };
  const beside = await paste();
  expect(beside.x).toBeCloseTo(0.52, 3);
  expect(beside.y).toBeCloseTo(0.52, 3);

  // Back to the whole photo, then its right half: the copied text is a quarter
  // across the photo, off that half.
  for (let i = (await state()).historyIndex; i > 0; i--) await undo();
  await expect.poll(async () => (await state()).historyIndex).toBe(0);
  await pickTool(ctx.window, "crop");
  await cropTo(0.5, "right");
  await pickTool(ctx.window, "none");
  const pasted = await paste();
  expect(pasted.x).toBeCloseTo(0.5, 3);
  expect(pasted.y).toBeCloseTo(0.5, 3);
  const s = await state();
  expect(s.leaves.at(-1).anchor.u).toBeGreaterThan(0.7);
  const at = await viewport().boundingBox();
  const box = await wrapper(pasted.id).locator("div").first().boundingBox();
  const middle = { x: box.x + box.width / 2 - at.x, y: box.y + box.height / 2 - at.y };
  expect(middle.x).toBeGreaterThan(s.outputRect.x);
  expect(middle.x).toBeLessThan(s.outputRect.x + s.outputRect.width);
  expect(middle.y).toBeGreaterThan(s.outputRect.y);
  expect(middle.y).toBeLessThan(s.outputRect.y + s.outputRect.height);
});

// Crop's square is of the 2200 px preview. In the pixels of the larger
// photo it is one off, which was half a pixel of white along two edges.
for (const [name, size] of [["marker", [1000, 1000]], ["large", [2801, 2800]]]) {
  test(`a square crop on a square canvas saves as the crop, with no white beside it: the ${name} photo`, async () => {
    await open(photos[name]);
    await ctx.window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
    await expect.poll(async () => (await state()).photo.geometry.aspect).toBe("1:1");
    await pickTool(ctx.window, "artboard");
    await ctx.window.locator("[data-frame-aspect]").getByRole("button", { name: "1:1" }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe("1:1");
    const s = await expectFitted();
    // Where the output is drawn: the photo fills it.
    for (const key of ["x", "y", "width", "height"]) expect(s.outputContentRect[key]).toBeCloseTo(s.stageRect[key], 6);
    const at = await captureComposed(ctx.app, ctx.window);
    const { width, height, at: inFile } = await save(`square-${name}.jpg`);
    expect([width, height]).toEqual(size);
    for (const [fx, fy] of [[0.01, 0.5], [0.99, 0.5], [0.5, 0.01], [0.5, 0.99]]) {
      expect(isGrey(at(fx, fy), GREY), `shown ${fx}, ${fy}: ${at(fx, fy)}`).toBe(true);
    }
    const last = 1 - 1e-5;
    for (const [fx, fy] of [[0, 0.5], [last, 0.5], [0.5, 0], [0.5, last]]) {
      expect(isGrey(inFile(fx, fy), GREY), `saved ${fx}, ${fy}: ${inFile(fx, fy)}`).toBe(true);
    }
  });
}

async function blurBackground() {
  await ctx.window.locator('[data-bg-mode="blur"]').click();
  await expect.poll(async () => (await state()).board.fill?.mode).toBe("blur");
  await expect(ctx.window.locator("[data-frame-background]")).toHaveCount(1);
}

test("without margins round corners have the background behind them, on screen as in the file; with square ones there is the photo alone", async () => {
  await open(photos.marker);
  await cropTo(0.5);
  await pickTool(ctx.window, "artboard");
  await blurBackground();
  // The artboard has them: the photo is as grey as it is, what is beside its corner
  // is not, and there is a shadow under it.
  const { outputRect: out, outputContentRect: content } = await expectFitted();
  await expectArtboard();
  const shown = await captureComposed(ctx.app, ctx.window);
  const onScreen = (x, y) => shown((x - out.x) / out.width, (y - out.y) / out.height);
  const left = content.x, bottom = content.y + content.height, across = content.x + content.width / 2;
  expect(isGrey(onScreen(across, bottom - 3), GREY), `the photo: ${onScreen(across, bottom - 3)}`).toBe(true);
  expect(onScreen(left + 1, bottom - 1)[0], "beside the photo's corner").toBeLessThan(GREY - 12);
  expect(onScreen(across, bottom + 3)[0], "the shadow").toBeLessThan(onScreen(out.x + 3, out.y + 3)[0] - 12);

  // The margins gone: the photo fills the output, and is as round as it was.
  await ctx.window.evaluate(() => window.__afterframeTest.setPad({}));
  await expect.poll(async () => (await state()).board.size.pad).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  const round = await expectFitted();
  await expectArtboard();
  for (const key of ["x", "y", "width", "height"]) expect(round.outputContentRect[key]).toBeCloseTo(round.stageRect[key], 6);
  expect(round.photo.style).toEqual({ radius: 15, shadow: 45 });
  await expect(ctx.window.locator('[data-frame-background="blur"]')).toHaveCount(1);
  await expect(ctx.window.locator("[data-frame-photo]")).toHaveCount(1);
  // One px of the screen in from the two corners at the bottom, and from the middles of the sides.
  const [dx, dy] = [1 / round.outputRect.width, 1 / round.outputRect.height];
  const corners = [[dx, 1 - dy], [1 - dx, 1 - dy]];
  const sides = [[0.5, dy], [0.5, 1 - dy], [dx, 0.5], [1 - dx, 0.5]];
  const expectRound = (at, where) => {
    for (const [fx, fy] of corners) expect(at(fx, fy)[0], `${where}, the corner ${fx}, ${fy}`).toBeLessThan(GREY - 12);
    for (const [fx, fy] of sides) expect(isGrey(at(fx, fy), GREY), `${where}, ${fx}, ${fy}: ${at(fx, fy)}`).toBe(true);
  };
  expectRound(await captureComposed(ctx.app, ctx.window), "on screen");
  expectRound((await save("round.jpg")).at, "in the file");

  // Square, there is no frame, whatever the shadow: what the stage's picture of the photo is
  // shown in, up to the viewport, has neither corners nor a shadow.
  const photoWindow = () => ctx.window.evaluate(() => {
    const seen = { corners: false, shadow: false };
    const viewport = document.querySelector("[data-editor-viewport]");
    for (let el = viewport.querySelector("[data-plan-canvas]"); el && el !== viewport; el = el.parentElement) {
      const { borderTopLeftRadius, boxShadow } = getComputedStyle(el);
      seen.corners ||= borderTopLeftRadius !== "0px";
      seen.shadow ||= boxShadow !== "none";
    }
    return seen;
  });
  await clearToasts(); // of the save, over the panel in a small window
  await pickTool(ctx.window, "photo");
  const radius = ctx.window.getByTestId("frame-photo-radius");
  await radius.fill("0");
  await radius.dispatchEvent("pointerup"); // let go of: a step
  await expect.poll(async () => (await state()).photo.style).toEqual({ radius: 0, shadow: 45 }); // for when there are margins again
  const s = await expectFitted();
  expect(s.outputRect).toEqual(s.outputContentRect);
  await expect(ctx.window.locator("[data-frame-background]")).toHaveCount(0);
  await expect(ctx.window.locator("[data-frame-photo]")).toHaveCount(0);
  expect(await photoWindow()).toEqual({ corners: false, shadow: false });
  const bare = await captureComposed(ctx.app, ctx.window);
  for (const [fx, fy] of [[0.003, 0.003], [0.003, 0.997], [0.997, 0.997], [0.5, 0.997]]) {
    expect(isGrey(bare(fx, fy), GREY), `${fx}, ${fy}: ${bare(fx, fy)}`).toBe(true);
  }
  const { at } = await save("square.jpg");
  expect(isGrey(at(0, 0), GREY), `${at(0, 0)}`).toBe(true);
});

test("a background made of the photo is only drawn at the size it is shown", async () => {
  await open(photos.marker);
  await pickTool(ctx.window, "artboard");
  await blurBackground();
  // A view to leave behind, zoomed in. Crop's zoom is none: the frame is laid
  // out the same at any.
  const { outputRect: fitted } = await pickTool(ctx.window, "repaint");
  const { x, y } = await middle();
  await ctx.window.mouse.move(x, y);
  for (let i = 0; i < 3; i++) await ctx.window.mouse.wheel(0, -120);
  await expect.poll(async () => (await state()).outputRect.width / fitted.width).toBeGreaterThan(1.2);
  await rendered();
  // Drawing it starts with its size.
  await ctx.window.evaluate(() => {
    const { prototype } = HTMLCanvasElement;
    const width = Object.getOwnPropertyDescriptor(prototype, "width");
    const widths = [];
    window.__frameWidths = { widths, restore: () => Object.defineProperty(prototype, "width", width) };
    Object.defineProperty(prototype, "width", {
      ...width,
      set(value) {
        if (this.dataset.frameBackground) widths.push(value);
        width.set.call(this, value);
      },
    });
  });
  try {
    await pickTool(ctx.window, "artboard");
    const { outputRect } = await expectFitted();
    const { widths, dpr } = await ctx.window.evaluate(() => ({ widths: window.__frameWidths.widths, dpr: devicePixelRatio }));
    // It was drawn at the size of the view left behind first.
    expect([...new Set(widths)]).toEqual([Math.round(outputRect.width * dpr)]);
  } finally {
    await ctx.window.evaluate(() => {
      window.__frameWidths.restore();
      delete window.__frameWidths;
    });
  }
});

test("a template's text goes in the middle of the crop, on screen and in the file", async () => {
  const detail = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photos.exif);
  await open(detail);
  await cropTo(0.5);
  await pickTool(ctx.window, "artboard");
  const exifText = async () => (await state()).leaves.find((l) => ofFrame(l) && l.type === "text");
  await expect.poll(async () => {
    await ctx.window.evaluate(() => window.__afterframeTest.applyFramePreset("overlay-exif"));
    return !!(await exifText());
  }, { timeout: 30_000 }).toBe(true);
  const text = await exifText();
  // A quarter across the whole photo, which is the middle of the crop.
  const { photo: { geometry: { crop } } } = await rendered();
  const { x } = await laidOnPhoto(ctx.window, text.id);
  expect(Math.abs(crop.cx + (x - 0.5) * crop.w - 0.25)).toBeLessThan(0.02);
  const s = await expectFitted();
  expect(Math.abs(s.displayLayers.find((l) => l.id === text.id).x - 0.5)).toBeLessThan(0.02);

  await ctx.window.evaluate(() => window.__afterframeTest.selectLayers([]));
  await ctx.window.evaluate(() => document.fonts.ready.then(() => undefined));
  // The grey under the template's wash is below 85 there, the logo above.
  const band = { y0: 0.905, y1: 0.985 };
  const ink = ([r, g, b]) => Math.min(r, g, b) > 120;
  await expect.poll(async () => find(await captureComposed(ctx.app, ctx.window), ink, band).count).toBeGreaterThan(50);
  // Each picture read at its own px, a sample a px: the screen's band at the output's px,
  // the file's at the file's. find's 320 × 320 grid falls a column every 3.75 px of the
  // 1200 px file, whose letters' strokes are about 2 px since R5's C1 draws them as light
  // as the page does, so which strokes it hits, not where the words are, moved the middle
  // it found. In GitHub's 1024 × 681 window `saved.x - shown.x` read 0.0187 on the Mac and
  // 0.0216 on GitHub's runner, over 0.02: the file 0.0088 right of its own px's reading
  // (0.50708 for 0.49825), the screen 0.0029 left (0.48836 for 0.49125), with the stage's
  // words where the file has them (their ink 83.6 to 265.7 css px of the 350.3 px output,
  // the file's 83.3 to 266.7 at that size). The file's words a px left read 0.0019, the
  // stage's a css px left 0.0207, windows 679 to 686 css px tall 0.0025 to 0.0187. At
  // their own px: 0.0070 there (0.0099 with the stage's words a css px left), -0.0002 at
  // 1024 × 684, -0.0014 to -0.0028 in the default window, 0.0080 with the layers panel
  // open. The file's count is of its px now (3500 there, 2292 of the grid's samples), so
  // its floor is 75, the grid's 50 (its 320 × 320 samples over the band's 1200 × 128 px).
  const { box, dpr } = await ctx.window.evaluate(() => ({ box: window.__afterframeTest.getState().outputContentRect, dpr: devicePixelRatio }));
  const shown = find(await captureComposed(ctx.app, ctx.window), ink, { ...band, nx: Math.round(box.width * dpr), ny: Math.round(box.height * dpr * (band.y1 - band.y0)) });
  const file = await save("overlay-exif.jpg");
  const saved = find(file.at, ink, { ...band, nx: file.width, ny: Math.round(file.height * (band.y1 - band.y0)) });
  expect(saved.count).toBeGreaterThan(75);
  expect(Math.abs(shown.x - 0.5)).toBeLessThan(0.02);
  expect(Math.abs(saved.x - shown.x)).toBeLessThan(0.02);
  expect(Math.abs(saved.y - shown.y)).toBeLessThan(0.01);
});

test("a text behind something is cut where the crop has it", async () => {
  await open(photos.marker);
  // Far on the photo's left half, near on its right one.
  const depth = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000000" } })
    .composite([{ input: await sharp({ create: { width: 32, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer(), left: 32, top: 0 }])
    .png().toBuffer();
  await ctx.window.evaluate((url) => window.__afterframeTest.loadTestDepth(url), `data:image/png;base64,${depth.toString("base64")}`);
  await cropTo(0.75);
  await clickDone();
  const { id } = await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("MMMM"));
  await rendered();
  const behind = async (occlusion) => {
    await ctx.window.evaluate((layer) => {
      window.__afterframeTest.putLayers([layer]);
      window.__afterframeTest.selectLayers([]);
    }, {
      id, type: "text", text: "MMMM", anchor: { u: 0.375, v: 0.5 }, occlusion, rotation: 0, opacity: 100, align: "center",
      fontFamily: "Plus Jakarta Sans", fontSize: 300, fontWeight: 400, fillMode: "solid", fillColor: "#ff0000", fillOpacity: 100,
      bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false,
    });
    await rendered();
  };
  await behind(0.5);
  // Behind the subject on the stage (R5's C4: the layer canvas's occlusion, getLayerMask).
  await expect.poll(() => ctx.window.evaluate((given) => window.__afterframeTest.getLayerMask(given).then((mask) => !!mask), id)).toBe(true);
  await ctx.window.evaluate(() => document.fonts.load('400 300px "Plus Jakarta Sans"', "MMMM"));

  // The edge is in the middle of the photo: two thirds across the crop.
  const red = ([r, g, b]) => r > 170 && g < 90 && b < 90;
  const sides = (at) => ({ left: find(at, red, { x1: 0.63 }).count, right: find(at, red, { x0: 0.71 }).count });
  await expect.poll(async () => {
    const { left, right } = sides(await captureComposed(ctx.app, ctx.window));
    return left > 500 && right === 0;
  }, { timeout: 10_000 }).toBe(true);
  const saved = sides((await save("depth.png")).at);
  expect(saved.left).toBeGreaterThan(500);
  expect(saved.right).toBe(0);

  // In front of everything, it reaches past the edge.
  await behind(1);
  await expect.poll(async () => sides(await captureComposed(ctx.app, ctx.window)).right).toBeGreaterThan(200);
});

test("looking at a text in a crop changes nothing: a click on it, into it and out, into its size and out", async () => {
  await open(photos.columns);
  await cropTo(0.5);
  await pickTool(ctx.window, "none");
  const { id } = await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("Harbour"));
  await expect.poll(async () => (await state()).selectedIds).toEqual([id]);
  // A step to redo, which any new one would cut off.
  await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("Later"));
  await expect.poll(async () => (await state()).leaves.length).toBe(2);
  await undo();
  await expect.poll(async () => (await state()).leaves.length).toBe(1);
  const edits = async () => {
    const s = await rendered();
    return { leaves: comparable(s), historyIndex: s.historyIndex, historyLength: s.historyLength };
  };
  const before = await edits();
  expect(before.historyIndex).toBe(before.historyLength - 2);

  const hotspot = ctx.window.locator("[data-editor-photo-pan-hotspot='true']");
  const box = await hotspot.boundingBox();
  const clickOff = () => hotspot.click({ position: { x: box.width * 0.95, y: box.height * 0.97 } });
  await clickOff();
  await inPanel("photo"); // the photo is selected in its place
  await wrapper(id).locator("div").first().click();
  await expect.poll(async () => (await state()).selectedIds).toEqual([id]);
  expect(await edits()).toEqual(before);

  await wrapper(id).locator("div").first().dblclick();
  await expect(ctx.window.locator("[contenteditable]")).toBeVisible();
  await clickOff();
  await expect(ctx.window.locator("[contenteditable]")).toHaveCount(0);
  expect(await edits()).toEqual(before);

  await ctx.window.evaluate((x) => window.__afterframeTest.selectLayers([x]), id);
  const size = ctx.window.locator('[data-editor-section="Font"] input[type="number"]').first();
  await size.click();
  await expect(size).toBeFocused();
  await ctx.window.locator('[data-editor-section="Font"]').getByText("Font", { exact: true }).first().click();
  await expect(size).not.toBeFocused();
  expect(await edits()).toEqual(before);
  // A panel edit lands in the history a moment later; redo would land it first
  // and find nothing to redo.
  await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await state()).leaves.length).toBe(2);
  const after = await edits();
  expect(after.historyLength).toBe(before.historyLength);
  expect(after.leaves[0]).toEqual(before.leaves[0]);
});

// ── The LUT's page ───────────────────────────────────────────────────────────

test.describe("the LUT's page", () => {
  test.skip(process.platform !== "darwin", "LUTs are macOS-only for now");

  // Half as bright, and as it is.
  const cube = (f) => {
    const rows = [];
    for (const b of [0, 0.5, 1]) for (const g of [0, 0.5, 1]) for (const r of [0, 0.5, 1]) {
      rows.push([r, g, b].map((v) => f(v).toFixed(6)).join(" "));
    }
    return `LUT_3D_SIZE 3\n${rows.join("\n")}\n`;
  };
  // In a pack of its own: a LUT used before is under Recently used as well.
  const cell = (name) => ctx.window.locator(`[data-lut-cell][data-lut-group-key*='|'][data-lut-name='${name}']`);
  const lutState = () => ctx.window.evaluate(() => window.__afterframeTest.getLutState());

  test.beforeAll(async () => {
    const pack = path.join(tmp, "Done Pack");
    fs.mkdirSync(pack);
    fs.writeFileSync(path.join(pack, "Half.cube"), cube((v) => v / 2));
    fs.writeFileSync(path.join(pack, "Same.cube"), cube((v) => v));
    fs.writeFileSync(path.join(pack, "Quarter.cube"), cube((v) => v / 4));
    const { imported } = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), pack);
    expect(imported).toHaveLength(3);
  });

  async function pickLutPage() {
    const s = await pickTool(ctx.window, "lut");
    await ctx.window.evaluate(() => window.__afterframeTest.refreshLuts());
    await expect(cell("Half")).toHaveCount(1, { timeout: 10_000 });
    return s;
  }
  async function gradeHalf() {
    await cell("Half").click();
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
    await ctx.window.getByTestId("lut-strength").fill("100"); // it starts at the strength last set
  }
  const shows = (fx, fy, grey, label) => expect.poll(async () => {
    const pixel = (await captureComposed(ctx.app, ctx.window))(fx, fy);
    return isGrey(pixel, grey) ? "as it should" : `${pixel}`;
  }, { message: label, timeout: 10_000 }).toBe("as it should");

  test("it shows the cropped half too, graded", async () => {
    await open(photos.columns);
    await cropTo(0.5);
    await pickLutPage();
    const s = await expectFitted();
    expect(s.outputRect).toEqual(s.outputContentRect);
    await shows(0.25, 0.5, 10, "left, not graded");
    await shows(0.75, 0.5, 90, "right, not graded");
    await gradeHalf();
    await shows(0.75, 0.5, 45, "right, graded");
  });

  test("a drag on the photo, or with Space, moves the view, and what is saved stays; it is there with the page closed too", async () => {
    await open(photos.columns);
    await cropTo(0.5);
    await pickLutPage();
    const before = await expectFitted();
    const saved = await save("before-drag.png");

    await dragBy(await middle(), 60, 40);
    const dragged = await rendered();
    expect(dragged.viewTransform.x - before.viewTransform.x).toBeCloseTo(60, 0);
    expect(dragged.viewTransform.y - before.viewTransform.y).toBeCloseTo(40, 0);
    expectMoved(before.outputRect, dragged.outputRect, 60, 40);
    await holdingSpace(async () => dragBy(await corner(), -20, 15));
    const spaced = await rendered();
    expectMoved(dragged.outputRect, spaced.outputRect, -20, 15);
    expect(edit(spaced)).toEqual(edit(before));
    const after = await save("after-drag.png");
    expect([after.width, after.height]).toEqual([saved.width, saved.height]);
    expect(after.pixels.equals(saved.pixels)).toBe(true);

    expect((await pickTool(ctx.window, "photo")).viewTransform).toEqual(spaced.viewTransform);
    expect((await pickTool(ctx.window, "lut")).viewTransform).toEqual(spaced.viewTransform);
    const { x, y } = await middle(40, 55);
    await ctx.window.mouse.dblclick(x, y);
    expect(edit(await expectFitted())).toEqual(edit(before));
  });

  test("a LUT's thumbnail is of the crop, and of the whole photo again after an undo", async () => {
    await open(photos.columns);
    await cropTo(0.5);
    await pickLutPage();
    // Its shape, and its grey a fifth and four fifths across.
    const thumb = () => cell("Same").evaluate(async (el) => {
      const img = el.querySelector("img");
      if (!img?.naturalWidth) return null;
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext("2d");
      context.drawImage(img, 0, 0);
      const at = (fx) => context.getImageData(Math.floor(fx * canvas.width), Math.floor(canvas.height / 2), 1, 1).data[0];
      return { aspect: Math.round((canvas.width / canvas.height) * 20) / 20, greys: [at(0.2), at(0.8)] };
    });
    await cell("Same").scrollIntoViewIfNeeded();
    const expectThumb = (aspect, greys) => expect.poll(async () => {
      const t = await thumb();
      return !!t && t.aspect === aspect && t.greys.every((v, i) => Math.abs(v - greys[i]) <= 10);
    }, { timeout: 15_000 }).toBe(true);
    await expectThumb(0.75, [10, 90]);
    await undo();
    await expect.poll(async () => cropWidth(await state())).toBeCloseTo(1, 3);
    await expectThumb(1.5, [10, 250]);
    expect((await state()).panel).toBe("lut");
  });

  test("the sharp picture is never seen graded otherwise than the preview, for a single frame", async () => {
    await open(photos.detail);
    await cropTight();
    await pickLutPage();
    await expectFitted();
    await expectRoi();

    // The grey in the middle of the crop, as it is seen in each frame while
    // `gesture` goes on and until the sharp picture is there again, graded by the
    // LUT chosen then (`plain`: by none): what it is of, without repeats.
    const GREYS = { photo: GREY, Half: GREY / 2, Quarter: GREY / 4 };
    const nameOf = (grey) => (grey === null ? "no crop"
      : Object.keys(GREYS).find((name) => Math.abs(GREYS[name] - grey) <= 5) ?? `grey ${grey}`);
    const seenWhile = async (gesture, { plain = false } = {}) => {
      await ctx.window.evaluate(() => {
        const watch = { on: true, greys: [] };
        const frame = () => {
          if (!watch.on) return;
          watch.greys.push(window.__afterframeTest.sampleVisiblePixel(0.5, 0.5)?.[0] ?? null);
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
        window.__frameWatch = watch;
      });
      try {
        await twoFrames();
        await gesture();
        await expectRoi(plain ? null : (await lutState()).lut.id);
      } finally {
        await ctx.window.evaluate(() => { window.__frameWatch.on = false; });
      }
      const names = (await ctx.window.evaluate(() => window.__frameWatch.greys)).map(nameOf);
      return names.filter((name, i) => name !== names[i - 1]);
    };
    const undoLut = () => ctx.window.evaluate(() => window.__afterframeTest.undo());

    expect(await seenWhile(() => cell("Half").click())).toEqual(["photo", "Half"]);
    expect((await lutState()).lut.strength).toBe(1);
    // As sharp as without one.
    const shown = contrast(await captureComposed(ctx.app, ctx.window));
    const inFile = contrast((await save("detail-graded.png")).at);
    expect(shown, `shown ${shown}, in the file ${inFile}`).toBeGreaterThan(0.3 * inFile);

    expect(await seenWhile(() => cell("Quarter").click())).toEqual(["Half", "Quarter"]);
    const strength = ctx.window.getByTestId("lut-strength");
    expect(await seenWhile(() => strength.fill("0"), { plain: true })).toEqual(["Quarter", "photo"]);
    expect(await seenWhile(() => strength.fill("100"))).toEqual(["photo", "Quarter"]);
    await ctx.window.getByTestId("lut-compare").hover();
    expect(await seenWhile(() => ctx.window.mouse.down(), { plain: true })).toEqual(["Quarter", "photo"]);
    expect(await seenWhile(() => ctx.window.mouse.up())).toEqual(["photo", "Quarter"]);
    expect(await seenWhile(undoLut)).toEqual(["Quarter", "Half"]);
    expect(await seenWhile(undoLut, { plain: true })).toEqual(["Half", "photo"]);

    // The picture graded first, and then the sharp one: of another crop, on the way
    // in from Crop.
    expect(await seenWhile(() => cell("Half").click())).toEqual(["photo", "Half"]);
    const before = await roi();
    await pickTool(ctx.window, "crop");
    await ctx.window.getByRole("slider", { name: /image scale/i }).focus();
    for (let i = 0; i < 5; i++) await ctx.window.keyboard.press("PageDown");
    await expect.poll(async () => (await state()).imageZoom).toBeLessThan(13);
    await rendered();
    expect(await seenWhile(() => pickTool(ctx.window, "lut"))).toEqual(["no crop", "Half"]);
    expect((await roi()).key).not.toBe(before.key);
  });

  test("no sharp picture is graded while the pointer holds the view", async () => {
    await open(photos.detail);
    await cropTight();
    await pickLutPage();
    await expectFitted();
    await cell("Half").click();
    await expect.poll(async () => (await lutState()).lut?.name).toBe("Half");
    const half = (await lutState()).lut.id;
    const { key } = await expectRoi(half);
    await holdingTheView(async () => {
      await ctx.window.keyboard.press("ArrowRight");
      await expect.poll(async () => (await lutState()).lut.name).toBe("Quarter");
      await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
      await ctx.window.waitForTimeout(800); // graded by now, were it not held
      expect(await roi()).toMatchObject({ shown: false, key });
    });
    await expectRoi((await lutState()).lut.id);
  });

  test("with a frame it shows the artboard: the margins, the graded photo, the layers as they are", async () => {
    await open(photos.marker);
    await cropTo(0.5);
    await pickTool(ctx.window, "artboard");
    await ctx.window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(async () => (await state()).board.size.pad.bottom).toBeGreaterThan(0.05);
    await pickTool(ctx.window, "none");
    await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("On the photo"));
    await expect.poll(async () => (await state()).leaves.length).toBe(1);
    const before = await expectFitted();
    await expect(ctx.window.locator("[data-editor-layer-wrapper]")).toHaveCount(1);

    await pickLutPage();
    const s = await expectFitted();
    expect(s.outputRect).toEqual(before.outputRect);
    expect(s.outputContentRect).toEqual(before.outputContentRect);
    expect(s.outputRect.height).toBeGreaterThan(s.outputContentRect.height + 20);
    await expect(ctx.window.locator("[data-editor-layer-wrapper]")).toHaveCount(1);
    const photoY = s.outputContentRect.height / s.outputRect.height;
    // How white the photo is, place by place (the least of r, g and b). The words are the only
    // white on it.
    const whiteness = async () => {
      // Drawn at the size it is shown at: stretched to it for a moment as the page opens.
      await expect.poll(() => ctx.window.evaluate(() => {
        const { getLayerCanvas, getPlanCanvas } = window.__afterframeTest;
        return !!getLayerCanvas()?.settled && getPlanCanvas().settled;
      }), { timeout: 10_000 }).toBe(true);
      await twoFrames();
      const at = await captureComposed(ctx.app, ctx.window);
      return Array.from({ length: 640 * 640 }, (_, i) => Math.min(...at((i % 640 + 0.5) / 640, ((Math.floor(i / 640) + 0.5) / 640) * photoY * 0.95)));
    };
    await shows(0.2, photoY * 0.2, GREY, "the photo");
    await shows(0.5, (1 + photoY) / 2, 255, "the margin");
    const plain = await whiteness();
    expect(plain.filter((v) => v === 255).length, "the words").toBeGreaterThan(100);
    await gradeHalf();
    await shows(0.2, photoY * 0.2, GREY / 2, "the graded photo");
    // The words white where they were, and nowhere else. Not how many places are nearly white: a
    // letter's rim has some of the photo in it, which is darker now. A place that is 255 over GREY
    // is covered .996 at the least, which over half of GREY is 254.2: 254 is the least read in
    // windows from 480 to 684 high at a density of 1, and from 480 to 890 at 2. And with a darker
    // photo under the same words no place is lighter than it was.
    const graded = await whiteness();
    const gone = plain.filter((v, i) => v === 255 && graded[i] < 254).length;
    const come = graded.filter((v, i) => v > plain[i]).length;
    expect({ gone, come }, "the words, not graded").toEqual({ gone: 0, come: 0 });
    await ctx.window.getByTestId("lut-strength").fill("50");
    await ctx.window.getByTestId("lut-strength").dispatchEvent("pointerup"); // let go of: a step
    await shows(0.2, photoY * 0.2, GREY * 0.75, "the photo at half strength");
    await shows(0.5, (1 + photoY) / 2, 255, "the margin, not graded");

    const inLut = await rendered();
    const back = await pickTool(ctx.window, "artboard");
    expect(back.board.size.pad).toEqual(before.board.size.pad);
    expect(back.board.fill).toEqual(before.board.fill);
    expect(comparable(back)).toEqual(comparable(before));
    expect([back.historyIndex, back.historyLength]).toEqual([inLut.historyIndex, inLut.historyLength]);
  });

  test("with a camera it shows the camera, the photo on its display graded", async () => {
    await open(photos.columns);
    await cropTo(0.5);
    await pickTool(ctx.window, "artboard");
    await ctx.window.evaluate(() => window.__afterframeTest.applyFramePreset("camera-screen"));
    await expect.poll(async () => mockupOf(await state())?.layout).toBe("screen");
    const camera = ctx.window.locator('[data-frame-mockup][data-mockup-ready="true"]');
    await expect(camera).toHaveCount(1);
    // In the display's middle, off what is read of it below.
    await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("I"));
    await expect(ctx.window.locator("[data-editor-layer-wrapper]")).toHaveCount(1);
    const framed = await expectFitted();
    expect(framed.outputRect.width).toBeGreaterThan(framed.outputContentRect.width + 20);

    await pickLutPage();
    const s = await expectFitted();
    expect(s.outputRect).toEqual(framed.outputRect);
    expect(s.outputContentRect).toEqual(framed.outputContentRect);
    await expect(camera).toBeVisible();
    await expect(ctx.window.locator("[data-editor-layer-wrapper]")).toHaveCount(1);
    // A little right of the display's middle, where the crop's two columns meet.
    const { outputRect: out, outputContentRect: content } = s;
    const onDisplay = [(content.x + 0.6 * content.width - out.x) / out.width, (content.y + 0.5 * content.height - out.y) / out.height];
    const margin = async () => (await captureComposed(ctx.app, ctx.window))(0.01, 0.01);
    const before = await margin();
    expect(Math.min(...before)).toBeGreaterThan(220);
    await shows(...onDisplay, 90, "the photo");
    await gradeHalf();
    await shows(...onDisplay, 45, "the graded photo");
    await ctx.window.getByTestId("lut-strength").fill("50");
    await shows(...onDisplay, 67, "the photo at half strength");
    expect(await margin()).toEqual(before);

    await pickTool(ctx.window, "artboard");
    await expect(camera).toBeVisible();
    await expectFitted();
    await shows(...onDisplay, 67, "with the page closed too");
  });
});
