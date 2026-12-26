// Turning or mirroring a cropped photo keeps the crop: the box goes with the
// part of the photo under it. It used to be put back to a centred one, as
// large as the photo, with the zoom and the pan. And a button does what it says to
// the photo as it is seen: turned, straightened or mirrored already. The geometry
// on its own is in state/cropTurns.test.js; here the buttons, the history and the
// saved file are in it.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, lacks, pickTool } = require("./helpers/app");
const { atPhoto, comparable, putLayers } = require("./helpers/document");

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

// What each button does on screen, to a point of the unit square.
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

// The file holds the photo's `b` (fractions of the unturned photo, which is at `angle`
// under it, clockwise), as `seen` turns it: each point of `b` is where `seen` puts it.
function expectContent(saved, b, seen, label, angle = 0) {
  const [cos, sin] = [Math.cos, Math.sin].map((of) => of((angle * Math.PI) / 180));
  for (const [x, y] of [[0.1, 0.1], [0.9, 0.2], [0.5, 0.5], [0.2, 0.85], [0.75, 0.9]]) {
    const [u, v] = saved.photoAt(...seen([x, y]));
    const [dx, dy] = [(x - 0.5) * b.width * W, (y - 0.5) * b.height * H];
    const off = Math.max(
      Math.abs(u - (b.x + b.width / 2 + (dx * cos + dy * sin) / W)),
      Math.abs(v - (b.y + b.height / 2 + (dy * cos - dx * sin) / H)),
    );
    expect(off, `${label}: ${x}, ${y} of the box holds ${u}, ${v} of the photo`).toBeLessThan(0.025);
  }
}

// The point of the photo that is seen at a point of it as it is turned, both 0..1.
async function shownAt(fx, fy) {
  const [r, g] = await ctx.window.evaluate((at) => window.__afterframeTest.sampleDisplayPixel(...at), [fx, fy]);
  return [(r - 20) / 215, (g - 20) / 215];
}

// As on screen: the whole photo, as `seen` turns it.
async function expectShown(seen, label) {
  for (const [x, y] of [[0.1, 0.1], [0.9, 0.2], [0.2, 0.85]]) {
    const [u, v] = await shownAt(...seen([x, y]));
    expect(Math.max(Math.abs(u - x), Math.abs(v - y)), `${label}: ${x}, ${y} of the photo is seen where ${u}, ${v} is`).toBeLessThan(0.025);
  }
}

// The ruler pressed beside its zero: 600 px track over ±45°.
async function straighten(px) {
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  const before = await state();
  await drag(zero, { x: zero.x + px, y: zero.y });
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);
  return rendered();
}

async function addLayer() {
  const { leaves: layers } = await state();
  await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("Layer"));
  await expect.poll(async () => (await state()).leaves.length).toBe(layers.length + 1);
  return pickTool(ctx.window, "crop");
}

// A text on the artboard, as a frame's are: over the middle of the whole photo, which is not
// turned, and as large as 120 is on it.
async function addFrameLayer() {
  const { historyIndex, photo: { geometry: { crop } } } = await state();
  await putLayers(ctx.window, [{
    id: "frame-text", type: "text", text: "Frame", rotation: 0, opacity: 100,
    at: await atPhoto(ctx.window, 0.5 + (0.5 - crop.cx) / crop.w, 0.5 + (0.5 - crop.cy) / crop.h),
    fontFamily: "Plus Jakarta Sans", fontSize: (120 * W) / Math.min(crop.w * W, crop.h * H),
    fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, align: "center",
  }]);
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
  return pickTool(ctx.window, "crop");
}

// A mirror of a straightened photo: the state as soon as it is there.
async function mirrorOnce(before) {
  await button("Flip H").click();
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(true);
  const at = await state();
  expect([at.photo.geometry.angle, at.historyIndex]).toEqual([-before.photo.geometry.angle, before.historyIndex + 1]);
  return at;
}

