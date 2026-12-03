// Turning or mirroring a cropped photo keeps the crop: the box goes with the
// part of the photo under it. It used to be put back to a centred one, as
// large as the photo, with the zoom and the pan. The geometry on its own is in
// state/cropTurns.test.js; here the buttons, the history and the saved
// file are in it.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor } = require("./helpers/app");

const W = 1200;
const H = 800;
let ctx;
let tmp;
let fixturePath;
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const button = (name) => ctx.window.getByRole("button", { name, exact: true });
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");

// Red says how far across the photo a pixel is, green how far down.
async function writeFixture(file) {
  const buf = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) buf.set([20 + (215 * x) / W, 20 + (215 * y) / H, 128], (y * W + x) * 3);
  }
  await sharp(buf, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 95 }).toFile(file);
}

// The crop box as fractions of the turned photo, which is what is saved: the
// rendered one, as both numbers are from the same render.
function box(s) {
  const { cropRectRendered: c, imageRect: r } = s;
  return { x: (c.x - r.x) / r.width, y: (c.y - r.y) / r.height, width: c.width / r.width, height: c.height / r.height };
}

function expectBox(actual, expected, label) {
  for (const key of ["x", "y", "width", "height"]) {
    expect(Math.abs(actual[key] - expected[key]), `${label}: ${key} ${actual[key]} for ${expected[key]}`).toBeLessThan(1e-6);
  }
}

// What each button does on screen, to a point of the unit square. A mirror is
// of the photo before its turns: turned once, Flip H is seen top to bottom.
const SEEN = {
  "90° R": ([x, y]) => [1 - y, x],
  "90° L": ([x, y]) => [y, 1 - x],
  "left-right": ([x, y]) => [1 - x, y],
  "top-bottom": ([x, y]) => [x, 1 - y],
};

function mapped(b, seen) {
  const [x0, y0] = seen([b.x, b.y]);
  const [x1, y1] = seen([b.x + b.width, b.y + b.height]);
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
}

async function drag(from, to) {
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps: 12 });
  await ctx.window.mouse.up();
}

async function rendered() {
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  return state();
}

// A button of the crop panel: what it leaves, rendered. One undo step.
async function press(name) {
  const before = await state();
  await button(name).click();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);
  return rendered();
}

// A free crop of 0.5 × 0.4 of the photo, off its middle and off its edges.
async function cropOffCentre() {
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("free"));
  const { cropRectRendered: full } = await rendered();
  const at = await viewport().boundingBox();
  // The corner goes where the pointer is and the box stays centred, the photo
  // glued to its top left corner.
  await drag(
    { x: at.x + full.x + full.width - 12, y: at.y + full.y + full.height - 12 },
    { x: at.x + full.x + full.width * 0.75, y: at.y + full.y + full.height * 0.7 },
  );
  const middle = { x: at.x + full.x + full.width / 2, y: at.y + full.y + full.height / 2 };
  // Off the corner it is glued to.
  await drag(middle, { x: middle.x - 40, y: middle.y - 25 });
  const s = await rendered();
  const b = box(s);
  for (const [value, about] of [[b.width, 0.5], [b.height, 0.4]]) expect(Math.abs(value - about)).toBeLessThan(0.02);
  for (const edge of [b.x, b.y]) expect(edge).toBeGreaterThan(0.02);
  expect(b.x + b.width / 2).toBeLessThan(0.45);
  return s;
}

async function saveAs(name) {
  const file = path.join(tmp, `${name}.jpg`);
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  // The point of the photo at a point of the file, both 0..1.
  const photoAt = (fx, fy) => {
    const i = (Math.floor(fy * info.height) * info.width + Math.floor(fx * info.width)) * info.channels;
    return [(data[i] - 20) / 215, (data[i + 1] - 20) / 215];
  };
  return { width: info.width, height: info.height, photoAt };
}

