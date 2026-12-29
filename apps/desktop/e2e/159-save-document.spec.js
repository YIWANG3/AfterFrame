// Saves as they come out today, for the save that will go by the document's render
// plan to keep: a see-through photo stays see-through where no margin is; a white text
// on a template's scrim is white; the camera of a mockup is under everything; a text on
// the photo half off the camera's display is drawn over the camera; a HEIC, which the
// main process cannot read, is saved by the page, whole. And the whole pixels the plan
// cuts and places the photo on (render/renderPlan.js, latticeOf): the export's card says
// the size of the file; the photo's outermost rows and columns are the photo, not a strip
// of the ground or a blend with it, straightened, cropped with fractions, an odd width
// halved, in a margin, at a ratio. Each holds the file to what it must be from first
// principles, or to another save on the same machine, so it holds on any machine and in
// any window. Exact edits are laid out with loadDocument.
//
// And what a save leaves out, and what it cannot draw at full size (R2's C6): a text the
// user dragged wholly off the artboard is in no file, and the photo alone is the main
// process's to save; past the canvas's limit Save As is drawn as large as a canvas draws
// and says how large, and Overwrite is refused, as it is for a photo the editor could only
// decode smaller; a photo whose own pixels are past it is in the file all the same.
//
// And edit_asset (R2's C7): the agent's recipe is the editor's document, saved as the
// editor saves it, with what is in a margin over what is on the photo, and a crop out past
// the photo kept by an edit in the editor; past what a canvas draws it says so, at the size
// it saved, and of a HEIC that it drew its transcode.
//
// And apply_frame (R2's C8): a template and its options are put on as the frame's panel puts
// them on and saved as the editor saves them, so an agent's frame is the editor's file of
// the same frame, a background made from the photo bringing the panel's margin, corners
// and shadow. A template's logo on the photo has its soft shadow in the editor too.
//
// And the templates' thumbnails (R2's C9): each is what clicking it puts on, the text
// on the photo and the artboard's ratio with it; going back to the frame's panel does not
// make them again, another author does.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument, callToolOk, waitForMcp, openTool } = require("./helpers/app");
const { atPhoto, putLayers } = require("./helpers/document");
const { previewRaw } = require("./helpers/parity");
const { readRaw, pixelAt, crop, meanOf, difference } = require("./helpers/pixels");

const HEIC_FIXTURE = path.resolve(__dirname, "fixtures", "heic", "iphone-style.heic");
const HEIC_SIZE = { width: 800, height: 533 }; // as 108-mcp-crop-heic has it

const BLUE = [40, 90, 200];
const GREY = [90, 90, 90];
const MAGENTA = [255, 0, 255];
const GREEN = [0, 255, 0];
const WHITE = [255, 255, 255];
const LONG = { w: 66000, h: 600 };
// As long, and a sixth as tall: in a margin, a file of it is small.
const THIN = { w: 66000, h: 100 };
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

// Something at every pixel, so that a pixel moved shows: smooth ramps and a checker of
// 8 px, opaque.
async function writeRamp(file, width, height) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set([Math.round((x / width) * 255), Math.round((y / height) * 255), ((x >> 3) + (y >> 3)) & 1 ? 200 : 50], (y * width + x) * 3);
    }
  }
  await sharp(data, { raw: { width, height, channels: 3 } }).png().toFile(file);
}

// Longer than a canvas draws (65535 px along an edge), small as a file: red rises from 0
// at its left end to 255 at its right, green and blue as STRIP has them. Of the photo at `u`
// across it, from the left: stripAt.
const STRIP = [90, 200];
const stripAt = (u) => [255 * u, ...STRIP];
async function writeStrip(file, { w, h }) {
  const row = Buffer.alloc(w * 3);
  for (let x = 0; x < w; x++) row.set([Math.round((255 * x) / (w - 1)), ...STRIP], x * 3);
  await sharp(row, { raw: { width: w, height: 1, channels: 3 } }).resize(w, h, { kernel: "nearest", fit: "fill" }).png().toFile(file);
}
// A pixel of it, opaque.
const isStripAt = (pixel, u) => near(pixel, stripAt(u), 4) && pixel[3] === 255;

