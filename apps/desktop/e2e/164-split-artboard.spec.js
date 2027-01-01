// Split cuts the artboard (docs/edit-document.md, section 11, R3): its panels
// are whole-pixel windows of the picture Save As writes, side by side with no seam, and
// what the panel reads is what the files are. Each export goes into a folder of its own:
// libvips keeps a file it has read open, and on Windows the app could not write that
// name again. Save As goes through the backdoor (⇧⌘S opens the system's panel).
// The photos are made here (helpers/slices.js), none in e2e/fixtures.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const {
  launchApp, closeApp, closeEditor, openEditorOn, openTool, expectSoundDocument, importAndWait, waitForMcp, waitForEditor, lacks, pickTool,
  wideStage, layersPanelAsLaunched,
} = require("./helpers/app");
const { isCameraLogo, putLayers } = require("./helpers/document");
const { readRaw, difference, markCentroid, meanOf, pixelAt } = require("./helpers/pixels");
const { resizedRaw } = require("./helpers/parity");
const { writeSyntheticDng } = require("./helpers/images");
const { stitch, sameRaster, meanDiff, windowOf, spanOf, writeStriped, writeWaves, registerPhoto } = require("./helpers/slices");

let ctx;
let tmp;
const photos = {};
const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const split = () => backdoor("getSplitState");
const state = () => backdoor("getState");
const button = (name) => ctx.window.getByRole("button", { name, exact: true });
const slicesOf = async () => (await backdoor("getDocument")).artboards[0].slices;
const toasts = () => ctx.window.getByTestId("toast-card");
// Marks on the waves (writeWaves), each a colour they never come near, about the middle.
const MARKS = [
  { at: [800, 650], rgb: [255, 0, 255] }, { at: [1150, 650], rgb: [0, 255, 255] },
  { at: [1450, 650], rgb: [255, 255, 0] }, { at: [1700, 650], rgb: [255, 255, 255] },
  { at: [800, 950], rgb: [0, 255, 255] }, { at: [1150, 950], rgb: [255, 0, 255] },
  { at: [1450, 950], rgb: [255, 255, 255] }, { at: [1700, 950], rgb: [255, 255, 0] },
];

// Colours the waves never come near (their red, green and blue stay within 38 to 218, 48
// to 208 and 60 to 180), as ranges [r, g, b] of what counts as each.
const RED = { min: [200, 0, 0], max: [255, 40, 40] };
const GREEN = { min: [0, 200, 0], max: [40, 255, 40] };
const MAGENTA = { min: [200, 0, 200], max: [255, 60, 255] };
const NOT_WHITE = { min: [0, 0, 0], max: [255, 255, 199] };
const WHITE = { min: [230, 230, 230], max: [255, 255, 255] };
const BLUE = [40, 70, 220];
const NEAR_BLUE = { min: BLUE.map((v) => v - 30), max: BLUE.map((v) => v + 30) };
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };
const isIn = ({ min, max }, r, g, b) => r >= min[0] && r <= max[0] && g >= min[1] && g <= max[1] && b >= min[2] && b <= max[2];

// A PNG of flat colours: `colourAt(x, y)` an [r, g, b].
async function writeFlat(file, { width, height }, colourAt) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) buf.set(colourAt(x, y), (y * width + x) * 3);
  }
  await sharp(buf, { raw: { width, height, channels: 3 } }).png().toFile(file);
}

// A camera's JPEG: grey, with a Canon's EXIF, which the frame's logo is of.
async function writeCamera(file) {
  await sharp({ create: { width: 1500, height: 1000, channels: 3, background: { r: 128, g: 128, b: 128 } } })
    .toColourspace("srgb").withExif(CANON).jpeg({ quality: 95 }).toFile(file);
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-split-artboard-"));
  ctx = await launchApp({ testName: "split-artboard" });
  const made = {
    // 3000 × 1000: four 3:4 panels of 750 cover it exactly.
    wide: ["wide.png", (file) => writeWaves(file, { width: 3000, height: 1000 })],
    marked: ["marked.png", (file) => writeWaves(file, { width: 2400, height: 1600, marks: MARKS })],
    odd: ["odd.png", (file) => writeWaves(file, { width: 1001, height: 600 })],
    large: ["large.png", (file) => writeWaves(file, { width: 3000, height: 2000 })],
    pano: ["pano.png", (file) => writeWaves(file, { width: 2400, height: 800 })],
    halves: ["halves.png", (file) => writeFlat(file, { width: 3000, height: 1000 }, (x) => (x < 1500 ? [230, 40, 40] : [40, 70, 220]))],
    // Past the 2200 px of the preview along its long edge.
    tall: ["tall.png", (file) => writeWaves(file, { width: 3300, height: 2200 })],
    // 2 by 1: two 3:4 panels, 0.75 of its width in the middle, room either side.
    lock: ["lock.png", (file) => writeWaves(file, { width: 2000, height: 1000 })],
    blue: ["blue.png", (file) => writeFlat(file, { width: 3000, height: 1000 }, () => BLUE)],
    stripes: ["stripes.jpg", (file) => writeStriped(file, { width: 1600, height: 1000, format: "jpeg" })],
    camera: ["camera.jpg", writeCamera],
  };
  for (const [key, [name, write]] of Object.entries(made)) {
    photos[key] = path.join(tmp, name);
    await write(photos[key]);
    await registerPhoto(ctx.window, photos[key]);
  }
  // The frame reads the camera from the catalog's record.
  await expect.poll(async () => (await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photos.camera))?.image_metadata?.camera_model ?? null, { timeout: 20_000 }).toBeTruthy();
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  if (await backdoor("getEditorOpen")) await expectSoundDocument(ctx.window);
  await layersPanelAsLaunched(ctx.window);
});

// The editor just opened on the photo, in Split, with its region there. The
// panel ratio is remembered: without the one another test picked.
async function openSplit(photo) {
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  return split();
}

// The panels, into a folder of their own: the files the export gives, and how it went.
async function exportTo(folder) {
  const dir = path.join(tmp, folder);
  fs.mkdirSync(dir);
  const files = await ctx.window.evaluate((d) => window.__afterframeTest.exportSplit(d, false), dir);
  expect(files, `the export to ${folder}`).toBeTruthy();
  return { files, last: await backdoor("lastSplitExport") };
}

async function saveAs(file) {
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
}

// An export's toast stays 20 s over the panel's buttons. One may expire as it is
// clicked: the loop counts again.
async function clearToasts() {
  for (let n = await toasts().count(); n > 0; n = await toasts().count()) {
    await toasts().first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  }
}

// The photo moved away while `run` runs: the editor has its picture, the main process none,
// so what is written is drawn on the canvas (as Save As falls back, D9).
async function withPhotoAway(photo, run) {
  const away = `${photo}.away`;
  fs.renameSync(photo, away);
  try {
    return await run(away);
  } finally {
    fs.renameSync(away, photo);
  }
}

async function drag(from, to) {
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps: 12 });
  await ctx.window.mouse.up();
}

const middleOf = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });

// In Split: the region's corner dragged in, a step (136's dragRegion).
async function dragCorner(dx = -90, dy = -45) {
  const { historyIndex } = await state();
  const { width } = (await split()).rect;
  const at = middleOf(await ctx.window.getByTestId("split-handle-se").boundingBox());
  await drag(at, { x: at.x + dx, y: at.y + dy });
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
  expect((await split()).rect.width).toBeLessThan(width - 0.05);
}

// In Crop: a quarter turn to the right, a mirror, 7° by the ruler, and the
// crop's corner dragged in.
async function turnMirrorStraightenCrop() {
  await openTool(ctx.window, "crop");
  await button("90° R").click();
  await expect.poll(async () => (await state()).photo.geometry.orient.q).toBe(1);
  await button("Flip H").click();
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(true);
  // The ruler: 600 px over ±45°, so +47 px is 7°.
  const zero = middleOf(await ctx.window.getByTestId("angle-ruler").boundingBox());
  await drag(zero, { x: zero.x + 47, y: zero.y });
  await expect.poll(async () => (await state()).photo.geometry.angle).toBeCloseTo(7, 0);
  const { photo: { geometry: { crop } } } = await state();
  const corner = middleOf(await ctx.window.locator('[data-crop-handle="se"]').boundingBox());
  await drag(corner, { x: corner.x - 60, y: corner.y - 30 });
  await expect.poll(async () => (await state()).photo.geometry.crop.w).toBeLessThan(crop.w - 0.02);
  await backdoor("waitForRender");
}

// Each mark of a colour on a picture, apart (two of a colour are far apart): its pixels'
// middle { x, y, count }, as markCentroid places one.
function marksOf(raw, rgb, tolerance = 40) {
  const found = [];
  for (let y = 0; y < raw.height; y++) {
    for (let x = 0; x < raw.width; x++) {
      const i = (y * raw.width + x) * 4;
      if (raw.data[i + 3] < 128 || !rgb.every((v, c) => Math.abs(raw.data[i + c] - v) <= tolerance)) continue;
      let mark = found.find((m) => Math.abs(m.sx / m.count - x) < 40 && Math.abs(m.sy / m.count - y) < 40);
      if (!mark) found.push(mark = { sx: 0, sy: 0, count: 0 });
      mark.sx += x;
      mark.sy += y;
      mark.count += 1;
    }
  }
  return found.map(({ sx, sy, count }) => ({ x: sx / count, y: sy / count, count }));
}

// Windows side by side on a board, left to right, none past it: { w, h }'s whole width
// between the first's left and the last's right.
function expectTiled(windows, board) {
  for (const [i, at] of windows.entries()) {
    expect(at.width, `window ${i + 1}`).toBeGreaterThan(0);
    expect([at.top, at.height]).toEqual([windows[0].top, windows[0].height]);
    if (i > 0) expect(at.left).toBe(windows[i - 1].left + windows[i - 1].width);
  }
  const last = windows[windows.length - 1];
  expect(windows[0].left).toBeGreaterThanOrEqual(0);
  expect(last.left + last.width).toBeLessThanOrEqual(board.w);
  expect(windows[0].top + windows[0].height).toBeLessThanOrEqual(board.h);
}

// A text on the photo as the specs write them (159's), its middle at x, y of it.
const text = (id, { x, y, ...rest }) => ({
  opacity: 100, rotation: 0, glow: false, shadow: false,
  id, type: "text", anchor: { u: x, v: y }, text: "HHHH", fontFamily: "Inter", fontSize: 160, fontWeight: 800, bold: true, align: "center",
  fillMode: "solid", fillOpacity: 100, bgMode: "none", strokeEnabled: false, strokeWidth: 0, ...rest,
});

// These layers over those there are: a step.
async function addLayers(...layers) {
  const { leaves: there } = await state();
  await putLayers(ctx.window, layers, { add: true });
  await expect.poll(async () => (await state()).leaves.length).toBe(there.length + layers.length);
}

// The template's instance on the artboard, the frame's panel open (the templates load with
// it), laid out with what it needs where `settle`.
async function applyTemplate(id, { settle = true } = {}) {
  await expect.poll(async () => {
    await backdoor("applyFramePreset", id);
    return (await backdoor("getDocument")).artboards[0].children.some((node) => node.id === "frame");
  }, { timeout: 30_000 }).toBe(true);
  if (settle) await backdoor("waitForRender");
}

// The export's long edge, picked in the card under the top bar's size: a step.
async function exportAt(edge) {
  const { historyIndex } = await state();
  const card = ctx.window.locator('[data-header-popover="export-menu"]');
  await ctx.window.getByTestId("export-menu").click();
  await card.locator(`[data-export-size="${edge}"]`).click();
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
  await ctx.window.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
}

// The layers panel opened for `run`, and as it was after.
async function withLayersPanel(run) {
  const was = (await state()).layersPanel.open;
  await backdoor("setLayersPanel", true);
  try {
    await expect.poll(async () => (await state()).layersPanel.shown).toBe(true);
    return await run();
  } finally {
    await backdoor("setLayersPanel", was);
  }
}
const rowOf = (id) => ctx.window.locator(`[data-testid="layers-panel"] [data-layer-row="${id}"]`);
const selected = async () => [...(await state()).selectedIds].sort();
const focusedRow = () => ctx.window.evaluate(() => document.activeElement?.getAttribute("data-layer-id") ?? null);

// How many pixels of a picture (RGBA) are of `colour` (a range), in a block of it in px.
function countIn(raw, colour, { left = 0, top = 0, width = raw.width - left, height = raw.height - top } = {}) {
  let n = 0;
  for (let y = top; y < top + height; y++) {
    for (let x = left; x < left + width; x++) {
      const i = (y * raw.width + x) * 4;
      if (isIn(colour, raw.data[i], raw.data[i + 1], raw.data[i + 2])) n += 1;
    }
  }
  return n;
}

// A block of a picture { w, h } px, in fractions of it: [x0, y0, x1, y1].
const blockOf = ({ width, height }, [x0, y0, x1, y1]) => ({
  left: Math.round(x0 * width), top: Math.round(y0 * height),
  width: Math.round((x1 - x0) * width), height: Math.round((y1 - y0) * height),
});

// How many pixels of each canvas of `selector` are of `colour`, read in the test (never
// by the app).
const onCanvases = (selector, colour) => ctx.window.locator(selector).evaluateAll((canvases, { min, max }) => canvases.map((canvas) => {
  if (!canvas.width || !canvas.height) return 0;
  const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ([0, 1, 2].every((c) => data[i + c] >= min[c] && data[i + c] <= max[c])) n += 1;
  }
  return n;
}), colour);
const onPicture = async (colour) => (await onCanvases("[data-split-picture]", colour))[0];

// Split's picture of the artboard, drawn after `since` (a generation).
async function pictureDrawn(since = 0) {
  await expect.poll(async () => {
    const { picture } = await split();
    return picture && picture.status === "ready" && picture.generation > since;
  }, { timeout: 15_000 }).toBe(true);
  await expect(ctx.window.locator('[data-split-picture="ready"]')).toHaveCount(1);
}