// The file holds the photo's `b` (fractions of the unturned photo), as `seen`
// turns it: each point of `b` is where `seen` puts it.
function expectContent(saved, b, seen, label) {
  for (const [x, y] of [[0.1, 0.1], [0.9, 0.2], [0.5, 0.5], [0.2, 0.85], [0.75, 0.9]]) {
    const [u, v] = saved.photoAt(...seen([x, y]));
    const off = Math.max(Math.abs(u - (b.x + x * b.width)), Math.abs(v - (b.y + y * b.height)));
    expect(off, `${label}: ${x}, ${y} of the box holds ${u}, ${v} of the photo`).toBeLessThan(0.025);
  }
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-turn-crop-"));
  fixturePath = path.join(tmp, "ramps.jpg");
  await writeFixture(fixturePath);
  ctx = await launchApp({ testName: "turn-keeps-crop" });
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

test.beforeEach(() => openEditorOn(ctx.window, fixturePath, "crop"));
test.afterEach(() => closeEditor(ctx.window));

test("a turn keeps the crop, in one step, and four turns bring it back", async () => {
  const before = await cropOffCentre();
  const b = box(before);
  const plain = await saveAs("plain");
  expectContent(plain, b, (p) => p, "before");

  const right = await press("90° R");
  expect(right.quarterTurns).toBe(1);
  expectBox(box(right), mapped(b, SEEN["90° R"]), "90° R");
  // The zoom stays, and the box is where a box always is: in the middle.
  expect(right.imageZoom).toBeCloseTo(before.imageZoom, 6);
  expect(right.cropRect.x + right.cropRect.width / 2).toBeCloseTo(before.cropRect.x + before.cropRect.width / 2, 3);
  const turned = await saveAs("turned");
  expect([turned.width, turned.height]).toEqual([plain.height, plain.width]);
  expectContent(turned, b, SEEN["90° R"], "90° R");

  // One step, back to exactly what it was.
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  const undone = await rendered();
  expect(undone.quarterTurns).toBe(0);
  expect(undone.cropRect).toEqual(before.cropRect);
  expect([undone.imageZoom, undone.imageOffsetX, undone.imageOffsetY])
    .toEqual([before.imageZoom, before.imageOffsetX, before.imageOffsetY]);
  await ctx.window.evaluate(() => window.__afterframeTest.redo());
  await rendered();

  for (let i = 0; i < 3; i++) await press("90° R");
  const round = await state();
  expect(round.quarterTurns).toBe(0);
  expectBox(box(round), b, "four turns");
  expectContent(await saveAs("round"), b, (p) => p, "four turns");

  // The other way from here, saved too.
  expectBox(box(await press("90° L")), mapped(b, SEEN["90° L"]), "90° L");
  expectContent(await saveAs("left"), b, SEEN["90° L"], "90° L");
});

test("a mirror keeps the crop, turned or not", async () => {
  const b = box(await cropOffCentre());
  expectBox(box(await press("Flip H")), mapped(b, SEEN["left-right"]), "Flip H");
  expectContent(await saveAs("flip-h"), b, SEEN["left-right"], "Flip H");
  await press("Flip H");
  expectBox(box(await press("Flip V")), mapped(b, SEEN["top-bottom"]), "Flip V");
  expectContent(await saveAs("flip-v"), b, SEEN["top-bottom"], "Flip V");
  await press("Flip V");
  expectBox(box(await state()), b, "mirrored twice");

  // Turned, Flip H mirrors the photo top to bottom, as it always has.
  const turned = box(await press("90° R"));
  const flipped = await press("Flip H");
  expect([flipped.quarterTurns, flipped.flipX, flipped.flipY]).toEqual([1, true, false]);
  expectBox(box(flipped), mapped(turned, SEEN["top-bottom"]), "turned, Flip H");
  expectContent(await saveAs("turn-flip"), b, (p) => SEEN["top-bottom"](SEEN["90° R"](p)), "turned, Flip H");
});

test("a turn swaps the crop's ratio, which the next drag keeps", async () => {
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("16:9"));
  const wide = await rendered();
  const turned = await press("90° R");
  expect(turned.aspectKey).toBe("9:16");
  expectBox(box(turned), mapped(box(wide), SEEN["90° R"]), "16:9");
  const ratio = (s) => s.cropRectRendered.width / s.cropRectRendered.height;
  expect(ratio(turned)).toBeCloseTo(9 / 16, 3);

  const at = await viewport().boundingBox();
  const r = turned.cropRectRendered;
  const corner = { x: at.x + r.x + r.width - 12, y: at.y + r.y + r.height - 12 };
  await drag(corner, { x: corner.x - 30, y: corner.y - 60 });
  const dragged = await rendered();
  expect(dragged.cropRectRendered.height).toBeLessThan(r.height - 60);
  expect(ratio(dragged)).toBeCloseTo(9 / 16, 3);
  const saved = await saveAs("ratio");
  expect(Math.abs(saved.width / saved.height - 9 / 16)).toBeLessThan(0.01);

  const back = await press("90° L");
  expect(back.aspectKey).toBe("16:9");
  expect(ratio(back)).toBeCloseTo(16 / 9, 3);

  // No preset is 1:2.35: the box keeps its shape, its sides are free.
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("2.35:1"));
  const cinema = await rendered();
  const upright = await press("90° R");
  expect(upright.aspectKey).toBe("free");
  expectBox(box(upright), mapped(box(cinema), SEEN["90° R"]), "2.35:1");
});