// A photo taken with a camera (e2e/139's make and model), for a frame's camera name and
// logo, with colours across it: a background made from it is not one flat colour.
async function writeCameraPhoto(file, width, height) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([Math.round(60 + (x / width) * 150), Math.round(90 + (y / height) * 110), 150], (y * width + x) * 3);
  }
  await sharp(data, { raw: { width, height, channels: 3 } })
    .withExif({ IFD0: { Make: "Canon", Model: "Canon EOS R6m2" } })
    .jpeg({ quality: 95 })
    .toFile(file);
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
  photos.away = path.join(tmp, "away.jpg");
  photos.limit = path.join(tmp, "limit.jpg");
  photos.long = path.join(tmp, "long.png");
  photos.thin = path.join(tmp, "thin.png");
  photos.ramp = path.join(tmp, "ramp.png");
  photos.recipe = path.join(tmp, "recipe.jpg");
  photos.camera = path.join(tmp, "camera.jpg");
  await writeSeeThrough(photos.seeThrough);
  await writeFlat(photos.grey, 1600, 1000, GREY);
  await writeFlat(photos.blue, 1600, 1000, BLUE);
  fs.copyFileSync(HEIC_FIXTURE, photos.heic);
  await writeFlat(photos.tall, 3000, 4500, BLUE);
  await writeOdd(photos.odd);
  await writeFlat(photos.large, 4032, 3024, BLUE);
  await writeFlat(photos.wide, 3000, 2000, BLUE);
  await writeFlat(photos.away, 2000, 3000, BLUE);
  await writeFlat(photos.limit, 3000, 2000, BLUE);
  await writeStrip(photos.long, LONG);
  await writeStrip(photos.thin, THIN);
  await writeRamp(photos.ramp, 1500, 1000);
  await writeFlat(photos.recipe, 1600, 1000, GREY);
  await writeCameraPhoto(photos.camera, 1600, 1000);
  ctx = await launchApp({ testName: "save-document" });
  // Which way each save went: the main process logs every save it makes ("→ <path>"),
  // the page one that it could not make and made itself.
  ctx.app.process().stdout.on("data", (chunk) => { mainLog += chunk.toString(); });
  ctx.window.on("console", (message) => { if (/Native sharp save failed/.test(message.text())) fallbacks.push(message.text()); });
  for (const file of Object.values(photos)) await register(file);
  // A frame's text and logo come of the camera the catalog has read.
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.image_metadata?.camera_model || null), photos.camera),
    { timeout: 20_000 },
  ).toBeTruthy();
  await waitForMcp(ctx.mcpPort);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => backdoor("getState");

async function open(file, key) {
  await openEditorOn(ctx.window, file, key);
}

// The camera photo as the catalog has it, with its EXIF (a path alone has none), and the
// frame's camera come: a logo, or a line naming it.
async function openCamera(key) {
  await openEditorOn(ctx.window, await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photos.camera), key);
}
const showsTheCamera = async () => (await state()).leaves.some((l) => l.element === "logo" || /Canon/.test(l.text ?? ""));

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

