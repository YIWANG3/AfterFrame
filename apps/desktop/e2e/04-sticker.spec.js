// Cut Out Subject — exercises the flow end-to-end.
// On macOS 14+ the extract-sticker tool runs for real and we verify a
// sticker lands in the library. On other systems we skip gracefully. The tool
// comes from `npm run build:native`; a missing build fails rather than skips.
// What the detection is given, the part of the photo that is selected the way
// it is on screen, is looked at in the last part, where the main process only
// records it.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const crypto = require("node:crypto");
const sharp = require("sharp");
const { launchApp, closeApp, closeEditor, openEditorOn, insert, lacks, onMacOS14, pickTool } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");
const { stageBox } = require("./helpers/stage");
const { ensureFixture } = require("./fixtures/make-fixture");

test.describe("Cut Out Subject", () => {
  test.skip(lacks("stickerExtract"), "the sticker browser and tool are macOS-only for now (electron/capabilities.js)");
  let app, window, userDataDir, fixturePath;

  test.beforeAll(async () => {
    fixturePath = await ensureFixture();
    ({ app, window, userDataDir } = await launchApp({ testName: "sticker" }));
    // In the catalog, so that the editor may show it: a packaged app reads only
    // the catalog's folders, and what is detected in is what the editor shows.
    await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), fixturePath);
    await openEditorOn(window, fixturePath);
    await pickTool(window, "cutout");
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
  });

  test("detection is immediately available for the open image", async () => {
    // The source is identified by the editor header; creation has no tab. The
    // gallery behind it may have the photo's name too.
    await expect(window.locator("[data-layer='editor']").getByText(/test-image\.jpg/i).first()).toBeVisible();
    // Detect subjects button is reachable
    await expect(window.getByRole("button", { name: /Detect subjects/i })).toBeVisible();
  });

  test("region helper text shows when no marquee drawn", async () => {
    await expect(window.getByText("Detects the whole image. Drag a box on the canvas to limit it.")).toBeVisible();
  });

  test("the library is under the cut-out and on the insert bar's page, and is empty initially", async () => {
    const isEmptyIn = async (key) => {
      const panel = window.locator(`[data-editor-panel="${key}"]`);
      await expect(panel.getByRole("heading", { name: /^Library$/i })).toBeVisible();
      // Empty state shows because we're in a fresh userData
      await expect(panel.getByText(/No stickers yet/i)).toBeVisible();
    };
    await isEmptyIn("cutout");
    await insert(window, "sticker");
    await isEmptyIn("stickers");
    await pickTool(window, "cutout");
  });

  test("Detect subjects → either instance found or 'No subject' toast", async ({ }, testInfo) => {
    test.skip(!onMacOS14(), "Sticker extraction needs macOS 14+");
    // The first Vision request on a cold CI runner is slow: this passed at
    // 21.7 s on one run and timed out at 30 s on the next, on a run where the
    // whole suite took 14 minutes instead of 10. Locally it takes about 2 s.
    test.setTimeout(150_000);

    await window.getByRole("button", { name: /Detect subjects/i }).click();

    // Wait for either:
    //   - DETECTED (N) section to appear (success)
    //   - "No subject detected" toast (graceful failure on our boring fixture)
    const success = window.getByText(/DETECTED \(\d+\)/i);
    const noSubject = window.getByText(/No subject detected/i);
    await expect(success.or(noSubject)).toBeVisible({ timeout: 120_000 });
  });
});

// Real detection path — gated on macOS 14+ like 43-sticker-library.
// This is the regression guard for the media-allowlist class of bugs: the
// detect-scratch dir lives under the system temp root, and a previous release
// 403'd every cutout preview (broken-image icons) while the SCRIPTED tests
// passed — they never asserted the images actually decode.