// Its crop is inside the photo, and nothing is put right after it, as a render or a resized
// window later.
async function expectStaysInside(at) {
  const { photo: { geometry: { crop } } } = at;
  const rad = (Math.abs(at.photo.geometry.angle) * Math.PI) / 180;
  // The box turned against the photo, in the photo's pixels.
  const halfWidth = (crop.w * W * Math.cos(rad) + crop.h * H * Math.sin(rad)) / 2;
  const halfHeight = (crop.w * W * Math.sin(rad) + crop.h * H * Math.cos(rad)) / 2;
  expect(Math.min(crop.cx * W, W - crop.cx * W) - halfWidth).toBeGreaterThan(-1e-6);
  expect(Math.min(crop.cy * H, H - crop.cy * H) - halfHeight).toBeGreaterThan(-1e-6);

  await rendered();
  await ctx.window.waitForTimeout(300);
  const later = await state();
  expect([later.photo.geometry.crop, later.historyIndex, later.historyLength]).toEqual([crop, at.historyIndex, at.historyLength]);
}

// The ratio as the edit has it. getState has only the name.
async function ratioOf() {
  const { artboards: [board] } = await ctx.window.evaluate(() => window.__afterframeTest.getDocument());
  const { aspect, customAspect } = board.children.find(({ id }) => id === board.driver).geometry;
  return { aspect, customAspect };
}
const UPRIGHT_CINEMA = { aspect: "custom", customAspect: { w: 1, h: 2.35 } };

// The ratios of the crop panel that are shown as chosen.
const litRatios = () => ctx.window.getByRole("button", { name: /^(Free|Original|[\d.]+:\d+)$/ })
  .evaluateAll((all) => all.filter((one) => one.classList.contains("bg-selected")).map((one) => one.textContent.trim()));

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
  if (lacks("lut")) return;
  const pack = path.join(tmp, "Turn Pack");
  fs.mkdirSync(pack);
  const rows = [];
  for (const b of [1, 0]) for (const g of [1, 0]) for (const r of [1, 0]) rows.push(`${r} ${g} ${b}`);
  fs.writeFileSync(path.join(pack, "Invert.cube"), `LUT_3D_SIZE 2\n${rows.join("\n")}\n`);
  const { imported } = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), pack);
  expect(imported).toHaveLength(1);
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
  expect(right.photo.geometry.orient.q).toBe(1);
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
  expect(undone.photo.geometry.orient.q).toBe(0);
  expect(undone.cropRect).toEqual(before.cropRect);
  expect([undone.imageZoom, undone.imageOffsetX, undone.imageOffsetY])
    .toEqual([before.imageZoom, before.imageOffsetX, before.imageOffsetY]);
  await ctx.window.evaluate(() => window.__afterframeTest.redo());
  await rendered();

  for (let i = 0; i < 3; i++) await press("90° R");
  const round = await state();
  expect(round.photo.geometry.orient.q).toBe(0);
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

  // Turned, it is still left to right as the photo is seen: on screen and in the file.
  const turned = box(await press("90° R"));
  const flipped = await press("Flip H");
  const seen = (p) => SEEN["left-right"](SEEN["90° R"](p));
  expect([flipped.photo.geometry.orient.q, flipped.photo.geometry.orient.flop]).toEqual([3, true]);
  expectBox(box(flipped), mapped(turned, SEEN["left-right"]), "turned, Flip H");
  await expectShown(seen, "turned, Flip H");
  expectContent(await saveAs("turn-flip"), b, seen, "turned, Flip H");

  await press("Flip H");
  const back = await press("90° L");
  expect([back.photo.geometry.orient.q, back.photo.geometry.orient.flop]).toEqual([0, false]);
  expectBox(box(back), b, "all of it undone");
  await expectShown((p) => p, "all of it undone");
});

test("the panel's Flip buttons are never lit", async () => {
  const plain = await button("90° R").getAttribute("class");
  expect(plain).not.toMatch(/bg-selected/);
  for (const name of ["Flip H", "Flip V", "90° R", "Flip H"]) {
    await press(name);
    for (const each of ["Flip H", "Flip V"]) await expect(button(each)).toHaveAttribute("class", plain);
  }
  expect((await state()).photo.geometry.orient.flop).toBe(true);
});