// The size the export's card says is the file's; so does the top bar by the photo's name, but in
// Crop, where it is the photo's own.
async function expectLabelOf(raw) {
  const size = `${raw.width} × ${raw.height}`;
  const card = ctx.window.locator("[data-header-popover='export-menu']");
  await ctx.window.getByTestId("export-menu").click();
  await expect(card.locator("[data-export-pixels]")).toHaveText(size);
  await ctx.window.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  if ((await state()).panel !== "crop") await expect(ctx.window.locator(".editor-header-title")).toContainText(`· ${size}`);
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

// These layers over those there are (a template's elements).
async function addLayers(...layers) {
  const { leaves: there } = await state();
  await putLayers(ctx.window, layers, { add: true });
  await expect.poll(async () => (await state()).leaves.length).toBe(there.length + layers.length);
}

// The template's instance is on the artboard (the user's templates load with the frame's panel).
async function applyTemplate(id) {
  await expect.poll(async () => {
    await backdoor("applyFramePreset", id);
    return (await backdoor("getDocument")).artboards[0].children.some((node) => node.id === "frame");
  }, { timeout: 30_000 }).toBe(true);
  await backdoor("waitForRender");
}

const plain = { opacity: 100, rotation: 0, glow: false, shadow: false };
// A text on the photo, its middle at x, y of it.
const text = (id, { x, y, ...rest }) => ({
  ...plain, id, type: "text", anchor: { u: x, v: y }, text: "HHHHHH", fontFamily: "Inter", fontSize: 160, fontWeight: 800, bold: true, align: "center",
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
  // The scrim is there: low on the left the photo's grey is darkened by it.
  const under = meanOf(without, { x: Math.round(without.width * 0.15), y: Math.round(without.height * 0.93), w: 40, h: 20 });
  expect(under[0], `the scrim: ${under}`).toBeLessThan(GREY[0] - 20);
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

// R2's question 1: a template's logo on the photo has the soft shadow apply_frame drew it
// with (black, 45 %, a blur of 10), in the editor too. The same save with the logo's shadow
// turned off: what differs is darker, and only darker.
test("overlay-exif's logo on the photo has its soft shadow in the file", async () => {
  await openCamera("frame");
  await applyTemplate("overlay-exif");
  const logoOf = async () => (await state()).leaves.find((l) => l.element === "logo") ?? null;
  await expect.poll(logoOf).not.toBeNull();
  expect(await logoOf()).toMatchObject({ shadow: true, shadowX: 0, shadowY: 0 });
  const shadowed = await readRaw(await saveTo("logo-shadow.png"));

  const doc = await backdoor("getDocument");
  const frame = doc.artboards[0].children.find(({ id }) => id === "frame");
  frame.overrides = { ...frame.overrides, logo: { ...frame.overrides?.logo, shadow: false } };
  await backdoor("loadDocument", doc);
  await expect.poll(async () => (await logoOf())?.shadow).toBe(false);
  const plain = await readRaw(await saveTo("logo-no-shadow.png"));

  const darker = countPairs(shadowed, plain, (a, b) => [0, 1, 2].every((c) => a[c] <= b[c] - 8));
  const lighter = countPairs(shadowed, plain, (a, b) => [0, 1, 2].some((c) => a[c] > b[c]));
  expect(darker, "pixels the shadow darkens").toBeGreaterThan(300);
  expect(lighter, "pixels lighter with the shadow").toBe(0);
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
    ...plain, id: "over", type: "image", src: await solidSticker(MAGENTA), natural: { w: 64, h: 64 },
    at: await atPhoto(ctx.window, 0.5, 0.5), height: 1600 / 1000, outlineWidth: 0,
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

test("a stacked mockup's export card says the file's size; straightened under camera-screen-stack-plain, the photo is the file's last row and column", async () => {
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
  expect((await state()).photo.geometry.angle).toBe(7);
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
  // A small text on the half that is kept, far from its right edge, sends the next save to
  // the canvas. (A layer's x is of the whole photo: 0.6 is a fifth of the way into the right
  // half. One at 0.15 is cropped away, wholly off the artboard, and in no file: R2's K8.)
  await addLayers(text("far", { text: "x", fontSize: 40, fillColor: "#ffffff", x: 0.6, y: 0.15 }));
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

// ── R2's C6: what a save leaves out, and what it cannot draw at full size ──────

const editorButton = (name) => ctx.window.locator("[data-layer='editor']").getByRole("button", { name, exact: true });
const confirmQuestion = () => ctx.window.locator("[data-layer='confirm']");
const toast = (text) => ctx.window.getByTestId("toast-card").filter({ hasText: text });

async function dismissToasts() {
  const toasts = ctx.window.getByTestId("toast-card");
  for (let tries = 0; tries < 10 && (await toasts.count()) > 0; tries += 1) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  }
  await expect(toasts).toHaveCount(0);
}

// The artboard and the photo on the screen, as they were drawn last.
async function onScreen() {
  await backdoor("waitForRender");
  const at = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
  const { outputRect: o, outputContentRect: c } = await state();
  return {
    board: { x: at.x + o.x, y: at.y + o.y, w: o.width, h: o.height },
    photo: { x: at.x + c.x, y: at.y + c.y, w: c.width, h: c.height },
  };
}
const drawnBox = (id) => ctx.window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().boundingBox();
const isOwnOnBoard = (s, id) => s.artboardLayers.some((layer) => layer.id === id && layer.kind === "own");

// A layer grabbed at its middle and put down with its middle at `to`.
async function dragTo(id, to) {
  const from = await drawnBox(id);
  await ctx.window.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps: 12 });
  await ctx.window.mouse.up();
  await backdoor("waitForRender");
}

// Overwrite pressed and agreed to: what it said.
async function overwriteRefused(text) {
  await expect(editorButton("Overwrite")).toBeEnabled();
  await editorButton("Overwrite").click();
  await confirmQuestion().getByRole("button", { name: "Overwrite" }).click();
  await expect(toast(text)).toBeVisible({ timeout: 15_000 });
}

const OVERWRITE_TOO_LARGE = "This photo is too large to edit at full size here, and overwriting it would make it smaller. Use Save As instead.";
const SAVED_SMALLER = "The photo is too large to draw at full size with these edits.";
// Clear of where the canvas snaps what is dragged (TextCanvas, within 6 px), as 141 has it.
const CLEAR_OF_SNAP_PX = 16;

// R2's question 8: what the user dragged wholly off the artboard is in no file. A text on
// the photo dragged past its edge where there is no margin is still the photo's (141), out
// of sight; it is all there is besides the photo: the save is the main process's, of the
// photo's own pixels, and Overwrite has nothing new to write. A portrait photo, for room
// beside it on the screen.
test("a text dragged wholly off the artboard is in no file: the photo alone, saved by the main process", async () => {
  await open(photos.away, "none");
  await addLayers(text("away", { text: "Away", fontSize: 80, x: 0.8, y: 0.5, fillColor: "#ff00ff" }));
  await backdoor("waitForRender");
  await expect(editorButton("Overwrite")).toBeEnabled();

  const screen = await onScreen();
  expect(Object.values((await state()).board.size.pad).every((side) => !side), "no margin").toBe(true);
  // Straight right, its left edge well past the artboard's right, clear of where the canvas
  // snaps.
  const { width } = await drawnBox("away");
  await dragTo("away", { x: screen.board.x + screen.board.w + CLEAR_OF_SNAP_PX + width / 2, y: screen.board.y + screen.board.h / 2 });
  const box = await drawnBox("away");
  expect(box.x, `${JSON.stringify(box)} right of the artboard's right at ${screen.board.x + screen.board.w}`).toBeGreaterThan(screen.board.x + screen.board.w);
  expect(isOwnOnBoard(await state(), "away"), "the photo's still").toBe(false);
  await expect(editorButton("Overwrite")).toBeDisabled();

  const file = await saveTo("off-board.png");
  expect(savedByTheMainProcess(file)).toBe(true);
  const raw = await readRaw(file);
  expect([raw.width, raw.height]).toEqual([2000, 3000]);
  let other = 0;
  for (let i = 0; i < raw.data.length; i += 4) if (!isBlue([...raw.data.subarray(i, i + 4)])) other += 1;
  expect(other, "pixels that are not the photo's").toBe(0);
  await dismissToasts();
  await close();
});

// R2's question 4: past Chromium's canvas limit (268 million pixels; lowered here with
// setCanvasAreaLimit, for one save) an edit drawn on a canvas is saved as large as a canvas
// draws, and says how large; Overwrite does not write the photo smaller. A photo the editor
// could not decode whole (failNextDecode) is saved at the picture it has, and says so too.
test("too large for a canvas: Save As is as large as one draws and says how large, and Overwrite is refused", async () => {
  test.setTimeout(120_000);
  const was = fs.readFileSync(photos.limit);
  await open(photos.limit, "none");
  await addLayers(text("words", { fontSize: 120, x: 0.5, y: 0.5, fillColor: "#ff00ff" }));
  await backdoor("waitForRender");
  await backdoor("setCanvasAreaLimit", 1_000_000);
  const file = await saveTo("limited.png");
  const raw = await readRaw(file);
  expect(raw.width * raw.height).toBeLessThanOrEqual(1_000_000);
  expect(raw.width * raw.height).toBeGreaterThan(990_000);
  expect(Math.abs(raw.width - raw.height * 1.5), `${raw.width} × ${raw.height} is 3:2`).toBeLessThanOrEqual(1);
  await expect(toast(`Saved at ${raw.width} × ${raw.height}`)).toContainText(SAVED_SMALLER);
  // The card says the photo's size: the file is smaller than it.
  await expectLabelOf({ width: 3000, height: 2000 });
  await dismissToasts();

  await backdoor("setCanvasAreaLimit", 1_000_000);
  await overwriteRefused(OVERWRITE_TOO_LARGE);
  expect(fs.readFileSync(photos.limit).equals(was), "the photo as it was").toBe(true);
  await dismissToasts();
  await close();

  await backdoor("failNextDecode");
  await open(photos.limit, "none");
  await expectLabelOf({ width: 2200, height: 1467 });
  await addLayers(text("words", { fontSize: 120, x: 0.5, y: 0.5, fillColor: "#ff00ff" }));
  await backdoor("waitForRender");
  const small = await readRaw(await saveTo("decoded-smaller.png"));
  expect([small.width, small.height]).toEqual([2200, 1467]);
  await expect(toast("Saved at 2200 × 1467")).toContainText(SAVED_SMALLER);
  await dismissToasts();
  await overwriteRefused(OVERWRITE_TOO_LARGE);
  expect(fs.readFileSync(photos.limit).equals(was), "the photo as it was").toBe(true);
  await dismissToasts();
  await close();
});

// A photo whose own pixels are past what a canvas draws (here 66000 px along its long edge,
// past the 65535 a canvas has): the photo cut at its own size first, or turned whole, would be
// a canvas that draws nothing, and the file the text alone. Drawn smaller, it is drawn from
// the picture in one go; turned a quarter and cut to what a canvas draws, whole, from it too.
// Its red, which rises along it, says that each part of it is where it belongs, the right way
// round; in a margin, the margin is as wide on either side, and the photo blurred behind it
// (a copy a blur's reach longer than the file) is there too.
test("a photo longer than a canvas draws: drawn smaller, and turned and cut to fit, the photo is in the file", async () => {
  test.setTimeout(240_000);
  await open(photos.long, "none");
  // Within the cut below, and clear of the file's middle.
  await addLayers(text("words", { text: "x", fontSize: 8, x: 0.54, y: 0.5, fillColor: "#ff00ff" }));
  await backdoor("waitForRender");
  const smaller = await readRaw(await saveTo("long.png"));
  expect(smaller.width).toBeLessThanOrEqual(65535);
  expect(smaller.width).toBeGreaterThan(65400);
  expect(Math.abs(smaller.height - (smaller.width * LONG.h) / LONG.w), `${smaller.width} × ${smaller.height}`).toBeLessThanOrEqual(1);
  // Its ends at the file's first and last columns, and what is between in between.
  for (const x of [0, 0.25, 0.5, 0.75, 1]) {
    const column = Math.min(smaller.width - 1, Math.round(smaller.width * x));
    const pixel = pixelAt(smaller, column, smaller.height >> 1);
    expect(isStripAt(pixel, (column + 0.5) / smaller.width), `the photo at ${x}: ${pixel}`).toBe(true);
  }
  await expect(toast(`Saved at ${smaller.width} × ${smaller.height}`)).toContainText(SAVED_SMALLER);
  await dismissToasts();

  // A quarter turn and a tenth of its length: 600 × 6600, which a canvas draws, of a photo
  // turned whole that it does not. Turned clockwise, its left end is at the top: the file is
  // the photo from 0.45 to 0.55 of its length, downwards.
  await layOut((board, photo) => { photo.geometry = { ...photo.geometry, orient: { q: 1, flop: false }, crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.1 } }; });
  expect((await state()).photo.geometry.orient.q).toBe(1);
  const turned = await saveTo("long-turned.png");
  expect(savedByTheMainProcess(turned)).toBe(false);
  const raw = await readRaw(turned);
  expect([raw.width, raw.height]).toEqual([LONG.h, LONG.w / 10]);
  // (The text is at 0.9 of it, the photo's 0.54 turned.)
  for (const y of [0, 0.1, 0.5, 0.7]) {
    const row = Math.round(raw.height * y);
    const pixel = pixelAt(raw, raw.width >> 1, row);
    expect(isStripAt(pixel, 0.45 + (0.1 * (row + 0.5)) / raw.height), `the photo at ${y}: ${pixel}`).toBe(true);
  }
  // The text, drawn on it.
  let magenta = 0;
  for (let i = 0; i < raw.data.length; i += 4) if (near([...raw.data.subarray(i, i + 3)], MAGENTA)) magenta += 1;
  expect(magenta).toBeGreaterThan(500);
  await expect(toast("Saved at")).toHaveCount(0);
  await dismissToasts();
  await close();

  // In a white margin of a tenth of its height each way: drawn smaller, the photo in one go
  // into its place. The margins as wide on the left as on the right, and above as below; the
  // photo's ends at its first and last columns, no white between them and the margins.
  await open(photos.thin);
  await layOut((board) => {
    board.size = { ...board.size, pad: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 } };
    board.fill = { kind: "solid", color: "#ffffff" };
  });
  const framed = await readRaw(await saveTo("thin-margin.png"));
  expect(framed.width).toBeLessThanOrEqual(65535);
  expect(framed.width).toBeGreaterThan(65400);
  const notWhite = (x, y) => !near(pixelAt(framed, x, y), WHITE, 6);
  const middleRow = framed.height >> 1;
  const columns = columnsWhere(framed, (x) => notWhite(x, middleRow));
  const rows = rowsWhere(framed, (y) => notWhite(columns[columns.length >> 1], y));
  const [left, right, top, bottom] = [columns[0], framed.width - 1 - columns.at(-1), rows[0], framed.height - 1 - rows.at(-1)];
  expect(columns.length, "the photo's columns, one run").toBe(columns.at(-1) - columns[0] + 1);
  expect(Math.abs(left - right), `margins ${left} and ${right} px`).toBeLessThanOrEqual(1);
  expect(Math.abs(top - bottom), `margins ${top} and ${bottom} px`).toBeLessThanOrEqual(1);
  expect(left, "a tenth of the photo's 100 px, drawn smaller").toBeGreaterThanOrEqual(9);
  expect(top).toBeGreaterThanOrEqual(9);
  const width = columns.length;
  for (const [column, u] of [[columns[0], 0.5 / width], [columns.at(-1), 1 - 0.5 / width]]) {
    const pixel = pixelAt(framed, column, middleRow);
    expect(isStripAt(pixel, u), `the photo's end at ${column}: ${pixel}`).toBe(true);
  }
  await expect(toast(`Saved at ${framed.width} × ${framed.height}`)).toContainText(SAVED_SMALLER);
  await dismissToasts();

  // On the photo blurred, not at all: the photo behind the margins, not black (a copy of the
  // file and a pixel each way is past what a canvas draws, and draws nothing).
  await layOut((board) => { board.fill = { kind: "derived", from: "photo", mode: "blur", blur: 0 }; });
  const blurred = await readRaw(await saveTo("thin-blurred.png"));
  expect([blurred.width, blurred.height]).toEqual([framed.width, framed.height]);
  // The background darkened a little (0.94).
  const behind = [0, 0.5, 1].map((x) => pixelAt(blurred, Math.min(blurred.width - 1, Math.round(blurred.width * x)), 2));
  for (const pixel of behind) expect(near(pixel.slice(1, 3), STRIP.map((v) => v * 0.94), 12), `the margin: ${pixel}`).toBe(true);
  await dismissToasts();
  await close();
});

// ── edit_asset (R2's C7) ─────────────────────────────────────────────────────

// e2e 28's recipe: a crop, margins of the crop's short edge, white, and a caption in the
// margin under the photo; as a PNG.
const RECIPE = {
  geometry: { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } },
  canvas: { pad: { top: 0.05, right: 0.05, bottom: 0.18, left: 0.05 }, bg: "#ffffff" },
};
const CAPTION = { type: "text", text: "AFTERFRAME", x: 0.35, y: 0.93, size: 0.05, color: "#222222" };
// On the photo, its lower half over the caption under it.
const UNDER = { type: "text", text: "UNDER", x: 0.35, y: 0.84, size: 0.15, color: "#d02020" };

const assetIdOf = async (file) => (await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file)).asset_id;
const editAsset = async (file, recipe) => {
  const out = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: await assetIdOf(file), ...recipe, format: "png" });
  expect(out.path, JSON.stringify(out)).toBeTruthy();
  return out.path;
};