test.describe("Sticker detection (real extract-sticker run)", () => {
  test("detected cutouts actually render — media:// allowlist guard", async () => {
    test.skip(!onMacOS14() || lacks("stickerExtract"), "needs macOS 14+ and a build with extract-sticker");
    test.setTimeout(120_000);

    const { app, window, userDataDir } = await launchApp({ testName: "sticker-detect" });
    // A folder of its own: what is registered lets the app read all of its
    // folder, and the cutouts are in one beside this.
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-sticker-subject-")));
    try {
      // A subject VisionKit can lift: solid high-contrast disc on plain ground
      const subjectPath = path.join(dir, "subject.png");
      const disc = Buffer.from(
        `<svg width="600" height="600"><rect width="600" height="600" fill="#f4f4f4"/>` +
        `<circle cx="300" cy="300" r="150" fill="#c0392b"/></svg>`,
      );
      await sharp(disc).png().toFile(subjectPath);

      // In the catalog, so that the editor may show it: what it shows is what is
      // detected in.
      await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), subjectPath);
      await openEditorOn(window, subjectPath, "cutout");

      await window.getByRole("button", { name: /Detect subjects/i }).click();
      // First run loads the VisionKit model — allow generous time
      await expect(window.getByText(/Detected \(\d+\)/i)).toBeVisible({ timeout: 90_000 });

      const detectedLabel = await window.getByText(/Detected \(\d+\)/i).textContent();
      const count = Number(detectedLabel.match(/\((\d+)\)/)[1]);
      test.skip(count === 0, "VisionKit found no subject in the synthetic image");

      // THE assertion that was missing: every cutout thumbnail must decode.
      // A 403 from the media allowlist leaves naturalWidth === 0.
      const cutouts = window.getByTestId("detected-sticker-grid").locator("img");
      await expect(cutouts).toHaveCount(count);
      await expect.poll(async () => cutouts.evaluateAll(images =>
        images.every(img => img.complete && img.naturalWidth > 0),
      ), { timeout: 15000 }).toBe(true);
    } finally {
      await closeApp(app, userDataDir);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("on a photo turned by its EXIF tag and by the user, the subject in the box is the one cut out", async () => {
    test.skip(!onMacOS14() || lacks("stickerExtract"), "needs macOS 14+ and a build with extract-sticker");
    test.setTimeout(150_000);
    await launch("sticker-turned");
    try {
      // Four discs, one in each quarter: cut out of the pixels as they are in
      // the file, the box would hold another one, or nothing.
      const discs = [["#c0392b", 300, 250], ["#2471a3", 900, 250], ["#1e8449", 300, 650], ["#d4a017", 900, 650]];
      await addPhoto("colours", sharp(Buffer.from(
        `<svg width="1200" height="900"><rect width="1200" height="900" fill="#f4f4f4"/>` +
        discs.map(([fill, x, y]) => `<circle cx="${x}" cy="${y}" r="120" fill="${fill}"/>`).join("") + "</svg>",
      )).removeAlpha().withMetadata({ orientation: 6 }).jpeg({ quality: 95 }));
      await open(photos.colours);
      await press("90° R");
      await press("Flip H");
      await pickTool(ctx.window, "cutout");
      const isRed = ([r, g, b]) => r - g > 80 && r - b > 80;
      await selectDisc(await discOnScreen(isRed));

      await detectButton().click();
      // The first run loads the model.
      await expect(ctx.window.getByText(/Detected \(\d+\)/i)).toBeVisible({ timeout: 120_000 });
      await ctx.window.getByRole("button", { name: "Save sticker", exact: true }).click();
      await expect(ctx.window.getByText("Sticker saved")).toBeVisible({ timeout: 30_000 });
      const library = path.join(ctx.userDataDir, "stickers");
      const { stickers } = JSON.parse(fs.readFileSync(path.join(library, "library.json"), "utf8"));
      expect(stickers).toHaveLength(1);
      const { data, info } = await sharp(path.join(library, stickers[0].filename)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      // A disc, and red in its middle.
      expect(Math.abs(info.width / info.height - 1)).toBeLessThan(0.15);
      const sums = [0, 0, 0, 0];
      let count = 0;
      for (let y = Math.round(info.height * 0.35); y < info.height * 0.65; y++) {
        for (let x = Math.round(info.width * 0.35); x < info.width * 0.65; x++) {
          for (let c = 0; c < 4; c++) sums[c] += data[(y * info.width + x) * 4 + c];
          count += 1;
        }
      }
      const average = sums.map((sum) => Math.round(sum / count));
      expect(isRed(average) && average[3] > 250, `the middle: ${average}`).toBe(true);
    } finally {
      await quit();
    }
  });
});

// ── What the detection is given ──────────────────────────────────────────────

// Grey throughout, so that a screenshot can be held against the file whatever
// the display's colour profile. As it is in the file: lighter to the right and a
// little downwards, with a disc in each quarter, every one of another grey and
// with a spot off its middle, so that no part of it looks like a turn or mirror
// of itself or of another part. No spot is of a disc's grey: a disc is found by
// its own.
const LEVELS_SIZE = [1200, 900];
const SMALL = 600;
const LARGE_SIZE = [4800, 3200];
const ground = (x, y) => 170 + (40 * x) / LEVELS_SIZE[0] + (20 * y) / LEVELS_SIZE[1];
const DISCS = {
  a: { x: 300, y: 250, grey: 60, spot: 225 },
  b: { x: 900, y: 250, grey: 100, spot: 225 },
  c: { x: 300, y: 650, grey: 140, spot: 225 },
  d: { x: 900, y: 650, grey: 250, spot: 20 },
};
const DISC_RADIUS = 110;
const SPOT = { dx: 50, dy: -35, r: 30 };
function levelAt(x, y) {
  for (const disc of Object.values(DISCS)) {
    if (Math.hypot(x - disc.x - SPOT.dx, y - disc.y - SPOT.dy) < SPOT.r) return disc.spot;
    if (Math.hypot(x - disc.x, y - disc.y) < DISC_RADIUS) return disc.grey;
  }
  return ground(x, y);
}
function greyPhoto([width, height], at) {
  const pixels = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels[y * width + x] = at(x, y);
  return sharp(pixels, { raw: { width, height, channels: 1 } }).toColourspace("srgb").jpeg({ quality: 95 });
}
// What is not looked at is darkened to this.
const DIMMED = 0.6;

let ctx;
let tmp;
let photos;

async function launch(testName) {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-sticker-")));
  photos = {};
  ctx = await launchApp({ testName });
}
async function quit() {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  ctx = null;
  tmp = null;
}
// In the catalog, so the editor may read it (it opens by path).
async function addPhoto(name, image, extension = "jpg") {
  photos[name] = path.join(tmp, `${name}.${extension}`);
  await image.toFile(photos[name]);
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photos[name]);
  await expect.poll(() => assetOf(photos[name]).then((detail) => detail?.asset_id || null), { timeout: 20_000 }).toBeTruthy();
}
const assetOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);