// document.fonts.load held back `ms` (a font slow to come), or as it was with 0.
const slowFonts = (ms) => ctx.window.evaluate((delay) => {
  const fonts = document.fonts;
  fonts.loadAsItWas ??= fonts.load.bind(fonts);
  fonts.load = delay ? (...args) => new Promise((resolve) => { setTimeout(() => resolve(fonts.loadAsItWas(...args)), delay); }) : fonts.loadAsItWas;
}, ms);

// A block of the window as it is seen, { x, y, width, height } in px: RGB.
async function onScreen(clip) {
  const { data, info } = await sharp(await ctx.window.screenshot({ clip })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, n: info.width * info.height };
}
// What share of it is of `colour` (a range).
async function shareOnScreen(clip, colour) {
  const { data, n } = await onScreen(clip);
  let k = 0;
  for (let i = 0; i < data.length; i += 3) if (isIn(colour, data[i], data[i + 1], data[i + 2])) k += 1;
  return k / n;
}
// The least, of its pixels, of their brightest channel: under 255 where anything is not white.
async function brightestLeast(clip) {
  const { data } = await onScreen(clip);
  let least = 255;
  for (let i = 0; i < data.length; i += 3) least = Math.min(least, Math.max(data[i], data[i + 1], data[i + 2]));
  return least;
}

// A 16-bit PNG of `px` (RGB, 8 bits), each value v as v × 257; with an iCCP chunk of sRGB's
// profile after its header (IHDR ends at byte 33) where `profile` is asked for.
async function writeDeep(file, px, { width, height, profile }) {
  const png = await sharp(px, { raw: { width, height, channels: 3 } }).toColourspace("rgb16").png().toBuffer();
  if (!profile) {
    fs.writeFileSync(file, png);
    return;
  }
  const { icc } = await sharp(await sharp({ create: { width: 1, height: 1, channels: 3, background: "#000" } }).withIccProfile("srgb").png().toBuffer()).metadata();
  const data = Buffer.concat([Buffer.from("icc\0\0", "latin1"), zlib.deflateSync(icc)]);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length);
  head.write("iCCP", 4, "latin1");
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])));
  fs.writeFileSync(file, Buffer.concat([png.subarray(0, 33), head, data, sum, png.subarray(33)]));
}

// The anchor of the others: the artboard's whole pixels are Save As's. A bare photo, not
// cropped or turned, goes to the main process, which cuts the very raster Save As writes.
test("a bare photo's panels, side by side, are the block of it Save As writes", async () => {
  const s = await openSplit(photos.wide);
  expect(s.aspectKey).toBe("3:4");
  expect(s.count).toBe(4);
  expect(s.board).toEqual({ w: 3000, h: 1000 });
  expect(s.windows).toEqual([0, 750, 1500, 2250].map((left) => ({ left, top: 0, width: 750, height: 1000 })));

  const { files, last } = await exportTo("reference");
  expect(last.route).toBe("sharp");
  expect(last.paths).toEqual(files.map((file) => file.path));
  expect(last.board).toEqual(s.board);
  expect(last.windows).toEqual(s.windows);
  for (const [i, file] of files.entries()) {
    expect([file.width, file.height], `panel ${i + 1}`).toEqual([last.windows[i].width, last.windows[i].height]);
  }

  const whole = path.join(tmp, "reference-whole.png");
  await saveAs(whole);
  const [panels, block] = await Promise.all([stitch(last.paths), windowOf(whole, spanOf(last.windows))]);
  expect([panels.width, panels.height]).toEqual([3000, 1000]);
  expect(sameRaster(panels, block)).toBe(true);
  // Each file is its own window: side by side the seams could move and the row still match.
  for (const [i, at] of last.windows.entries()) {
    const [panel, own] = await Promise.all([readRaw(last.paths[i]), windowOf(whole, at)]);
    expect(sameRaster(panel, own), `panel ${i + 1}`).toBe(true);
  }
  await clearToasts();
});

// Turned, mirrored, straightened and cropped by Crop's controls: the main process
// cuts the very raster Save As writes. With the photo moved away the canvas cuts the same
// windows, as near the main process's as Save As's two ways are (e2e/107).
test("turned, mirrored, straightened and cropped: the panels are Save As's block, and on the canvas as near as Save As's", async () => {
  test.setTimeout(90_000);
  await openSplit(photos.marked);
  await turnMirrorStraightenCrop();
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  const s = await split();

  const { files, last } = await exportTo("turned");
  expect(last.route).toBe("sharp");
  expect([last.board, last.windows]).toEqual([s.board, s.windows]);
  for (const [i, file] of files.entries()) {
    expect([file.width, file.height], `panel ${i + 1}`).toEqual([s.windows[i].width, s.windows[i].height]);
  }
  const whole = path.join(tmp, "turned-whole.png");
  await saveAs(whole);
  const [panels, block] = await Promise.all([stitch(last.paths), windowOf(whole, spanOf(last.windows))]);
  expect(sameRaster(panels, block)).toBe(true);
  await clearToasts();

  const canvas = await withPhotoAway(photos.marked, () => exportTo("turned-canvas"));
  expect(canvas.last.route).toBe("canvas");
  expect([canvas.last.board, canvas.last.windows, canvas.last.smaller]).toEqual([s.board, s.windows, null]);
  for (const i of s.windows.keys()) {
    const [native, drawn] = await Promise.all([readRaw(last.paths[i]), readRaw(canvas.last.paths[i])]);
    expect([drawn.width, drawn.height]).toEqual([native.width, native.height]);
    expect(difference(native, drawn).mean, `panel ${i + 1}`).toBeLessThanOrEqual(1);
  }
  // Each mark, side by side as the panels are (the same windows), the one of the canvas's
  // nearest the main process's. Of a mark a panel's edge cuts, a sliver a few pixels wide
  // is too few to place it by.
  const [native, drawn] = await Promise.all([stitch(last.paths), stitch(canvas.last.paths)]);
  let compared = 0;
  for (const { rgb } of MARKS.slice(0, 4)) {
    const theirs = marksOf(drawn, rgb);
    for (const a of marksOf(native, rgb).filter(({ count }) => count > 100)) {
      const b = theirs.reduce((best, m) => (Math.hypot(m.x - a.x, m.y - a.y) < Math.hypot(best.x - a.x, best.y - a.y) ? m : best), theirs[0]);
      expect(b?.count, `the mark ${rgb} at ${a.x}, ${a.y}`).toBeGreaterThan(100);
      expect(Math.hypot(a.x - b.x, a.y - b.y), `the mark ${rgb} at ${a.x}, ${a.y}`).toBeLessThanOrEqual(0.5);
      compared += 1;
    }
  }
  expect(compared).toBeGreaterThanOrEqual(2);
  await clearToasts();
});

// What the panel and the header read is what the files are: of 1001 px, two panels of 501
// and 500. 1:1 on 1001 × 600 is two squares (2 ≥ 1.668): all of its width, 500 high, 50
// above and below.
test("the panel and the header read the files' own sizes: 501 and 500 of 1001", async () => {
  await openSplit(photos.odd);
  await button("1:1").click();
  await expect.poll(async () => (await split()).aspectKey).toBe("1:1");
  const s = await split();
  expect([s.count, s.board]).toEqual([2, { w: 1001, h: 600 }]);
  expect(s.windows).toEqual([{ left: 0, top: 50, width: 501, height: 500 }, { left: 501, top: 50, width: 500, height: 500 }]);
  await expect(ctx.window.getByTestId("split-panel-size")).toHaveText("500–501 × 500");
  await expect(ctx.window.getByText("· 1001 × 600 · Split 2 × 500–501 × 500", { exact: true })).toBeVisible();
  const { files } = await exportTo("odd");
  expect(files.map(({ width, height }) => [width, height])).toEqual([[501, 500], [500, 500]]);
  for (const file of files) {
    const m = await sharp(file.path).metadata();
    expect([m.width, m.height]).toEqual([file.width, file.height]);
  }
  await clearToasts();
  await button("3:4").click();
  await expect.poll(async () => (await split()).aspectKey).toBe("3:4");
});

// The export's size is the whole picture's (D5): the panels are cut at the photo's own,
// and the header says so.
test("with the export's long edge at 2048 the panels are cut at the photo's own size", async () => {
  await openSplit(photos.large);
  await openTool(ctx.window, "none");
  await exportAt(2048);
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  const s = await split();
  expect([s.count, s.board]).toEqual([2, { w: 3000, h: 2000 }]);
  expect(s.windows).toEqual([0, 1500].map((left) => ({ left, top: 0, width: 1500, height: 2000 })));
  await expect(ctx.window.getByTestId("split-panel-size")).toHaveText("1500 × 2000");
  await expect(ctx.window.getByText("· Original 3000 × 2000 · Split 2 × 1500 × 2000", { exact: true })).toBeVisible();
  const { files, last } = await exportTo("large");
  expect(last.route).toBe("sharp");
  expect(files.map(({ width, height }) => [width, height])).toEqual([[1500, 2000], [1500, 2000]]);
  await clearToasts();
  const whole = path.join(tmp, "large-whole.png");
  await saveAs(whole);
  expect(await sharp(whole).metadata()).toMatchObject({ width: 2048, height: 1365 });
  await clearToasts();
});

// With a template too (C4): drawn on the canvas, the panels are cut of the artboard at the
// photo's own size, not at the export's 2048 (D5), and are what the panel reads; the header
// says Original there, and the export's size out of Split.
test("a template and the export's long edge at 2048: on the canvas the panels are cut at the photo's own size", async () => {
  await openSplit(photos.large);
  await openTool(ctx.window, "frame");
  await applyTemplate("bar-id");
  await exportAt(2048);
  await expect(ctx.window.getByText(/^· 2048 × \d+$/)).toBeVisible();
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  const s = await split();
  // The bar is below the photo, as wide: the artboard is 3000 px wide, the shape the layout has.
  const { size } = await backdoor("getLayout");
  expect(s.board.w).toBe(3000);
  expect(Math.abs(s.board.h - (3000 * size.h) / size.w)).toBeLessThanOrEqual(1);
  expectTiled(s.windows, s.board);
  const widths = [...new Set(s.windows.map(({ width }) => width))].sort((a, b) => a - b).join("–");
  await expect(ctx.window.getByTestId("split-panel-size")).toHaveText(`${widths} × ${s.windows[0].height}`);
  await expect(ctx.window.getByText(`· Original ${s.board.w} × ${s.board.h} · Split ${s.count} × ${widths} × ${s.windows[0].height}`, { exact: true })).toBeVisible();

  const { files, last } = await exportTo("large-framed");
  expect(last.route).toBe("canvas");
  expect([last.board, last.windows, last.smaller]).toEqual([s.board, s.windows, null]);
  for (const [i, file] of files.entries()) {
    const m = await sharp(file.path).metadata();
    expect([m.width, m.height], `panel ${i + 1}`).toEqual([s.windows[i].width, s.windows[i].height]);
  }
  await clearToasts();
});

// 3.3's 0.5% rule: a dragged region stays while the artboard's shape is within 0.5% of the
// one it was dragged on; past that it is the default again in that step, and one undo
// brings both back. The margins by the backdoor's setPad, a step each (a slider's steps
// are merged, by time).
test("a dragged region stays through 0.27% of the artboard's shape, is the default past 0.5%, and one undo brings both back", async () => {
  await openSplit(photos.pano);
  await dragCorner();
  const dragged = await slicesOf();
  expect(dragged.auto).toBe(false);
  expect((await split()).auto).toBe(false);
  // The region as it is read: of its panels' shape, on the artboard as it is.
  const offShape = async () => {
    const [{ rect, count }, { size }] = await Promise.all([split(), backdoor("getLayout")]);
    return Math.abs((rect.width * size.w) / (rect.height * size.h) / (0.75 * count) - 1);
  };

  // 0.008 of the 800 px: 0.27% wider.
  await backdoor("setPad", { right: 0.008 });
  // (The layout's size is the artboard's shape: 3 by 1, and now 3.008.)
  await expect.poll(async () => (await backdoor("getLayout")).size.w).toBeGreaterThan(3);
  // The layout is the live edit's at once, the region Split's as last rendered,
  // and a backdoor's edit is rendered a task later: until then offShape read the region of
  // 3 by 1 on 3.008, 0.008 / 3 off (GitHub's macOS VM, 2026-12-18).
  await backdoor("waitForRender");
  const index = (await state()).historyIndex;
  expect((await split()).auto).toBe(false);
  expect(await slicesOf()).toEqual(dragged);
  expect(await offShape()).toBeLessThan(1e-6);

  // 0.04 of it: 1.3% wider than the photo.
  await backdoor("setPad", { right: 0.04 });
  await expect.poll(async () => (await split()).auto).toBe(true);
  expect((await state()).historyIndex).toBe(index + 1);
  expect((await slicesOf()).auto).toBe(true);

  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).historyIndex).toBe(index);
  expect((await state()).board.size.pad.right).toBeCloseTo(0.008, 6);
  expect(await slicesOf()).toEqual(dragged);
  expect((await split()).auto).toBe(false);
});

// D4: the region stays on the artboard. Three 3:4 panels of 2400 × 800, one fewer than
// fit: 0.75 of its width, in the middle; dragged far to the right it stops at the edge.
test("a region dragged past the artboard's edge stops at it", async () => {
  await openSplit(photos.pano);
  await button("Fewer panels").click();
  await expect(ctx.window.getByTestId("split-count")).toHaveText("3");
  const s = await split();
  expect([s.rect.x, s.rect.width]).toEqual([expect.closeTo(0.125, 4), expect.closeTo(0.75, 4)]);
  const at = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
  const from = { x: at.x + s.rectPx.x + s.rectPx.width / 2, y: at.y + s.rectPx.y + s.rectPx.height / 2 };
  await drag(from, { x: from.x + s.boardRect.width, y: from.y });
  await expect.poll(async () => (await split()).rect.x).toBeGreaterThan(0.225);
  const { rect, windows } = await split();
  // On the edge to a rounding error of the division by the stage's box (2e-16 at
  // 1024 × 684): within what a document allows a region (editDocument's REGION_SLACK).
  expect(rect.x + rect.width).toBeLessThanOrEqual(1 + 1e-9);
  expect(rect.x + rect.width).toBeCloseTo(1, 6);
  const last = windows[windows.length - 1];
  expect(last.left + last.width).toBe(2400);
});