test("a turn swaps the crop's ratio, which the next drag keeps", async () => {
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("16:9"));
  const wide = await rendered();
  const turned = await press("90° R");
  expect(turned.photo.geometry.aspect).toBe("9:16");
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
  expect(back.photo.geometry.aspect).toBe("16:9");
  expect(ratio(back)).toBeCloseTo(16 / 9, 3);

  // No preset is 1:2.35: it is a ratio of its own, with none of them lit.
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("2.35:1"));
  const cinema = await rendered();
  expect(await litRatios()).toEqual(["2.35:1"]);
  const upright = await press("90° R");
  expect(upright.photo.geometry.aspect).toBe("custom");
  expect(await ratioOf()).toEqual(UPRIGHT_CINEMA);
  expect(await litRatios()).toEqual([]);
  expectBox(box(upright), mapped(box(cinema), SEEN["90° R"]), "2.35:1");
  const again = await press("90° L");
  expect(again.photo.geometry.aspect).toBe("2.35:1");
  expect(await litRatios()).toEqual(["2.35:1"]);
  expectBox(box(again), box(cinema), "2.35:1 again");
});

test("a ratio that is no preset outlasts a LUT and Split, and the next drag keeps it", async () => {
  const ratio = (s) => s.cropRectRendered.width / s.cropRectRendered.height;
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("2.35:1"));
  await rendered();
  await press("90° R");

  if (!lacks("lut")) {
    const { historyIndex } = await pickTool(ctx.window, "lut");
    await ctx.window.evaluate(() => window.__afterframeTest.refreshLuts());
    await ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Invert']").click();
    await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
    await expect.poll(async () => (await ctx.window.evaluate(() => window.__afterframeTest.getLutState())).gradedReady, { timeout: 15_000 }).toBe(true);
    expect(await ratioOf()).toEqual(UPRIGHT_CINEMA);
  }

  await pickTool(ctx.window, "split");
  await expect(ctx.window.getByTestId("split-region")).toBeVisible();
  const before = await pickTool(ctx.window, "crop");
  expect(await ratioOf()).toEqual(UPRIGHT_CINEMA);
  expect(await litRatios()).toEqual([]);

  const handle = await ctx.window.locator('[data-crop-handle="se"]').boundingBox();
  const at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await drag(at, { x: at.x - 20, y: at.y - 60 });
  const dragged = await rendered();
  expect(dragged.cropRectRendered.height).toBeLessThan(before.cropRectRendered.height - 60);
  expect(ratio(dragged)).toBeCloseTo(1 / 2.35, 3);
  const saved = await saveAs("upright-cinema");
  expect(Math.abs(saved.width / saved.height - 1 / 2.35)).toBeLessThan(0.01);

  const back = await press("90° L");
  expect(await ratioOf()).toEqual({ aspect: "2.35:1", customAspect: null });
  expect(await litRatios()).toEqual(["2.35:1"]);
  expect(ratio(back)).toBeCloseTo(2.35, 2);
});

test("a straightened photo is mirrored as it is seen, the angle the other way, in one step", async () => {
  const straightened = await straighten(50); // about 7.5°
  expect(straightened.photo.geometry.angle).toBeGreaterThan(6.5);
  const b = box(straightened);
  expectContent(await saveAs("level"), b, (p) => p, "straightened", straightened.photo.geometry.angle);

  for (const [name, seen] of [["Flip H", "left-right"], ["Flip V", "top-bottom"]]) {
    const flipped = await press(name);
    expect(flipped.photo.geometry.angle).toBe(-straightened.photo.geometry.angle);
    expectBox(box(flipped), mapped(b, SEEN[seen]), name);
    // What was level is level.
    expectContent(await saveAs(`level-${seen}`), b, SEEN[seen], name, straightened.photo.geometry.angle);
    await ctx.window.evaluate(() => window.__afterframeTest.undo());
    const undone = await rendered();
    expect([undone.photo.geometry.angle, undone.photo.geometry.orient.flop, undone.photo.geometry.orient.q, undone.photo.geometry.crop]).toEqual([straightened.photo.geometry.angle, false, 0, straightened.photo.geometry.crop]);
  }
});

