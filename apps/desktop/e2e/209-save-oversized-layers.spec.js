// A text or a sticker whose own picture at the file's size is past what a canvas draws
// (65,535 px a side, 268,435,456 in all) is in the saved file all the same: the part of it
// that lands on the file is drawn (src/components/editor/render/layerCut.js). Before, the
// canvas it was drawn on drew nothing: the whole layer was missing from the file, the stage
// showed it, and the save said "Saved"; Overwrite wrote the photo without it over the
// original. Save As, the artboard's slices and an agent's edit_asset all draw it so.
//
// Where even that part is past what a canvas draws (a file close to the limit itself, a huge
// sticker turned on one; here the limit is lowered with setLayerCanvasLimit) the save fails
// and says why, and nothing is written: no file, no slices, and Overwrite leaves the photo's
// bytes as they were.
//
// An 8000 × 1536 grey photo: a text of 120 is 500 px tall in the file, a W of Inter about
// 505 px wide, so 22 of them are a canvas 11,104 px wide, 128 of them 64,621 (both fit) and
// 152 of them 76,738 (it does not). All are centred, and their counts even, so the file
// shows the same W's of each. Chromium draws the glyphs of a canvas over 16,384 px wide a
// little differently (128 W's have about 1% more red than 22 or 30 do), so the part of the
// 152 that is drawn is held to the 22's, drawn as the part is, and pixel by pixel. R5 (C1)
// puts an unturned text's canvas on a whole pixel of the file, and the part where its whole
// would be: a centred canvas an odd number of px wide is moved half a px. The 22's and the
// 152's are even, their glyphs in the same place: 364 px over 32 apart in red, none over 64
// (on a Mac, in the default window and CI's, the agent's files the same). Those of 24 to 32
// W's and of 128 are odd (30's: 15,143 px), their glyphs half a px right of the 152's: 2,788
// px over 128 apart (52,403 over 32, 28,822 over 64 and 96). Before R5 the 30's was held
// to: drawn on its half pixel and smoothed, none over 128. The 22's and the 152's canvases
// are measured as the file measures them and held to the same parity first: the 152's line,
// 76,729.98 px on a Mac, is 0.02 px short of an odd canvas, and a platform that measured it
// 0.02 px longer would move the 152's part half a px and not the 22's. Drawn a px off, the
// part has as much red and its glyphs as much ink, but 31,150 px are over 128 apart. A
// sticker of one colour covers the file wherever its part lands: one of four is held to
// where its middle is.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, openTool, closeEditor, expectSoundDocument, callTool, callToolOk, waitForMcp } = require("./helpers/app");
const { putLayers } = require("./helpers/document");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const W = 8000;
const H = 1536;
const GREY = { r: 51, g: 51, b: 51 };
const TOO_LARGE = "A text or sticker is too large to save at this size. Make it smaller, or save the photo smaller.";
// Over the photo and as slices, which are of the photo's own size.
const TOO_LARGE_FULL_SIZE = "A text or sticker is too large to save at the photo’s full size. Make it smaller.";

let ctx;
let tmp;
const photos = {};
let stickerFile;
let stickerData;
let quartered;

const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => backdoor("getState");
const editorButton = (name) => ctx.window.locator("[data-layer='editor']").getByRole("button", { name, exact: true });
const confirmQuestion = () => ctx.window.locator("[data-layer='confirm']");
const toast = (text) => ctx.window.getByTestId("toast-card").filter({ hasText: text });
const hashOf = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const plain = { opacity: 100, rotation: 0, anchor: { u: 0.5, v: 0.5 }, glow: false, shadow: false };
const text = (words, rest = {}) => ({
  ...plain, id: "words", type: "text", text: words, fontFamily: "Inter", fontSize: 120, fontWeight: 400, align: "center", tracking: 0,
  lineHeight: 1.2, fillMode: "solid", fillColor: "#ff0000", fillOpacity: 100, bgMode: "none", strokeEnabled: false, strokeWidth: 0,
  ...rest,
});
// A red picture 64 × 96, `scale` of the file's width wide: at 1.5 its canvas is 12,008 ×
// 18,008 (it fits), at 2.0 16,008 × 24,008, 384 million px (it does not). Either covers the
// whole file. Or `picture` { data, width, height }, of that shape.
const sticker = (scale, picture = { data: stickerData, width: 64, height: 96 }) => ({
  ...plain, id: "red", type: "image", src: picture.data, natural: { w: picture.width, h: picture.height }, scale, outlineWidth: 0,
});