// Past what a canvas draws (setCanvasAreaLimit, for the next save only): drawn on the
// canvas, the panels are smaller than the panel reads, and the toast says how large. The
// next export is whole again.
test("past the canvas's limit the panels are smaller and the toast says so; the next export is whole", async () => {
  await openSplit(photos.wide);
  const s = await split();
  await withPhotoAway(photos.wide, async () => {
    await backdoor("setCanvasAreaLimit", 1_000_000);
    const small = await exportTo("limited");
    expect(small.last.route).toBe("canvas");
    expect(small.last.smaller).toBeTruthy();
    expect(small.last.smaller.w * small.last.smaller.h).toBeLessThanOrEqual(1_000_000);
    for (const [i, file] of small.files.entries()) {
      const m = await sharp(file.path).metadata();
      expect([m.width, m.height]).toEqual([file.width, file.height]);
      expect(m.width, `panel ${i + 1}`).toBeLessThan(s.windows[i].width);
      expect(m.height, `panel ${i + 1}`).toBeLessThan(s.windows[i].height);
    }
    await expect(toasts().filter({ hasText: `Exported ${s.count} panels at` })).toHaveCount(1);
    await clearToasts();

    const whole = await exportTo("unlimited");
    expect([whole.last.route, whole.last.smaller]).toEqual(["canvas", null]);
    expect(whole.files.map(({ width, height }) => ({ width, height }))).toEqual(s.windows.map(({ width, height }) => ({ width, height })));
  });
  await clearToasts();
});

// The thumbnails are of the stage's picture of the artboard (D6): of a photo red on the
// left and blue on the right, the first is red and the last blue.
test("the panels' thumbnails are of the artboard: red on the left, blue on the right", async () => {
  await openSplit(photos.halves);
  await pictureDrawn();
  const { count } = await split();
  const thumbs = ctx.window.getByTestId("split-preview-strip").locator("canvas");
  await expect(thumbs).toHaveCount(count);
  const centres = () => thumbs.evaluateAll((canvases) => canvases.map((canvas) => (canvas.width && canvas.height
    ? [...canvas.getContext("2d").getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data]
    : null)));
  await expect.poll(async () => (await centres()).every(Boolean)).toBe(true);
  const seen = await centres();
  const near = (pixel, rgb) => rgb.every((v, i) => Math.abs(pixel[i] - v) <= 16);
  expect(near(seen[0], [230, 40, 40]), `${seen[0]}`).toBe(true);
  expect(near(seen[count - 1], [40, 70, 220]), `${seen[count - 1]}`).toBe(true);
});

// A photo the editor could not decode whole (failNextDecode) is shown from its preview,
// 2200 px along its long edge. Turned, the main process cuts the file's own pixels (the
// export's board is 2200 × 3300), while the panel reads the preview's (D5's one exception).
test("a photo not decoded whole: the main process cuts it at its own size, turned", async () => {
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  await backdoor("failNextDecode");
  await openEditorOn(ctx.window, photos.tall);
  await openTool(ctx.window, "crop");
  await button("90° R").click();
  await expect.poll(async () => (await state()).photo.geometry.orient.q).toBe(1);
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  const s = await split();
  expect(s.board).toEqual({ w: 1467, h: 2200 });
  expectTiled(s.windows, s.board);
  const widths = [...new Set(s.windows.map(({ width }) => width))].sort((a, b) => a - b).join("–");
  await expect(ctx.window.getByTestId("split-panel-size")).toHaveText(`${widths} × ${s.windows[0].height}`);

  const { files, last } = await exportTo("tall");
  expect(last.route).toBe("sharp");
  expect(last.board).toEqual({ w: 2200, h: 3300 });
  expect(last.windows).toHaveLength(s.count);
  expectTiled(last.windows, last.board);
  for (const [i, file] of files.entries()) {
    const m = await sharp(file.path).metadata();
    expect([m.width, m.height], `panel ${i + 1}`).toEqual([last.windows[i].width, last.windows[i].height]);
  }
  await clearToasts();
});

// N5: the photo's LUTs show a RAW rendered anew (Apple's engine), a picture of the same shape
// and another size. The slices are the document's, not the picture's: they stay as they
// were dragged. 11.2-8: the panels carry the RAW's EXIF, not the rendition's.
test("a region dragged on a RAW stays as the LUTs render it anew, and its panels carry the RAW's EXIF", async () => {
  test.skip(lacks("lutRaw"), "The LUTs' rendering of a RAW is Apple's engine (macOS)");
  test.setTimeout(180_000);
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  const dir = path.join(tmp, "raw");
  fs.mkdirSync(dir);
  // The embedded preview is larger than the RAW, so the editor opens on it, and the RAW's
  // own render is another size of the same shape.
  await writeSyntheticDng(path.join(dir, "slices.dng"), { width: 2000, height: 1125, previewWidth: 2048, previewHeight: 1152 });
  await waitForMcp(ctx.mcpPort);
  expect(await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).toMatchObject({ status: "succeeded" });
  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
  const raw = (rows.items || rows).find((row) => (row.image_path || "").endsWith("slices.dng"));
  expect(raw).toBeTruthy();
  await ctx.window.evaluate((row) => window.__afterframeTest.openEditor(row), raw);
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 30_000 });
  await waitForEditor(ctx.window, { preview: true, previewTimeout: 90_000 });
  const lutState = () => backdoor("getLutState");
  expect((await lutState()).sourcePath).not.toMatch(/raw-edit-cache/);

  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  await dragCorner();
  const dragged = await slicesOf();
  expect(dragged.auto).toBe(false);
  const boardBefore = (await split()).board;

  await pickTool(ctx.window, "lut");
  await expect.poll(async () => (await lutState()).sourcePath, { timeout: 60_000 }).toMatch(/raw-edit-cache/);
  await waitForEditor(ctx.window, { preview: true, previewTimeout: 60_000 });
  await openTool(ctx.window, "split");
  await backdoor("waitForRender");
  expect(await slicesOf()).toEqual(dragged);
  const s = await split();
  // Another rendition indeed: of another size.
  expect(s.board).not.toEqual(boardBefore);
  expect(s.auto).toBe(false);
  expectTiled(s.windows, s.board);
  const { size } = await backdoor("getLayout");
  expect(Math.abs((s.rect.width * size.w) / (s.rect.height * size.h) / (0.75 * s.count) - 1)).toBeLessThan(1e-6);

  // The render given another camera's EXIF, as e2e 35 does: the panels' is the RAW's.
  const render = (await lutState()).sourcePath;
  fs.writeFileSync(render, await sharp(render).withExif({ IFD0: { Make: "Rendition", Model: "Not the RAW" } }).jpeg({ quality: 95 }).toBuffer());
  const { files } = await exportTo("raw-panels");
  expect(files.length).toBe(s.count);
  for (const file of files) {
    const exif = (await sharp(file.path).metadata()).exif?.toString("latin1") ?? "";
    expect(exif, `${path.basename(file.path)}: the RAW's camera`).toContain("Synthetic DNG");
    expect(exif).not.toContain("Not the RAW");
  }
  await clearToasts();
});

// ── C4: the layers are cut with the artboard, and locked while it is ──────────────────

// 8.9, D1, D2: in Split the layers are locked wherever the user would change one: none is
// on the stage, the keys that change them do nothing, the rows' buttons can't be pressed
// and say why, no row is named, none has its menu, and Undo is the one history. A row picked
// leaves Split for the panel of what is selected then, and changes nothing. Going into Split
// makes what was still being typed a step first.
test("in Split the layers are locked: the stage, the keys and the rows change nothing, and Undo undoes; a row picked leaves it", async () => {
  test.setTimeout(90_000);
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  await openEditorOn(ctx.window, photos.lock);
  await withLayersPanel(async () => {
    await openTool(ctx.window, "none");
    const start = (await state()).historyIndex;
    // Off the region (two 3:4 panels, 0.75 of the width in the middle), and in it.
    await addLayers(text("green", { text: "I", fillColor: "#00ff00", x: 0.06, y: 0.5 }));
    await addLayers(text("red", { fillColor: "#ff0000", x: 0.5, y: 0.5 }));
    await expect.poll(async () => (await state()).historyIndex).toBe(start + 2);
    // Copied, for ⌘V in Split.
    await rowOf("green").click();
    await expect.poll(selected).toEqual(["green"]);
    await ctx.window.keyboard.press("ControlOrMeta+c");

    await openTool(ctx.window, "split");
    await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
    expect((await state()).layersLocked).toBe(true);
    expect((await state()).historyIndex).toBe(start + 2);
    await pictureDrawn();
    await expect(ctx.window.locator("[data-editor-layer-wrapper]")).toHaveCount(0);
    expect(await onPicture(RED)).toBeGreaterThan(20);
    expect(await onPicture(GREEN)).toBeGreaterThan(20);
    const doc = await backdoor("getDocument");
    const unchanged = async (panel = "split") => {
      await backdoor("waitForRender");
      expect(await backdoor("getDocument")).toEqual(doc);
      const { historyIndex, panel: shown, layersLocked } = await state();
      expect([historyIndex, shown, layersLocked]).toEqual([start + 2, panel, panel === "split"]);
    };

    // A click and a drag on the green text, off the region.
    const board = await ctx.window.locator("[data-split-picture]").boundingBox();
    const onGreen = { x: board.x + 0.06 * board.width, y: board.y + 0.5 * board.height };
    await ctx.window.mouse.click(onGreen.x, onGreen.y);
    await drag(onGreen, { x: onGreen.x + 30, y: onGreen.y + 20 });
    await unchanged();

    // The keys, with a text selected: nothing deleted, nothing pasted.
    await backdoor("selectLayers", ["red"]);
    await expect.poll(selected).toEqual(["red"]);
    for (const key of ["Delete", "Backspace", "ControlOrMeta+v"]) await ctx.window.keyboard.press(key);
    await unchanged();

    // The rows' buttons can't be pressed, and say why.
    for (const id of ["green", "red"]) {
      for (const testId of ["layer-visibility", "layer-lock"]) {
        await expect(rowOf(id).getByTestId(testId)).toHaveAttribute("aria-disabled", "true");
        await expect(rowOf(id).getByTestId(testId)).toHaveAttribute("title", "Layers are locked while splitting");
      }
    }
    // (Playwright clicks no control that says it is disabled: past that check.)
    await rowOf("green").getByTestId("layer-visibility").click({ force: true });
    await rowOf("green").getByTestId("layer-lock").click({ force: true });
    // A right click opens no menu, and picks nothing.
    await rowOf("green").click({ button: "right" });
    await expect(ctx.window.getByTestId("layer-menu")).toHaveCount(0);
    expect(await selected()).toEqual(["red"]);
    // From the keys no row is named: Tab goes to the selected one's row.
    const intoTree = async () => {
      await ctx.window.getByTestId("layers-panel").getByTestId("layers-panel-collapse").focus();
      await ctx.window.keyboard.press("Tab");
      return focusedRow();
    };
    expect(await intoTree()).toBe("red");
    await ctx.window.keyboard.press("F2");
    await expect(rowOf("red").locator("input")).toHaveCount(0);
    await unchanged();

    // ⌘Z takes back the red text, still in Split (D1), and the stage's picture is without it;
    // ⇧⌘Z has it there again.
    let { generation } = (await split()).picture;
    await ctx.window.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await state()).historyIndex).toBe(start + 1);
    expect((await state()).leaves.map(({ id }) => id)).toEqual(["green"]);
    expect((await state()).panel).toBe("split");
    await pictureDrawn(generation);
    expect(await onPicture(RED)).toBe(0);
    expect(await onPicture(GREEN)).toBeGreaterThan(20);
    ({ generation } = (await split()).picture);
    await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(async () => (await state()).historyIndex).toBe(start + 2);
    await unchanged();
    await pictureDrawn(generation);
    expect(await onPicture(RED)).toBeGreaterThan(20);

    // Rows are picked by a click, a ⇧ click and an arrow in the tree: each leaves Split.
    await rowOf("green").click();
    await expect.poll(selected).toEqual(["green"]);
    await unchanged("layer");
    await openTool(ctx.window, "split");
    await rowOf("red").click({ modifiers: ["Shift"] });
    await expect.poll(selected).toEqual(["green", "red"]);
    await unchanged("multi");
    await openTool(ctx.window, "split");
    const rows = await ctx.window.locator('[data-testid="layers-panel"] [data-layer-row]').evaluateAll((all) => all.map((row) => row.getAttribute("data-layer-row")));
    const from = await intoTree();
    expect(["green", "red"]).toContain(from);
    const to = from === "red" ? "green" : "red";
    await ctx.window.keyboard.press(rows.indexOf(to) > rows.indexOf(from) ? "ArrowDown" : "ArrowUp");
    await expect.poll(selected).toEqual([to]);
    expect(await focusedRow()).toBe(to);
    await unchanged("layer");

    // In Properties the same keys paste what was copied, and delete.
    await ctx.window.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await state()).historyIndex).toBe(start + 1);
    await rowOf("green").click();
    await expect.poll(selected).toEqual(["green"]);
    await ctx.window.keyboard.press("ControlOrMeta+v");
    await expect.poll(async () => (await state()).leaves.length).toBe(2);
    await ctx.window.keyboard.press("Delete");
    await expect.poll(async () => (await state()).leaves.map(({ id }) => id)).toEqual(["green"]);
    expect((await state()).historyIndex).toBe(start + 3);

    // The text being typed is a step of its own as Split opens (丙 21), the one ⌘Z takes back.
    await rowOf("green").click();
    const words = ctx.window.locator('[data-editor-panel="layer"] textarea');
    await expect(words).toHaveValue("I");
    const index = (await state()).historyIndex;
    const opened = await words.evaluate(async (field) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, "II");
      field.dispatchEvent(new Event("input", { bubbles: true }));
      const api = window.__afterframeTest;
      const opening = api.openTool("split");
      const at = api.getState().historyIndex;
      await opening;
      return at;
    });
    expect(opened).toBe(index + 1);
    expect((await state()).leaves[0].text).toBe("II");
    await ctx.window.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await state()).historyIndex).toBe(index);
    expect((await state()).leaves[0].text).toBe("I");
    expect((await state()).panel).toBe("split");
  });
});

