// Saves as they come out today, for the save that will go by the document's render
// plan to keep: a see-through photo stays see-through where no margin is; a white text
// on a template's scrim is white; the camera of a mockup is under everything; a text on
// the photo half off the camera's display is drawn over the camera; a HEIC, which the
// main process cannot read, is saved by the page, whole. And the whole pixels the plan
// cuts and places the photo on (render/renderPlan.js, latticeOf): the artboard's row says
// the size of the file; the photo's outermost rows and columns are the photo, not a strip
// of the ground or a blend with it, straightened, cropped with fractions, an odd width
// halved, in a margin, at a ratio. Each holds the file to what it must be from first
// principles, or to another save on the same machine, so it holds on any machine and in
// any window. Exact edits are laid out with loadDocument.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument } = require("./helpers/app");
const { readRaw, pixelAt, crop, meanOf } = require("./helpers/pixels");

const HEIC_FIXTURE = path.resolve(__dirname, "fixtures", "heic", "iphone-style.heic");
const HEIC_SIZE = { width: 800, height: 533 }; // as 108-mcp-crop-heic has it

const BLUE = [40, 90, 200];
const GREY = [90, 90, 90];
const MAGENTA = [255, 0, 255];
const GREEN = [0, 255, 0];
const WHITE = [255, 255, 255];
const near = (pixel, colour, tolerance = 40) => colour.every((v, c) => Math.abs(pixel[c] - v) <= tolerance);
// A pixel of a flat photo: its colour, as a JPEG keeps it, and opaque.
const isBlue = (pixel) => near(pixel, BLUE, 6) && pixel[3] === 255;
// R2's plan, section 8: a crop with fractions of a 4032 × 3024 photo (x, y, width, height),
// 3135.69 × 2456.4 of its pixels.
const FRACTIONS = { cx: 0.1013 + 0.7777 / 2, cy: 0.0721 + 0.8123 / 2, w: 0.7777, h: 0.8123 };

let ctx;
let tmp;
let mainLog = "";
const fallbacks = [];
const photos = {};

// A photo of one colour, as a JPEG.
async function writeFlat(file, width, height, colour) {
  await sharp({ create: { width, height, channels: 3, background: { r: colour[0], g: colour[1], b: colour[2] } } }).jpeg({ quality: 95 }).toFile(file);
}

// 1001 × 667, blue but for a grey band on the left (x below 400), opaque, with an alpha
// channel: a column the save leaves empty is see-through in the file.
async function writeOdd(file) {
  const [width, height] = [1001, 667];
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([...(x < 400 ? GREY : BLUE), 255], (y * width + x) * 4);
  }
  await sharp(data, { raw: { width, height, channels: 4 } }).png().toFile(file);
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
  photos.tall = path.join(tmp, "tall.jpg");
  photos.odd = path.join(tmp, "odd.png");
  photos.large = path.join(tmp, "large.jpg");
  photos.wide = path.join(tmp, "wide.jpg");
  await writeSeeThrough(photos.seeThrough);
  await writeFlat(photos.grey, 1600, 1000, GREY);
  await writeFlat(photos.blue, 1600, 1000, BLUE);
  fs.copyFileSync(HEIC_FIXTURE, photos.heic);
  await writeFlat(photos.tall, 3000, 4500, BLUE);
  await writeOdd(photos.odd);
  await writeFlat(photos.large, 4032, 3024, BLUE);
  await writeFlat(photos.wide, 3000, 2000, BLUE);
  // The layers panel open, for the size on the artboard's row.
  ctx = await launchApp({ testName: "save-document", layersPanel: "open" });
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

// The size on the artboard's row of the layers panel is the file's. A window too narrow
// for the panel shows it collapsed; its button opens it for the photo.
async function expectLabelOf(raw) {
  if (!(await state()).layersPanel.shown) await ctx.window.getByTestId("layers-panel-open").click();
  await expect.poll(async () => (await state()).layersPanel.shown).toBe(true);
  await expect(ctx.window.getByTestId("artboard-row")).toContainText(`${raw.width} × ${raw.height}`);
}

// The document's photo and artboard as `change` leaves them, as one step.
async function layOut(change) {
  const doc = await backdoor("getDocument");
  const [board] = doc.artboards;
  change(board, board.children.find(({ id }) => id === "photo"));
  await backdoor("loadDocument", doc);
}