const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");
async function rendered() {
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  return state();
}
async function clearToasts() {
  const toasts = ctx.window.getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click();
  }
}
// The editor just opened on the photo, in Crop.
async function open(item) {
  if (await ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen())) await closeEditor(ctx.window);
  await clearToasts();
  await openEditorOn(ctx.window, item);
  await expect.poll(async () => (await state()).panel).toBe("crop");
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}
async function drag(from, to) {
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps: 12 });
  await ctx.window.mouse.up();
}
// A button of Crop's panel: a step.
async function press(name) {
  const { historyIndex } = await state();
  await ctx.window.getByRole("button", { name, exact: true }).click();
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
  return rendered();
}
// In Crop: the photo turned by so many px of the ruler, 600 px for 90°.
async function straighten(by) {
  const { historyIndex } = await state();
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  await drag(zero, { x: zero.x + by, y: zero.y });
  await expect.poll(async () => Math.abs((await state()).photo.geometry.angle - by * 0.15)).toBeLessThan(0.5);
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
  return rendered();
}
// In Crop, with the whole photo in the box: its right edge in until it
// holds this much of the photo, from the photo's left edge.
async function cropTo(width) {
  const { cropRectRendered: full } = await rendered();
  const at = await viewport().boundingBox();
  const y = at.y + full.y + full.height / 2;
  const middle = at.x + full.x + full.width / 2;
  await drag({ x: middle + full.width / 2 - 12, y }, { x: middle + (full.width / 2) * width, y });
  await expect.poll(async () => {
    const s = await state();
    return Math.abs(s.cropRectRendered.width / s.imageRect.width - width);
  }).toBeLessThan(0.01);
  return rendered();
}
// The middle of the stage, on the page.
async function middleOfStage() {
  const { placement } = await state();
  const at = await viewport().boundingBox();
  return { x: at.x + placement.centerX, y: at.y + placement.centerY };
}
// The view moved by Space and a drag.
async function moveView(dx, dy) {
  const from = await middleOfStage();
  await ctx.window.keyboard.down("Space");
  try {
    await expect(viewport()).toHaveCSS("cursor", "grab");
    await drag(from, { x: from.x + dx, y: from.y + dy });
  } finally {
    await ctx.window.keyboard.up("Space");
  }
  return rendered();
}