test("edit_asset draws what the editor draws of its recipe", async () => {
  const recipe = { ...RECIPE, layers: [CAPTION] };
  const agent = await readRaw(await editAsset(photos.ramp, recipe));
  await open(photos.ramp);
  await backdoor("loadRecipe", recipe);
  const doc = await backdoor("getDocument");
  expect(doc.artboards[0].size.pad).toEqual(RECIPE.canvas.pad);
  const editor = await readRaw(await saveTo("recipe-in-the-editor.png"));
  // 1200 × 800 of the photo, and margins of 40 and 144 px (of its 800).
  expect([agent.width, agent.height]).toEqual([1280, 984]);
  expect([editor.width, editor.height]).toEqual([agent.width, agent.height]);
  const { mean } = difference(agent, editor);
  expect(mean, "the mean difference, in levels").toBeLessThan(1);
  await close();
});

// An agent's crop may reach past the photo, which ends inside it: what is beside it there
// is the ground. The editor shows the block edit_asset saves, keeps it through an edit of
// something else, and saves it.
test("a recipe cropped out past the photo is kept by an edit in the editor, shown and saved where edit_asset has it", async () => {
  // 1200 × 800 from (600, 100) of a photo 1500 wide: its right 300 px are no photo.
  const recipe = { ...RECIPE, geometry: { crop: { x: 0.4, y: 0.1, w: 0.8, h: 0.8 } } };
  const PHOTO_W = 900;
  const agent = await readRaw(await editAsset(photos.ramp, recipe));
  expect([agent.width, agent.height]).toEqual([1280, 984]);
  await open(photos.ramp, "frame");
  await backdoor("loadRecipe", recipe);
  const photoOf = async () => (await backdoor("getDocument")).artboards[0].children.find(({ id }) => id === "photo");
  const { geometry } = await photoOf();
  expect(geometry.overflow).toBe(true);
  const { mean } = difference(agent, await previewRaw(ctx.window, 1));
  expect(mean, "the stage against edit_asset's file, in levels").toBeLessThan(1);

  await ctx.window.locator("[data-frame-aspect]").getByRole("button", { name: "1:1", exact: true }).click();
  await expect.poll(async () => (await state()).board.size.aspect).toBe("1:1");
  await expectSoundDocument(ctx.window);
  expect((await photoOf()).geometry).toEqual(geometry);
  await backdoor("waitForRender");
  const saved = await readRaw(await saveTo("past-the-photo.png"));
  expect([saved.width, saved.height]).toEqual([1280, 1280]);
  // The margins widened evenly: 148 px more at the top and at the bottom.
  const [left, top] = [40, 40 + 148];
  for (const y of [top + 5, top + 400, top + 795]) {
    expect(near(pixelAt(saved, left + PHOTO_W - 1, y), pixelAt(agent, left + PHOTO_W - 1, y - 148), 2), `the photo's last column, row ${y}`).toBe(true);
    expect(near(pixelAt(saved, left + PHOTO_W - 1, y), WHITE, 40), `is photo, row ${y}`).toBe(false);
    expect(near(pixelAt(saved, left + PHOTO_W, y), WHITE, 1), `the ground beside it, row ${y}`).toBe(true);
  }
  const shown = difference(saved, await previewRaw(ctx.window, 1));
  expect(shown.mean, "the stage against the editor's file, in levels").toBeLessThan(1);
  await close();
});