// The rows (or columns) of a file a test holds true of: how many, of `y` from 0.
const rowsWhere = (raw, check) => Array.from({ length: raw.height }, (_, y) => y).filter((y) => check(y));
const columnsWhere = (raw, check) => Array.from({ length: raw.width }, (_, x) => x).filter((x) => check(x));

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

// Whether a box (fractions of a photo w × h, its centre and size) turned by `angle` is
// inside the photo: its corners, turned back, within the photo's rect.
function insideTurned({ cx, cy, w, h }, angle, size) {
  const rad = (angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  const [dx, dy] = [(cx - 0.5) * size.w, (cy - 0.5) * size.h];
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([sx, sy]) => {
    const [x, y] = [dx + (sx * w * size.w) / 2, dy + (sy * h * size.h) / 2];
    return Math.abs(x * cos + y * sin) <= size.w / 2 && Math.abs(-x * sin + y * cos) <= size.h / 2;
  });
}

test("a stacked mockup's artboard row says the file's size; straightened under camera-screen-stack-plain, the photo is the file's last row and column", async () => {
  test.setTimeout(120_000);
  await open(photos.tall, "frame");
  await applyTemplate("camera-screen-stack");
  const stacked = await readRaw(await saveTo("stack.png"));
  await expectLabelOf(stacked);

  // No border: the photo runs to the canvas's right and bottom edges. Straightened 7°, a
  // box inside the turned photo: every pixel of the photo's is the photo's colour.
  await applyTemplate("camera-screen-stack-plain");
  const box = { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 };
  expect(insideTurned(box, 7, { w: 3000, h: 4500 })).toBe(true);
  await layOut((board, photo) => { photo.geometry = { ...photo.geometry, angle: 7, crop: box }; });
  expect((await state()).freeAngle).toBe(7);
  const raw = await readRaw(await saveTo("stack-plain-straight.png"));
  await expectLabelOf(raw);
  const { width, height } = raw;
  // The last row is the photo's, all of it; the last column is as much the photo as the
  // one before it, from the bottom up: no strip of the ground beside it.
  expect(columnsWhere(raw, (x) => !isBlue(pixelAt(raw, x, height - 1)))).toEqual([]);
  const photoRows = (x) => rowsWhere(raw, (y) => isBlue(pixelAt(raw, x, y)));
  const [last, before] = [photoRows(width - 1), photoRows(width - 2)];
  expect(last.length).toBeGreaterThan(height / 4);
  expect(last).toEqual(before);
  expect(last.at(-1)).toBe(height - 1);
  await close();
});

test("the right half of an odd width is saved whole, on the native path and the canvas's: its last column opaque", async () => {
  await open(photos.odd);
  const before = fallbacks.length;
  // 500.5 px in from the left: the half's 500.5 px are 501 of the photo's columns.
  await layOut((board, photo) => { photo.geometry = { ...photo.geometry, crop: { cx: 0.75, cy: 0.5, w: 0.5, h: 1 } }; });
  const native = await saveTo("odd-native.png");
  expect(savedByTheMainProcess(native)).toBe(true);
  // A small text far from the right edge sends the next save to the canvas.
  await addLayers(text("far", { text: "x", fontSize: 40, fillColor: "#ffffff", x: 0.15, y: 0.15 }));
  const canvas = await saveTo("odd-canvas.png");
  expect(savedByTheMainProcess(canvas)).toBe(false);
  for (const file of [native, canvas]) {
    const raw = await readRaw(file);
    expect([raw.width, raw.height], file).toEqual([501, 667]);
    await expectLabelOf(raw);
    // The right half is blue to its last column, every pixel of it opaque.
    expect(rowsWhere(raw, (y) => !isBlue(pixelAt(raw, raw.width - 1, y))), file).toEqual([]);
    expect(rowsWhere(raw, (y) => !isBlue(pixelAt(raw, raw.width - 2, y))), file).toEqual([]);
  }
  expect(fallbacks.length).toBe(before);
  await close();
});