// Of a file: how many of its pixels are red, of how many, and how much red there is in all
// (`ink`: red over the grey photo, a pixel's worth for each pixel wholly red, its share of
// one for a pixel at a glyph's edge). The ink is the same whether the glyphs were drawn on
// whole pixels or half a pixel off (a canvas an odd number of px wide drawn about the
// middle is), which spreads an edge over more pixels and makes more of them red.
async function redOf(file) {
  const { data, info } = await sharp(fs.readFileSync(file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let red = 0;
  let ink = 0;
  for (let i = 0; i < data.length; i += 3) {
    if (data[i] > 150 && data[i + 1] < 100 && data[i + 2] < 100) red += 1;
    ink += Math.max(0, data[i] - data[i + 1]) / 255;
  }
  const out = { red, ink: Math.round(ink), of: info.width * info.height, width: info.width, height: info.height };
  console.log(`${path.basename(file)}: ${JSON.stringify(out)}`);
  return { ...out, data };
}

// The canvas a line of `count` W's (text()'s, on the 8000 px photo) is drawn on, as the
// file measures it: its width in the text's font, size 500 and geometricPrecision
// (layerRaster's setTextHead), and 4 px each side, whole px up (its textGeometry). An odd
// one is moved half a px; the padding, whole px each side, does not change which it is.
const canvasOf = (count) => ctx.window.evaluate(async (n) => {
  const font = 'normal 400 500px "Inter", sans-serif';
  await document.fonts.load(font);
  const c = document.createElement("canvas").getContext("2d");
  c.font = font;
  c.textAlign = "center";
  c.textBaseline = "alphabetic";
  c.textRendering = "geometricPrecision";
  c.letterSpacing = "0px";
  const line = c.measureText("W".repeat(n)).width;
  return { line, width: Math.ceil(line + 8) };
}, count);

// Of two files the same size (redOf's): how many pixels' red is more than 128 apart.
function apart(a, b) {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let count = 0;
  for (let i = 0; i < a.data.length; i += 3) if (Math.abs(a.data[i] - b.data[i]) > 128) count += 1;
  return count;
}

async function register(file) {
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), file),
    { timeout: 15_000 },
  ).toBeTruthy();
}
const assetIdOf = async (file) => (await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file)).asset_id;

async function dismissToasts() {
  const toasts = ctx.window.getByTestId("toast-card");
  for (let tries = 0; tries < 10 && (await toasts.count()) > 0; tries += 1) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  }
  await expect(toasts).toHaveCount(0);
}

// The one layer there is.
async function put(layer) {
  await putLayers(ctx.window, [layer]);
  await expect.poll(async () => (await state()).leaves.map(({ id }) => id)).toEqual([layer.id]);
  await expect(ctx.window.locator(`[data-editor-layer-wrapper="${layer.id}"]`)).toBeAttached();
  await backdoor("waitForRender");
}

// The card a Save As puts up once it is done, naming its file (58's). It comes after the
// gallery's refresh, which the save does not wait for (App's onSaveComplete): a test that
// went on once the file was there dismissed the cards before this one came, and it was up
// for its 20 s where there was to be none (main at 4196db78, 199 on a Mac runner).
const savedCard = (file) => toast(/^Saved/).filter({ hasText: path.basename(file) });

async function saveTo(name) {
  const file = path.join(tmp, name);
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 30_000 }).toBe(true);
  await expect(savedCard(file)).toHaveCount(1, { timeout: 30_000 });
  await expect(toast("Save failed")).toHaveCount(0);
  return file;
}