// C4: a template and a text are cut with the artboard: nothing holds the export back, the
// region is the largest of its panels in the artboard's middle, Enter exports, and side by
// side the panels are the block Save As writes (both drawn on the canvas, both PNG).
test("with a template and a text the panels are the artboard's: Enter exports them, the block Save As writes", async () => {
  test.setTimeout(90_000);
  await openSplit(photos.large);
  await openTool(ctx.window, "frame");
  await applyTemplate("bar-id");
  await addLayers(text("red", { fillColor: "#ff0000", x: 0.5, y: 0.5 }));
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  await expect(ctx.window.getByTestId("split-export")).toBeEnabled();
  const s = await split();
  expect(s.isAutoCount).toBe(true);
  // doc/slices.js's defaultRegion: the largest region of the panels' shape, in the middle.
  const { size } = await backdoor("getLayout");
  const aspect = size.w / size.h;
  const ratio = 0.75 * s.count;
  const want = ratio >= aspect
    ? { x: 0, y: (1 - aspect / ratio) / 2, width: 1, height: aspect / ratio }
    : { x: (1 - ratio / aspect) / 2, y: 0, width: ratio / aspect, height: 1 };
  for (const side of ["x", "y", "width", "height"]) expect(s.rect[side], side).toBeCloseTo(want[side], 6);

  const dir = s.resolvedOutputDir;
  expect(fs.existsSync(dir) ? fs.readdirSync(dir) : []).toEqual([]);
  await clearToasts();
  // Off any field, which would keep Enter to itself.
  await ctx.window.evaluate(() => document.activeElement?.blur());
  await ctx.window.keyboard.press("Enter");
  await expect(toasts().filter({ hasText: `Exported ${s.count} panels` })).toHaveCount(1, { timeout: 30_000 });
  await expect.poll(async () => (await split()).exporting).toBe(false);
  const last = await backdoor("lastSplitExport");
  expect(last.route).toBe("canvas");
  expect([last.board, last.windows, last.smaller]).toEqual([s.board, s.windows, null]);
  expect(fs.readdirSync(dir).sort()).toEqual(last.paths.map((file) => path.basename(file)).sort());

  const whole = path.join(tmp, "framed-whole.png");
  await saveAs(whole);
  expect(await sharp(whole).metadata()).toMatchObject({ width: s.board.w, height: s.board.h });
  const [panels, block] = await Promise.all([stitch(last.paths), windowOf(whole, spanOf(last.windows))]);
  const diff = meanDiff(panels, block);
  test.info().annotations.push({ type: "mean difference", description: String(diff) });
  expect(diff).toBeLessThanOrEqual(1);
  expect(countIn(panels, RED), "the red text").toBeGreaterThan(1000);
  await clearToasts();
});

// 乙6, 丙14: until the picture of the artboard is drawn (here a font on its way) the stage
// shows a placeholder: the photo where the layout puts it, on the artboard's background,
// not an empty box. Read off the screen, as it is seen. Once the picture is there the
// region's handles show on the template's white bar too, by their dark hairline.
test("while the artboard's picture is drawn the stage shows the photo where it goes, on the artboard's white; the handles show on it", async () => {
  test.setTimeout(90_000);
  await openSplit(photos.blue);
  await openTool(ctx.window, "frame");
  await applyTemplate("bar-id");
  await addLayers(text("slow", { fillColor: "#ff0000", x: 0.1, y: 0.15, fontSize: 60 }));
  const { size, photo } = await backdoor("getLayout");
  // Where the photo ends and the bar begins, down the artboard.
  const below = (photo.y + photo.h) / size.h;
  expect(below, "the bar under the photo").toBeLessThan(0.95);
  const since = (await split()).picture?.generation ?? 0;
  await slowFonts(6000);
  let box;
  try {
    await pickTool(ctx.window, "split", { rendered: false });
    await expect(ctx.window.locator('[data-split-picture="drawing"]')).toHaveCount(1);
    await expect(ctx.window.locator("[data-split-placeholder] canvas")).toHaveCount(1);
    // The artboard's box in the window (boardRect is the stage's): the picture's canvas is on it.
    box = await ctx.window.locator("[data-split-picture]").boundingBox();
    // Blocks of the stage about fractions of the artboard, in px on screen.
    const at = (fx, fy, width, height) => ({ x: box.x + fx * box.width - width / 2, y: box.y + fy * box.height - height / 2, width, height });
    // The photo, in the third panel halfway down it; the bar's white under it, in its middle.
    expect(await shareOnScreen(at(0.8, below / 2, 30, 30), NEAR_BLUE), "the photo").toBeGreaterThan(0.9);
    expect(await shareOnScreen(at(0.5, (below + 1) / 2, 30, 6), WHITE), "the artboard's white").toBeGreaterThan(0.9);
    expect((await split()).picture.status).toBe("drawing");
  } finally {
    await slowFonts(0);
  }
  await pictureDrawn(since);
  await expect(ctx.window.locator("[data-split-placeholder]")).toHaveCount(0);

  // The region reaches into the white bar (D8). Its corners' handles, white, are seen there:
  // inside the region just above its bottom edge, where the bar is white, something is not.
  const region = await ctx.window.getByTestId("split-region").boundingBox();
  const bottom = region.y + region.height;
  // The blocks read, 8 px up from the region's bottom, are all on the bar (some 15 px high
  // in a 1024 × 684 window with the layers panel open).
  expect(bottom - 8, "the blocks read, on the bar").toBeGreaterThan(box.y + below * box.height + 2);
  for (const x of [region.x + 6, region.x + region.width - 18]) {
    const least = await brightestLeast({ x, y: bottom - 8, width: 12, height: 7 });
    expect(least, `by the handle ${Math.round(x - region.x)} px into the region`).toBeLessThan(215);
  }
});

// A 16-bit PNG, with sRGB's profile (as a 16-bit export carries one) or with none: Save As
// and the panels are in the photo's own colours (an 8-bit decode of it, as the editor shows
// it), and the panels are the block of the Save As.
test("a 16-bit photo, with a profile or none: Save As and the panels are in its colours", async () => {
  test.setTimeout(90_000);
  const width = 2400;
  const height = 1000;
  const px = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      px[i] = Math.round((x / width) * 255);
      px[i + 1] = 255 - Math.round((x / width) * 255);
      px[i + 2] = Math.round((y / height) * 200);
    }
  }
  const shown = await readRaw(await sharp(px, { raw: { width, height, channels: 3 } }).png().toBuffer());
  for (const profile of [true, false]) {
    const label = profile ? "deep" : "deep-bare";
    const file = path.join(tmp, `${label}.png`);
    await writeDeep(file, px, { width, height, profile });
    expect(await sharp(file).metadata()).toMatchObject({ depth: "ushort" });
    await registerPhoto(ctx.window, file);
    await openSplit(file);
    const { last } = await exportTo(label);
    expect(last.route).toBe("sharp");
    const whole = path.join(tmp, `${label}-whole.png`);
    await saveAs(whole);
    const [panels, block] = await Promise.all([stitch(last.paths), windowOf(whole, spanOf(last.windows))]);
    expect(sameRaster(panels, block), `${label}: the panels are the Save As's block`).toBe(true);
    const off = difference(await readRaw(whole), shown);
    test.info().annotations.push({ type: `${label}: Save As against the photo`, description: JSON.stringify(off) });
    expect(off.mean, `${label}: the Save As is the photo's colours`).toBeLessThanOrEqual(1);
    await clearToasts();
  }
});

// D3: a file dragged in from Finder is not taken in Split: the editor does not claim the
// drag, so App's own handler (on the window, after it) has the pointer say nothing can be
// dropped, and no hint shows. In Properties the same drag is a logo's. Who claimed it is
// read on the document, between the two: a made-up DataTransfer keeps the dropEffect
// "none" whatever is set. (A made-up File has no path, so a drop imports nothing either
// way: useFramePlacement.test.jsx has the drop.)
test("in Split a file dragged in is not taken: no hint, and nothing can be dropped", async () => {
  await openSplit(photos.wide);
  const editor = ctx.window.locator('[data-layer="editor"]');
  const dragged = (type) => editor.evaluate((root, kind) => {
    const data = new DataTransfer();
    data.items.add(new File(["x"], "logo.png", { type: "image/png" }));
    const event = new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true, relatedTarget: null });
    let claimed = null;
    const read = (seen) => { claimed = seen.defaultPrevented; };
    document.addEventListener(kind, read, { once: true });
    try {
      root.dispatchEvent(event);
    } finally {
      document.removeEventListener(kind, read);
    }
    return { claimed, prevented: event.defaultPrevented };
  }, type);
  const hint = ctx.window.locator("[data-logo-drop-hint]");

  await openTool(ctx.window, "none");
  expect(await dragged("dragover")).toEqual({ claimed: true, prevented: true });
  await expect(hint).toHaveCount(1);
  await dragged("dragleave");
  await expect(hint).toHaveCount(0);

  await openTool(ctx.window, "split");
  expect(await dragged("dragover")).toEqual({ claimed: false, prevented: true });
  await expect(hint).toHaveCount(0);
  await dragged("drop");
  await expect(hint).toHaveCount(0);
  expect((await state()).panel).toBe("split");
});