// The scale slider records its step when the key is let go. A mirror clicked
// before that keeps the zoom, and undoing it must not take the zoom back too.
test("a zoom by an arrow key still held down is a step of its own before a mirror", async () => {
  const before = await cropOffCentre();
  const slider = ctx.window.getByRole("slider", { name: /image scale/i });
  await slider.focus();
  await ctx.window.keyboard.down("ArrowRight");
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(before.imageZoom + 0.004);
  const zoomed = await rendered();
  expect(zoomed.historyIndex).toBe(before.historyIndex); // not recorded yet
  await button("Flip H").click();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 2);
  await ctx.window.keyboard.up("ArrowRight");
  const flipped = await rendered();
  expect([flipped.flipX, flipped.historyIndex]).toEqual([true, before.historyIndex + 2]);
  expect(flipped.imageZoom).toBeCloseTo(zoomed.imageZoom, 6);

  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  const undone = await rendered();
  expect(undone.flipX).toBe(false);
  expectBox(box(undone), box(zoomed), "the mirror undone");
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  expectBox(box(await rendered()), box(before), "the zoom undone");
});

test("a straightened, zoomed crop is kept by a mirror, a turn and a resized window", async () => {
  await cropOffCentre();
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  await drag(zero, { x: zero.x + 50, y: zero.y }); // about 7.5°
  const straightened = await rendered();
  expect(straightened.freeAngle).toBeGreaterThan(6.5);
  const b = box(straightened);

  // A mirror leaves the angle as it is, sign and all.
  const flipped = await press("Flip H");
  expect(flipped.freeAngle).toBe(straightened.freeAngle);
  expect(flipped.imageZoom).toBeCloseTo(straightened.imageZoom, 6);
  expectBox(box(flipped), mapped(b, SEEN["left-right"]), "straightened, Flip H");
  const [u, v] = (await saveAs("straightened")).photoAt(0.5, 0.5);
  expect(Math.max(Math.abs(u - (b.x + b.width / 2)), Math.abs(v - (b.y + b.height / 2)))).toBeLessThan(0.025);

  // A wheel zoom right before the turn is no step; the turn keeps it, and its undo
  // comes back to it.
  const at = await viewport().boundingBox();
  const c = flipped.cropRectRendered;
  await ctx.window.mouse.move(at.x + c.x + c.width / 2, at.y + c.y + c.height / 2);
  await ctx.window.mouse.wheel(0, -20);
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(flipped.imageZoom * 1.02);
  const zoomed = await rendered();
  await button("90° R").click();
  await expect.poll(async () => (await state()).quarterTurns).toBe(1);
  const turned = await rendered();
  expect(turned.historyIndex).toBe(flipped.historyIndex + 1);
  // A turn drops the angle, and nothing else.
  expect(turned.freeAngle).toBe(0);
  expect(turned.imageZoom).toBeCloseTo(zoomed.imageZoom, 6);
  const kept = box(turned);
  expectBox(kept, mapped(box(zoomed), SEEN["90° R"]), "straightened, 90° R");
  expectContent(
    await saveAs("straightened-turned"), mapped(box(zoomed), SEEN["left-right"]),
    (p) => SEEN["90° R"](SEEN["left-right"](p)), "straightened, 90° R",
  );
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  const undone = await rendered();
  expect([undone.quarterTurns, undone.freeAngle]).toEqual([0, straightened.freeAngle]);
  expect(undone.imageZoom).toBeCloseTo(zoomed.imageZoom, 6);
  await ctx.window.evaluate(() => window.__afterframeTest.redo());
  await rendered();

  // A smaller window moves the box on screen, not on the photo, and the step
  // before the turn with it. (Shrunk, as a CI display can refuse growth.)
  const size = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  const minimum = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize());
  const offBy = async (expected) => {
    const now = box(await rendered());
    return Math.max(...["x", "y", "width", "height"].map((key) => Math.abs(now[key] - expected[key])));
  };
  try {
    await ctx.app.evaluate(({ BrowserWindow }, target) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(800, 480);
      win.setSize(...target);
    }, [size[0], size[1] - 120]);
    await expect.poll(async () => Math.abs((await state()).imageRect.height - turned.imageRect.height)).toBeGreaterThan(10);
    await expect.poll(() => offBy(kept)).toBeLessThan(1e-6);
    await ctx.window.evaluate(() => window.__afterframeTest.undo());
    await expect.poll(() => offBy(box(zoomed))).toBeLessThan(1e-6);
  } finally {
    await ctx.app.evaluate(({ BrowserWindow }, was) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(...was.minimum);
      win.setSize(...was.size);
    }, { size, minimum });
  }
});