// ── The tool ─────────────────────────────────────────────────────────────────

const detectButton = () => ctx.window.getByRole("button", { name: "Detect subjects", exact: true });
const WHOLE = "Detects the whole image. Drag a box on the canvas to limit it.";
const CROPPED = "Detects the cropped photo. Drag a box on the canvas to limit it.";
const says = (text) => expect(ctx.window.getByText(text)).toBeVisible();
// The box as it is drawn, and as the tool has it.
const marquee = () => viewport().locator('div[style*="dashed"]');
const selection = () => ctx.window.evaluate(() => window.__afterframeTest.getStickerSelection());

// A box dragged from here to there, on the page: where it is drawn.
async function select(from, to) {
  await drag(from, to);
  await says("Only inside the selection");
  await rendered();
  return marquee().boundingBox();
}
async function expectNoSelection(panel) {
  expect(await selection()).toBeNull();
  await expect(marquee()).toHaveCount(0);
  await says(panel);
}

// A screenshot of the stage, [r, g, b] at px of the page, and what there is of
// `within` (px of the stage) that neither panel lies over.
async function shot(within) {
  const at = await viewport().boundingBox();
  const { clear } = await stageBox(ctx.window);
  const panel = await ctx.window.locator("[data-editor-wheel-scope='panel']").boundingBox();
  const { data, info } = await sharp(await captureElement(ctx.app, ctx.window, viewport()))
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const k = info.width / at.width;
  return {
    k, at,
    x0: Math.max(0, Math.ceil((clear.x - at.x) * k), Math.ceil(within.x * k)),
    y0: Math.max(0, Math.ceil(within.y * k)),
    x1: Math.min(info.width, Math.floor((panel.x - at.x) * k), Math.floor((within.x + within.width) * k)),
    y1: Math.min(info.height, Math.floor((within.y + within.height) * k)),
    pixel: (x, y) => {
      const i = (y * info.width + x) * info.channels;
      return [data[i], data[i + 1], data[i + 2]];
    },
  };
}

// Where a disc is on the page, by its colour, in what is lit on screen (`within`,
// px of the stage: the crop, unless something else is looked for). Only what has
// its colour around it too counts: the rim between two others may have it as well.
const isGrey = (grey, tolerance = 6) => (pixel) => pixel.every((v) => Math.abs(v - grey) <= tolerance);
async function discOnScreen(pick, within) {
  const area = within ?? (await rendered()).outputContentRect;
  const { k, at, x0, y0, x1, y1, pixel } = await shot(area);
  const margin = 4;
  const has = (x, y) => x >= x0 && y >= y0 && x < x1 && y < y1 && pick(pixel(x, y));
  let [left, right, top, bottom, count] = [Infinity, -Infinity, Infinity, -Infinity, 0];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!has(x, y) || !has(x - margin, y) || !has(x + margin, y) || !has(x, y - margin) || !has(x, y + margin)) continue;
      count += 1;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  }
  expect(count, "the disc is on screen").toBeGreaterThan(200);
  expect(Math.abs((right - left) / (bottom - top) - 1), "and whole").toBeLessThan(0.1);
  return {
    x: at.x + (left + right) / 2 / k,
    y: at.y + (top + bottom) / 2 / k,
    r: ((right - left) / 2 + margin) / k,
  };
}
// A box around it, the disc off its middle.
const around = ({ x, y, r }) => [{ x: x - 1.25 * r, y: y - 1.2 * r }, { x: x + 1.5 * r, y: y + 1.4 * r }];
async function selectDisc(disc) {
  const [from, to] = around(disc);
  const box = await select(from, to);
  for (const [got, want] of [[box.x, from.x], [box.y, from.y], [box.x + box.width, to.x], [box.y + box.height, to.y]]) {
    expect(Math.abs(got - want), `${got} for ${want}`).toBeLessThan(1.5);
  }
  return box;
}

