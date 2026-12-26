// A save with a layer or margins composes the photo on a canvas and encodes it
// in a worker (render/encodeCanvas.js), not on the main thread: toBlob read
// the pixels back from the GPU there and froze the window for 100 to 400 ms
// on a 45 MP photo (2026-11-28 editor review, B1). The saved pixels must not
// change: each canvas save here is checked against the native save (sharp in
// the main process) of the same edit, on a photo of fine waves where a pixel
// out of place shows.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, openTool } = require("./helpers/app");
const { putLayers } = require("./helpers/document");

const W = 1200;
const H = 800;
// Invisible, but a layer: it sends the save down the canvas path.
const INVISIBLE = [{ id: "canvas-path", type: "shape", mode: "solid", color: "#000000", opacity: 0, coverage: 1 }];
let ctx;
let tmp;
let fixturePath;
const t = () => ctx.window.evaluate(() => window.__afterframeTest.getState());

async function writeFixture(file) {
  const buf = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      buf[i] = Math.round(128 + 45 * Math.sin((2 * Math.PI * x) / 47) + 45 * Math.sin((2 * Math.PI * y) / 31));
      buf[i + 1] = Math.round(128 + 80 * Math.sin((2 * Math.PI * (x + y)) / 83));
      buf[i + 2] = Math.round(60 + (x / W) * 120);
    }
  }
  await sharp(buf, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 95 }).toFile(file);
}

// Saves to `file`; resolves to how the page encoded it: "worker", "main", or
// null for a native save, which encodes nothing in the page.
async function saveTo(file) {
  const { before, after } = await ctx.window.evaluate(async (p) => {
    const api = window.__afterframeTest;
    const was = api.getLastEncode();
    await api.saveAs(p);
    return { before: was, after: api.getLastEncode() };
  }, file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  if (after.count === before.count) return null;
  expect(after.count).toBe(before.count + 1);
  return after.path;
}

async function setLayers(layers) {
  await putLayers(ctx.window, layers);
  await expect.poll(async () => (await t()).leaves.length).toBe(layers.length);
}

async function raw(file, region) {
  let pipeline = sharp(file).removeAlpha();
  if (region) pipeline = pipeline.extract(region);
  return pipeline.raw().toBuffer({ resolveWithObject: true });
}

// Mean difference between `a` (w × h, RGB) and `b` (bw wide) read at (ox,
// oy) and `dx`, `dy` further, over a's inner pixels: a one-pixel border is
// left out so that one pixel off stays inside both.
function madAt(a, w, h, b, bw, ox, oy, dx, dy) {
  let sum = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const ia = (y * w + x) * 3;
      const ib = ((y + oy + dy) * bw + (x + ox + dx)) * 3;
      for (let c = 0; c < 3; c++) sum += Math.abs(a[ia + c] - b[ib + c]);
      n += 3;
    }
  }
  return sum / n;
}

// `b` holds `a`'s pixels at (ox, oy): close to them, and clearly closer than
// one column or one row off. That second half doesn't depend on how far apart
// the two JPEG encoders are, which the first can't promise: one column off on
// these waves costs about 3, the bound itself.
function expectSamePixels(a, w, h, b, bw, ox, oy, label) {
  const aligned = madAt(a, w, h, b, bw, ox, oy, 0, 0);
  expect(aligned, `${label}: mean difference`).toBeLessThan(3);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    expect(aligned, `${label}: closer than one pixel off (${dx}, ${dy})`).toBeLessThan(0.6 * madAt(a, w, h, b, bw, ox, oy, dx, dy));
  }
}

function stats(data) {
  let min = 255;
  let max = 0;
  let sum = 0;
  for (const v of data) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return { min, max, mean: sum / data.length };
}

async function freshEditor() {
  await ctx.window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(ctx.window, { preview: true });
  await openTool(ctx.window, "crop");
}

async function closeEditor() {
  await ctx.window.evaluate(() => window.__afterframeTest.closeEditor());
  await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen()), { timeout: 10_000 }).toBe(false);
}

// The same edit through both paths: same size, same pixels (JPEG apart),
// and the canvas one encoded in the worker.
async function expectCanvasMatchesNative(name) {
  const nativeFile = path.join(tmp, `${name}-native.jpg`);
  expect(await saveTo(nativeFile)).toBeNull();
  await setLayers(INVISIBLE);
  const canvasFile = path.join(tmp, `${name}-canvas.jpg`);
  expect(await saveTo(canvasFile)).toBe("worker");
  const [a, b] = await Promise.all([raw(nativeFile), raw(canvasFile)]);
  expect([b.info.width, b.info.height]).toEqual([a.info.width, a.info.height]);
  expectSamePixels(a.data, a.info.width, a.info.height, b.data, b.info.width, 0, 0, `${name}: canvas vs native`);
  return { width: a.info.width, height: a.info.height };
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-canvas-save-"));
  fixturePath = path.join(tmp, "waves.jpg");
  await writeFixture(fixturePath);
  ctx = await launchApp({ testName: "canvas-save-worker" });
  // In the catalog, so the editor may read it (it opens by path).
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), fixturePath);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), fixturePath),
    { timeout: 10_000 },
  ).toBeTruthy();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  await closeEditor().catch(() => {});
});

