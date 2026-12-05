// Saves as they come out today, for the save that will go by the document's render
// plan to keep: a see-through photo stays see-through where no margin is; a white text
// on a template's scrim is white; the camera of a mockup is under everything; a text on
// the photo half off the camera's display is drawn over the camera; a HEIC, which the
// main process cannot read, is saved by the page, whole. Each holds the file to what it
// must be from first principles, or to another save on the same machine, so it holds on
// any machine and in any window. Exact edits are laid out with loadDocument.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument } = require("./helpers/app");
const { readRaw, crop, meanOf } = require("./helpers/pixels");

const HEIC_FIXTURE = path.resolve(__dirname, "fixtures", "heic", "iphone-style.heic");
const HEIC_SIZE = { width: 800, height: 533 }; // as 108-mcp-crop-heic has it

const BLUE = [40, 90, 200];
const GREY = [90, 90, 90];
const MAGENTA = [255, 0, 255];
const GREEN = [0, 255, 0];
const near = (pixel, colour, tolerance = 40) => colour.every((v, c) => Math.abs(pixel[c] - v) <= tolerance);

let ctx;
let tmp;
let mainLog = "";
const fallbacks = [];
const photos = {};

// A photo of one colour, as a JPEG.
async function writeFlat(file, width, height, colour) {
  await sharp({ create: { width, height, channels: 3, background: { r: colour[0], g: colour[1], b: colour[2] } } }).jpeg({ quality: 95 }).toFile(file);
}

// A blue PNG with a see-through hole in its top left: x 60 to 360, y 60 to 300.
const HOLE = { x: 60, y: 60, w: 300, h: 240 };
async function writeSeeThrough(file) {
  const width = 900;
  const height = 600;
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inHole = x >= HOLE.x && x < HOLE.x + HOLE.w && y >= HOLE.y && y < HOLE.y + HOLE.h;
      [data[i], data[i + 1], data[i + 2], data[i + 3]] = [...BLUE, inHole ? 0 : 255];
    }
  }
  await sharp(data, { raw: { width, height, channels: 4 } }).png().toFile(file);
}

async function register(file) {
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), file),
    { timeout: 15_000 },
  ).toBeTruthy();
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-save-document-"));
  photos.seeThrough = path.join(tmp, "see-through.png");
  photos.grey = path.join(tmp, "grey.jpg");
  photos.blue = path.join(tmp, "blue.jpg");
  photos.heic = path.join(tmp, "iphone-style.heic");
  await writeSeeThrough(photos.seeThrough);
  await writeFlat(photos.grey, 1600, 1000, GREY);
  await writeFlat(photos.blue, 1600, 1000, BLUE);
  fs.copyFileSync(HEIC_FIXTURE, photos.heic);
  ctx = await launchApp({ testName: "save-document" });
  // Which way each save went: the main process logs every save it makes ("→ <path>"),
  // the page one that it could not make and made itself.
  ctx.app.process().stdout.on("data", (chunk) => { mainLog += chunk.toString(); });
  ctx.window.on("console", (message) => { if (/Native sharp save failed/.test(message.text())) fallbacks.push(message.text()); });
  for (const file of Object.values(photos)) await register(file);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => backdoor("getState");

async function open(file, tool) {
  await openEditorOn(ctx.window, file, tool);
}

async function close() {
  await expectSoundDocument(ctx.window);
  await closeEditor(ctx.window);
}

async function saveTo(name) {
  const file = path.join(tmp, name);
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  return file;
}

const savedByTheMainProcess = (file) => mainLog.includes(`→ ${file}`);

// These layers, and those there are (a template's elements).
async function addLayers(...layers) {
  const { layers: there } = await state();
  await backdoor("setTestLayers", [...there, ...layers]);
  await expect.poll(async () => (await state()).layers.length).toBe(there.length + layers.length);
}

// The template's instance is on the artboard (the templates load with the frame tool).
async function applyTemplate(id) {
  await expect.poll(async () => {
    await backdoor("applyFramePreset", id);
    return (await backdoor("getDocument")).artboards[0].children.some((node) => node.id === "frame");
  }, { timeout: 30_000 }).toBe(true);
  await backdoor("waitForRender");
}

