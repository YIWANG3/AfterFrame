// The depth field belongs to the photo's pixels: a layer is hidden behind the
// same near parts of it however the photo is turned, mirrored, straightened and
// cropped, with margins or a camera around it too, on screen and in the file
// (#295). What is outside the photo's rectangle hides nothing.
//
// The field is a test's own (loadTestDepth), so no model is needed: 64 × 64, far
// on the left, near on the right, and near in a block in the top-left corner,
// which looks different each of the eight ways a photo can lie. A red sticker
// half way in covers everything. Where red has to show is worked out here from
// the editor's state, by hand, and compared at a grid of points with the layer's
// mask, the screen and the saved file.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { launchApp, closeApp, closeEditor, openEditorOn, lacks, openTool, wideStage, layersPanelAsLaunched } = require("./helpers/app");
const { captureComposed } = require("./helpers/screenshot");
const { addTextLayer, atPhoto, command, mockupOf, nodeIn, putLayers } = require("./helpers/document");

const W = 1600, H = 1000;
const FIELD = 64;
// Must live in e2e/fixtures/: the app's media:// allowlist covers it.
const FIX = path.join(__dirname, "fixtures", "depth-geometry-a.jpg");
const FIX_B = path.join(__dirname, "fixtures", "depth-geometry-b.jpg");
const LAYER = "depth-sticker";
const PX_PER_DEGREE = 600 / 90; // the angle ruler's

const nearAt = (u, v) => u >= 0.5 || (u < 0.25 && v < 20 / 64);
const rampAt = (u) => u;

let app, window, userDataDir, tmp, red, field, ramp;

async function fieldUrl(depthAt) {
  const px = Buffer.alloc(FIELD * FIELD);
  for (let y = 0; y < FIELD; y++) {
    for (let x = 0; x < FIELD; x++) px[y * FIELD + x] = Math.round(255 * Number(depthAt((x + 0.5) / FIELD, (y + 0.5) / FIELD)));
  }
  const png = await sharp(px, { raw: { width: FIELD, height: FIELD, channels: 1 } }).toColourspace("srgb").png().toBuffer();
  return "data:image/png;base64," + png.toString("base64");
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-depth-geometry-"));
  for (const file of [FIX, FIX_B]) {
    await sharp({ create: { width: W, height: H, channels: 3, background: "#808080" } }).jpeg({ quality: 95 }).toFile(file);
  }
  red = "data:image/png;base64," + (await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ff0000" } }).png().toBuffer()).toString("base64");
  field = await fieldUrl(nearAt);
  ramp = await fieldUrl(rampAt);
  ({ app, window, userDataDir } = await launchApp({ testName: "depth-geometry" }));
});

test.afterAll(async () => {
  await closeApp(app, userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  for (const file of [FIX, FIX_B]) fs.rmSync(file, { force: true });
});

const hook = (name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => hook("getState");

// Wide enough to cover the photo, whichever way up.
const sticker = (over = {}) => ({
  id: LAYER, type: "image", src: red, natural: { w: 64, h: 64 },
  scale: 1.7, anchor: { u: 0.5, v: 0.5 }, rotation: 0, opacity: 100, occlusion: 0.5, ...over,
});

// How wide it has to be to cover the margins around the whole photo too, their
// corners included: no wider, as a save draws it on a canvas of its own size. Against the
// photo's own width, which a turned one has up and down.
async function coveringScale() {
  await drawn();
  const { outputRect: o, outputContentRect: c, photo: { geometry: { orient: { q } } } } = await state();
  const [x, y] = [c.x + c.width / 2, c.y + c.height / 2];
  return (2.05 * Math.max(x - o.x, o.x + o.width - x, y - o.y, o.y + o.height - y)) / (q % 2 ? c.height : c.width);
}

// Whatever was changed last, drawn.
async function drawn() {
  await hook("waitForRender");
  await window.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve)));
  }));
}

// These and the photo, and nothing of a template's own.
async function show(...layers) {
  await openTool(window, "none");
  await drawn();
  const elements = (await state()).leaves.filter(({ kind }) => kind === "element");
  await command(window, "deleteNodes", elements.map(({ id }) => id));
  await putLayers(window, layers);
  await hook("selectLayers", []);
  await drawn();
}

// The editor, fresh on the photo, with the test's field and the sticker.
async function fresh({ depth = field, layers = [sticker()] } = {}) {
  if (await hook("getEditorOpen")) await closeEditor(window);
  await openEditorOn(window, FIX, "none");
  if (depth) await hook("loadTestDepth", depth);
  await show(...layers);
}