async function close() {
  await dismissToasts();
  await expectSoundDocument(ctx.window);
  await closeEditor(ctx.window);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-oversized-layers-")));
  photos.wide = path.join(tmp, "wide.png");
  photos.half = path.join(tmp, "half.png");
  await sharp({ create: { width: W, height: H, channels: 3, background: GREY } }).png().toFile(photos.wide);
  await sharp({ create: { width: W / 2, height: H / 2, channels: 3, background: GREY } }).png().toFile(photos.half);
  const red = await sharp({ create: { width: 64, height: 96, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
  stickerFile = path.join(tmp, "red.png");
  fs.writeFileSync(stickerFile, red);
  stickerData = `data:image/png;base64,${red.toString("base64")}`;
  // 2048 × 3072, red on its left half, blue on its top half: magenta, blue, red and black
  // quarters.
  const [qw, qh] = [2048, 3072];
  const quarters = Buffer.alloc(qw * qh * 4);
  for (let y = 0; y < qh; y += 1) {
    for (let x = 0; x < qw; x += 1) {
      const i = (y * qw + x) * 4;
      quarters[i] = x < qw / 2 ? 255 : 0;
      quarters[i + 2] = y < qh / 2 ? 255 : 0;
      quarters[i + 3] = 255;
    }
  }
  const png = await sharp(quarters, { raw: { width: qw, height: qh, channels: 4 } }).png().toBuffer();
  quartered = { data: `data:image/png;base64,${png.toString("base64")}`, width: qw, height: qh };
  ctx = await launchApp({ testName: "save-oversized-layers" });
  for (const file of [photos.wide, photos.half]) await register(file);
  await waitForMcp(ctx.mcpPort);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("a line of text longer than a canvas is wide is in the file, as one that is not", async () => {
  test.setTimeout(120_000);
  await openEditorOn(ctx.window, photos.wide, "inspect");
  await put(text("W".repeat(128)));
  const fits = await redOf(await saveTo("w128.png"));
  await put(text("W".repeat(22)));
  const short = await redOf(await saveTo("w22.png"));
  await put(text("W".repeat(152)));
  const long = await redOf(await saveTo("w152.png"));
  expect([long.width, long.height]).toEqual([W, H]);
  // Before: 0 red in the 152's file (the 128's has 984,634).
  expect(fits.red).toBeGreaterThan(500_000);
  expect(long.red).toBeGreaterThan(500_000);
  // The 22's is a reference only where its canvas and the 152's are on the same fraction
  // of a px (on a Mac 11,104 and 76,738 px, both even).
  const [c22, c152] = [await canvasOf(22), await canvasOf(152)];
  console.log(`canvases: the 22's ${c22.width} px (its line ${c22.line}), the 152's ${c152.width} (${c152.line})`);
  expect(c22.width % 2, `the 22's canvas ${c22.width} px wide, the 152's ${c152.width}: one odd, one even, the 22's is no reference for the 152's part here`).toBe(c152.width % 2);
  expect(Math.abs(long.red - short.red) / short.red, `${long.red} red px in the 152's, ${short.red} in the 22's`).toBeLessThan(0.01);
  expect(Math.abs(long.ink - short.ink) / short.ink, `${long.ink} of red in the 152's, ${short.ink} in the 22's`).toBeLessThan(0.01);
  // The same glyphs in the same places: a part a px off has as much red, not in the same px.
  const off = apart(long, short);
  console.log(`w152 against w22: ${off} px apart`);
  expect(off, `${off} px of the 152's apart from the 22's`).toBeLessThan(short.red * 0.001);
  await close();
});

// "HELLOS" at 2000 on 8000 px: a canvas 32,117 × 10,008, 321 million px. On a photo half as
// large the same text is half as large, a canvas a quarter of that, which fits: the file
// is the same picture at half the size, as much of it red.
test("type so large that a word is past a canvas's area is in the file", async () => {
  test.setTimeout(120_000);
  const hellos = text("HELLOS", { fontSize: 2000 });
  await openEditorOn(ctx.window, photos.half, "inspect");
  await put(hellos);
  const half = await redOf(await saveTo("hellos-half.png"));
  await close();
  await openEditorOn(ctx.window, photos.wide, "inspect");
  await put(hellos);
  const whole = await redOf(await saveTo("hellos.png"));
  // Before: 0.
  expect(half.ink / half.of).toBeGreaterThan(0.05);
  expect(whole.red / whole.of).toBeGreaterThan(0.05);
  expect(Math.abs(whole.ink / whole.of - half.ink / half.of), `${whole.ink} of ${whole.of}; ${half.ink} of ${half.of}`).toBeLessThan(0.005);
  await close();
});

test("a sticker twice the file's width fills it, as one one and a half times it does", async () => {
  test.setTimeout(120_000);
  await openEditorOn(ctx.window, photos.wide, "inspect");
  for (const scale of [1.5, 2]) {
    await put(sticker(scale));
    // Before: the whole file at 1.5, 0 red at 2.0.
    expect((await redOf(await saveTo(`sticker-${scale}.png`))).red, `at ${scale}`).toBe(W * H);
  }
  await close();
});

// A sticker of four quarters, red on the left and blue at the top, its middle on the file's
// (4000, 768): along a row the red, taken from what it is far right of the middle to what
// it is far left (each pixel's share of that), adds up to where the middle is, 4000 px (as
// much of it left of the middle as is missing right of it, however the edge is smoothed),
// and down a column the blue to 768. At 1.5 it is drawn whole, at 2.0 as its part.
// Read (on a Mac): the part, and every canvas up to 16,384 px a side, put the middle where
// it is (0.000 px off); drawn whole on one past that (12,008 × 18,008 at 1.5), Chromium's
// smoothing puts it 0.176 px right and down, 3% of one of the sticker's px. Of a sticker of
// 64 × 96 that is 5.5 px, so this one is 2048 × 3072.
test("a sticker twice the file's width is where one one and a half times it is", async () => {
  test.setTimeout(120_000);
  await openEditorOn(ctx.window, photos.wide, "inspect");
  for (const scale of [1.5, 2]) {
    await put(sticker(scale, quartered));
    const file = await redOf(await saveTo(`quartered-${scale}.png`));
    // The values along a line of the file, `n` of them, `at(i)`; where they step down.
    const middle = (n, at) => {
      const mean = (from, to) => {
        let sum = 0;
        for (let i = from; i < to; i += 1) sum += at(i);
        return sum / (to - from);
      };
      const fifth = Math.floor(n / 5);
      const [high, low] = [mean(0, fifth), mean(n - fifth, n)];
      let sum = 0;
      for (let i = 0; i < n; i += 1) sum += (at(i) - low) / (high - low);
      return { at: sum, high, low };
    };
    const value = (x, y, channel) => file.data[(y * file.width + x) * 3 + channel];
    const rows = [100, H - 100].map((y) => middle(W, (x) => value(x, y, 0)));
    const columns = [500, W - 500].map((x) => middle(H, (y) => value(x, y, 2)));
    console.log(`quartered at ${scale}: ${JSON.stringify({ rows, columns })}`);
    // Before: at 2.0 the grey photo, the same all along a line (no step: NaN). Within 0.5 px,
    // from the readings above (0.000, 0.176); the part drawn a px right reads 1.000 along a row.
    for (const { at } of rows) expect(Math.abs(at - W / 2), `at ${scale}: its middle at x ${at}`).toBeLessThan(0.5);
    for (const { at } of columns) expect(Math.abs(at - H / 2), `at ${scale}: its middle at y ${at}`).toBeLessThan(0.5);
  }
  await close();
});

test("the artboard's slices and an agent's edit have the layer too", async () => {
  test.setTimeout(180_000);
  await openEditorOn(ctx.window, photos.wide, "inspect");
  await put(sticker(2));
  await openTool(ctx.window, "split");
  await expect.poll(async () => !!(await backdoor("getSplitState")).rect, { timeout: 10_000 }).toBe(true);
  const dir = path.join(tmp, "slices");
  fs.mkdirSync(dir);
  const panels = await ctx.window.evaluate((d) => window.__afterframeTest.exportSplit(d, false), dir);
  expect(panels?.length).toBeGreaterThan(1);
  for (const panel of panels) {
    const { red, of } = await redOf(panel.path);
    expect(red, panel.path).toBe(of);
  }
  await close();

  // edit_asset: the same sticker from its file, and the same lines of 152 W's and of 22.
  const id = await assetIdOf(photos.wide);
  const agentSticker = await callToolOk(ctx.mcpPort, "edit_asset", {
    asset_id: id, layers: [{ type: "sticker", path: stickerFile, x: 0.5, y: 0.5, scale: 2 }], format: "png",
  });
  expect((await redOf(agentSticker.path)).red).toBe(W * H);
  const agentText = async (count) => redOf((await callToolOk(ctx.mcpPort, "edit_asset", {
    asset_id: id, layers: [{ type: "text", text: "W".repeat(count), x: 0.5, y: 0.5, size: 120 / 1920, font: "Inter", color: "#ff0000" }], format: "png",
  })).path);
  const short = await agentText(22);
  const long = await agentText(152);
  // Before: 0 red in the 152's.
  expect(long.red).toBeGreaterThan(500_000);
  expect(Math.abs(long.ink - short.ink) / short.ink, `${long.ink} of red in the agent's 152, ${short.ink} in its 22`).toBeLessThan(0.01);
  const off = apart(long, short);
  console.log(`the agent's w152 against its w22: ${off} px apart`);
  expect(off, `${off} px of the agent's 152 apart from its 22`).toBeLessThan(short.red * 0.001);
});

// The limit a layer's picture is held to lowered to 4 million px: the 152 W's part on the
// file, 8002 × 608, is past it too.
test("a layer too large to draw even in part: the save says so and writes nothing, Overwrite leaves the photo as it was", async () => {
  test.setTimeout(180_000);
  const before = hashOf(photos.wide);
  const filesBefore = fs.readdirSync(tmp).sort();
  await openEditorOn(ctx.window, photos.wide, "inspect");
  await put(text("W".repeat(152)));
  await backdoor("setLayerCanvasLimit", 4_000_000);
  try {
    // Save As.
    const file = path.join(tmp, "too-large.png");
    await backdoor("saveAs", file);
    await expect(toast("Save failed")).toContainText(TOO_LARGE, { timeout: 30_000 });
    expect(fs.existsSync(file)).toBe(false);
    await dismissToasts();

    // Overwrite, agreed to: at the photo's own size, so only the layer can be made smaller.
    await expect(editorButton("Overwrite")).toBeEnabled();
    await editorButton("Overwrite").click();
    await confirmQuestion().getByRole("button", { name: "Overwrite" }).click();
    await expect(toast("Save failed")).toContainText(TOO_LARGE_FULL_SIZE, { timeout: 30_000 });
    expect(hashOf(photos.wide), "the photo's bytes as they were").toBe(before);
    await expect(editorButton("Overwrite")).toBeEnabled();
    await dismissToasts();

    // The slices: none of them.
    await openTool(ctx.window, "split");
    await expect.poll(async () => !!(await backdoor("getSplitState")).rect, { timeout: 10_000 }).toBe(true);
    const dir = path.join(tmp, "no-slices");
    fs.mkdirSync(dir);
    expect(await ctx.window.evaluate((d) => window.__afterframeTest.exportSplit(d, false), dir)).toBe(null);
    await expect(toast(TOO_LARGE_FULL_SIZE)).toHaveCount(1, { timeout: 30_000 });
    expect(fs.readdirSync(dir)).toEqual([]);
    await dismissToasts();

    // An agent's edit: an error that says so, and no file where its edits go.
    const derived = path.join(ctx.catalogDir, "derived");
    const edits = () => (fs.existsSync(derived) ? fs.readdirSync(derived).sort() : []);
    const editsBefore = edits();
    await expect(callTool(ctx.mcpPort, "edit_asset", {
      asset_id: await assetIdOf(photos.wide), layers: [{ type: "text", text: "W".repeat(152), x: 0.5, y: 0.5, size: 120 / 1920, font: "Inter", color: "#ff0000" }], format: "png",
    })).rejects.toThrow(/too large to draw/);
    expect(edits()).toEqual(editsBefore);
  } finally {
    await backdoor("setLayerCanvasLimit", null);
  }
  expect(hashOf(photos.wide)).toBe(before);
  expect(fs.readdirSync(tmp).sort()).toEqual([...filesBefore, "no-slices"].sort());
  await close();
});