// Today's save drew the layers in the order they came: the photo's text, given last, was
// over the caption. A layer in a margin is over every layer on the photo.
test("edit_asset: a margin's text is over a text on the photo, whichever came first", async () => {
  const both = await readRaw(await editAsset(photos.recipe, { ...RECIPE, layers: [CAPTION, UNDER] }));
  const caption = await readRaw(await editAsset(photos.recipe, { ...RECIPE, layers: [CAPTION] }));
  const under = await readRaw(await editAsset(photos.recipe, { ...RECIPE, layers: [UNDER] }));
  const CAPTION_INK = [0x22, 0x22, 0x22];
  // Where the caption alone covers a pixel all but whole (a part of a pixel would show
  // what is under it), and the text on the photo alone covers it too.
  let overlap = 0;
  let wrong = 0;
  const first = [];
  for (let y = 0; y < both.height; y++) {
    for (let x = 0; x < both.width; x++) {
      if (!near(pixelAt(caption, x, y), CAPTION_INK, 4) || !near(pixelAt(under, x, y), [0xd0, 0x20, 0x20], 16)) continue;
      overlap += 1;
      if (near(pixelAt(both, x, y), CAPTION_INK, 16)) continue;
      wrong += 1;
      if (first.length < 5) first.push(`${x}, ${y}: ${pixelAt(both, x, y)}`);
    }
  }
  expect(overlap, "pixels both texts cover").toBeGreaterThan(200);
  expect(wrong, `pixels not the caption's colour where both are, of ${overlap}: ${first.join("; ")}`).toBe(0);
});