// ── What has to show where ───────────────────────────────────────────────────

const isFramed = (s) => {
  const pad = s.board.size.pad;
  return !!(pad.top || pad.right || pad.bottom || pad.left || s.board.size.aspect || mockupOf(s));
};

// The crop, as fractions of the turned photo.
function cropOf({ cropRectRendered: c, imageRect: r }) {
  return { x: (c.x - r.x) / r.width, y: (c.y - r.y) / r.height, width: c.width / r.width, height: c.height / r.height };
}

// A point of the content (fractions of it) on the photo (fractions of it): the
// crop undone first, the photo turned under it about its middle; then the
// quarter turns, clockwise; then the mirror, along the photo's own width.
function onPhoto(cx, cy, s) {
  const crop = cropOf(s);
  const turns = ((s.photo.geometry.orient.q % 4) + 4) % 4;
  const [w, h] = turns % 2 ? [H, W] : [W, H];
  const back = (-s.photo.geometry.angle * Math.PI) / 180;
  const dx = (cx - 0.5) * crop.width * w;
  const dy = (cy - 0.5) * crop.height * h;
  let u = (crop.x + crop.width / 2) * w + dx * Math.cos(back) - dy * Math.sin(back) - w / 2;
  let v = (crop.y + crop.height / 2) * h + dx * Math.sin(back) + dy * Math.cos(back) - h / 2;
  for (let i = 0; i < turns; i++) [u, v] = [v, -u];
  if (s.photo.geometry.orient.flop) u = -u;
  return [u / W + 0.5, v / H + 0.5];
}

// Does the sticker show at a point of `rect` (fractions of it)? All of it does
// where there is no photo.
function showsIn(rect, s) {
  const content = s.outputContentRect;
  return (fx, fy) => {
    const cx = (rect.x + fx * rect.width - content.x) / content.width;
    const cy = (rect.y + fy * rect.height - content.y) / content.height;
    if (cx < 0 || cx > 1 || cy < 0 || cy > 1) return true;
    return !nearAt(...onPhoto(cx, cy, s));
  };
}

// A grid's points, but for those 4% or less from where it changes. Fine enough
// for a photo that is a small part of the output, a camera around it.
const GRID = 17;

function gridOf(shows) {
  const points = [];
  for (let row = 0; row < GRID; row++) {
    for (let col = 0; col < GRID; col++) {
      const [fx, fy] = [(col + 0.5) / GRID, (row + 0.5) / GRID];
      const here = shows(fx, fy);
      const around = [-0.04, 0, 0.04].flatMap((dx) => [-0.04, 0, 0.04].map((dy) => shows(fx + dx, fy + dy)));
      if (around.every((there) => there === here)) points.push({ fx, fy, shows: here });
    }
  }
  return points;
}

// The points where `seen` is not as it has to be.
const wrongAt = (points, seen) => points
  .filter((p) => seen(p.fx, p.fy) !== p.shows)
  .map((p) => `${p.fx.toFixed(2)},${p.fy.toFixed(2)} ${p.shows ? "hidden" : "shows"}`);

const isRed = ([r, g, b]) => r > 150 && g < 90 && b < 90;

async function pixelsOf(input) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (fx, fy) => {
    const i = (Math.floor(fy * info.height) * info.width + Math.floor(fx * info.width)) * 4;
    return [...data.subarray(i, i + 4)];
  };
  return { data, info, at };
}

// The layer's mask, out of the DOM.
async function maskOf(id = LAYER) {
  const mask = await hook("getLayerMask", id);
  expect(mask, "the layer has a mask").toBeTruthy();
  const picture = await pixelsOf(Buffer.from(mask.url.split(",")[1], "base64"));
  expect([picture.info.width, picture.info.height]).toEqual([mask.width, mask.height]);
  return { ...mask, ...picture };
}

async function save(name) {
  const file = path.join(tmp, `${name.replace(/[^a-z0-9]+/gi, "-")}.png`);
  await hook("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  // Its toast is over the corner the next screenshot is of, and comes once the library was
  // read again. It may go by itself.
  const toasts = window.getByTestId("toast-card");
  await expect(toasts).not.toHaveCount(0);
  await expect.poll(async () => {
    if (await toasts.count()) await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 1000 }).catch(() => {});
    return toasts.count();
  }, { timeout: 15_000 }).toBe(0);
  return pixelsOf(file);
}