// The LUT grades the photo and nothing on it; a text behind the subject shows the photo
// where it is behind; the panels' thumbnails have what the panels have (N13). The photo is
// flat blue, 3000 × 1000: four 3:4 panels cover it.
test("a LUT, a text in front and one behind, a sticker and a wash: in the panels and their thumbnails as Save As draws them", async () => {
  test.setTimeout(120_000);
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  await openEditorOn(ctx.window, photos.blue);
  const graded = !lacks("lut");
  if (graded) {
    // Red and blue swapped (137's).
    const pack = path.join(ctx.userDataDir, "Split Pack");
    fs.mkdirSync(pack);
    const cube = ["LUT_3D_SIZE 2", ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${b} ${g} ${r}`)))].join("\n");
    fs.writeFileSync(path.join(pack, "Swap RB.cube"), cube);
    const { imported } = await ctx.window.evaluate((folder) => window.mediaWorkspace.importLuts([folder]), pack);
    expect(imported).toHaveLength(1);
    await pickTool(ctx.window, "lut");
    await backdoor("refreshLuts");
    const cell = ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Swap RB']");
    await expect(cell).toHaveCount(1, { timeout: 10_000 });
    await cell.click();
    await expect.poll(async () => (await backdoor("getLutState")).gradedReady, { timeout: 15_000 }).toBe(true);
    await ctx.window.getByTestId("lut-strength").fill("100");
  }
  await openTool(ctx.window, "none");
  // Far on the left half, near on the right one.
  const depth = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000000" } })
    .composite([{ input: await sharp({ create: { width: 32, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer(), left: 32, top: 0 }])
    .png().toBuffer();
  await backdoor("loadTestDepth", `data:image/png;base64,${depth.toString("base64")}`);
  const orange = `data:image/png;base64,${(await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 255, g: 140, b: 0, alpha: 1 } } }).png().toBuffer()).toString("base64")}`;
  await addLayers(
    text("front", { text: "HH", fontSize: 200, fillColor: "#ff0080", x: 0.125, y: 0.3 }),
    text("behind", { text: "HH", fontSize: 200, fillColor: "#80ff00", x: 0.75, y: 0.3, occlusion: 0.5 }),
    {
      opacity: 100, rotation: 0, glow: false, shadow: false, id: "orange", type: "image", src: orange,
      natural: { w: 64, h: 64 }, scale: 0.08, outlineWidth: 0, anchor: { u: 0.375, v: 0.3 },
    },
    { id: "wash", type: "shape", mode: "solid", color: "#ffff00", opacity: 100, edge: "bottom", coverage: 0.2 },
  );
  await expect.poll(() => backdoor("getLayerMask", "behind"), { timeout: 10_000 }).not.toBeNull();
  await backdoor("waitForRender");

  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  const s = await split();
  expect(s.windows).toEqual([0, 750, 1500, 2250].map((left) => ({ left, top: 0, width: 750, height: 1000 })));
  await pictureDrawn();
  // Their colours, as nothing grades them; the photo's, graded where there is a LUT.
  const FRONT = { min: [200, 0, 90], max: [255, 60, 170] };
  const BEHIND = { min: [90, 200, 0], max: [170, 255, 60] };
  const ORANGE = { min: [200, 100, 0], max: [255, 180, 60] };
  const YELLOW = { min: [200, 200, 0], max: [255, 255, 60] };
  const PHOTO = graded ? { min: [180, 40, 0], max: [255, 100, 80] } : { min: [0, 40, 180], max: [80, 100, 255] };
  const thumbs = "[data-testid='split-preview-strip'] canvas";
  await expect(ctx.window.locator(thumbs)).toHaveCount(4);
  await expect.poll(async () => (await onCanvases(thumbs, FRONT))[0], { timeout: 10_000 }).toBeGreaterThan(10);
  expect((await onCanvases(thumbs, ORANGE))[1]).toBeGreaterThan(10);
  expect((await onCanvases(thumbs, YELLOW)).every((n) => n > 10)).toBe(true);

  const { last } = await exportTo("everything");
  expect(last.route).toBe("canvas");
  const panels = await stitch(last.paths);
  expect([panels.width, panels.height]).toEqual([3000, 1000]);
  const area = (block) => blockOf(panels, block);
  const all = (block) => { const at = area(block); return at.width * at.height; };
  expect(countIn(panels, FRONT, area([0, 0.1, 0.25, 0.5])), "the text in front").toBeGreaterThan(10_000);
  expect(countIn(panels, ORANGE, area([0.33, 0.18, 0.42, 0.42])), "the sticker").toBeGreaterThan(30_000);
  expect(countIn(panels, YELLOW, area([0.55, 0.85, 0.65, 0.98]))).toBe(all([0.55, 0.85, 0.65, 0.98]));
  expect(countIn(panels, PHOTO, area([0.55, 0.55, 0.6, 0.75]))).toBe(all([0.55, 0.55, 0.6, 0.75]));
  // Behind the subject the text is not drawn: there is the photo.
  expect(countIn(panels, BEHIND, area([0.6, 0.1, 0.9, 0.5])), "the text behind").toBe(0);
  expect(countIn(panels, PHOTO, area([0.6, 0.1, 0.9, 0.5]))).toBe(all([0.6, 0.1, 0.9, 0.5]));
  await clearToasts();
});

// ⌘S and ⇧⌘S are the editor's in Split too: Save As asks where the picture goes, not the
// panels, and Overwrite asks first. Neither exports, and Split stays.
test("in Split ⇧⌘S asks where to save the picture and ⌘S asks to overwrite it; no panel is written", async () => {
  await openSplit(photos.stripes);
  await addLayers(text("words", { fillColor: "#ff00ff", x: 0.5, y: 0.5 }));
  await backdoor("waitForRender");
  const before = fs.readdirSync(tmp).sort();
  const was = fs.readFileSync(photos.stripes);
  // The system's save panel, answered in the main process: a cancel, and what it was asked.
  await ctx.app.evaluate(({ dialog }) => {
    globalThis.__savePanelCalls = [];
    globalThis.__showSaveDialog ??= dialog.showSaveDialog;
    dialog.showSaveDialog = async (...args) => {
      const options = args.find((arg) => arg && typeof arg === "object" && "filters" in arg) || args.at(-1);
      globalThis.__savePanelCalls.push(options.defaultPath);
      return { canceled: true, filePath: "" };
    };
  });
  const asked = () => ctx.app.evaluate(() => globalThis.__savePanelCalls);
  try {
    await ctx.window.keyboard.press("ControlOrMeta+Shift+s");
    await expect.poll(async () => (await asked()).length).toBe(1);
    const [proposed] = await asked();
    expect(path.basename(proposed)).toBe("stripes_edited.jpg");
    expect(fs.realpathSync(path.dirname(proposed))).toBe(fs.realpathSync(tmp));

    await ctx.window.keyboard.press("ControlOrMeta+s");
    const question = ctx.window.locator("[data-layer='confirm']");
    await expect(question).toContainText("Overwrite stripes.jpg?");
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(question).toHaveCount(0);
  } finally {
    await ctx.app.evaluate(({ dialog }) => { dialog.showSaveDialog = globalThis.__showSaveDialog; });
  }
  expect((await state()).panel).toBe("split");
  expect((await split()).exporting).toBe(false);
  expect(fs.readdirSync(tmp).sort()).toEqual(before);
  expect(fs.readFileSync(photos.stripes).equals(was)).toBe(true);
});

// A photo the editor could not decode whole, with a text: cut on the canvas from the
// picture the editor has (2200 px along its long edge), which the panel reads, and the
// toast says how large they are.
test("a photo not decoded whole, with a text: cut on the canvas at the picture's size, and the toast says so", async () => {
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  await backdoor("failNextDecode");
  await openEditorOn(ctx.window, photos.tall);
  await addLayers(text("words", { fillColor: "#ff00ff", x: 0.5, y: 0.5 }));
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  const s = await split();
  expect(s.board).toEqual({ w: 2200, h: 1467 });
  await clearToasts();
  const { files, last } = await exportTo("tall-text");
  expect(last.route).toBe("canvas");
  expect([last.board, last.windows]).toEqual([s.board, s.windows]);
  expect(last.smaller).toMatchObject({ w: 2200, h: 1467 });
  for (const [i, file] of files.entries()) {
    const m = await sharp(file.path).metadata();
    expect([m.width, m.height], `panel ${i + 1}`).toEqual([s.windows[i].width, s.windows[i].height]);
  }
  await expect(toasts().filter({ hasText: `Exported ${s.count} panels at` })).toHaveCount(1);
  await clearToasts();
});

// As Save As does, the export waits for what the frame is drawn with, and the panels are
// drawn with it once it has come: side by side they are the block Save As writes then.
// Held back here: a logo of mine chosen for the camera's brand after the template is on
// (140's). What a template is applied with is waited for before it is on (useLayoutEnv's
// settle), so a hold set before it would hold the template, not the export.
test("the export waits for a logo on its way, and the panels have it", async () => {
  test.setTimeout(90_000);
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  const svg = path.join(tmp, "round.svg");
  fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="#1d4ed8"/></svg>');
  const { logo } = await ctx.window.evaluate((o) => window.mediaWorkspace.importPersonalLogo(o), { filePath: svg, kind: "camera", brand: "canon" });
  // By its catalog row, which the frame reads the camera of (140's).
  await openEditorOn(ctx.window, await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photos.camera));
  await openTool(ctx.window, "frame");
  await applyTemplate("bar-id");
  const logos = ctx.window.locator("[data-camera-logos]");
  let s;
  await backdoor("holdResource", "logos", 6000);
  try {
    await logos.locator('[data-change-camera-logo="brand"]').click();
    await logos.locator(`[data-logo-picker] [data-pick-logo="${logo.id}"]`).click();
    await expect(logos).toHaveAttribute("data-brand-choice", logo.id);
    await openTool(ctx.window, "split");
    await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
    // 2:3, two panels: the whole width of the board and the bar's logo in them.
    await button("2:3").click();
    await expect.poll(async () => (await split()).aspectKey).toBe("2:3");
    s = await split();
    expect(s.count).toBe(2);
    const dir = s.resolvedOutputDir;
    const written = () => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
    expect(written()).toEqual([]);
    await clearToasts();
    await ctx.window.getByTestId("split-export").click();
    await ctx.window.waitForTimeout(1000);
    expect(written(), "nothing before the logo has come").toEqual([]);
    expect((await split()).exporting).toBe(true);
    await expect(toasts().filter({ hasText: `Exported ${s.count} panels` })).toHaveCount(1, { timeout: 20_000 });
    expect(written()).toHaveLength(s.count);
  } finally {
    await backdoor("holdResource", "logos", null);
  }
  const last = await backdoor("lastSplitExport");
  expect(last.route).toBe("canvas");
  const panels = await stitch(last.paths);
  // The round one is laid out now, not Canon's (wide): dark on the white bar, a circle that
  // fills its box once its transparent margin is trimmed, π/4 of it less its soft edge (140's).
  const st = await state();
  const drawn = st.artboardLayers.find(({ element }) => element === "logo");
  const { natural } = st.leaves.find(isCameraLogo);
  expect(natural.w / natural.h).toBeCloseTo(1, 1);
  const span = spanOf(last.windows);
  const box = {
    left: Math.round(drawn.box.x * last.board.w) - span.left, top: Math.round(drawn.box.y * last.board.h) - span.top,
    width: Math.round(drawn.box.w * last.board.w), height: Math.round(drawn.box.h * last.board.h),
  };
  expect(box.left >= 0 && box.top >= 0 && box.left + box.width <= panels.width && box.top + box.height <= panels.height, JSON.stringify(box)).toBe(true);
  const dark = countIn(panels, { min: [0, 0, 0], max: [79, 79, 79] }, box) / (box.width * box.height);
  test.info().annotations.push({ type: "the logo's dark share", description: String(dark) });
  expect(dark, "the round logo in the panels").toBeGreaterThan(0.68);
  expect(dark, "the round logo in the panels").toBeLessThan(0.82);
  const whole = path.join(tmp, "camera-whole.png");
  await saveAs(whole);
  const block = await windowOf(whole, span);
  const diff = meanDiff(panels, block);
  test.info().annotations.push({ type: "mean difference", description: String(diff) });
  expect(diff).toBeLessThanOrEqual(1);
  await clearToasts();
  // The ratio is remembered: back to 3:4 for what follows.
  await button("3:4").click();
  await expect.poll(async () => (await split()).aspectKey).toBe("3:4");
});

// ── A tight crop's sharp picture (R4's C5) ──────────────────────────────────────

// A photo 4800 × 3200 as it is shown, of soft colour fields with three small discs about
// (0.3, 0.3) of it (TURNED_MARKS), in colours the fields never come near; and the crop about
// them, 0.08 × 0.12 of the photo: 384 px of it a side, too few of the preview's for the
// stage in any window, so Split draws it from the photo (R3's threshold).
const TURNED = { width: 4800, height: 3200 };
const TURNED_MARKS = [
  { at: [1320, 840], rgb: [255, 0, 255] }, { at: [1560, 880], rgb: [0, 255, 255] }, { at: [1380, 1080], rgb: [255, 255, 0] },
];
const TURNED_CROP = { cx: 0.3, cy: 0.3, w: 0.08, h: 0.12 };
function turnedUpright() {
  const { width, height } = TURNED;
  const buf = Buffer.alloc(width * height * 3);
  const wave = (v, period) => Math.sin((2 * Math.PI * v) / period);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      buf[i] = Math.round(128 + 60 * wave(x, width / 1.5));
      buf[i + 1] = Math.round(128 + 60 * wave(y, height / 1.25));
      buf[i + 2] = Math.round(128 + 50 * wave(x + y, (width + height) / 2));
    }
  }
  const radius = 24;
  for (const { at: [cx, cy], rgb } of TURNED_MARKS) {
    for (let y = cy - radius - 1; y <= cy + radius + 1; y++) {
      for (let x = cx - radius - 1; x <= cx + radius + 1; x++) {
        const cover = Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)));
        const i = (y * width + x) * 3;
        for (let c = 0; c < 3; c++) buf[i + c] = Math.round(rgb[c] * cover + buf[i + c] * (1 - cover));
      }
    }
  }
  return buf;
}
// The upright picture stored as an EXIF orientation says (sharp flips before it turns), so
// that every one of them is shown as the same picture.
const STORED = {
  1: (image) => image, 2: (image) => image.flop(), 3: (image) => image.rotate(180), 4: (image) => image.flip(),
  5: (image) => image.rotate(-90).flop(), 6: (image) => image.rotate(-90), 7: (image) => image.rotate(90).flop(), 8: (image) => image.rotate(90),
};
async function writeTurned(file, upright, orientation) {
  const raw = { width: TURNED.width, height: TURNED.height, channels: 3 };
  const stored = await STORED[orientation](sharp(upright, { raw })).raw().toBuffer({ resolveWithObject: true });
  await sharp(stored.data, { raw: stored.info }).withMetadata({ orientation }).jpeg({ quality: 95 }).toFile(file);
}

// The photo cropped to `crop` (the document's geometry, loaded as an undo would), with
// `more` of the geometry (an angle), and Split on it again. With `since` (the generation of
// the picture before), the crop's picture is drawn in Split before it is left: the decode
// it starts is then over and its picture kept across Crop and back. Without, that decode
// can come back while Crop is up, and Split, back, draws of the block kept ("stored")
// rather than of the decode it waited for ("block"), as a slow machine did (CI on GitHub's
// macOS VM, 2026-12-17).
async function cropInSplit(crop, more = {}, since = null) {
  const doc = await backdoor("getDocument");
  Object.assign(doc.artboards[0].children.find(({ id }) => id === "photo").geometry, { crop, ...more });
  await backdoor("loadDocument", doc);
  if (since !== null) await pictureDrawn(since);
  await openTool(ctx.window, "crop");
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
}

// Split's picture on the stage, read in the test (never by the app).
async function stageRaw() {
  const png = await ctx.window.locator("[data-split-picture]").evaluate((canvas) => canvas.toDataURL("image/png").split(",")[1]);
  return readRaw(Buffer.from(png, "base64"));
}

// Split draws a tight crop from the photo (R3's threshold), turned as its EXIF orientation
// says: in each of the eight the stage's picture is the photo as Save As writes it, each disc
// where the file has it, and as near the file as a picture resampled twice is. `from`: what
// it is drawn from. Each orientation is a photo of its own, none of it drawn whole yet.
async function tightCropInEachOrientation(label, from) {
  await wideStage(ctx.window); // its picture is chosen by the size it is shown at
  const upright = turnedUpright();
  for (let orientation = 1; orientation <= 8; orientation += 1) {
    const what = `${label}, orientation ${orientation}`;
    const photo = path.join(tmp, `${label}-${orientation}.jpg`);
    await writeTurned(photo, upright, orientation);
    await registerPhoto(ctx.window, photo);
    await openSplit(photo);
    await pictureDrawn();
    const { generation } = (await split()).picture;
    await cropInSplit(TURNED_CROP, {}, generation);
    await pictureDrawn(generation);
    expect((await split()).picture.from, what).toBe(from);
    const stage = await stageRaw();
    const saved = path.join(tmp, `${label}-${orientation}.png`);
    await saveAs(saved);
    await clearToasts();
    const file = await readRaw(saved);
    expect([file.width, file.height], what).toEqual([384, 384]);
    const shrunk = await resizedRaw(stage, file.width, file.height);
    for (const { rgb } of TURNED_MARKS) {
      const [a, b] = [markCentroid(file, rgb), markCentroid(shrunk, rgb)];
      expect(a?.count, `${what}: the disc ${rgb} in the file`).toBeGreaterThan(400);
      expect(b?.count, `${what}: the disc ${rgb} on the stage`).toBeGreaterThan(400);
      expect(Math.hypot(a.x - b.x, a.y - b.y), `${what}: the disc ${rgb}`).toBeLessThanOrEqual(1);
    }
    const diff = meanDiff(shrunk, file);
    test.info().annotations.push({ type: `${what}: mean difference`, description: String(diff) });
    expect(diff, what).toBeLessThanOrEqual(3);
  }
}

// As the app is: drawn from the photo decoded whole, as no platform decodes the block from
// the file yet (EditorOverlay's BLOCK_DECODE_PLATFORMS).
test("a tight crop of a JPEG in each EXIF orientation: Split's sharp picture is the photo as Save As writes it", async () => {
  test.setTimeout(300_000);
  await tightCropInEachOrientation("turned", "whole");
});

// The block decoded from the file off the main thread (render/blockDecode.js), turned on for
// this test: Chromium crops a file turned a quarter by the box reflected through its middle,
// and stretches a bitmap of a quarter-turned file on a bitmaprenderer (both worked round
// there), which only a real file shows. Where it would be turned on first: macOS, in
// Electron.
test("decoded from the file off the main thread, a tight crop in each EXIF orientation is the photo as Save As writes it", async () => {
  test.skip(process.platform !== "darwin", "the block is decoded off the main thread on macOS only, if anywhere");
  test.setTimeout(300_000);
  await openSplit(photos.wide);
  expect(await backdoor("setSplitBlockDecode", true)).toBe(true);
  try {
    await tightCropInEachOrientation("decoded", "block");
  } finally {
    if (!(await backdoor("getEditorOpen"))) await openEditorOn(ctx.window, photos.wide);
    expect(await backdoor("setSplitBlockDecode", false)).toBe(false);
  }
});

// Under a LUT the sharp picture is graded as the save grades it (its grader), at the
// LUT's strength: cut of the photo at its own pixels and graded, or graded and kept. Red
// and blue swapped, at 50 %, as Save As writes it: plain, straightened, and in black
// margins. The magenta disc is the one the swap leaves as it is (cyan and yellow both go a
// light green at 50 %); in margins the photo is on whole pixels of the stage's picture and
// of the file, which round it each on their own, up to half a pixel apart, so its disc is
// held to a pixel and a half there.
test("a tight crop under a LUT at 50 %: Split's sharp picture is graded as Save As writes it, plain, straightened and in margins", async () => {
  test.skip(lacks("lut"), "this build has no LUTs");
  test.setTimeout(240_000);
  await wideStage(ctx.window); // its picture is chosen by the size it is shown at
  const photo = path.join(tmp, "lut-sharp.jpg");
  await writeTurned(photo, turnedUpright(), 1);
  await registerPhoto(ctx.window, photo);
  await openSplit(photo);
  await pictureDrawn();
  const pack = path.join(ctx.userDataDir, "Split Sharp Pack");
  fs.mkdirSync(pack);
  const rows = [];
  for (const b of [0, 0.5, 1]) for (const g of [0, 0.5, 1]) for (const r of [0, 0.5, 1]) rows.push([b, g, r].map((v) => v.toFixed(6)).join(" "));
  fs.writeFileSync(path.join(pack, "Sharp Swap.cube"), `LUT_3D_SIZE 3\n${rows.join("\n")}\n`);
  const { imported } = await ctx.window.evaluate((folder) => window.mediaWorkspace.importLuts([folder]), pack);
  expect(imported).toHaveLength(1);
  await openTool(ctx.window, "lut");
  await backdoor("refreshLuts");
  const cell = ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Sharp Swap']");
  await expect(cell).toHaveCount(1, { timeout: 10_000 });
  await cell.click();
  await expect.poll(async () => (await backdoor("getLutState")).gradedReady, { timeout: 15_000 }).toBe(true);
  await ctx.window.getByTestId("lut-strength").fill("50");
  await expect.poll(async () => (await backdoor("getLutState")).lut?.strength).toBe(0.5);
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();

  const MAGENTA_DISC = TURNED_MARKS[0].rgb;
  const asSaved = async (what, discWithin) => {
    const { from } = (await split()).picture;
    expect(from, `${what}: drawn sharp`).not.toBe("preview");
    const stage = await stageRaw();
    const saved = path.join(tmp, `lut-sharp-${what}.png`);
    await saveAs(saved);
    await clearToasts();
    const file = await readRaw(saved);
    const shrunk = await resizedRaw(stage, file.width, file.height);
    const [a, b] = [markCentroid(file, MAGENTA_DISC), markCentroid(shrunk, MAGENTA_DISC)];
    expect(a?.count, `${what}: the disc in the file`).toBeGreaterThan(400);
    expect(b?.count, `${what}: the disc on the stage`).toBeGreaterThan(400);
    const off = Math.hypot(a.x - b.x, a.y - b.y);
    const diff = meanDiff(shrunk, file);
    test.info().annotations.push({ type: `${what}: from, disc, mean difference`, description: `${from}, ${off.toFixed(2)}, ${diff.toFixed(2)}` });
    expect(off, `${what}: the disc`).toBeLessThanOrEqual(discWithin);
    expect(diff, `${what}: mean difference`).toBeLessThanOrEqual(3);
  };

  let { generation } = (await split()).picture;
  await cropInSplit(TURNED_CROP);
  await pictureDrawn(generation);
  await asSaved("plain", 1);
  ({ generation } = (await split()).picture);
  // 7° by its angle: a little more of the photo, so that the turn leaves none of it empty.
  await cropInSplit({ cx: 0.3, cy: 0.3, w: 0.1, h: 0.14 }, { angle: 7 });
  await pictureDrawn(generation);
  await asSaved("straightened", 1);
  ({ generation } = (await split()).picture);
  await openTool(ctx.window, "artboard");
  await backdoor("setPad", { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 });
  await ctx.window.locator('[data-bg-color="#000000"]').click();
  await expect.poll(async () => (await backdoor("getDocument")).artboards[0].fill?.color ?? null).toBe("#000000");
  await openTool(ctx.window, "split");
  await pictureDrawn(generation);
  await asSaved("in margins", 1.5);
});

// Until the sharp picture of a tight crop is there, a soft one of the preview stands in,
// with what is on the artboard (定10): in the placeholder, counted apart, the picture still
// "drawing" and its count as it was; it goes as the sharp one comes, a frame or more after.
// The crop is changed in Split (as an undo does), to another shape (the picture of one of
// the same shape stays until the next is drawn, as in R3), far from the window's raster.
test("a tight crop: a soft picture of the preview, with the text on it, stands in until the sharp one is drawn", async () => {
  test.setTimeout(120_000);
  await wideStage(ctx.window); // its picture is chosen by the size it is shown at
  const photo = path.join(tmp, "soft.jpg");
  await writeTurned(photo, turnedUpright(), 1);
  await registerPhoto(ctx.window, photo);
  await openSplit(photo);
  await pictureDrawn();
  // In the middle of the photo, where the crop below is.
  await addLayers(text("soft", { fillColor: "#ff00ff", x: 0.5, y: 0.5, fontSize: 40 }));
  let { generation } = (await split()).picture;
  await cropInSplit(TURNED_CROP);
  await pictureDrawn(generation);
  const before = (await split()).picture.generation;
  const doc = await backdoor("getDocument");
  doc.artboards[0].children.find(({ id }) => id === "photo").geometry.crop = { cx: 0.5, cy: 0.5, w: 0.1, h: 0.12 };
  const seen = await ctx.window.evaluate((next) => new Promise((resolve, reject) => {
    const t0 = performance.now();
    const out = { soft: null, readyAt: null };
    window.__afterframeTest.loadDocument(next).catch(reject);
    const tick = () => {
      const t = performance.now() - t0;
      const canvas = document.querySelector("[data-split-placeholder] [data-split-soft-gen]");
      if (canvas && !out.soft) {
        const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
        let magenta = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] > 200) magenta += 1;
        const { picture } = window.__afterframeTest.getSplitState();
        out.soft = { at: t, magenta, generation: Number(canvas.getAttribute("data-split-soft-gen")), picture };
      }
      const { picture } = window.__afterframeTest.getSplitState();
      if (picture?.status === "ready" && picture.generation > out.before) {
        out.readyAt = t;
        out.ready = picture;
        resolve(out);
        return;
      }
      if (t > 20_000) {
        reject(new Error(`no sharp picture in 20 s: ${JSON.stringify(out)}`));
        return;
      }
      requestAnimationFrame(tick);
    };
    out.before = window.__afterframeTest.getSplitState().picture.generation;
    requestAnimationFrame(tick);
  }), doc);
  expect(seen.soft, `a soft picture before the sharp one: ${JSON.stringify(seen)}`).toBeTruthy();
  test.info().annotations.push({ type: "soft, then sharp (ms)", description: `${Math.round(seen.soft.at)}, ${Math.round(seen.readyAt)}` });
  expect(seen.soft.magenta, "the text on the soft picture").toBeGreaterThan(50);
  expect(seen.soft.picture).toMatchObject({ status: "drawing", generation: before, soft: { generation: seen.soft.generation } });
  expect(seen.soft.at).toBeLessThan(seen.readyAt);
  expect(seen.ready).toMatchObject({ generation: before + 1, soft: null, from: "whole" });
  await pictureDrawn(before);
  await expect(ctx.window.locator("[data-split-soft-gen]")).toHaveCount(0);
  await expect(ctx.window.locator("[data-split-placeholder]")).toHaveCount(0);
  expect(await onPicture(MAGENTA), "the text on the sharp picture").toBeGreaterThan(50);
});

// 125's watch of what is read back from the GPU on the main thread: toDataURL and
// getImageData on a canvas that is not in memory, and one on the GPU drawn on one in memory.
// Until readsSeen(), which takes it off and says what it saw: { reads, copies }.
async function watchReads() {
  await ctx.window.evaluate(() => {
    const log = { reads: [], copies: [] };
    const inMemory = (canvas) => !!canvas.getContext("2d")?.getContextAttributes().willReadFrequently;
    const sizeOf = (c) => `${c.width}x${c.height}`;
    const real = {
      toDataURL: HTMLCanvasElement.prototype.toDataURL,
      getImageData: CanvasRenderingContext2D.prototype.getImageData,
      drawImage: CanvasRenderingContext2D.prototype.drawImage,
    };
    HTMLCanvasElement.prototype.toDataURL = function (type, ...rest) {
      if (!inMemory(this)) log.reads.push(`toDataURL ${type} ${sizeOf(this)}`);
      return real.toDataURL.call(this, type, ...rest);
    };
    CanvasRenderingContext2D.prototype.getImageData = function (...args) {
      if (!inMemory(this.canvas)) log.reads.push(`getImageData ${sizeOf(this.canvas)}`);
      return real.getImageData.apply(this, args);
    };
    // A canvas on the GPU drawn on one in memory is a read, too.
    CanvasRenderingContext2D.prototype.drawImage = function (source, ...rest) {
      if (source instanceof HTMLCanvasElement && inMemory(this.canvas) && !inMemory(source)) {
        log.copies.push({ source: sizeOf(source), onto: sizeOf(this.canvas) });
      }
      return real.drawImage.call(this, source, ...rest);
    };
    window.__splitReads = { log, real };
  });
}
const readsSeen = () => ctx.window.evaluate(() => {
  const { log: seen, real } = window.__splitReads;
  HTMLCanvasElement.prototype.toDataURL = real.toDataURL;
  CanvasRenderingContext2D.prototype.getImageData = real.getImageData;
  CanvasRenderingContext2D.prototype.drawImage = real.drawImage;
  delete window.__splitReads;
  return seen;
});

// Nothing in Split is read back from the GPU on the main thread (125's watch) while the
// region is dragged, the count and the ratio changed: a frame of the photo's colours, a
// text and a depth field on the artboard. The test's own reads come after the watch.
test("in Split nothing is read back on the main thread as the region, the count and the ratio change", async () => {
  test.setTimeout(90_000);
  await openSplit(photos.pano);
  await openTool(ctx.window, "frame");
  await applyTemplate("bar-id");
  await openTool(ctx.window, "artboard");
  await ctx.window.locator('[data-bg-mode="palette"]').click();
  await expect(ctx.window.locator('[data-bg-mode="palette"]')).toHaveAttribute("aria-pressed", "true");
  await addLayers(text("words", { fillColor: "#ff00ff", x: 0.5, y: 0.5 }));
  const depth = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000000" } })
    .composite([{ input: await sharp({ create: { width: 32, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer(), left: 32, top: 0 }])
    .png().toBuffer();
  await backdoor("loadTestDepth", `data:image/png;base64,${depth.toString("base64")}`);
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  await pictureDrawn();
  const strip = ctx.window.getByTestId("split-preview-strip").locator("canvas");
  await expect(strip).toHaveCount((await split()).count);
  await backdoor("waitForRender");

  await watchReads();
  let log;
  try {
    const s = await split();
    const at = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
    const from = { x: at.x + s.rectPx.x + s.rectPx.width / 2, y: at.y + s.rectPx.y + s.rectPx.height / 2 };
    await drag(from, { x: from.x + 40, y: from.y });
    await expect.poll(async () => (await split()).rect.x).toBeGreaterThan(s.rect.x + 0.005);
    await button("Fewer panels").click();
    await expect.poll(async () => (await split()).count).toBe(s.count - 1);
    await expect(strip).toHaveCount(s.count - 1);
    await button("1:1").click();
    await expect.poll(async () => (await split()).aspectKey).toBe("1:1");
    await expect(strip).toHaveCount((await split()).count);
    await backdoor("waitForRender");
    await ctx.window.evaluate(() => new Promise((resolve) => { setTimeout(resolve, 300); }));
  } finally {
    log = await readsSeen();
  }
  expect(log.reads).toEqual([]);
  expect(log.copies).toEqual([]);
  // The thumbnails were drawn all the same: the text is in one.
  expect((await onCanvases("[data-testid='split-preview-strip'] canvas", MAGENTA)).some((n) => n > 5)).toBe(true);
  await button("3:4").click();
  await expect.poll(async () => (await split()).aspectKey).toBe("3:4");
});

// ── Under a LUT: the photo cut and straightened, then graded (#615) ─────────────────────

// A LUT of n³ points: what `f` makes of each (r, g, b in 0..1).
function cubeText(n, f) {
  const rows = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    rows.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(6)).join(" "));
  }
  return `LUT_3D_SIZE ${n}\n${rows.join("\n")}\n`;
}

// Each channel squared: what it makes of a pixel's neighbours averaged is not their average
// made of it. 1-px stripes of black and white straightened (a resample) and then graded, as a
// file is, are 87.6 grey on average; graded first, then straightened, 127.5.
const SQUARE = cubeText(5, (r, g, b) => [r * r, g * g, b * b]);

// A LUT of the library, `text` in a folder of its own, imported once: its entry
// ({ id, name, path, bytes }). Titled by its name: the library takes a file of the same bytes
// as one it has (another test's) as a duplicate, not as a LUT of its own.
async function libraryLut(name, text) {
  const listed = async () => (await ctx.window.evaluate(() => window.mediaWorkspace.listLuts())).luts.find((lut) => lut.name === name);
  const there = await listed();
  if (there) return there;
  const pack = path.join(ctx.userDataDir, `${name} Pack`);
  fs.mkdirSync(pack);
  fs.writeFileSync(path.join(pack, `${name}.cube`), `TITLE "${name}"\n${text}`);
  const { imported } = await ctx.window.evaluate((folder) => window.mediaWorkspace.importLuts([folder]), pack);
  expect(imported).toHaveLength(1);
  return listed();
}

// The photo's LUTs, and `name` chosen of them at `percent` strength (full where not given): its cell.
async function chooseLut(name, percent = 100) {
  await openTool(ctx.window, "lut");
  await backdoor("refreshLuts");
  const cell = ctx.window.locator(`[data-lut-cell][data-lut-group-key*='|'][data-lut-name='${name}']`);
  await expect(cell).toHaveCount(1, { timeout: 10_000 });
  await cell.click();
  await expect.poll(async () => (await backdoor("getLutState")).lut?.name).toBe(name);
  await expect.poll(async () => (await backdoor("getLutState")).gradedReady, { timeout: 15_000 }).toBe(true);
  await ctx.window.getByTestId("lut-strength").fill(String(percent));
  await expect.poll(async () => (await backdoor("getLutState")).lut?.strength).toBe(percent / 100);
  return cell;
}

// A photo of 1-px stripes, black and white (the odd columns white), made and put in the
// catalog once.
async function stripes(width, height) {
  const key = `stripes-${width}x${height}`;
  if (photos[key]) return photos[key];
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 1; x < width; x += 2) buf.fill(255, (y * width + x) * 3, (y * width + x) * 3 + 3);
  photos[key] = path.join(tmp, `${key}.png`);
  await sharp(buf, { raw: { width, height, channels: 3 } }).png().toFile(photos[key]);
  await registerPhoto(ctx.window, photos[key]);
  return photos[key];
}

// Discs of colours a squaring LUT leaves as they are, on the waves (writeWaves' colours),
// each 30 px across: where Split's picture is, against the file.
const DISCS = [{ at: [1100, 750], rgb: [255, 0, 255] }, { at: [1320, 860], rgb: [0, 255, 255] }];
async function discsOnWaves(width, height) {
  const key = `discs-${width}x${height}`;
  if (photos[key]) return photos[key];
  photos[key] = path.join(tmp, `${key}.png`);
  await writeWaves(photos[key], { width, height });
  const { data, info } = await sharp(photos[key]).raw().toBuffer({ resolveWithObject: true });
  for (const { at: [cx, cy], rgb } of DISCS) {
    for (let y = cy - 30; y <= cy + 30; y++) {
      for (let x = cx - 30; x <= cx + 30; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= 900) data.set(rgb, (y * info.width + x) * info.channels);
    }
  }
  await sharp(data, { raw: info }).png().toFile(photos[key]);
  await registerPhoto(ctx.window, photos[key]);
  return photos[key];
}

// The editor just opened on `photo`, the panel ratio as it is at first.
async function openOn(photo) {
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  await openEditorOn(ctx.window, photo);
}

// The photo's geometry patched, as one step (as an undo would load it).
async function setGeometry(patch) {
  const doc = await backdoor("getDocument");
  Object.assign(doc.artboards[0].children.find(({ id }) => id === "photo").geometry, patch);
  await backdoor("loadDocument", doc);
  await backdoor("waitForRender");
}

// Into Split, to its picture drawn anew and then left as it is for a second (a sharper one
// may follow the first).
async function intoSplit() {
  const since = (await split()).picture?.generation ?? 0;
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await split()).windows, { timeout: 10_000 }).toBeTruthy();
  await pictureDrawn(since);
  let last = null;
  await expect.poll(async () => {
    const { picture } = await split();
    if (picture?.status !== "ready") return false;
    if (last?.generation === picture.generation) return Date.now() - last.at >= 1000;
    last = { generation: picture.generation, at: Date.now() };
    return false;
  }, { timeout: 30_000, intervals: [250] }).toBe(true);
  return split();
}

// The mean grey ((r + g + b) / 3) of the first panel's window on Split's picture, 2 px in
// from each side, read in the test; and of a file, 2 px in.
const firstWindowMean = ({ windows: [w], board }) => ctx.window.locator("[data-split-picture]").evaluate((canvas, [win, b]) => {
  const sx = canvas.width / b.w;
  const sy = canvas.height / b.h;
  const [x0, y0] = [Math.ceil(win.left * sx) + 2, Math.ceil(win.top * sy) + 2];
  const [x1, y1] = [Math.floor((win.left + win.width) * sx) - 2, Math.floor((win.top + win.height) * sy) - 2];
  const { data } = canvas.getContext("2d").getImageData(x0, y0, x1 - x0, y1 - y0);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
  return sum / (data.length / 4);
}, [w, board]);
async function fileMean(file) {
  const raw = await readRaw(file);
  const [r, g, b] = meanOf(raw, { x: 2, y: 2, w: raw.width - 4, h: raw.height - 4 });
  return (r + g + b) / 3;
}

// Under a LUT that is not linear the order tells: Split's picture is of the photo cut and
// straightened at its picture's own pixels, then graded by the save's grader, then made the
// stage's size, as each panel is cut, straightened and graded (#615's R2). A photo of 1200 px
// is drawn from the preview, which is of its own pixels, where the stage is small (the whole
// photo, cut as a file is, where it is larger); one of 2200 from the preview in any window;
// a crop of a tenth of one of 6000 from the window's raster, at the photo's own pixels too.
// Graded first, Split's is 40 levels above the file's.
test("under a LUT that is not linear, Split's picture of a straightened photo is graded after the cut, as the panels are", async () => {
  test.skip(lacks("lut"), "this build has no LUTs");
  test.setTimeout(300_000);
  await wideStage(ctx.window); // its picture is chosen by the size it is shown at
  await libraryLut("Square", SQUARE);
  const cases = [
    { photo: await stripes(1200, 800), crop: 0.75, from: ["preview", "whole"] },
    { photo: await stripes(2200, 1467), crop: 0.75, from: ["preview"] },
    { photo: await stripes(6000, 4000), crop: 0.1, from: ["roi"] },
  ];
  for (const { photo, crop, from } of cases) {
    await openOn(photo);
    await chooseLut("Square");
    for (const angle of [1, 7]) {
      const what = `${path.basename(photo)} at ${angle}°`;
      // With the LUTs open, a window view: the window's raster of a tight crop is made there.
      await openTool(ctx.window, "lut");
      await setGeometry({ angle, crop: { cx: 0.5, cy: 0.5, w: crop, h: crop } });
      if (from.includes("roi")) await expect.poll(async () => (await backdoor("getRoi")).key, { timeout: 20_000 }).not.toBeNull();
      const s = await intoSplit();
      expect(from, what).toContain(s.picture.from);
      const onStage = await firstWindowMean(s);
      const { last } = await exportTo(`order-${path.basename(photo, ".png")}-${angle}`);
      const inFile = await fileMean(last.paths[0]);
      test.info().annotations.push({ type: `${what}: from, Split, the first panel`, description: `${s.picture.from}, ${onStage.toFixed(2)}, ${inFile.toFixed(2)}` });
      expect(Math.abs(onStage - inFile), what).toBeLessThan(5);
      await clearToasts();
    }
  }
});

// The background of the photo's colours and the blurred one are of the photo as Split draws
// it under a LUT, cut, straightened and graded, as the file's are (the critique of #615's
// design, F1): within 2 levels in the margins. Of a picture graded first they were 39 above.
test("under a LUT, a background of the photo's colours or of it blurred is in Split as in the panels", async () => {
  test.skip(lacks("lut"), "this build has no LUTs");
  test.setTimeout(180_000);
  await libraryLut("Square", SQUARE);
  const photo = await stripes(1200, 800);
  for (const mode of ["palette", "blur"]) {
    await openOn(photo);
    await chooseLut("Square");
    await setGeometry({ angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.75, h: 0.75 } });
    await openTool(ctx.window, "artboard");
    await backdoor("setPad", { top: 0.2, right: 0.2, bottom: 0.2, left: 0.2 });
    await ctx.window.locator(`[data-bg-mode="${mode}"]`).click();
    await expect(ctx.window.locator(`[data-bg-mode="${mode}"]`)).toHaveAttribute("aria-pressed", "true");
    await backdoor("waitForRender");
    const s = await intoSplit();
    const [w] = s.windows;
    // In the top margin and in the bottom one (120 px of the board's 840 each), in the middle
    // of the first panel: a block of 6 × 6 px of the picture, and of the file there.
    const at = [0.08, 0.92].map((fy) => ({ x: w.left + w.width / 2, y: fy * s.board.h }));
    const onStage = await ctx.window.locator("[data-split-picture]").evaluate((canvas, [points, b]) => points.map(({ x, y }) => {
      const { data } = canvas.getContext("2d").getImageData(Math.round((x * canvas.width) / b.w) - 3, Math.round((y * canvas.height) / b.h) - 3, 6, 6);
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c];
      return sum.map((v) => v / 36);
    }), [at, s.board]);
    const { last } = await exportTo(`margins-${mode}`);
    const file = await readRaw(last.paths[0]);
    const k = file.width / w.width;
    const inFile = at.map(({ x, y }) => meanOf(file, { x: Math.round((x - w.left) * k) - 3, y: Math.round((y - w.top) * k) - 3, w: 6, h: 6 }).slice(0, 3));
    test.info().annotations.push({ type: `${mode}: from, Split, the file (top, bottom)`, description: `${s.picture.from}, ${JSON.stringify(onStage.map((c) => c.map(Math.round)))}, ${JSON.stringify(inFile.map((c) => c.map(Math.round)))}` });
    onStage.forEach((colour, i) => colour.forEach((v, c) => expect(Math.abs(v - inFile[i][c]), `${mode}: ${i ? "bottom" : "top"} margin, channel ${c}`).toBeLessThanOrEqual(2)));
    await clearToasts();
  }
});

// How far Split's photo box on black margins may be from the file's, each edge, in stage
// (device) px. The stage is the export planned at its own size (stagePlanOf), each margin
// and the photo rounded again there (latticeOf's shrink), as designed: not the file's box
// made its size, which falls between px. For this case's document, at every long edge of
// the stage from 300 to 3000 px (useSplitPicture.test.jsx), the edges read at most 1.0096
// (the right one, asked 2902: 2901 × 1743). So 1 px is too tight, and 1.01 is the smallest
// bound that sweep allows. In the windows: 0.761 at 1x in 1440 × 920 (939 × 565), 0.527 in
// the default (1880 × 1130), 0.016 in CI's (549 × 330). Past 3000 px the rounding can be
// more (1.28 at 5963); no window here draws one so large.
const PLACED = 1.01;

// The box of a picture's pixels that are not black: of the photo, on black margins (the
// waves are never near black).
function photoBoxOf({ data, width, height }) {
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i] + data[i + 1] + data[i + 2] > 24) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// The stage's picture made the file's size whole (`up`, as resizedRaw makes it), with the
// file's photo box (`fb`) filled with the stage's own photo box (`sb`) resized onto it on its
// own, as resizedRaw resizes (lanczos3): the photo compared with the file's photo wherever
// the stage rounded its box to, the margins as they were.
async function photoOnto(up, stage, sb, fb) {
  const data = await sharp(stage.data, { raw: { width: stage.width, height: stage.height, channels: 4 } })
    .extract({ left: sb.x, top: sb.y, width: sb.w, height: sb.h })
    .resize(fb.w, fb.h, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
  const out = Buffer.from(up.data);
  for (let y = 0; y < fb.h; y++) data.copy(out, ((fb.y + y) * up.width + fb.x) * 4, y * fb.w * 4, (y + 1) * fb.w * 4);
  return { data: out, width: up.width, height: up.height };
}

// The mean difference (RGB, of 255) of two pictures of one size inside `box` and outside it.
function diffInAndOut(a, b, box) {
  const sums = { inside: [0, 0], outside: [0, 0] };
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      const at = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h ? sums.inside : sums.outside;
      for (let c = 0; c < 3; c++) at[0] += Math.abs(a.data[i + c] - b.data[i + c]);
      at[1] += 3;
    }
  }
  return { inside: sums.inside[0] / sums.inside[1], outside: sums.outside[0] / sums.outside[1] };
}

// Where Split's picture is under a LUT, from the preview (canvas2d.cutPicture): the preview
// cut, turned and straightened at its own pixels, then graded, then drawn into its place; the
// discs where the file's are, within half a px of the stage's (pixel centres to pixel
// centres, each axis by its own ratio), and the picture as the file is within 3 levels on
// average. Turned a quarter and mirrored and straightened by 7°; and straight, the crop's
// edges at fractions of the preview's px (the whole px around them cut and graded, the crop
// drawn of them into its place). At 50 and 100 %. Straight, the mean difference is also held
// to that of the same crop without the LUT's grade (its strength 0), in the same window,
// within half a level: of a crop resampled before the grade it was a level more in either
// window. Straight on black margins too: framed, the cut is drawn into the artboard's photo
// box (drawFramed's draftRect, composeArtboard's photoRect). There the discs at 50 and 100 %
// are held to the same crop's at strength 0, each within 0.1 stage px of its (or half a px,
// where it is nearer), and those within 1 px: framed, in the default window, they are about
// 0.74 stage px from the file's without a LUT too, older than #615. That is where the stage
// puts the photo: framed, its box is held by itself, each edge within PLACED of the file's
// box made the stage's size (each axis by its own ratio), and the colours with the stage's
// photo box resized onto the file's (photoOnto): its photo within 3 levels of the file's
// photo on average, and the margins, of the stage made the file's size whole as before,
// within 3 of the file's margins. The whole picture made the file's size, at 1x in a
// 1440 × 920 window, read 4.79 at strength 0: the photo's rows and columns at its edges are
// 0.24 to 0.76 stage px from the file's; with its box on the file's the photo reads 2.39, as
// unframed. Mean grey of stripes, flat colours or rows cannot tell where a picture is.
test("under a LUT, Split's picture from the preview is where the file's is: turned, mirrored and straightened, or straight", async () => {
  test.skip(lacks("lut"), "this build has no LUTs");
  test.setTimeout(360_000);
  await wideStage(ctx.window); // its picture is chosen by the size it is shown at
  await libraryLut("Square", SQUARE);
  const photo = await discsOnWaves(2400, 1600);
  const ODD = { cx: 0.4723, cy: 0.5131, w: 0.5371, h: 0.4419 };
  const cases = [
    ["turned, mirrored and 7°", { orient: { q: 1, flop: true }, angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.6, h: 0.6 } }, [50, 100]],
    ["straight", { angle: 0, crop: ODD }, [0, 50, 100]],
    ["straight, on black margins", { angle: 0, crop: ODD }, [0, 50, 100], true],
  ];
  for (const [how, geometry, percents, framed = false] of cases) {
    let plain = null;
    let plainApart = null;
    for (const percent of percents) {
      const what = `${how}, ${percent} %`;
      await openOn(photo);
      await chooseLut("Square", percent);
      await setGeometry(geometry);
      if (framed) {
        await openTool(ctx.window, "artboard");
        await backdoor("setPad", { top: 0.12, right: 0.12, bottom: 0.12, left: 0.12 });
        await ctx.window.locator('[data-bg-color="#000000"]').click();
        await expect.poll(async () => (await backdoor("getDocument")).artboards[0].fill?.color ?? null).toBe("#000000");
        await backdoor("waitForRender");
      }
      const s = await intoSplit();
      expect(s.picture.from, what).toBe("preview");
      const stage = await stageRaw();
      const saved = path.join(tmp, `placed-${how.replace(/\W+/g, "-")}-${percent}.png`);
      await saveAs(saved);
      await clearToasts();
      const file = await readRaw(saved);
      const [kx, ky] = [file.width / stage.width, file.height / stage.height];
      const apart = DISCS.map(({ rgb }) => {
        const [a, b] = [markCentroid(file, rgb), markCentroid(stage, rgb)];
        expect(a?.count, `${what}: the disc ${rgb} in the file`).toBeGreaterThan(1000);
        expect(b?.count, `${what}: the disc ${rgb} on the stage`).toBeGreaterThan(200);
        return Math.hypot((a.x + 0.5) / kx - 0.5 - b.x, (a.y + 0.5) / ky - 0.5 - b.y);
      });
      const up = await resizedRaw(stage, file.width, file.height);
      const whole = meanDiff(up, file);
      // Framed: where the stage's photo box is against the file's made the stage's size, each
      // edge in stage px (left, top, right, bottom); and the stage's photo box resized onto the
      // file's, compared with the file's photo, the margins as they were.
      let diff = whole;
      let edges = null;
      let margins = null;
      if (framed) {
        const [sb, fb] = [photoBoxOf(stage), photoBoxOf(file)];
        edges = [sb.x - fb.x / kx, sb.y - fb.y / ky, sb.x + sb.w - (fb.x + fb.w) / kx, sb.y + sb.h - (fb.y + fb.h) / ky];
        ({ inside: diff, outside: margins } = diffInAndOut(await photoOnto(up, stage, sb, fb), file, fb));
        test.info().annotations.push({ type: `${what}: the photo's box on the stage, in the file; its edges off the file's, stage px; mean difference of the margins, of the picture made the file's size whole`, description: `${JSON.stringify(sb)}, ${JSON.stringify(fb)}; ${edges.map((d) => d.toFixed(3)).join(" ")}; ${margins.toFixed(2)}, ${whole.toFixed(2)}` });
      }
      test.info().annotations.push({ type: `${what}: stage px, the discs apart; mean difference${framed ? " of the photo on the file's box" : ""}`, description: `${stage.width}×${stage.height}, ${apart.map((d) => d.toFixed(2)).join(" ")}; ${diff.toFixed(2)}` });
      edges?.forEach((d, i) => expect(Math.abs(d), `${what}: the photo's ${["left", "top", "right", "bottom"][i]} edge, stage px off the file's`).toBeLessThanOrEqual(PLACED));
      apart.forEach((d, i) => {
        // Framed: at strength 0 within 1 px (the offset older than #615), graded within 0.1 of that.
        let limit = 0.5;
        if (framed) limit = plainApart ? Math.max(0.5, plainApart[i] + 0.1) : 1;
        expect(d, `${what}: the disc ${DISCS[i].rgb}, stage px${plainApart ? ` (at strength 0 ${plainApart[i].toFixed(2)})` : ""}`).toBeLessThanOrEqual(limit);
      });
      expect(diff, `${what}: mean difference${framed ? " of the photo, its box on the file's" : ""}`).toBeLessThanOrEqual(3);
      if (framed) expect(margins, `${what}: mean difference of the margins`).toBeLessThanOrEqual(3);
      if (percent === 0) {
        plain = diff;
        plainApart = apart;
      } else if (plain != null) expect(diff - plain, `${what}: mean difference past the crop's without the grade (${plain.toFixed(2)})`).toBeLessThanOrEqual(0.5);
    }
  }
});