test("a crop with fractions under 4:5, under bar-id, alone, and 2001 × 2000 at 1:1: the file is the label, the photo to its first and last columns", async () => {
  test.setTimeout(120_000);
  // The columns the photo is in, down the middle of the file, are its columns at the
  // left and the right edges too: no strip of the ground beside it.
  const photoRows = (raw, x) => rowsWhere(raw, (y) => isBlue(pixelAt(raw, x, y)));
  const expectPhotoToTheSides = (raw, name) => {
    const middle = photoRows(raw, Math.floor(raw.width / 2));
    expect(middle.length, name).toBeGreaterThan(raw.height / 3);
    expect(photoRows(raw, 0), `${name}: the first column`).toEqual(middle);
    expect(photoRows(raw, raw.width - 1), `${name}: the last column`).toEqual(middle);
  };

  // At 4:5 on white: the photo across the file, white above and below it, no row a blend
  // of the two.
  await open(photos.large);
  await layOut((board, photo) => {
    photo.geometry = { ...photo.geometry, crop: FRACTIONS };
    board.size = { ...board.size, aspect: "4:5" };
    board.fill = { kind: "solid", color: "#ffffff" };
  });
  const tall = await readRaw(await saveTo("fractions-4x5.png"));
  await expectLabelOf(tall);
  expect(tall.width * 5).toBe(tall.height * 4);
  expectPhotoToTheSides(tall, "4:5");
  const middle = Math.floor(tall.width / 2);
  expect(rowsWhere(tall, (y) => { const pixel = pixelAt(tall, middle, y); return !isBlue(pixel) && !near(pixel, WHITE, 6); })).toEqual([]);
  await close();

  await open(photos.large, "frame");
  await applyTemplate("bar-id");
  await layOut((board, photo) => { photo.geometry = { ...photo.geometry, crop: FRACTIONS }; });
  const barred = await readRaw(await saveTo("fractions-bar-id.png"));
  await expectLabelOf(barred);
  expectPhotoToTheSides(barred, "bar-id");
  await close();

  // The crop alone, by the main process: the whole file the photo.
  await open(photos.large);
  await layOut((board, photo) => { photo.geometry = { ...photo.geometry, crop: FRACTIONS }; });
  const alone = await saveTo("fractions.png");
  expect(savedByTheMainProcess(alone)).toBe(true);
  const cropped = await readRaw(alone);
  await expectLabelOf(cropped);
  expectPhotoToTheSides(cropped, "the crop alone");
  expect(photoRows(cropped, 0).length).toBe(cropped.height);
  await close();

  // R2's question 3 (a): a crop a pixel off 1:1, with no margin, is not padded to it.
  await open(photos.wide);
  await layOut((board, photo) => {
    photo.geometry = { ...photo.geometry, crop: { cx: 0.05 + 2001 / 6000, cy: 0.5, w: 2001 / 3000, h: 1 } };
    board.size = { ...board.size, aspect: "1:1" };
    board.fill = { kind: "solid", color: "#ffffff" };
  });
  const square = await readRaw(await saveTo("nearly-square.png"));
  expect([square.width, square.height]).toEqual([2001, 2000]);
  await expectLabelOf(square);
  expectPhotoToTheSides(square, "1:1");
  expect(photoRows(square, 0).length).toBe(2000);
  await close();
});

test("a flat photo on white with a margin of 0.0333: the photo's outermost rows and columns are its own colour", async () => {
  await open(photos.blue);
  await layOut((board) => {
    board.size = { ...board.size, pad: { top: 0.0333, right: 0.0333, bottom: 0.0333, left: 0.0333 } };
    board.fill = { kind: "solid", color: "#ffffff" };
  });
  const raw = await readRaw(await saveTo("margin.png"));
  await expectLabelOf(raw);
  // What is not the white ground is the photo: its 1600 × 1000 pixels, whole, each the
  // photo's colour to the edges (33.3 px in, a blend of the two at its edges before).
  const notWhite = (x, y) => !near(pixelAt(raw, x, y), WHITE, 6);
  const columns = columnsWhere(raw, (x) => notWhite(x, Math.floor(raw.height / 2)));
  const rows = rowsWhere(raw, (y) => notWhite(Math.floor(raw.width / 2), y));
  expect([columns.length, rows.length]).toEqual([1600, 1000]);
  const [left, right, top, bottom] = [columns[0], columns.at(-1), rows[0], rows.at(-1)];
  expect([right - left + 1, bottom - top + 1]).toEqual([1600, 1000]);
  for (const x of [left, right]) expect(rows.filter((y) => !isBlue(pixelAt(raw, x, y))), `column ${x}`).toEqual([]);
  for (const y of [top, bottom]) expect(columns.filter((x) => !isBlue(pixelAt(raw, x, y))), `row ${y}`).toEqual([]);
  await close();
});