// The mask, the screen and the file, all three as the state has it.
async function check(name) {
  await drawn();
  const s = await state();
  const output = isFramed(s) ? s.outputRect : s.outputContentRect;

  const inMask = gridOf(showsIn(s.outputRect, s));
  const inOutput = gridOf(showsIn(output, s));
  for (const points of [inMask, inOutput]) {
    // Enough of both, or a mask that is all one thing would do.
    expect(points.filter((p) => p.shows).length, `${name}: points that show`).toBeGreaterThan(5);
    expect(points.filter((p) => !p.shows).length, `${name}: hidden points`).toBeGreaterThan(5);
  }

  const mask = await maskOf();
  expect(wrongAt(inMask, (fx, fy) => mask.at(fx, fy)[3] > 127), `${name}: the mask`).toEqual([]);
  await expect.poll(async () => {
    const shown = await captureComposed(app, window);
    return wrongAt(inOutput, (fx, fy) => isRed(shown(fx, fy)));
  }, { message: `${name}: on screen`, timeout: 15_000 }).toEqual([]);
  const file = await save(name);
  expect(wrongAt(inOutput, (fx, fy) => isRed(file.at(fx, fy))), `${name}: in the file`).toEqual([]);
  return { s, mask, file };
}

// ── Edits, as a user makes them ──────────────────────────────────────────────

// The photo's: with a picture selected, Crop is of that.
async function inCrop(edit) {
  await hook("selectLayers", []);
  await openTool(window, "crop");
  await edit();
  await openTool(window, "none");
  await drawn();
}

async function press(name, changed) {
  const before = await state();
  await window.getByRole("button", { name }).click();
  await expect.poll(async () => changed(before, await state())).toBe(true);
}
const turn = async (times = 1) => {
  for (let i = 0; i < times; i++) await press(/90° R/, (a, b) => b.photo.geometry.orient.q === (a.photo.geometry.orient.q + 1) % 4);
};
const flipH = () => press(/Flip H/, (a, b) => b.photo.geometry.orient.flop !== a.photo.geometry.orient.flop);
// An orientation is a mirror left to right and turns: every mirror is one, or undoes it.
const flipV = () => press(/Flip V/, (a, b) => b.photo.geometry.orient.flop !== a.photo.geometry.orient.flop);

async function straighten(degrees) {
  const box = await window.getByTestId("angle-ruler").boundingBox();
  await window.mouse.move(box.x + box.width / 2 + degrees * PX_PER_DEGREE, box.y + box.height / 2);
  await window.mouse.down();
  await window.mouse.up();
  await expect.poll(async () => (await state()).photo.geometry.angle).toBeCloseTo(degrees, 0);
}

// The crop's right edge, dragged in. It stays in the middle of the stage, so it
// gets narrower by twice as much.
async function cropToLeft(share) {
  await hook("setAspect", "free");
  await expect.poll(async () => (await state()).photo.geometry.aspect).toBe("free");
  const stage = await window.locator("[data-editor-viewport='true']").boundingBox();
  const full = (await state()).cropRectRendered;
  const y = stage.y + full.y + full.height / 2;
  await window.mouse.move(stage.x + full.x + full.width - 12, y);
  await window.mouse.down();
  await window.mouse.move(stage.x + full.x + full.width * (0.5 + share / 2), y, { steps: 12 });
  await window.mouse.up();
  await expect.poll(async () => cropOf(await state()).width).toBeCloseTo(share, 1);
}

// ── The cases ────────────────────────────────────────────────────────────────

test("a photo that was not edited", async () => {
  await fresh();
  await check("as it is");
});

const TURNS = [
  ["turned 90°", () => turn(1)],
  ["turned 180°", () => turn(2)],
  ["turned 270°", () => turn(3)],
  ["mirrored left to right", flipH],
  ["mirrored top to bottom", flipV],
  ["turned 90° and mirrored", async () => { await turn(1); await flipH(); }],
];
for (const [name, edit] of TURNS) {
  test(`a photo ${name}`, async () => {
    await fresh();
    await inCrop(edit);
    await check(name);
  });
}

for (const degrees of [12, -30]) {
  test(`a photo straightened by ${degrees}°`, async () => {
    await fresh();
    await inCrop(() => straighten(degrees));
    await check(`straightened ${degrees}`);
  });
}