// A LUT replaced in place while the editor is open (#615's R1): Split's picture is graded by
// the save's grader, as the panels are, and by the LUT's file as it is now (its revision,
// lutLibrary.js): each row of both is of the new table, whichever worker graded it. The
// editor's other pictures of a replaced LUT are 215's. A photo of one red; a 3³ LUT that
// swaps red and blue chosen (the preview and its thumbnail graded by it), then its file a 5³
// one that swaps red and green, the library read again, and Split. Graded by the LUTs'
// grade of the preview, Split was all blue.
test("a LUT replaced in place while the editor is open: each row of Split's picture, and of the panel, is graded by the new one", async () => {
  test.skip(lacks("lut"), "this build has no LUTs");
  test.setTimeout(120_000);
  const photo = path.join(tmp, "red.png");
  await sharp({ create: { width: 1200, height: 500, channels: 3, background: { r: 0xde, g: 0x20, b: 0x0d } } }).png().toFile(photo);
  await registerPhoto(ctx.window, photo);
  const lut = await libraryLut("Replaced", cubeText(3, (r, g, b) => [b, g, r]));
  await openOn(photo);
  const cell = await chooseLut("Replaced");
  await expect.poll(() => cell.locator("img").evaluate((img) => img.naturalWidth > 0).catch(() => false), { timeout: 15_000 }).toBe(true);
  fs.writeFileSync(lut.path, cubeText(5, (r, g, b) => [g, r, b]));
  await backdoor("refreshLuts");
  const s = await intoSplit();
  const [w] = s.windows;
  // Down the middle of the first panel's window: each row of the picture, where it is on
  // the panel (px of the board from its top).
  const rows = await ctx.window.locator("[data-split-picture]").evaluate((canvas, [win, b]) => {
    const [sx, sy] = [canvas.width / b.w, canvas.height / b.h];
    const x = Math.floor((win.left + win.width / 2) * sx);
    const [y0, y1] = [Math.ceil(win.top * sy), Math.floor((win.top + win.height) * sy)];
    const { data } = canvas.getContext("2d").getImageData(x, y0, 1, y1 - y0);
    return Array.from({ length: y1 - y0 }, (_, i) => ({ at: (y0 + i + 0.5) / sy - win.top, rgb: [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]] }));
  }, [w, s.board]);
  const { last } = await exportTo("replaced");
  const panel = await readRaw(last.paths[0]);
  const k = panel.height / w.height;
  // #0d20de under the old table, #20de0d under the new.
  const tableOf = ([r, g, b]) => (b > 180 && r < 80 && g < 80 ? "old" : g > 180 && r < 80 && b < 80 ? "new" : null);
  const runs = (names) => names.reduce((out, name) => {
    if (out.at(-1)?.[0] === name) out.at(-1)[1] += 1;
    else out.push([name, 1]);
    return out;
  }, []).map(([name, n]) => `${name ?? "?"}×${n}`).join(" ");
  const onStage = rows.map(({ rgb }) => tableOf(rgb));
  const inPanel = rows.map(({ at }) => tableOf(pixelAt(panel, Math.floor(panel.width / 2), Math.min(panel.height - 1, Math.floor(at * k)))));
  test.info().annotations.push({ type: "Split's rows; the panel's at them", description: `${runs(onStage)}; ${runs(inPanel)}` });
  expect(runs(onStage), "Split's picture").toBe(`new×${rows.length}`);
  expect(runs(inPanel), "the panel").toBe(`new×${rows.length}`);
  await clearToasts();
});