// From here on the main process looks for nothing: it keeps what it was given,
// and answers that there is no subject in it.
async function recordDetections() {
  await ctx.app.evaluate(({ ipcMain }) => {
    globalThis.__detections = 0;
    ipcMain.removeHandler("workspace:sticker-detect");
    ipcMain.handle("workspace:sticker-detect", (_event, options) => {
      globalThis.__detections += 1;
      globalThis.__detected = { keys: Object.keys(options), png: Buffer.from(options.pngBytes).toString("base64") };
      return { scratchDir: null, instances: [] };
    });
  });
}
const detections = () => ctx.app.evaluate(() => globalThis.__detections);
// The picture the detection is given now: { png, width, height, data (RGBA) }.
async function detect() {
  const before = await detections();
  await detectButton().click();
  await expect.poll(detections, { timeout: 20_000 }).toBe(before + 1);
  await expect(ctx.window.getByText("No subject detected")).toBeVisible();
  await clearToasts();
  const { keys, png: base64 } = await ctx.app.evaluate(() => globalThis.__detected);
  expect(keys).toEqual(["pngBytes"]);
  const png = Buffer.from(base64, "base64");
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { png, width: info.width, height: info.height, data };
}
const transparent = ({ data }) => {
  let count = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) count += 1;
  return count;
};

// How far the picture is off what is on screen in `box` (px of the page), as the
// mean of 8 × 8 patches, without the box's rim: the dashes and the handles.
const PATCHES = 8;
const RIM = 8;
async function howFarOff(box, input) {
  const at = await viewport().boundingBox();
  const image = await captureElement(ctx.app, ctx.window, viewport());
  const k = (await sharp(image).metadata()).width / at.width;
  const along = (start, size, pixels) => {
    const from = Math.round((start + RIM) * k);
    const to = Math.round((start + size - RIM) * k);
    const inPicture = (v) => Math.round(((v / k - start) / size) * pixels);
    return { screen: [from, to - from], picture: [inPicture(from), inPicture(to) - inPicture(from)] };
  };
  const x = along(box.x - at.x, box.width, input.width);
  const y = along(box.y - at.y, box.height, input.height);
  const patches = (file, key) => sharp(file)
    .extract({ left: x[key][0], top: y[key][0], width: x[key][1], height: y[key][1] })
    .removeAlpha().resize(PATCHES, PATCHES, { fit: "fill" }).extractChannel(0).raw().toBuffer();
  const [seen, given] = [await patches(image, "screen"), await patches(input.png, "picture")];
  return seen.reduce((sum, v, i) => sum + Math.abs(v - given[i]), 0) / seen.length;
}
const expectAsOnScreen = (box, input, label) => expect.poll(
  () => howFarOff(box, input), { message: `${label}: how far off the screen`, timeout: 5_000 },
).toBeLessThan(4);
// As large as the part of the photo it is of, or that at 4096 px.
function expectSize(input, part, [width, height]) {
  expect(Math.abs(input.width - part.w * width), `${input.width} wide`).toBeLessThanOrEqual(1);
  expect(Math.abs(input.height - part.h * height), `${input.height} high`).toBeLessThanOrEqual(1);
}