// Past what a canvas draws (the limit lowered here for one save, as above) an agent's edit
// is saved as large as a canvas draws, the same shape, and the result says so (smaller,
// the size it saved), as the editor's notice does. A HEIC, which the main process cannot
// read, is drawn on a canvas from the JPEG the app makes of it, and the result says so, as
// crop_assets' does; a JPEG is its own.
test("edit_asset past what a canvas draws says it saved smaller, and at what size; a HEIC drawn on a canvas, that it was its transcode", async () => {
  await backdoor("setCanvasAreaLimit", 1_000_000);
  const limited = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: await assetIdOf(photos.recipe), layers: [UNDER], format: "png" });
  expect(limited.width * limited.height, JSON.stringify(limited)).toBeLessThanOrEqual(1_000_000);
  expect(limited.smaller).toEqual({ width: limited.width, height: limited.height });
  expect(Math.abs(limited.width - limited.height * 1.6), `${limited.width} × ${limited.height}`).toBeLessThanOrEqual(1);
  const raw = await readRaw(limited.path);
  expect([raw.width, raw.height]).toEqual([limited.width, limited.height]);
  const whole = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: await assetIdOf(photos.recipe), layers: [UNDER], format: "png" });
  expect([whole.width, whole.height, whole.smaller]).toEqual([1600, 1000, undefined]);
  expect(whole.source).toBe("original");

  const heic = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: await assetIdOf(photos.heic), layers: [UNDER] });
  expect(heic.source, JSON.stringify(heic)).toBe("transcode");
  expect([heic.width, heic.height]).toEqual([HEIC_SIZE.width, HEIC_SIZE.height]);
});