test("text is hidden the same way as a sticker", async () => {
  await fresh({ layers: [] });
  // Across the photo's middle, where far and near meet once it is turned: 1500 of the width
  // it has then.
  const text = {
    id: LAYER, type: "text", text: "MMMMMMMM", anchor: { u: 0.5, v: 0.5 }, fontSize: (1500 * H) / W, fontFamily: "Plus Jakarta Sans", fontWeight: 800,
    align: "center", rotation: 0, fillMode: "solid", fillColor: "#ff0000", fillOpacity: 100, opacity: 100,
    bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false,
  };
  await inCrop(() => turn(1));
  await show({ ...text, occlusion: 1 });
  const s = await state();
  const reds = (at) => {
    const red = gridOf(showsIn(s.outputContentRect, s)).filter((p) => isRed(at(p.fx, p.fy)));
    return { hidden: red.filter((p) => !p.shows).length, showing: red.filter((p) => p.shows).length };
  };
  const inFront = reds((await save("text in front")).at);
  expect(inFront.hidden).toBeGreaterThan(3);
  expect(inFront.showing).toBeGreaterThan(3);

  await show({ ...text, occlusion: 0.5 });
  await expect.poll(async () => {
    const { hidden, showing } = reds(await captureComposed(app, window));
    return hidden === 0 && showing > 3;
  }, { timeout: 15_000 }).toBe(true);
  const behind = reds((await save("text")).at);
  expect(behind.hidden).toBe(0);
  expect(behind.showing).toBeGreaterThan(3);
});

test("the mask goes along when the view is moved, and is not made again", async () => {
  // The photo's, as one on the artboard is never behind the photo's subject. A press
  // on it would pick it up, so it stops well short of the photo's right edge (straightening
  // enlarges it), in the near half that hides it anyway: the drag takes hold of the
  // photo there, not the sticker.
  await fresh({ layers: [sticker({ anchor: { u: -0.2, v: 0.5 } })] });
  await inCrop(() => straighten(12));
  const { mask: before } = await check("before moving the view");
  // Nor is what the layer canvas has behind the subject made again (R5's C4).
  const builds = async () => (await hook("getLayerCanvas")).occlusionBuilds;
  const built = await builds();
  const wrapper = window.locator(`[data-editor-layer-wrapper='${LAYER}']`);
  const from = await wrapper.boundingBox();
  const photo = await window.locator("[data-editor-photo-pan-hotspot='true']").boundingBox();
  const bare = { x: photo.x + photo.width * 0.9, y: photo.y + photo.height / 2 };
  const movedBy = async () => {
    const box = await wrapper.boundingBox();
    return [Math.round(box.x - from.x), Math.round(box.y - from.y)];
  };

  // By hand, not so far that the panel is over any of it.
  await window.mouse.move(bare.x, bare.y);
  await window.mouse.down();
  await window.mouse.move(bare.x + 20, bare.y + 12, { steps: 6 });
  await window.mouse.up();
  await expect.poll(movedBy).toEqual([20, 12]);
  expect((await maskOf()).url).toBe(before.url);
  await check("moved by hand");
  expect(await builds(), "occluded pictures made again").toBe(built);

  // A sideways scroll. The pointer went to the save's toast.
  await window.mouse.move(bare.x, bare.y);
  await window.mouse.wheel(40, 0);
  await expect.poll(movedBy).toEqual([-20, 12]);
  expect((await maskOf()).url).toBe(before.url);
  await check("scrolled sideways");
  expect(await builds(), "occluded pictures made again").toBe(built);
});

test("a crop, and a crop of a turned and straightened photo", async () => {
  await fresh();
  await inCrop(() => cropToLeft(0.75));
  await check("cropped");
  await inCrop(async () => {
    await turn(1);
    await straighten(12);
  });
  const { s } = await check("cropped, turned, straightened");
  const crop = cropOf(s);
  expect(crop.width * crop.height).toBeLessThan(0.8); // still a crop
});