test("a straightened photo keeps its angle when it is turned", async () => {
  const straightened = await straighten(50);
  const b = box(straightened);
  for (const name of ["90° R", "90° L"]) {
    const turned = await press(name);
    expect(turned.photo.geometry.angle).toBe(straightened.photo.geometry.angle);
    expectBox(box(turned), mapped(b, SEEN[name]), name);
    expect([turned.photo.geometry.crop.w, turned.photo.geometry.crop.h]).toEqual([straightened.photo.geometry.crop.h, straightened.photo.geometry.crop.w]);
    expectContent(await saveAs(`level-${turned.photo.geometry.orient.q}`), b, SEEN[name], name, straightened.photo.geometry.angle);
    await ctx.window.evaluate(() => window.__afterframeTest.undo());
    expect((await rendered()).photo.geometry.crop).toEqual(straightened.photo.geometry.crop);
  }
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
  expect([flipped.photo.geometry.orient.flop, flipped.historyIndex]).toEqual([true, before.historyIndex + 2]);
  expect(flipped.imageZoom).toBeCloseTo(zoomed.imageZoom, 6);

  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  const undone = await rendered();
  expect(undone.photo.geometry.orient.flop).toBe(false);
  expectBox(box(undone), box(zoomed), "the mirror undone");
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  expectBox(box(await rendered()), box(before), "the zoom undone");
});