// ── apply_frame (R2's C8) ────────────────────────────────────────────────────

// The frame's panel's background buttons: a swatch, or the photo blurred.
async function pickBackground(background) {
  if (background === "blur") {
    await ctx.window.locator('[data-bg-mode="blur"]').click();
    await expect.poll(async () => (await state()).board.fill?.mode).toBe("blur");
  } else {
    await ctx.window.locator(`[data-bg-color="${background}"]`).click();
    await expect.poll(async () => (await state()).board.fill).toMatchObject({ kind: "solid", color: background });
  }
}

// What apply_frame saves of the camera photo, as a JPEG at the editor's quality.
async function applyFrame(args) {
  const out = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [await assetIdOf(photos.camera)], ...args });
  expect(out.results[0].error, JSON.stringify(out)).toBeUndefined();
  return readRaw(out.results[0].path);
}

// The editor's file and the agent's, of the same frame: one size, a level apart at most
// on average (each a JPEG at 92), and next to no pixel far apart: a line of text or a logo
// one has and the other not is a pixel in a few hundred, too few to move the mean.
function expectSameFrame(editor, agent) {
  expect([agent.width, agent.height]).toEqual([editor.width, editor.height]);
  const { mean, pixels } = difference(editor, agent);
  expect(mean, "the mean difference, in levels").toBeLessThan(1);
  const far = countPairs(editor, agent, (a, b) => [0, 1, 2].some((c) => Math.abs(a[c] - b[c]) > 48));
  expect(far, `pixels more than 48 levels apart, of ${pixels}`).toBeLessThan(pixels / 5000);
}

const FRAMES = [
  ...["bar-id", "palette-card", "overlay-exif", "camera-screen"].flatMap((template) => [[template, "#ffffff"], [template, "#000000"]]),
  // R2's question 2: a template with no margin of its own gets one on the photo blurred
  // (0.08); one with a margin keeps its own and gets the corners and shadow alone.
  ["overlay-exif", "blur"],
  ["bar-id", "blur"],
];

for (const [template, background] of FRAMES) {
  test(`apply_frame draws what the editor draws: ${template} on ${background}`, async () => {
    await openCamera("frame");
    await applyTemplate(template);
    if (template !== "camera-screen") await expect.poll(showsTheCamera).toBe(true);
    await pickBackground(background);
    await backdoor("waitForRender");
    const editor = await readRaw(await saveTo(`frame-${template}-${background.replace("#", "")}.jpg`));
    await close();
    const agent = await applyFrame({ template, background });
    expectSameFrame(editor, agent);
    if (background !== "blur") return;
    if (template === "overlay-exif") {
      expect(agent.width, "margins at the sides").toBeGreaterThan(1600);
      expect(agent.height, "margins above and below").toBeGreaterThan(1000);
    } else {
      expect(agent.width, "bar-id's margin under the photo alone").toBe(1600);
    }
  });
}

// A template the user saved is applied as saved, its words coloured by what is behind
// them, by the panel and by an agent alike.
for (const background of ["#ffffff", "#000000"]) {
  test(`apply_frame draws what the editor draws: a template of the user's, made on ${background}`, async () => {
    await openCamera("frame");
    await applyTemplate("bar-id");
    await pickBackground(background);
    const name = `Mine on ${background}`;
    await ctx.window.getByTestId("frame-more").click();
    await ctx.window.locator("[data-save-frame-template]").click();
    const field = ctx.window.locator("[data-frame-template-name] input");
    await field.fill(name);
    await field.press("Enter");
    let tpl = null;
    await expect.poll(async () => {
      tpl = (await ctx.window.evaluate(() => window.mediaWorkspace.listFrameTemplates())).find((t) => t.name === name) ?? null;
      return tpl?.id ?? null;
    }).toBeTruthy();
    // The main process has it before the editor does: the editor has it once the main
    // process's answer is in and drawn, and the backdoor puts a template on by what the
    // editor has. Its cell in the panel is that; then it is put on once.
    await expect(ctx.window.locator(`[data-frame-template="${tpl.id}"]`)).toHaveCount(1);
    await applyTemplate(tpl.id);
    const componentOn = async () => (await backdoor("getDocument")).artboards[0].children.find(({ id }) => id === "frame")?.component ?? "";
    await expect.poll(async () => (await componentOn()).startsWith(`${tpl.id}@`)).toBe(true);
    await expect.poll(showsTheCamera).toBe(true);
    await backdoor("waitForRender");
    const editor = await readRaw(await saveTo(`frame-mine-${background.replace("#", "")}.jpg`));
    await close();
    expectSameFrame(editor, await applyFrame({ template: tpl.id }));
  });
}