test("the whole photo, untouched apart from a layer, saves the photo's own pixels", async () => {
  await freshEditor();
  expect(await expectCanvasMatchesNative("plain")).toEqual({ width: W, height: H });
});

// The cut is taken straight from the photo only with no turn, no flip and no
// free angle: each of them on its own has to keep it off that path.
test("a mirrored photo saves mirrored", async () => {
  await freshEditor();
  await ctx.window.getByRole("button", { name: /Flip H/i }).click();
  await expect.poll(async () => (await t()).photo.geometry.orient.flop).toBe(true);
  expect(await expectCanvasMatchesNative("flip")).toEqual({ width: W, height: H });
});

test("a turned photo saves turned", async () => {
  await freshEditor();
  await ctx.window.getByRole("button", { name: /90° L/ }).click();
  await expect.poll(async () => (await t()).photo.geometry.orient.q).not.toBe(0);
  expect(await expectCanvasMatchesNative("turn")).toEqual({ width: H, height: W });
});

test("a turned and mirrored photo saves turned and mirrored", async () => {
  await freshEditor();
  await ctx.window.getByRole("button", { name: /90° L/ }).click();
  await expect.poll(async () => (await t()).photo.geometry.orient.q).not.toBe(0);
  await ctx.window.getByRole("button", { name: /Flip H/i }).click();
  await expect.poll(async () => (await t()).photo.geometry.orient.flop).toBe(true);
  expect(await expectCanvasMatchesNative("turn-flip")).toEqual({ width: H, height: W });
});

test("a cropped photo saves the crop", async () => {
  await freshEditor();
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("1:1"));
  await expect.poll(async () => (await t()).photo.geometry.aspect).toBe("1:1");
  const { width, height } = await expectCanvasMatchesNative("crop");
  expect(width).toBe(height);
  expect(width).toBeLessThanOrEqual(H);
});

test("margins frame the photo's own pixels, at full size, in white", async () => {
  await freshEditor();
  const nativeFile = path.join(tmp, "pad-native.jpg");
  expect(await saveTo(nativeFile)).toBeNull();
  // Margins as fractions of the photo's short side (800 px): 40 px, and 80 at the bottom.
  await ctx.window.evaluate(() => window.__afterframeTest.setPad({ top: 0.05, right: 0.05, bottom: 0.1, left: 0.05 }));
  await expect.poll(async () => (await t()).board.size.pad.bottom).toBe(0.1);
  const padFile = path.join(tmp, "pad-canvas.jpg");
  expect(await saveTo(padFile)).toBe("worker");
  const meta = await sharp(padFile).metadata();
  expect([meta.width, meta.height]).toEqual([W + 80, H + 120]);
  const [photo, framed] = await Promise.all([raw(nativeFile), raw(padFile)]);
  expectSamePixels(photo.data, W, H, framed.data, framed.info.width, 40, 40, "the photo inside the margins");
  const margin = await raw(padFile, { left: 0, top: H + 50, width: W + 80, height: 20 });
  expect(stats(margin.data).min, "the bottom margin is white").toBeGreaterThan(245);
});

// With no margins the layers are drawn straight onto the cut, and on a
// straightened photo the cut's context was left turned. The band below has to
// lie along the bottom edge, as on a fresh canvas, not turned about the middle
// and mostly off the picture.
test("a layer on a straightened photo lands where it is shown", async () => {
  await freshEditor();
  const ruler = ctx.window.getByTestId("angle-ruler");
  await expect(ruler).toBeVisible();
  const box = await ruler.boundingBox();
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // 600 px track over ±45°: +40 px is about 6°.
  await ctx.window.mouse.move(centre.x, centre.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(centre.x + 40, centre.y, { steps: 10 });
  await ctx.window.mouse.up();
  await expect.poll(async () => (await t()).photo.geometry.angle, { timeout: 5_000 }).toBeGreaterThan(4);
  await setLayers([{ id: "band", type: "shape", mode: "solid", color: "#000000", opacity: 100, edge: "bottom", coverage: 0.25 }]);
  const bandFile = path.join(tmp, "band.jpg");
  expect(await saveTo(bandFile)).toBe("worker");
  const { width, height } = await sharp(bandFile).metadata();
  const band = await raw(bandFile, { left: 0, top: Math.round(height * 0.8), width, height: Math.round(height * 0.15) });
  expect(stats(band.data).max, "the bottom quarter is the band").toBeLessThan(25);
  const above = await raw(bandFile, { left: 0, top: 0, width, height: Math.round(height * 0.7) });
  expect(stats(above.data).mean, "above it, the photo").toBeGreaterThan(60);
  expect(stats(above.data).min, "with no band in it").toBeGreaterThan(15);
});