const FRAMES = [
  ["margins", async () => {
    await hook("setPad", { top: 0.1, right: 0.05, bottom: 0.35, left: 0.2 });
    await expect.poll(async () => (await state()).board.size.pad.bottom).toBe(0.35);
  }],
  ["bar-id", async () => {
    await openTool(window, "frame");
    await hook("applyFramePreset", "bar-id");
    await expect.poll(async () => (await state()).board.size.pad.bottom).toBeGreaterThan(0.1);
  }],
  ["a square canvas", async () => {
    await openTool(window, "artboard");
    await window.locator("[data-frame-aspect]").getByRole("button", { name: "1:1" }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe("1:1");
  }],
  ["a camera's screen", async () => {
    await openTool(window, "frame");
    await hook("applyFramePreset", "camera-screen-plain");
    await expect.poll(async () => mockupOf(await state())?.layout).toBe("screen");
  }],
  ["a camera above the photo", async () => {
    await openTool(window, "frame");
    await hook("applyFramePreset", "camera-screen-stack-plain");
    await expect.poll(async () => mockupOf(await state())?.layout).toBe("stack");
  }],
];
for (const [name, frame] of FRAMES) {
  test(`${name} around a turned photo: the photo hides what it should, the rest nothing at all`, async () => {
    await fresh({ layers: [] });
    await inCrop(() => turn(1));
    await frame();
    const scale = await coveringScale();
    // In front, for what is around the photo: the sticker over all of it. The
    // template's own text and logo go, so that red is all there is.
    await show(sticker({ scale, occlusion: 1 }));
    const uncovered = await save(`${name} in front`);
    await show(sticker({ scale }));
    const { s, file } = await check(name);

    expect(file.info).toMatchObject({ width: uncovered.info.width, height: uncovered.info.height });
    const o = s.stageRect, c = s.outputContentRect; // both where they are drawn
    const x0 = Math.floor(((c.x - o.x) / o.width) * file.info.width) - 1;
    const y0 = Math.floor(((c.y - o.y) / o.height) * file.info.height) - 1;
    const x1 = Math.ceil(((c.x + c.width - o.x) / o.width) * file.info.width) + 1;
    const y1 = Math.ceil(((c.y + c.height - o.y) / o.height) * file.info.height) + 1;
    let outside = 0;
    let touched = 0;
    for (let y = 0; y < file.info.height; y++) {
      for (let x = 0; x < file.info.width; x++) {
        if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
        const i = (y * file.info.width + x) * 4;
        outside += 1;
        if (file.data.compare(uncovered.data, i, i + 4, i, i + 4) !== 0) touched += 1;
      }
    }
    expect(outside).toBeGreaterThan(1000);
    expect(touched, "pixels around the photo that the depth changed").toBe(0);
  });
}

test("the frame's own text is never hidden", async () => {
  // A photo with a camera in its EXIF, for the template to name.
  if (await hook("getEditorOpen")) await closeEditor(window);
  const row = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })
    .then((rows) => rows.find((r) => r.stem === "0Y1A6707-9"))); // Canon EOS R6 Mark II
  await openEditorOn(window, row, "frame");
  await hook("applyFramePreset", "bar-id");
  await expect.poll(async () => (await state()).leaves.some((l) => l.kind !== "attached" && l.text === "Canon EOS R6 Mark II")).toBe(true);
  await inCrop(() => turn(1));
  const without = await save("bar-id without depth");
  await hook("loadTestDepth", field);
  await drawn();
  const withDepth = await save("bar-id with depth");
  expect(withDepth.data.equals(without.data)).toBe(true);

  // Nor a text that had a depth position on the photo, once it is off it.
  await fresh({ layers: [] });
  await inCrop(() => turn(1));
  await hook("setPad", { top: 0, right: 0, bottom: 0.35, left: 0 });
  await expect.poll(async () => (await state()).board.size.pad.bottom).toBe(0.35);
  const { id } = await addTextLayer(window, "Bar");
  const { anchor: _anchor, occlusion: _occlusion, ...base } = nodeIn(await hook("getDocument"), id);
  const words = {
    ...base, text: "BAR", rotation: 0, opacity: 100,
    fontFamily: "Plus Jakarta Sans", fontSize: 160, fillMode: "solid", fillColor: "#ff0000", fillOpacity: 100, align: "center",
  };
  // In the middle of the bottom margin: the photo is H wide and W high now.
  const bar = { ...words, at: await atPhoto(window, 0.5, 1 + (0.175 * H) / W), autoColor: false };
  await show(bar);
  const inFront = await save("bar in front");
  expect(inFront.data.some((v, i) => i % 4 === 0 && isRed([v, inFront.data[i + 1], inFront.data[i + 2]]))).toBe(true);
  await show({ ...words, anchor: { u: 0.5, v: 0.5 }, occlusion: 0.5 });
  await expect.poll(() => hook("getLayerMask", id).then(Boolean), { message: "half way in on the photo" }).toBe(true);
  await show(bar);
  const halfWay = await save("bar half way in");
  // The same but for how an edge of the letters may be rounded.
  expect(halfWay.data.some((v, i) => Math.abs(v - inFront.data[i]) > 4)).toBe(false);
});

test("undo and redo take the mask along", async () => {
  await fresh();
  await inCrop(() => turn(1));
  const { mask: turned } = await check("turned");
  await hook("undo");
  await expect.poll(async () => (await state()).photo.geometry.orient.q).toBe(0);
  await check("undone");
  await hook("redo");
  await expect.poll(async () => (await state()).photo.geometry.orient.q).toBe(1);
  const { mask: again } = await check("redone");
  expect(again.data.equals(turned.data)).toBe(true);
});