// ── The templates' thumbnails (R2's C9) ──────────────────────────────────────────────

// How many sets of the templates' thumbnails were made and shown. The panel keeps the
// last photo's until this one's are made: wait for one more than before.
const thumbsMade = () => backdoor("getFrameThumbsMade");
const madeAfter = (sets) => expect.poll(thumbsMade, { timeout: 30_000 }).toBeGreaterThan(sets);

// A template's thumbnail in the frame's panel once it is drawn: its data URL and pixels.
async function thumbnailOf(id) {
  const img = ctx.window.locator(`[data-frame-template="${id}"] img`).first();
  await expect(img).toHaveAttribute("src", /^data:image\/jpeg/, { timeout: 30_000 });
  const src = await img.getAttribute("src");
  return { src, raw: await readRaw(Buffer.from(src.slice(src.indexOf(",") + 1), "base64")) };
}

test("a template's thumbnail has the text on the photo, at the artboard's ratio", async () => {
  await open(photos.blue);
  await addLayers(text("words", { fillColor: "#ffffff", x: 0.5, y: 0.5 }));
  await layOut((board) => { board.size = { ...board.size, aspect: "4:5" }; });
  const sets = await thumbsMade();
  await openTool(ctx.window, "frame");
  await madeAfter(sets);
  const { raw } = await thumbnailOf("bar-id");
  // The photo's box: where its blue is.
  const box = { x0: raw.width, y0: raw.height, x1: -1, y1: -1 };
  for (let y = 0; y < raw.height; y++) {
    for (let x = 0; x < raw.width; x++) {
      if (!near(pixelAt(raw, x, y), BLUE, 30)) continue;
      Object.assign(box, { x0: Math.min(box.x0, x), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x), y1: Math.max(box.y1, y) });
    }
  }
  const [w, h] = [box.x1 - box.x0 + 1, box.y1 - box.y0 + 1];
  expect(w, "the photo is in it, as wide as it").toBeGreaterThan(raw.width * 0.9);
  // The text's white in the middle of the photo.
  let white = 0;
  for (let y = Math.round(box.y0 + h * 0.3); y < box.y0 + h * 0.7; y++) {
    for (let x = Math.round(box.x0 + w * 0.2); x < box.x0 + w * 0.8; x++) if (near(pixelAt(raw, x, y), WHITE, 40)) white += 1;
  }
  expect(white, "white pixels of the text on the photo").toBeGreaterThan(40);
  // As wide to as high as the artboard is once bar-id is clicked: to a pixel.
  await applyTemplate("bar-id");
  const file = await sharp(await saveTo("thumbnail-bar-id-4x5.jpg")).metadata();
  expect(file.width * 5).toBe(file.height * 4);
  expect(Math.abs(raw.height - (raw.width * file.height) / file.width)).toBeLessThanOrEqual(1);
  await close();
});

test("the thumbnails are not made again for going back to the frame's panel; they are for another author", async () => {
  const made = thumbsMade;
  // As many sets as there are once nothing more is coming: after the 200 ms they wait and
  // the profile read as the templates are first shown, many times over.
  const settled = async () => {
    let last = -1;
    let now = await made();
    while (now !== last) {
      last = now;
      await ctx.window.waitForTimeout(1500);
      now = await made();
    }
    return now;
  };
  await open(photos.grey);
  const earlier = await made();
  await openTool(ctx.window, "frame");
  await madeAfter(earlier);
  const sets = await settled();
  const before = await thumbnailOf("bar-id");

  // Over another panel of Properties, and over Crop, after which the profile is read again.
  for (const key of ["photo", "crop"]) {
    await openTool(ctx.window, key);
    await openTool(ctx.window, "frame");
    expect(await settled(), key).toBe(sets);
    expect((await thumbnailOf("bar-id")).src, key).toBe(before.src);
  }

  // Settings would say it over the editor; it is read once Properties is come back to from Crop.
  await openTool(ctx.window, "crop");
  const profile = await ctx.window.evaluate(() => window.mediaWorkspace.getWatermarkProfile());
  try {
    await ctx.window.evaluate((p) => window.mediaWorkspace.saveWatermarkProfile(p), { ...profile, author: "Another Author" });
    await openTool(ctx.window, "frame");
    await expect.poll(made, { timeout: 30_000 }).toBe(sets + 1);
    expect(await settled()).toBe(sets + 1);
  } finally {
    await ctx.window.evaluate((p) => window.mediaWorkspace.saveWatermarkProfile(p), profile);
  }
  await close();
});