// Layers do not follow a turn yet (F9), so with one on the photo a kept crop
// could leave it outside the picture and the saved file: the crop is put back
// to a centred one, as it was before turns kept it.
test("with a layer on the photo a turn puts the crop back to a centred one", async () => {
  const before = await cropOffCentre();
  await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("Layer"));
  await expect.poll(async () => (await state()).layers.length).toBe(1);
  await ctx.window.getByTestId("tool-crop").click();
  const turned = await press("90° R");
  expectBox(box(turned), { x: 0, y: 0, width: 1, height: 1 }, "turned, with a layer");
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  expectBox(box(await rendered()), box(before), "undone");
});

// The centred box of a straightened photo is made to fit it in the same step: nothing is
// put right after it, as a render or a resized window later.
test("with a layer on a straightened photo a mirror leaves the crop inside the photo, in one step", async () => {
  await cropOffCentre();
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  await drag(zero, { x: zero.x + 80, y: zero.y }); // about 12°
  await expect.poll(async () => (await state()).freeAngle).toBeGreaterThan(11);
  await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("Layer"));
  await expect.poll(async () => (await state()).layers.length).toBe(1);
  await ctx.window.getByTestId("tool-crop").click();
  await expect.poll(async () => (await state()).tool).toBe("crop");
  await rendered();
  const before = await state();

  await button("Flip H").click();
  await expect.poll(async () => (await state()).flipX).toBe(true);
  const at = await state();
  expect([at.freeAngle, at.historyIndex]).toEqual([before.freeAngle, before.historyIndex + 1]);
  const { crop } = at;
  expect(crop.cx).toBeCloseTo(0.5, 9);
  expect(crop.cy).toBeCloseTo(0.5, 9);
  const rad = (at.freeAngle * Math.PI) / 180;
  // The box turned against the photo, in the photo's pixels.
  expect(crop.w * W * Math.cos(rad) + crop.h * H * Math.sin(rad)).toBeLessThan(W + 1e-6);
  expect(crop.w * W * Math.sin(rad) + crop.h * H * Math.cos(rad)).toBeLessThan(H + 1e-6);

  await rendered();
  await ctx.window.waitForTimeout(300);
  const later = await state();
  expect([later.crop, later.historyIndex, later.historyLength]).toEqual([crop, at.historyIndex, at.historyLength]);
});