// R4's 乙 15: a template's thumbnail is of the photo as it is seen, and what is behind the
// subject there is behind it on the thumbnail too: hidden where the field is near.
test("a template's thumbnail hides the layer where the photo is near, mirrored as the photo is", async () => {
  await fresh();
  await inCrop(flipH);
  await openTool(window, "frame");
  const thumb = window.locator('[data-frame-template="overlay-exif"] img');
  await expect(thumb).toHaveCount(1, { timeout: 30_000 });
  // Fractions of the thumbnail, which overlay-exif fills with the photo, above its scrim and
  // clear of where near and far meet. Mirrored, the near right half is on the left, and the
  // near block of the top-left corner at the top right.
  const POINTS = [[0.3, 0.45], [0.7, 0.45], [0.9, 0.15], [0.6, 0.15]];
  const seen = () => thumb.evaluate((img, points) => {
    if (!img.complete || !img.naturalWidth) return null;
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    return points.map(([u, v]) => [...ctx.getImageData(Math.floor(u * c.width), Math.floor(v * c.height), 1, 1).data].slice(0, 3));
  }, POINTS);
  const named = (px) => px && px.map((rgb) => (isRed(rgb) ? "layer" : rgb.every((v) => Math.abs(v - 128) < 24) ? "photo" : rgb.join(",")));
  await expect.poll(async () => named(await seen()), { timeout: 30_000 }).toEqual(["photo", "layer", "photo", "layer"]);
});

test("a resized window and a zoomed crop: the screen and the file still agree", async () => {
  await fresh();
  await inCrop(async () => {
    await cropToLeft(0.75);
    await straighten(12);
  });
  const win = await app.browserWindow(window);
  const size = await win.evaluate((w) => w.getSize());
  const minimum = await win.evaluate((w) => w.getMinimumSize());
  // The width says how large the photo is in a small window with the layers panel open, whatever
  // its height.
  await wideStage(window);
  await drawn();
  try {
    const before = (await state()).outputContentRect.width;
    // The CI display can clamp growth to its work area: shrink instead.
    await win.evaluate((w, [width, height]) => {
      w.setMinimumSize(800, 480);
      w.setSize(width, height - 204);
    }, size);
    await expect.poll(async () => (await state()).outputContentRect.width).not.toBe(before);
    // Until it is fitted to the new window.
    let last = null;
    await expect.poll(async () => {
      const now = JSON.stringify((await state()).outputContentRect);
      const settled = now === last;
      last = now;
      return settled;
    }).toBe(true);
    await check("a smaller window");
  } finally {
    await win.evaluate((w, [to, min]) => { w.setMinimumSize(...min); w.setSize(...to); }, [size, minimum]);
    await win.dispose();
    await layersPanelAsLaunched(window);
  }
  // Zoomed in under the crop box.
  await inCrop(async () => {
    const { imageZoom } = await state();
    const slider = window.getByRole("slider", { name: /image scale/i });
    await slider.focus();
    for (let i = 0; i < 20; i++) await window.keyboard.press("ArrowRight");
    await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(imageZoom);
  });
  await check("zoomed in");
});