// 125's watch under a LUT, Split entered: its picture cut and straightened on the GPU, read
// back in a worker (inMemoryCopy) and graded by the LUT's workers. From the preview with a
// background of the photo's colours, straightened and straight (a crop at fractions of the
// preview's pixels: the whole pixels around it graded, in memory, the crop drawn of them
// onto the stage, and the background samples that part of them); from the window's raster,
// which the LUTs grade before (on the main thread, for the stage), not in Split; from
// the photo decoded whole, and from a block decoded from the file (macOS only, as that test
// above), each with a soft picture of the preview first, cut and graded the same way. A
// tenth of a photo of 3000 px is drawn whole in any window: it is entered from
// Crop, which makes no raster of it.
test("in Split under a LUT nothing is read back on the main thread as its picture is drawn", async () => {
  test.skip(lacks("lut"), "this build has no LUTs");
  test.setTimeout(240_000);
  await wideStage(ctx.window); // its picture is chosen by the size it is shown at
  const { id } = await libraryLut("Square", SQUARE);
  const cases = [
    { photo: await stripes(2200, 1467), crop: 0.75, from: ["preview"], bg: "palette" },
    { photo: await discsOnWaves(2400, 1600), geometry: { angle: 0, crop: { cx: 0.4723, cy: 0.5131, w: 0.5371, h: 0.4419 } }, from: ["preview"], bg: "palette" },
    { photo: await stripes(6000, 4000), crop: 0.1, from: ["roi"], bg: null },
    { photo: await stripes(3000, 2000), crop: 0.1, from: ["whole"], bg: null },
    ...(process.platform === "darwin" ? [{ photo: await stripes(4800, 3200), crop: 0.1, from: ["block"], bg: null, block: true }] : []),
  ];
  for (const { photo, crop, geometry = null, from, bg, block = false } of cases) {
    await openOn(photo);
    if (block) expect(await backdoor("setSplitBlockDecode", true)).toBe(true);
    try {
      await chooseLut("Square");
      // Not in the LUTs' window view: no raster of the crop made there, but where it is asked for.
      await openTool(ctx.window, bg || from.includes("roi") ? "lut" : "crop");
      await setGeometry(geometry ?? { angle: 7, crop: { cx: 0.5, cy: 0.5, w: crop, h: crop } });
      if (bg) {
        await openTool(ctx.window, "artboard");
        await backdoor("setPad", { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 });
        await ctx.window.locator(`[data-bg-mode="${bg}"]`).click();
        await expect(ctx.window.locator(`[data-bg-mode="${bg}"]`)).toHaveAttribute("aria-pressed", "true");
      } else if (from.includes("roi")) {
        await expect.poll(async () => (await backdoor("getRoi")).gradedId, { timeout: 20_000 }).toBe(id);
      }
      await backdoor("waitForRender");
      // A quiet moment before the watch, on purpose: what the view before Split was still
      // doing (its own picture, its colours read in a worker) is not Split's.
      await ctx.window.evaluate(() => new Promise((resolve) => { setTimeout(resolve, 300); }));
      await watchReads();
      let log;
      let s;
      try {
        // Its picture ready, and left as it is for a second after (intoSplit).
        s = await intoSplit();
      } finally {
        log = await readsSeen();
      }
      test.info().annotations.push({ type: `${path.basename(photo)}${geometry ? " straight" : ""}: from`, description: s.picture.from });
      expect(from, path.basename(photo)).toContain(s.picture.from);
      expect(log.reads, path.basename(photo)).toEqual([]);
      expect(log.copies, path.basename(photo)).toEqual([]);
    } finally {
      if (block) {
        if (!(await backdoor("getEditorOpen"))) await openEditorOn(ctx.window, photo);
        expect(await backdoor("setSplitBlockDecode", false)).toBe(false);
      }
    }
  }
});