const plain = { opacity: 100, rotation: 0, zPosition: 1, glow: false, shadow: false };
const text = (id, rest) => ({
  ...plain, id, type: "text", text: "HHHHHH", fontFamily: "Inter", fontSize: 160, fontWeight: 800, bold: true, align: "center",
  fillMode: "solid", fillOpacity: 100, bgMode: "none", strokeEnabled: false, strokeWidth: 0, ...rest,
});
const solidSticker = async (colour) => `data:image/png;base64,${(await sharp({
  create: { width: 64, height: 64, channels: 4, background: { r: colour[0], g: colour[1], b: colour[2], alpha: 1 } },
}).png().toBuffer()).toString("base64")}`;

// The pixels of one file with those of another of the same size: `check(a, b)` on each
// pair, [r, g, b, a] each; how many it was true for.
function countPairs(a, b, check) {
  expect([b.width, b.height]).toEqual([a.width, a.height]);
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (check([...a.data.subarray(i, i + 4)], [...b.data.subarray(i, i + 4)])) n += 1;
  }
  return n;
}

// A pixel of a mockup's save that is the camera: neither the photo nor the ground
// around the camera (the template's, as the save's corner has it).
const cameraOf = (raw) => {
  const ground = [...raw.data.subarray(16, 19)];
  return (pixel) => !near(pixel, BLUE) && !near(pixel, ground, 12);
};

test("a see-through photo with a ground and no margin keeps its see-through pixels", async () => {
  await open(photos.seeThrough);
  // A small text far from the hole sends the save to the canvas.
  await addLayers(text("far", { text: "x", fontSize: 60, fillColor: "#ffffff", x: 0.85, y: 0.85 }));
  const doc = await backdoor("getDocument");
  doc.artboards[0].fill = { kind: "solid", color: "#ff0000" };
  await backdoor("loadDocument", doc);
  expect((await backdoor("getDocument")).artboards[0].fill).toEqual({ kind: "solid", color: "#ff0000" });

  const file = await saveTo("see-through.png");
  expect(savedByTheMainProcess(file)).toBe(false);
  const raw = await readRaw(file);
  expect([raw.width, raw.height]).toEqual([900, 600]);
  // The hole, but for a pixel at its edges: no ground drawn in it.
  const hole = crop(raw, { x: HOLE.x + 2, y: HOLE.y + 2, w: HOLE.w - 4, h: HOLE.h - 4 });
  expect(meanOf(hole)[3]).toBe(0);
  // And the photo round it as it is.
  const photo = meanOf(raw, { x: 500, y: 60, w: 100, h: 100 });
  expect(near(photo, BLUE, 2) && photo[3] === 255, `the photo: ${photo}`).toBe(true);
  await close();
});

test("a white text on overlay-exif's scrim is white", async () => {
  await open(photos.grey, "frame");
  await applyTemplate("overlay-exif");
  const without = await readRaw(await saveTo("overlay.png"));
  // Low on the left, in the scrim (its lowest 32 %) and clear of the template's own text.
  await addLayers(text("white", { fillColor: "#ffffff", x: 0.2, y: 0.95, fontSize: 120 }));
  const withText = await readRaw(await saveTo("overlay-text.png"));
  // Where the text is (what changed), it is white: not darkened by the scrim over it.
  const drawn = countPairs(without, withText, (a, b) => Math.max(...[0, 1, 2].map((c) => Math.abs(a[c] - b[c]))) > 60);
  const white = countPairs(without, withText, (a, b) => Math.abs(a[0] - b[0]) > 60 && Math.min(b[0], b[1], b[2]) >= 245);
  expect(drawn).toBeGreaterThan(500);
  expect(white / drawn).toBeGreaterThan(0.5);
  await close();
});

