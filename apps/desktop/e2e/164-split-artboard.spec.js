// The split tool cuts the artboard (docs/edit-document.md, section 11, R3): its panels
// are whole-pixel windows of the picture Save As writes, side by side with no seam, and
// what the panel reads is what the files are. Each export goes into a folder of its own:
// libvips keeps a file it has read open, and on Windows the app could not write that
// name again. Save As goes through the backdoor (⇧⌘S opens the system's panel).
// The photos are made here (helpers/slices.js), none in e2e/fixtures.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const {
  launchApp, closeApp, closeEditor, openEditorOn, openTool, expectSoundDocument, importAndWait, waitForMcp, waitForEditor, lacks,
} = require("./helpers/app");
const { readRaw, difference } = require("./helpers/pixels");
const { writeSyntheticDng } = require("./helpers/images");
const { stitch, sameRaster, windowOf, spanOf, writeWaves, registerPhoto } = require("./helpers/slices");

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

// A PNG of flat colours: `colourAt(x, y)` an [r, g, b].
async function writeFlat(file, { width, height }, colourAt) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) buf.set(colourAt(x, y), (y * width + x) * 3);
  }
  await sharp(buf, { raw: { width, height, channels: 3 } }).png().toFile(file);
}

test.beforeAll(async () => {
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
  };
  for (const [key, [name, write]] of Object.entries(made)) {
    photos[key] = path.join(tmp, name);
    await write(photos[key]);
    await registerPhoto(ctx.window, photos[key]);
  }
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  if (await backdoor("getEditorOpen")) await expectSoundDocument(ctx.window);
});

// The editor just opened on the photo, in the split tool, with its region there. The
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

// In the split tool: the region's corner dragged in, a step (136's dragRegion).
async function dragCorner(dx = -90, dy = -45) {
  const { historyIndex } = await state();
  const { width } = (await split()).rect;
  const at = middleOf(await ctx.window.getByTestId("split-handle-se").boundingBox());
  await drag(at, { x: at.x + dx, y: at.y + dy });
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
  expect((await split()).rect.width).toBeLessThan(width - 0.05);
}

// In the crop tool: a quarter turn to the right, a mirror, 7° by the ruler, and the
// crop's corner dragged in.
async function turnMirrorStraightenCrop() {
  await openTool(ctx.window, "crop");
  await button("90° R").click();
  await expect.poll(async () => (await state()).quarterTurns).toBe(1);
  await button("Flip H").click();
  await expect.poll(async () => (await state()).flipX).toBe(true);
  // The ruler: 600 px over ±45°, so +47 px is 7°.
  const zero = middleOf(await ctx.window.getByTestId("angle-ruler").boundingBox());
  await drag(zero, { x: zero.x + 47, y: zero.y });
  await expect.poll(async () => (await state()).freeAngle).toBeCloseTo(7, 0);
  const { crop } = await state();
  const corner = middleOf(await ctx.window.locator('[data-crop-handle="se"]').boundingBox());
  await drag(corner, { x: corner.x - 60, y: corner.y - 30 });
  await expect.poll(async () => (await state()).crop.w).toBeLessThan(crop.w - 0.02);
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

// The split tool's picture of the artboard, drawn after `since` (a generation).
async function pictureDrawn(since = 0) {
  await expect.poll(async () => {
    const { picture } = await split();
    return picture && picture.status === "ready" && picture.generation > since;
  }, { timeout: 15_000 }).toBe(true);
  await expect(ctx.window.locator('[data-split-picture="ready"]')).toHaveCount(1);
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
});

// Turned, mirrored, straightened and cropped by the crop tool's controls: the main process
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
  await openTool(ctx.window, "frame");
  const { historyIndex } = await state();
  await ctx.window.locator('[data-export-size="2048"]').click();
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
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
  expect((await state()).canvasPad.right).toBeCloseTo(0.008, 6);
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
  await expect.poll(async () => (await state()).quarterTurns).toBe(1);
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

// N5: the LUT tool shows a RAW rendered anew (Apple's engine), a picture of the same shape.
// The slices are the document's, not the picture's: they stay as they were dragged.
test("a region dragged on a RAW stays as the LUT tool renders it anew", async () => {
  test.skip(lacks("lut"), "The LUT tool's rendering of a RAW is Apple's engine (macOS)");
  test.setTimeout(180_000);
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  await ctx.window.evaluate(() => localStorage.removeItem("afterframe.pref.split.aspect"));
  const dir = path.join(tmp, "raw");
  fs.mkdirSync(dir);
  // The embedded preview is the RAW's full size, so the editor opens on it.
  await writeSyntheticDng(path.join(dir, "slices.dng"), { previewWidth: 2048, previewHeight: 1152 });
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

  await ctx.window.getByTestId("tool-lut").click();
  await expect.poll(async () => (await lutState()).sourcePath, { timeout: 60_000 }).toMatch(/raw-edit-cache/);
  await waitForEditor(ctx.window, { preview: true, previewTimeout: 60_000 });
  await openTool(ctx.window, "split");
  await backdoor("waitForRender");
  expect(await slicesOf()).toEqual(dragged);
  const s = await split();
  expect(s.auto).toBe(false);
  expectTiled(s.windows, s.board);
  const { size } = await backdoor("getLayout");
  expect(Math.abs((s.rect.width * size.w) / (s.rect.height * size.h) / (0.75 * s.count) - 1)).toBeLessThan(1e-6);
});
