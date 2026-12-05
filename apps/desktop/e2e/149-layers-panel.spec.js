// The editor's layers panel (docs/edit-document.md 8.1, 8.2 and section 11's U1): every
// layer of the edit in one tree on the left, in the order they are drawn, the last on top.
//
// It starts with what the panel has to keep as it is, checked on the saved file: what is
// later among the photo's layers is drawn over what is earlier, and on the artboard what
// the user put there is drawn over the template's lines.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument } = require("./helpers/app");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [1800, 1200];
const GREY = [90, 96, 104];
const RED = [255, 0, 0];
const BLUE = [0, 0, 255];
// A camera, for the template's lines.
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };

let ctx;
let tmp;
let photo;
let saves = 0;
const squares = {}; // a picture of one colour, as a data URL, by its name

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");

async function rendered() {
  await call("waitForRender");
  return state();
}

// `count` steps further than before `edit`.
async function step(edit, count = 1) {
  const before = await rendered();
  await edit();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + count);
  return rendered();
}

// The editor on the photo, in a tool.
async function open(tool = "text") {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const item = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
  await openEditorOn(window(), item, tool);
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

async function dismissToasts() {
  const toasts = window().getByTestId("toast-card");
  await expect.poll(async () => {
    if (await toasts.count()) await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 1000 }).catch(() => {});
    return toasts.count();
  }, { timeout: 15_000 }).toBe(0);
}

// The edit saved: its pixels, [r, g, b] at fractions of it (`at`) and in a box of
// fractions of it (`inBox`).
async function save() {
  const file = path.join(tmp, `${saves += 1}.png`);
  await call("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  await dismissToasts();
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixel = (x, y) => {
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const at = (fx, fy) => pixel(Math.floor(fx * info.width), Math.floor(fy * info.height));
  // A px in from the box's edges.
  const inBox = ({ x, y, w, h }) => {
    const out = [];
    for (let py = Math.ceil(y * info.height) + 1; py < Math.floor((y + h) * info.height) - 1; py++) {
      for (let px = Math.ceil(x * info.width) + 1; px < Math.floor((x + w) * info.width) - 1; px++) out.push(pixel(px, py));
    }
    return out;
  };
  return { at, inBox, width: info.width, height: info.height };
}

// Which of the colours a pixel is, or what it is.
function colourOf(pixel) {
  const named = Object.entries({ red: RED, blue: BLUE, grey: GREY }).find(([, c]) => c.every((v, i) => Math.abs(v - pixel[i]) <= 24));
  return named ? named[0] : `rgb(${pixel.join(", ")})`;
}

// How many of `pixels` are well off the colour most of them are: what is drawn on a ground
// of one colour.
function drawnOn(pixels) {
  const counts = new Map();
  for (const pixel of pixels) counts.set(pixel.join(), (counts.get(pixel.join()) ?? 0) + 1);
  const ground = [...counts].sort(([, a], [, b]) => b - a)[0][0].split(",").map(Number);
  return pixels.filter((pixel) => pixel.some((v, i) => Math.abs(v - ground[i]) > 64)).length;
}

// A square of one colour, on the photo unless it is the user's own on the artboard
// (`fromPreset`). `scale` is its width in the photo's.
const square = (id, colour, over = {}) => ({
  id, type: "sticker", stickerPath: squares[colour], naturalWidth: 64, naturalHeight: 64,
  scale: 0.2, x: 0.5, y: 0.5, rotation: 0, opacity: 100, zPosition: 1, outlineWidth: 0, shadow: false, glow: false, ...over,
});

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-layers-panel-")));
  ctx = await launchApp({ testName: "layers-panel", layersPanel: "open" });

  photo = path.join(tmp, "grey.jpg");
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: GREY[0], g: GREY[1], b: GREY[2] } } })
    .withExif(CANON).jpeg({ quality: 95 }).toFile(photo);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(async () => !!(await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo))?.image_metadata?.camera_model, { timeout: 20_000 }).toBe(true);

  for (const [name, [r, g, b]] of Object.entries({ red: RED, blue: BLUE })) {
    const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r, g, b, alpha: 1 } } }).png().toBuffer();
    squares[name] = `data:image/png;base64,${png.toString("base64")}`;
  }
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) await expectSoundDocument(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("reference: of two squares on the photo that lie over each other, the later one is drawn on top", async () => {
  await open();
  // Side by side, each over half of the other: the middle of the photo is under both.
  const red = square("red-square", "red", { x: 0.45 });
  const blue = square("blue-square", "blue", { x: 0.55 });
  let s = await step(() => call("setTestLayers", [red, blue]));
  expect(s.attachedLayers).toEqual(["red-square", "blue-square"]);
  let file = await save();
  expect([0.1, 0.4, 0.5, 0.6].map((fx) => colourOf(file.at(fx, 0.5))), "beside them, the red, both, the blue").toEqual(["grey", "red", "blue", "blue"]);

  s = await step(() => call("setTestLayers", [blue, red]));
  expect(s.attachedLayers).toEqual(["blue-square", "red-square"]);
  file = await save();
  expect([0.1, 0.4, 0.5, 0.6].map((fx) => colourOf(file.at(fx, 0.5))), "the other way round").toEqual(["grey", "red", "red", "blue"]);
});

test("reference: a square the user put on the artboard is drawn over the template's lines", async () => {
  await open();
  // The camera's name where the template puts it, its letters in its box.
  let s = await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  let model = (await rendered()).artboardLayers.find(({ element }) => element === "model").box;
  expect(drawnOn((await save()).inBox(model)), "the camera's name is drawn in its box").toBeGreaterThan(20);
  await call("undo");
  await expect.poll(async () => (await state()).historyIndex).toBe(s.historyIndex - 1);
  await expect.poll(async () => (await state()).artboardLayers).toEqual([]);

  // The user's own, larger than the artboard will be, and then the template: put on under
  // what the user has there.
  s = await step(() => call("setTestLayers", [square("mine", "blue", { fromPreset: true, scale: 1.6 })]));
  expect(s.attachedLayers).toEqual([]);
  expect(s.artboardLayers.map(({ id, kind }) => [id, kind])).toEqual([["mine", "own"]]);
  await step(() => call("applyFramePreset", "bar-id"));
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model")).toBe(true);
  s = await rendered();
  expect(s.artboardLayers.at(-1).id, "drawn last").toBe("mine");
  model = s.artboardLayers.find(({ element }) => element === "model").box;

  const file = await save();
  const shown = file.inBox(model).map(colourOf);
  expect(shown.length).toBeGreaterThan(100);
  expect(shown.filter((colour) => colour !== "blue"), "none of the camera's name over the square").toEqual([]);
});