test.describe("Cut Out Subject: what the detection is given", () => {
  test.skip(lacks("stickerExtract"), "the cut-out is macOS-only for now");

  test.beforeAll(async () => {
    await launch("sticker-input");
    await addPhoto("levels", greyPhoto(LEVELS_SIZE, levelAt));
    // Turned a quarter clockwise by its tag: 900 × 1200 on screen.
    await addPhoto("tagged", greyPhoto(LEVELS_SIZE, levelAt).withMetadata({ orientation: 6 }));
    await addPhoto("large", greyPhoto(LARGE_SIZE, (x, y) => ground(x / 4, y / 4)));
    await addPhoto("small", sharp(crypto.randomBytes(SMALL * SMALL * 3), { raw: { width: SMALL, height: SMALL, channels: 3 } }).png(), "png");
    await recordDetections();
  });
  test.afterAll(quit);

  test("on a photo turned by its tag, turned and mirrored, it is what is in the box on screen, in a moved view too", async () => {
    await open(photos.tagged);
    await press("90° R");
    await press("Flip H");
    await pickTool(ctx.window, "cutout");
    await says(WHOLE);
    const { outputRect } = await state();
    expect(outputRect.width / outputRect.height).toBeCloseTo(4 / 3, 2);

    const disc = await discOnScreen(isGrey(DISCS.a.grey));
    const box = await selectDisc(disc);
    const input = await detect();
    expectSize(input, await selection(), LEVELS_SIZE);
    expect(transparent(input)).toBe(0);
    await expectAsOnScreen(box, input, "the first disc");
    // The middle of the disc, the one that was selected.
    const middle = (Math.round((1.2 / 2.6) * input.height) * input.width + Math.round((1.25 / 2.75) * input.width)) * 4;
    expect(isGrey(DISCS.a.grey)([...input.data.subarray(middle, middle + 3)]), "its middle").toBe(true);

    await ctx.window.getByTitle("Clear selection").click();
    await expectNoSelection(WHOLE);
    await moveView(-50, 40);
    const moved = await selectDisc(await discOnScreen(isGrey(DISCS.c.grey)));
    await expectAsOnScreen(moved, await detect(), "another, in a moved view");
  });

  test("on a straightened photo it is what is in the box too; a drag stops at the photo's edge, with nothing of beyond it", async () => {
    await open(photos.tagged);
    await press("90° R");
    await press("Flip H");
    await straighten(80);
    const s = await pickTool(ctx.window, "cutout");
    expect(s.photo.geometry.angle).toBeCloseTo(12, 0);
    // What straightening leaves of it is a crop.
    await expectNoSelection(CROPPED);

    const box = await selectDisc(await discOnScreen(isGrey(DISCS.a.grey)));
    const input = await detect();
    expectSize(input, await selection(), LEVELS_SIZE);
    expect(transparent(input)).toBe(0);
    await expectAsOnScreen(box, input, "straightened");

    // Smaller, so that all of it is in sight, with the empty corners around it.
    const at = await viewport().boundingBox();
    const middle = await middleOfStage();
    for (let i = 0; i < 2; i++) {
      const { width } = (await state()).outputRect;
      await ctx.window.mouse.move(middle.x, middle.y);
      await ctx.window.mouse.wheel(0, 120);
      await expect.poll(async () => (await state()).outputRect.width).toBeLessThan(width * 0.9);
    }
    await rendered();
    // Out to the corners of the viewport, but not onto the layers panel.
    const { clear } = await stageBox(ctx.window);
    for (const to of [
      { x: clear.x + clear.width - 8, y: clear.y + clear.height - 8 },
      { x: clear.x + 8, y: clear.y + 8 },
      { x: clear.x + clear.width - 8, y: clear.y + 8 },
      { x: clear.x + 8, y: middle.y - 60 },
    ]) {
      const label = `to ${Math.round(to.x)}, ${Math.round(to.y)}`;
      const edge = await select(middle, to);
      // It went as far as there is photo, and not on to the pointer.
      const reached = Math.abs(to.x < middle.x ? edge.x - to.x : edge.x + edge.width - to.x);
      expect(reached, label).toBeGreaterThan(20);
      expect(Math.min(edge.width, edge.height), label).toBeGreaterThan(10);
      const there = await detect();
      expectSize(there, await selection(), LEVELS_SIZE);
      expect(transparent(there), `${label}: beyond the photo`).toBe(0);
      await expectAsOnScreen(edge, there, label);
    }

    // An empty corner is not the photo: a press there is none on it.
    const held = await selection();
    const { outputRect, outputContentRect: content } = await rendered();
    const pivot = { x: content.x + content.width / 2, y: content.y + content.height / 2 };
    const turn = (s.photo.geometry.angle * Math.PI) / 180;
    const [dx, dy] = [outputRect.x - pivot.x, outputRect.y - pivot.y];
    const corner = { x: pivot.x + dx * Math.cos(turn) - dy * Math.sin(turn), y: pivot.y + dx * Math.sin(turn) + dy * Math.cos(turn) };
    await ctx.window.mouse.click(at.x + corner.x - 30, at.y + corner.y + 20);
    await rendered();
    expect(await selection()).toEqual(held);
  });

  test("a cropped photo: all of it is shown, darkened outside the crop, and without a box the crop is detected in", async () => {
    await open(photos.levels);
    await pickTool(ctx.window, "cutout");
    await expectNoSelection(WHOLE);
    await pickTool(ctx.window, "crop");
    const cropped = await cropTo(0.5);
    await ctx.window.getByTestId("crop-done").click();
    await expect.poll(async () => { const { mode, panel } = await state(); return [mode, panel]; }).toEqual(["properties", null]);
    const s = await pickTool(ctx.window, "cutout");
    expect(s.historyLength).toBe(cropped.historyLength);
    // The whole photo, where Crop has it.
    for (const key of ["x", "y", "width", "height"]) expect(s.outputRect[key], key).toBeCloseTo(s.imageRect[key], 0);
    expect(s.outputRect.width / s.outputRect.height).toBeCloseTo(4 / 3, 2);
    // Its right part out from under the panel.
    const { outputRect, outputContentRect: content } = await moveView(-150, 0);

    // No selection, and so no outline: only the outside of the crop darkened.
    await expectNoSelection(CROPPED);
    const shows = (fx, grey, label) => expect.poll(async () => {
      const { outputRect: r } = await state();
      const { k, pixel } = await shot(r);
      const value = pixel(Math.round((r.x + fx * r.width) * k), Math.round((r.y + r.height / 2) * k));
      return isGrey(grey, 8)(value) ? "as it should" : `${value}`;
    }, { message: label, timeout: 5_000 }).toBe("as it should");
    const [left, right] = [ground(300, 450), ground(900, 450)];
    await shows(0.25, left, "in the crop");
    await shows(0.75, right * DIMMED, "outside it");

    const input = await detect();
    const kept = { w: s.cropRectRendered.width / s.imageRect.width, h: 1 };
    expectSize(input, kept, LEVELS_SIZE);
    const at = await viewport().boundingBox();
    await expectAsOnScreen({ ...content, x: at.x + content.x, y: at.y + content.y }, input, "the crop");

    // A box may be outside the crop, and is what is looked at then.
    const outside = { ...outputRect, x: content.x + content.width, width: outputRect.x + outputRect.width - content.x - content.width };
    const box = await selectDisc(await discOnScreen(isGrey(DISCS.d.grey * DIMMED), outside));
    await shows(0.25, left * DIMMED, "the crop, not in the box");
    const disc = await detect();
    expectSize(disc, await selection(), LEVELS_SIZE);
    await expectAsOnScreen(box, disc, "outside the crop");

    // Cleared, it is the crop again.
    await ctx.window.getByTitle("Clear selection").click();
    await expectNoSelection(CROPPED);
    await shows(0.25, left, "in the crop again");
    expect((await detect()).data.equals(input.data)).toBe(true);
  });

  test("the whole of a large photo is made 4096 px long; a small one is as it is, to the pixel", async () => {
    await open(photos.large);
    const s = await pickTool(ctx.window, "cutout");
    const large = await detect();
    expect([large.width, large.height]).toEqual([4096, 2731]);
    expect(transparent(large)).toBe(0);
    const at = await viewport().boundingBox();
    await expectAsOnScreen({ ...s.outputRect, x: at.x + s.outputRect.x, y: at.y + s.outputRect.y }, large, "all of it");

    await open(photos.small);
    await pickTool(ctx.window, "cutout");
    const small = await detect();
    expect([small.width, small.height]).toEqual([SMALL, SMALL]);
    const file = await sharp(photos.small).ensureAlpha().raw().toBuffer();
    expect(small.data.equals(file)).toBe(true);
  });

  test("a turn, a mirror and another angle end a selection, and undo does not bring it back; a crop and the wheel leave it", async () => {
    test.setTimeout(120_000);
    await open(photos.levels);
    for (const [label, change, panel] of [
      ["a turn", () => press("90° R"), WHOLE], ["a mirror", () => press("Flip H"), WHOLE], ["an angle", () => straighten(17), CROPPED],
    ]) {
      await test.step(label, async () => {
        await pickTool(ctx.window, "cutout");
        await selectDisc(await discOnScreen(isGrey(DISCS.b.grey)));
        expect(await selection()).not.toBeNull();
        await pickTool(ctx.window, "crop");
        const { historyIndex } = await change();
        await pickTool(ctx.window, "cutout");
        await expectNoSelection(panel);
        await ctx.window.keyboard.press("ControlOrMeta+z");
        await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex - 1);
        await rendered();
        await expectNoSelection(WHOLE);
        await pickTool(ctx.window, "crop");
      });
    }

    await straighten(17);
    await pickTool(ctx.window, "cutout");
    const drawn = await selectDisc(await discOnScreen(isGrey(DISCS.b.grey)));
    const region = await selection();
    const input = await detect();
    await expectAsOnScreen(drawn, input, "as it was drawn");
    const stays = async (label) => {
      await rendered();
      expect(await selection(), label).toEqual(region);
      await says("Only inside the selection");
      const now = await detect();
      expect(now.data.equals(input.data), `${label}: the same picture`).toBe(true);
      await expectAsOnScreen(await marquee().boundingBox(), now, label);
    };
    await pickTool(ctx.window, "crop");
    await ctx.window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
    await expect.poll(async () => (await state()).photo.geometry.aspect).toBe("1:1");
    await rendered();
    await pickTool(ctx.window, "cutout");
    await stays("another crop");

    const middle = await middleOfStage();
    // The wheel is of the view alone: not of the crop, Crop's zoom or the history.
    const edit = ({ photo: { geometry: { crop } }, imageZoom, historyLength }) => ({ crop, imageZoom, historyLength });
    const before = edit(await state());
    for (const [by, label] of [[120, "a wheel out"], [120, "another"], [-120, "a wheel in"]]) {
      const { width } = (await state()).outputRect;
      await ctx.window.mouse.move(middle.x, middle.y);
      await ctx.window.mouse.wheel(0, by);
      await expect.poll(async () => Math.abs(Math.log((await state()).outputRect.width / width))).toBeGreaterThan(0.1);
      await ctx.window.waitForTimeout(300); // a step of it would be recorded by now
      expect(edit(await state()), label).toEqual(before);
      await stays(label);
    }
  });

  test("a selection ends with the editor: reopened on the same photo, from the catalog or by its path, there is none", async () => {
    const detail = await assetOf(photos.levels);
    expect(detail.asset_id).toBeTruthy();
    for (const [label, item] of [["from the catalog", detail], ["by its path", photos.levels]]) {
      await test.step(label, async () => {
        await open(item);
        await pickTool(ctx.window, "cutout");
        await expectNoSelection(WHOLE);
        await selectDisc(await discOnScreen(isGrey(DISCS.b.grey)));
        expect(await selection()).not.toBeNull();
        await open(item);
        await pickTool(ctx.window, "cutout");
        await expectNoSelection(WHOLE);
      });
    }
  });

  test("a LUT is not in it", async () => {
    test.skip(lacks("lut"), "this build has no LUTs");
    const rows = [];
    for (const b of [0, 0.5, 1]) for (const g of [0, 0.5, 1]) for (const r of [0, 0.5, 1]) rows.push([r, g, b].map((v) => (v / 2).toFixed(6)).join(" "));
    const pack = path.join(tmp, "Sticker Pack");
    fs.mkdirSync(pack);
    fs.writeFileSync(path.join(pack, "Half.cube"), `LUT_3D_SIZE 3\n${rows.join("\n")}\n`);
    const { imported } = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), pack);
    expect(imported).toHaveLength(1);

    await open(photos.levels);
    await pickTool(ctx.window, "cutout");
    await selectDisc(await discOnScreen(isGrey(DISCS.b.grey)));
    const plain = await detect();
    await pickTool(ctx.window, "lut");
    await ctx.window.evaluate(() => window.__afterframeTest.refreshLuts());
    // In its pack: a LUT used before is under Recently used as well.
    const cell = ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Half']");
    await cell.click({ timeout: 15_000 });
    await expect.poll(async () => (await ctx.window.evaluate(() => window.__afterframeTest.getLutState())).gradedReady, { timeout: 15_000 }).toBe(true);
    await pickTool(ctx.window, "cutout");
    expect(await selection()).not.toBeNull();
    const graded = await detect();
    expect(graded.data.equals(plain.data)).toBe(true);
  });

  test("a box too small to find anything in is said to be, and nothing is sent", async () => {
    await open(photos.small);
    const { outputRect: r } = await pickTool(ctx.window, "cutout");
    const at = await viewport().boundingBox();
    const from = { x: at.x + r.x + r.width / 2, y: at.y + r.y + r.height / 2 };
    const side = (20 * r.width) / SMALL; // 20 px of the photo: more than a click
    await select(from, { x: from.x + side, y: from.y + side });
    const { w } = await selection();
    expect(w * SMALL).toBeGreaterThan(13);
    expect(w * SMALL).toBeLessThan(31);
    const before = await detections();
    await detectButton().click();
    await says("Too small to detect anything. Choose a larger area.");
    await expect(detectButton()).toBeEnabled();
    expect(await detections()).toBe(before);
    // A larger one is sent, and it is not said any more.
    await select(from, { x: from.x + 4 * side, y: from.y + 4 * side });
    await detect();
    await expect(ctx.window.getByText("Too small to detect anything.")).toHaveCount(0);
  });
});