test("a straightened, zoomed crop is kept by a mirror, a turn and a resized window", async () => {
  await cropOffCentre();
  const straightened = await straighten(50); // about 7.5°
  expect(straightened.photo.geometry.angle).toBeGreaterThan(6.5);
  const b = box(straightened);

  // The angle is seen in the mirror too.
  const flipped = await press("Flip H");
  expect(flipped.photo.geometry.angle).toBe(-straightened.photo.geometry.angle);
  expect(flipped.imageZoom).toBeCloseTo(straightened.imageZoom, 6);
  expectBox(box(flipped), mapped(b, SEEN["left-right"]), "straightened, Flip H");
  expectContent(await saveAs("straightened"), b, SEEN["left-right"], "straightened, Flip H", straightened.photo.geometry.angle);

  // A wheel zoom right before the turn is no step; the turn keeps it, and its undo
  // comes back to it.
  const at = await viewport().boundingBox();
  const c = flipped.cropRectRendered;
  await ctx.window.mouse.move(at.x + c.x + c.width / 2, at.y + c.y + c.height / 2);
  await ctx.window.mouse.wheel(0, -20);
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(flipped.imageZoom * 1.02);
  const zoomed = await rendered();
  await button("90° R").click();
  await expect.poll(async () => (await state()).photo.geometry.orient.q).toBe(1);
  const turned = await rendered();
  expect(turned.historyIndex).toBe(flipped.historyIndex + 1);
  // All of it is kept, the angle too.
  expect(turned.photo.geometry.angle).toBe(flipped.photo.geometry.angle);
  expect(turned.imageZoom).toBeCloseTo(zoomed.imageZoom, 6);
  const kept = box(turned);
  expectBox(kept, mapped(box(zoomed), SEEN["90° R"]), "straightened, 90° R");
  expectContent(
    await saveAs("straightened-turned"), mapped(box(zoomed), SEEN["left-right"]),
    (p) => SEEN["90° R"](SEEN["left-right"](p)), "straightened, 90° R", straightened.photo.geometry.angle,
  );
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  const undone = await rendered();
  expect([undone.photo.geometry.orient.q, undone.photo.geometry.angle]).toEqual([0, flipped.photo.geometry.angle]);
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

// What is on the photo goes with it (138-layers-follow-turns), so the crop is kept with a
// layer on it too.
test("with a layer on the photo a turn keeps the crop", async () => {
  const before = await cropOffCentre();
  await addLayer();
  const turned = await press("90° R");
  expectBox(box(turned), mapped(box(before), SEEN["90° R"]), "turned, with a layer");
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  expectBox(box(await rendered()), box(before), "undone");
});

test("with a layer on a straightened photo a turn keeps the angle as well, and swaps the ratio", async () => {
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("2.35:1"));
  const before = await straighten(50);
  const added = await addLayer();
  const turned = await press("90° R");
  expect([turned.photo.geometry.angle, turned.photo.geometry.aspect, turned.historyIndex]).toEqual([before.photo.geometry.angle, "custom", added.historyIndex + 1]);
  expect(await ratioOf()).toEqual(UPRIGHT_CINEMA);
  expectBox(box(turned), mapped(box(before), SEEN["90° R"]), "turned, with a layer");
  // As large on a photo that is narrower: its size is of the photo's own width, however that
  // is turned, and it is laid out as high, in px of the photo (`down` it, as it is turned).
  const sizes = ({ leaves }) => leaves.map(({ fontSize }) => fontSize);
  expect(sizes(turned)).toEqual(sizes(added));
  const heights = ({ leaves, photo: { geometry: { crop } } }, down) => leaves.map(({ box: { h } }) => h * crop.h * down);
  expect(heights(turned, W)).toEqual(heights(added, H).map((height) => expect.closeTo(height, 6)));
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  const undone = await rendered();
  expect([undone.photo.geometry.angle, undone.photo.geometry.aspect, undone.photo.geometry.crop, comparable(undone)]).toEqual([before.photo.geometry.angle, "2.35:1", before.photo.geometry.crop, comparable(added)]);
});

test("with a layer on a straightened photo a mirror keeps the crop, inside the photo and in one step", async () => {
  await cropOffCentre();
  expect((await straighten(80)).photo.geometry.angle).toBeGreaterThan(11); // about 12°
  const before = await addLayer();
  const at = await mirrorOnce(before);
  expectBox(box(await rendered()), mapped(box(before), SEEN["left-right"]), "mirrored, with a layer");
  await expectStaysInside(at);
});

// A frame's layers are on the artboard, which is laid out again around the turned
// photo, so the crop and the angle are kept in a frame too.
test("with a layer of a frame a turn keeps the crop", async () => {
  const before = await cropOffCentre();
  await addFrameLayer();
  const turned = await press("90° R");
  expectBox(box(turned), mapped(box(before), SEEN["90° R"]), "turned, in a frame");
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  expectBox(box(await rendered()), box(before), "undone");
});

test("with a layer of a frame a turn of a straightened photo keeps the angle as well, and swaps the ratio", async () => {
  await ctx.window.evaluate(() => window.__afterframeTest.setAspect("2.35:1"));
  const before = await straighten(50);
  const added = await addFrameLayer();
  const turned = await press("90° R");
  expect([turned.photo.geometry.angle, turned.photo.geometry.aspect, turned.historyIndex]).toEqual([before.photo.geometry.angle, "custom", added.historyIndex + 1]);
  expect(await ratioOf()).toEqual(UPRIGHT_CINEMA);
  expectBox(box(turned), mapped(box(before), SEEN["90° R"]), "turned, in a frame");
  // The frame's text stays where it is on the artboard: in the middle.
  const middles = ({ leaves }) => leaves.map(({ id, box }) => ({ id, x: box.x + box.w / 2, y: box.y + box.h / 2 }));
  const there = middles(added).map(({ id, x, y }) => ({ id, x: expect.closeTo(x, 6), y: expect.closeTo(y, 6) }));
  expect(middles(turned)).toEqual(there);
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  const undone = await rendered();
  expect(middles(undone)).toEqual(there);
  expect([undone.photo.geometry.angle, undone.photo.geometry.aspect, undone.photo.geometry.crop, comparable(undone)]).toEqual([before.photo.geometry.angle, "2.35:1", before.photo.geometry.crop, comparable(added)]);
});

test("with a layer of a frame a mirror of a straightened photo keeps the crop, inside the photo and in one step", async () => {
  await cropOffCentre();
  expect((await straighten(80)).photo.geometry.angle).toBeGreaterThan(11); // about 12°
  const before = await addFrameLayer();
  const at = await mirrorOnce(before);
  expectBox(box(await rendered()), mapped(box(before), SEEN["left-right"]), "mirrored, in a frame");
  await expectStaysInside(at);
});