test.describe("with the depth section (macOS)", () => {
  test.skip(process.platform !== "darwin" || lacks("depth"), "the panel has no depth section here (electron/capabilities.js)");

  // One button: it makes the photo's depth, says so meanwhile, and then makes it again.
  const depthButton = (says) => window.locator('[data-editor-panel="layer"]').getByTestId("depth-make").filter({ hasText: says });
  const generate = () => depthButton(/^Generate$/);
  const ready = () => depthButton(/^Regenerate$/);
  const inferring = () => window.getByText(/Inferring depth/i);
  const layerMask = () => hook("getLayerMask", LAYER);
  // The depth is the photo's, in the panel of what can go behind something in it.
  const toDepth = async () => {
    await hook("selectLayers", [LAYER]);
    await openTool(window, "inspect");
  };

  test("the soft edge is as wide on a turned photo, and goes the photo's way", async () => {
    await fresh({ depth: ramp });
    for (const [soft, turns] of [[8, 0], [30, 0], [30, 1]]) {
      await toDepth();
      const slider = window.getByTestId("depth-feather");
      await slider.evaluate((el, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(value));
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }, soft);
      if (turns) await inCrop(() => turn(turns));
      await drawn();
      const s = await state();
      expect(s.photo.geometry.orient.q).toBe(turns);
      const mask = await maskOf();
      for (let i = 1; i < 40; i++) {
        for (const across of [0.2, 0.8]) {
          // Along the photo's u, wherever that is now.
          const [fx, fy] = turns ? [across, i / 40] : [i / 40, across];
          const [u] = onPhoto(fx, fy, s);
          const lo = 0.5 - soft / 200;
          const visible = 1 - Math.min(1, Math.max(0, (u - lo) / (soft / 100)));
          expect(Math.abs(mask.at(fx, fy)[3] / 255 - visible), `soft ${soft}, ${turns} turns, at ${fx},${fy}`).toBeLessThan(0.12);
        }
      }
    }
  });

  // It is on the stage while the panel it is asked for in is open. The layer of it is hidden, so
  // that neither it nor its handles are over the map.
  test("the depth map lies on the photo", async () => {
    await fresh({ layers: [sticker({ visible: false })] });
    await inCrop(async () => {
      await turn(1);
      await flipH();
      await straighten(12);
    });
    await toDepth();
    await window.getByText(/Show depth map/i).click();
    await expect(window.locator("[data-depth-map]")).toBeVisible();
    // Gone with that panel, and there again with it.
    await hook("selectLayers", []);
    await expect.poll(async () => (await state()).panel).toBe(null);
    await expect(window.locator("[data-depth-map]")).toHaveCount(0);
    await toDepth();
    await expect(window.locator("[data-depth-map]")).toBeVisible();
    await drawn();
    const s = await state();
    const points = gridOf(showsIn(s.outputContentRect, s));
    expect(points.length).toBeGreaterThan(20);
    // Over grey at 70%: near parts come out light, far ones dark.
    await expect.poll(async () => {
      const shown = await captureComposed(app, window);
      return wrongAt(points, (fx, fy) => shown(fx, fy)[0] < 128);
    }, { timeout: 15_000 }).toEqual([]);
    await window.getByText(/Show depth map/i).click();
    await expect(window.locator("[data-depth-map]")).toHaveCount(0);
  });

  test("with margins the depth map stays on the photo: the margins keep their colour", async () => {
    await fresh({ layers: [sticker({ visible: false })] });
    await hook("openTool", "artboard");
    await hook("setPad", { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 });
    await window.locator("[data-frame-aspect]").getByRole("button", { name: "4:5", exact: true }).click();
    await expect.poll(async () => (await state()).board.size.aspect).toBe("4:5");
    await window.locator('[data-bg-color="#ffffff"]').click();
    await expect.poll(async () => (await state()).board.fill).toMatchObject({ kind: "solid", color: "#ffffff" });
    await toDepth();
    await window.getByText(/Show depth map/i).click();
    await expect(window.locator("[data-depth-map]")).toBeVisible();
    await drawn();
    const s = await state();
    expect(isFramed(s)).toBe(true);
    const { outputRect: o, outputContentRect: c } = s;
    // 4:5 makes the margins above and below the photo tall: half way across each.
    expect(c.y - o.y).toBeGreaterThan(0.1 * o.height);
    const above = (c.y - o.y) / 2 / o.height;
    const below = (c.y + c.height + (o.y + o.height - c.y - c.height) / 2 - o.y) / o.height;
    const margins = [above, below].flatMap((fy) => [0.15, 0.4, 0.6, 0.85].map((fx) => [fx, fy]));
    // On the photo, well inside it: near parts light, far ones dark, over grey at 70%.
    const onPhoto = gridOf(showsIn(o, s)).filter(({ fx, fy }) => {
      const [cx, cy] = [(o.x + fx * o.width - c.x) / c.width, (o.y + fy * o.height - c.y) / c.height];
      return cx > 0.03 && cx < 0.97 && cy > 0.03 && cy < 0.97;
    });
    expect(onPhoto.length).toBeGreaterThan(20);
    await expect.poll(async () => {
      const shown = await captureComposed(app, window);
      const offColour = margins.filter(([fx, fy]) => shown(fx, fy).some((v) => v < 255 - 8))
        .map(([fx, fy]) => `the margin at ${fx.toFixed(2)},${fy.toFixed(2)}: ${shown(fx, fy)}`);
      return [...offColour, ...wrongAt(onPhoto, (fx, fy) => shown(fx, fy)[0] < 128)];
    }, { timeout: 15_000 }).toEqual([]);
    await window.getByText(/Show depth map/i).click();
    await expect(window.locator("[data-depth-map]")).toHaveCount(0);
  });

  // Needs no model: what is on screen is found to be another file first.
  test("a photo replaced on disk while it is open gets no depth, and the panel says to open it again", async () => {
    await fresh({ depth: null });
    await toDepth();
    await expect(generate()).toBeEnabled();
    // The same grey, another file.
    await sharp({ create: { width: W, height: H, channels: 3, background: "#808080" } }).jpeg({ quality: 60 }).toFile(FIX);
    await generate().click();
    const changed = window.getByText(/The photo changed on disk/);
    await expect(changed).toBeVisible();
    await expect(inferring()).toHaveCount(0);
    await expect(ready()).toHaveCount(0);
    expect(await layerMask()).toBe(null);

    // Opened again it is a picture like any other.
    await fresh({ depth: null });
    await toDepth();
    await expect(generate()).toBeEnabled();
    await expect(changed).toHaveCount(0);
  });

  // The main process's answers, as the spec has them: `answers` is
  // { [sourcePath]: { url, hold, cached } }. `hold` keeps the inference going
  // until __depthGate.open(); `cached` answers the lookup too.
  async function answerDepth(answers) {
    for (const [sourcePath, answer] of Object.entries(answers)) {
      const info = await window.evaluate((p) => window.mediaWorkspace.renditionInfo({ path: p }), sourcePath);
      Object.assign(answer, { renditionKey: info.renditionKey });
    }
    await app.evaluate(({ ipcMain }, table) => {
      const gate = { inferring: 0, table };
      globalThis.__depthGate = gate;
      const opened = new Promise((resolve) => { gate.open = resolve; });
      ipcMain.removeHandler("workspace:compute-depth");
      ipcMain.handle("workspace:compute-depth", async (_event, { sourcePath, checkOnly }) => {
        const answer = gate.table[sourcePath];
        const reply = (outputPath, cached) => ({
          outputPath, cached, width: 64, height: 64, space: "S1", srcW: 1600, srcH: 1000,
          renditionKey: answer.renditionKey, modelKey: "spec", depthKey: `${answer.renditionKey}-spec`,
        });
        if (checkOnly) return reply(answer.cached ? answer.url : null, true);
        gate.inferring += 1;
        if (answer.hold) await opened;
        answer.cached = true;
        return reply(answer.url, false);
      });
    }, answers);
  }

  test("an inference still running when the next photo opens is the first photo's", async () => {
    await answerDepth({ [FIX]: { url: field, hold: true }, [FIX_B]: { url: ramp } });
    await fresh({ depth: null });
    await toDepth();
    await generate().click();
    await expect(inferring()).toBeVisible();
    await expect.poll(() => app.evaluate(() => globalThis.__depthGate.inferring)).toBe(1);

    await closeEditor(window);
    await openEditorOn(window, FIX_B, "none");
    await show(sticker());
    await toDepth();
    await expect(generate()).toBeVisible();
    await expect(inferring()).toHaveCount(0);
    await app.evaluate(() => globalThis.__depthGate.open());
    await drawn();
    await window.waitForTimeout(500); // for what must not come
    await expect(generate()).toBeVisible();
    await expect(ready()).toHaveCount(0);
    expect(await layerMask()).toBe(null);

    // It is there on the photo it was for.
    await closeEditor(window);
    await openEditorOn(window, FIX, "none");
    await show(sticker());
    await toDepth();
    await expect(ready()).toBeVisible();
    // Nothing selected over the photo on screen.
    await hook("selectLayers", []);
    await check("the first photo again");
  });

  test("a cached field still being decoded when the next photo opens is the first photo's", async () => {
    await answerDepth({ [FIX]: { url: field, cached: true }, [FIX_B]: { url: ramp } });
    // The field's picture waits to be decoded until the spec lets it.
    await window.evaluate((url) => {
      const Native = window.Image;
      const held = [];
      const { set } = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
      window.Image = class extends Native {
        set src(value) {
          if (value === url && window.__heldFields) held.push(() => set.call(this, value));
          else set.call(this, value);
        }
      };
      window.__heldFields = held;
      window.__releaseFields = () => {
        window.__heldFields = null;
        held.forEach((go) => go());
        window.Image = Native;
      };
    }, field);
    try {
      await fresh({ depth: null });
      await expect.poll(() => window.evaluate(() => window.__heldFields.length)).toBeGreaterThan(0);
      await closeEditor(window);
      await openEditorOn(window, FIX_B, "none");
      await show(sticker());
      await toDepth();
      await expect(generate()).toBeVisible();
    } finally {
      await window.evaluate(() => window.__releaseFields());
    }
    await drawn();
    await window.waitForTimeout(500); // for what must not come
    await expect(ready()).toHaveCount(0);
    expect(await layerMask()).toBe(null);
  });
});