test("a sticker on camera-screen's artboard is drawn over the camera", async () => {
  await open(photos.blue, "frame");
  await applyTemplate("camera-screen");
  const bare = await readRaw(await saveTo("camera.png"));
  const isCamera = cameraOf(bare);
  expect(countPairs(bare, bare, isCamera)).toBeGreaterThan(5000);
  // Square, as wide as the photo, in the middle of it: over the display and past it,
  // onto the camera above and below.
  await addLayers({
    ...plain, id: "over", type: "sticker", fromPreset: true, stickerPath: await solidSticker(MAGENTA),
    naturalWidth: 64, naturalHeight: 64, scale: 1, outlineWidth: 0, x: 0.5, y: 0.5,
  });
  const doc = await backdoor("getDocument");
  expect(doc.artboards[0].children.map(({ id }) => id)).toContain("over");
  const stickered = await readRaw(await saveTo("camera-sticker.png"));
  // The camera's pixels the sticker is over are the sticker's.
  const covered = countPairs(bare, stickered, (a, b) => isCamera(a) && near(b, MAGENTA, 8));
  expect(covered).toBeGreaterThan(2000);
  await close();
});

test("a text on the photo half off camera-screen's display is drawn over the camera", async () => {
  await open(photos.blue, "frame");
  await applyTemplate("camera-screen");
  const bare = await readRaw(await saveTo("camera-again.png"));
  const isCamera = cameraOf(bare);
  // Long and centred on the photo's right edge: half on the display, half past it.
  await addLayers(text("half-off", { fillColor: "#00ff00", x: 1, y: 0.5, text: "HHHHHHHH" }));
  const doc = await backdoor("getDocument");
  const [board] = doc.artboards;
  expect(board.children.find(({ id }) => id === "photo").children.map(({ id }) => id)).toContain("half-off");
  const withText = await readRaw(await saveTo("camera-text.png"));
  const onDisplay = countPairs(bare, withText, (a, b) => near(a, BLUE) && near(b, GREEN, 30));
  const onCamera = countPairs(bare, withText, (a, b) => isCamera(a) && near(b, GREEN, 30));
  expect(onDisplay).toBeGreaterThan(500);
  expect(onCamera).toBeGreaterThan(500);
  await close();
});

// Which the editor shows, as 108-mcp-crop-heic reads it: the media:// render, at `size`.
async function editorView(file, size) {
  return ctx.window.evaluate(async ({ url, size }) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, size.width, size.height);
    return { width: image.naturalWidth, height: image.naturalHeight, rgba: Array.from(context.getImageData(0, 0, size.width, size.height).data) };
  }, { url: `media://${file.split("/").map((segment) => encodeURIComponent(segment)).join("/")}`, size });
}

test("a HEIC mirrored by its geometry alone is saved by the page, whole, as the editor shows it", async () => {
  await open(photos.heic);
  const doc = await backdoor("getDocument");
  const photo = doc.artboards[0].children.find(({ id }) => id === "photo");
  photo.geometry.orient = { q: 0, flop: true };
  await backdoor("loadDocument", doc);
  const before = fallbacks.length;
  const file = await saveTo("heic-mirrored.jpg");
  // The main process tried and could not read it; the page saved it.
  await expect.poll(() => fallbacks.length, { timeout: 5_000 }).toBe(before + 1);
  expect(savedByTheMainProcess(file)).toBe(false);
  const saved = await readRaw(file);
  expect({ width: saved.width, height: saved.height }).toEqual(HEIC_SIZE);
  const view = await editorView(photos.heic, HEIC_SIZE);
  expect({ width: view.width, height: view.height }).toEqual(HEIC_SIZE);
  const mirrored = await sharp(Buffer.from(view.rgba), { raw: { ...HEIC_SIZE, channels: 4 } }).flop().raw().toBuffer();
  let sum = 0;
  let n = 0;
  for (let i = 0; i < mirrored.length; i += 4) {
    for (let c = 0; c < 3; c++) sum += Math.abs(mirrored[i + c] - saved.data[i + c]);
    n += 3;
  }
  expect(sum / n).toBeLessThan(8);
  await close();
});
