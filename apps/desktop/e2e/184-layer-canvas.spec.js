// The stage's layers as R5 draws them (docs/edit-document.md, R5: the layers on a canvas,
// F19's end). What holds of the stage's text and stickers whichever draws them, the DOM
// (before R5's C4) or the canvas of the layers (from C4): each text's hit box is round its
// ink, text zoomed in stays sharp, the stage's glow, shadow and outline are the file's, what
// is dragged wholly off the artboard is seen on the stage and is in no file, a hidden layer
// has no pixels, and a handwriting on the artboard is hit where its ink is. From R5's C1,
// left- and right-aligned lines are in the file where the stage has them. From C4 (8 to
// 12), what the layer canvas makes and when: a drag makes nothing, a resize what its
// sizes need, a node changing hands is drawn once where its hit box is at every frame, a
// sticker or a font that comes late is drawn when it comes, and a pan makes nothing again
// of what is behind the subject. From C6 (13), a text or a sticker past the stage's cap is a
// piece of the view at the stage's density: sharp zoomed in, soft only where a pan has just
// uncovered, sharp again once still, one piece a drag or a pan past its margin; and (13b) in a
// frame past its caps, what of the artboard is seen is drawn at the stage's density over its
// canvas stretched (its window).
// R5's plan numbered this spec 180 (180 to 183 were taken on main since).
//
// What each check is read against (R5's C4b, audit R5H-6). The layer canvas draws with the
// compositor (render/layerCompositor.js, layerRaster's pictures), and so does the test api's
// drawing of the save's plan (renderPreviewAt's layers, drawLayersAt); the file is the save's
// own drawing (canvas2d), the hit boxes and the layout the editor's. So:
// - not the compositor's, whatever it draws or reports: 1, 2, 5, 6 (the screenshot against
//   the hit boxes and the layout, or against itself), 3's file, 4 and 7 (against the file);
// - the compositor's drawing against itself (renderPreviewAt): 3's plan, 11 (both), 14, 15's
//   words and 16, where a fault common to the stage and the save's plan drawn so would not
//   show; their file's side is 173's, 3's and 7's; and 13's sharpness, against the node
//   drawn whole by a compositor of its own (renderStageLayers), its bite the same capped;
// - what the compositor says of itself (getLayerCanvas, traceLayerCanvas, getLayerMask: its
//   counts, its boxes, the mask it hid by): 8, 9, 10, 11's counts, 12, 12b and 13's.
//
// Read off screenshots (webContents.capturePage, helpers/screenshot.js), in the screen's
// pixels; each number measured goes into the test's annotations and to stdout. The numbers
// quoted beside the limits were read on a stage 54 css px wider than a window gives with the
// rail: what is fitted to its width is as much smaller here.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const {
  launchApp, closeApp, closeEditor, insertText, openEditorOn, openTool, expectSoundDocument, sizeWindow, atWindowSize, wideStage, layersPanelAsLaunched,
} = require("./helpers/app");
const { atPhoto, clearLayers, leafOf, putLayers: putNodes } = require("./helpers/document");
const { captureElement } = require("./helpers/screenshot");
const { registerPhoto } = require("./helpers/slices");
const { laplacianRms, previewRaw, resizedRaw } = require("./helpers/parity");
const { crop, inkApart, nearOnTheRight, readRaw } = require("./helpers/pixels");

// libvips keeps a file it has read open: on Windows the app then cannot write that name.
sharp.cache(false);

let ctx;
let tmp;
const photos = {};
const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => backdoor("getState");
const note = (type, value) => {
  const description = typeof value === "string" ? value : JSON.stringify(value);
  test.info().annotations.push({ type, description });
  console.log(`[184] ${type}: ${description}`);
};
const round = (v, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;

// A limit measured on one platform is not another's (R5's plan, 14.2 and 14.5): each is a
// table by where it was measured, "software" where the GPU does not composite (CI's
// windows-latest: gpu_compositing "disabled_software"), whatever the platform, else the
// platform. One not measured yet goes by darwin's (this Mac's, R5's C0) until it is, and
// says so in the annotations; its number comes from W1 on Windows or from the first CI run,
// with where it came from beside it.
let compositing = null;
function limitOf(name, table) {
  const key = compositing === "disabled_software" ? "software" : process.platform;
  const measured = key in table;
  note(`${name}: held to`, { key, measured, limit: measured ? table[key] : table.darwin, compositing });
  return measured ? table[key] : table.darwin;
}

// The photos' grounds: a light grey the dark words stand on, and a mid grey a white glow
// and a black shadow both show on.
const PAPER = 200;
const MID = 128;
// How many times as large as mid 3's photo is (large).
const LARGE = 2.5;
// 13b's photo: its left BAR_STEP_X px darker and its bottom BAR_BAND px lighter, each step on a
// JPEG block's edge.
const BAR_PHOTO = { width: 6000, height: 3985 };
const BAR_STEP_X = 2040;
const BAR_BAND = 81;
const MAGENTA = "#ff00ff";

async function writePlain(file, { width, height, grey }) {
  await sharp({ create: { width, height, channels: 3, background: { r: grey, g: grey, b: grey } } }).png().toFile(file);
}

// A camera's photo: its EXIF says what a template's words and a bound text read (173's).
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };
// `parts`: rects of it ({ x, y, width, height, grey }) of another grey.
async function writeCamera(file, { width, height, grey, parts = [] }) {
  const over = parts.map((r) => ({ input: { create: { width: r.width, height: r.height, channels: 3, background: { r: r.grey, g: r.grey, b: r.grey } } }, left: r.x, top: r.y }));
  await sharp({ create: { width, height, channels: 3, background: { r: grey, g: grey, b: grey } } }).composite(over).withExif(CANON).jpeg({ quality: 95 }).toFile(file);
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-layer-canvas-"));
  ctx = await launchApp({ testName: "layer-canvas" });
  const made = {
    paper: ["paper.png", { width: 1600, height: 1000, grey: PAPER }],
    mid: ["mid.png", { width: 1600, height: 1000, grey: MID }],
    // A portrait photo: room beside it on the screen for what is dragged off it.
    tall: ["tall.png", { width: 1000, height: 1600, grey: PAPER }],
    // A camera's (14, 15): one of a few px, of the paper's shape (R5's 乙7), and one as large.
    tinyCamera: ["tiny-camera.jpg", { width: 41, height: 26, grey: MID, camera: true }],
    camera: ["camera.jpg", { width: 1600, height: 1000, grey: PAPER, camera: true }],
    // A camera's, larger than the artboard is on any stage here (17): the stage's lattice
    // is below the photo's own width.
    largeCamera: ["large-camera.jpg", { width: 1600 * LARGE, height: 1000 * LARGE, grey: PAPER, camera: true }],
    // One of a few px in a frame (16), of the shape of 173's case 13's.
    tiny: ["tiny.png", { width: 41, height: 27, grey: MID }],
    // A camera's (13b), in bar-id's frame past its caps, as C6's measure read it (BAR_PHOTO):
    // its bottom edge a step to the bar's white; and steps in it, across just right of a
    // third and down just above its bottom edge.
    midCamera: ["mid-camera.jpg", {
      ...BAR_PHOTO, grey: MID, camera: true,
      parts: [
        { x: 0, y: 0, width: BAR_STEP_X, height: BAR_PHOTO.height, grey: MID / 2 },
        { x: 0, y: BAR_PHOTO.height - BAR_BAND, width: BAR_PHOTO.width, height: BAR_BAND, grey: (3 * MID) / 2 },
      ],
    }],
    // Mid's, LARGE times as large (3): wider than the output on any stage here, so that a
    // file can be saved at the output's width on the screen (Export size: no larger than the
    // photo's own).
    large: ["large.png", { width: 1600 * LARGE, height: 1000 * LARGE, grey: MID }],
  };
  for (const [key, [name, { camera, ...how }]] of Object.entries(made)) {
    photos[key] = path.join(tmp, name);
    await (camera ? writeCamera : writePlain)(photos[key], how);
    await registerPhoto(ctx.window, photos[key]);
  }
  // A template and a bound text read the camera off the catalog's record.
  for (const key of ["tinyCamera", "camera", "largeCamera", "midCamera"]) {
    await expect.poll(async () => (await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photos[key]))?.image_metadata?.camera_model ?? null, { timeout: 20_000 }).toBeTruthy();
  }
  compositing = (await ctx.app.evaluate(({ app }) => app.getGPUFeatureStatus())).gpu_compositing;
  // The handwriting modal's provider (24-handwriting): the mock one, set through the app's
  // own settings, which renders the words locally in the sidecar.
  await ctx.window.evaluate(() => window.mediaWorkspace.updateAiPreferences({
    kind: "add", provider: { id: "p_mock", type: "mock", name: "Mock (local)" },
  }));
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  if (await backdoor("getEditorOpen")) await expectSoundDocument(ctx.window);
  await layersPanelAsLaunched(ctx.window);
});

// ── Steps ────────────────────────────────────────────────────────────────────

// Opened with the right card at `key` (openTool): in Properties, nothing selected, unless it says
// otherwise. `record`: opened on its catalog record, as the grid opens it, which carries what a
// template and a bound text read (its camera).
async function open(file, key = "none", { record = false } = {}) {
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  const item = record ? await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file) : file;
  await openEditorOn(ctx.window, item);
  await openTool(ctx.window, key);
  await backdoor("waitForRender");
}

// A text with every field the editor gives one (textState.createDefaultLayer's), its middle at
// x, y of the photo, or `at` that of the artboard.
const text = (id, { x, y, at, ...rest }) => ({
  id, type: "text", ...(at ? { at } : { anchor: { u: x, v: y } }), text: "Hm", fontFamily: "Inter", fontSize: 90, fontWeight: 400, bold: false, italic: false,
  underline: false, strikethrough: false, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
  fillMode: "solid", fillColor: "#202020", fillOpacity: 100, gradientFrom: "#202020", gradientFromOpacity: 100,
  gradientTo: "#e0e0e0", gradientToOpacity: 100, gradientAngle: 90, opacity: 100, rotation: 0,
  strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0, bgMode: "none", bgColor: "#000000", bgOpacity: 80,
  bgPadTop: 15, bgPadRight: 25, bgPadBottom: 15, bgPadLeft: 25,
  shadow: false, shadowColor: "#000000", shadowOpacity: 90, shadowX: 0, shadowY: 4, shadowBlur: 8,
  glow: false, glowColor: "#ffffff", glowOpacity: 80, glowBlur: 16, glowIntensity: 2, ...rest,
});
const glowOf = (blur, passes) => ({ glow: true, glowColor: "#ffffff", glowOpacity: 80, glowBlur: blur, glowIntensity: passes });
const shadowOf = (x, y, blur) => ({ shadow: true, shadowColor: "#000000", shadowOpacity: 90, shadowX: x, shadowY: y, shadowBlur: blur });

// The layers on, beside a template's elements where one is on, none selected, their fonts
// loaded and drawn; the pointer off the stage.
async function putLayers(layers) {
  await putNodes(ctx.window, layers);
  await backdoor("selectLayers", []);
  const ids = [...layers, ...(await state()).leaves].map(({ id }) => id);
  for (const id of new Set(ids)) await expect(ctx.window.locator(`[data-editor-layer-wrapper="${id}"]`)).toBeAttached();
  await settle();
}
// From R5's C4 the stage's layers are the layer canvas's: settled once it draws every node
// from a picture of its size and holds none (a zoom's or a resize's 150 ms: R5's 乙6).
async function settle() {
  await ctx.window.mouse.move(2, 2);
  await ctx.window.evaluate(() => document.fonts.ready.then(() => undefined));
  await backdoor("waitForRender");
  await expect.poll(async () => (await backdoor("getLayerCanvas"))?.settled ?? true, { timeout: 10_000 }).toBe(true);
  await ctx.window.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve)))));
}

// A layer's hit box (its wrapper's first child, TextCanvas), as the page has it: of a turned
// one, the box round it as it is turned.
const hitBox = (id) => ctx.window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().boundingBox();

// The editor's viewport as a screenshot: RGBA, `k` its px per css px, `box` where it is.
// `captured`: captureElement's.
async function viewShot({ captured = null } = {}) {
  const view = ctx.window.locator("[data-editor-viewport]");
  const box = await view.boundingBox();
  const { data, info } = await sharp(await captureElement(ctx.app, ctx.window, view, { captured })).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { raw: { data, width: info.width, height: info.height }, k: info.width / box.width, box };
}

// A page rect (css px) as the screenshot's px, grown by `grow` css px each way, inside it.
function onShot({ raw, k, box }, rect, grow = 0) {
  const x0 = Math.max(0, Math.floor((rect.x - box.x - grow) * k));
  const y0 = Math.max(0, Math.floor((rect.y - box.y - grow) * k));
  const x1 = Math.min(raw.width, Math.ceil((rect.x - box.x + rect.width + grow) * k));
  const y1 = Math.min(raw.height, Math.ceil((rect.y - box.y + rect.height + grow) * k));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// The box round the pixels of `area` that `is` says are ink, in css px of the page, and
// how many there are: { x, y, width, height, count }, null with none.
function inkBox(shot, area, is) {
  const { raw, k, box } = shot;
  let [left, top, right, bottom, count] = [Infinity, Infinity, -Infinity, -Infinity, 0];
  for (let y = area.y; y < area.y + area.h; y++) {
    for (let x = area.x; x < area.x + area.w; x++) {
      const i = (y * raw.width + x) * 4;
      if (!is(raw.data[i], raw.data[i + 1], raw.data[i + 2])) continue;
      count += 1;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
  }
  if (!count) return null;
  return { x: box.x + left / k, y: box.y + top / k, width: (right - left) / k, height: (bottom - top) / k, count };
}
const darkerThan = (ground, by) => (r, g, b) => Math.max(ground - r, ground - g, ground - b) > by;
const isMagenta = (r, g, b) => r > 150 && b > 150 && g < 110;
// A text's solid background (15): blue, on the paper grey and under magenta words.
const BLOCK = "#1040c0";
const isBlock = (r, g, b) => b > 150 && r < 80 && g < 110;
const sides = (r) => ({ left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height });

// The view zoomed by the wheel about `at` (page px) until it is `factor` of the fit
// (viewTransform.scale), as 173's wheelZoom zooms: ×e^(0.003 px) a wheel event; within 2 %, or
// as `within` says.
async function zoomAt(at, factor, { within = 0.02 } = {}) {
  for (let i = 0; i < 80; i++) {
    const now = (await state()).viewTransform?.scale ?? 1;
    if (Math.abs(Math.log(now / factor)) < within) break;
    const deltaY = Math.max(-80, Math.min(80, -Math.log(factor / now) / 0.003));
    await ctx.window.evaluate(({ p, d }) => {
      document.elementFromPoint(p.x, p.y).dispatchEvent(new WheelEvent("wheel", {
        deltaY: d, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true, composed: true,
      }));
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, { p: at, d: deltaY });
  }
  await settle();
  // The stage's picture of the photo, as large as it is shown.
  await expect.poll(async () => (await backdoor("getPlanCanvas")).settled, { timeout: 10_000 }).toBe(true);
}

// ── 1: each text's hit box is round its ink ───────────────────────────────────

// Measured (R5's C0, 2026-12-14, this Mac's default window at dpr 2, CI's window and the
// one with the layers panel): the annotations. The ink inside the box with HANG css px to
// spare, and as much of the box as INK says: the box is not a size of its own. A script's
// strokes reach past the advance it is set in: Caveat's last stroke by up to SCRIPT_HANG
// of its size (its em, the box's height over the line height; 0.138 em measured at C0),
// past what the file draws even (DL keeps strokeLW + 4 px round the words; R5's 乙5).
const HANG = 2;
const SCRIPT_HANG = { Caveat: 0.16 };
const INK = { least: 0.5, most: 1.0 };
const FONTS = [
  ["inter", { text: "Hm Inter", fontWeight: 800 }, 0.27, 0.2],
  ["playfair", { text: "Playfair", fontFamily: "Playfair Display" }, 0.73, 0.2],
  ["caveat", { text: "Caveat hand", fontFamily: "Caveat", fontSize: 110 }, 0.27, 0.5],
  ["noto", { text: "中文字体", fontFamily: "Noto Sans SC" }, 0.73, 0.5],
  ["lines", { text: "Two\nlines", fontFamily: "Space Mono", fontSize: 70 }, 0.27, 0.8],
  ["turned", { text: "Turned", fontFamily: "Plus Jakarta Sans", rotation: 30 }, 0.73, 0.8],
];

test("1: each text's hit box is round its ink, in several fonts, on two lines and turned", async () => {
  await open(photos.paper);
  const layers = FONTS.map(([id, rest, x, y]) => text(id, { ...rest, x, y }));
  await putLayers(layers);
  const shot = await viewShot();
  const problems = [];
  for (const layer of layers) {
    const { id, fontFamily, lineHeight, rotation } = layer;
    const hit = await hitBox(id);
    // A turned one's box is the box round it turned: its size is the words' and its corners'.
    const lines = layer.text.split("\n").length;
    const em = rotation ? null : hit.height / (lines * lineHeight);
    const hang = HANG + (em && SCRIPT_HANG[fontFamily] ? SCRIPT_HANG[fontFamily] * em : 0);
    // Looked for a little past what it may reach (clear of the texts beside it in a small
    // window): ink past that reads as past by all of it.
    const ink = inkBox(shot, onShot(shot, hit, hang + 4), darkerThan(PAPER, 40));
    if (!ink) {
      problems.push(`${id}: no ink`);
      continue;
    }
    const [h, i] = [sides(hit), sides(ink)];
    const past = { left: h.left - i.left, top: h.top - i.top, right: i.right - h.right, bottom: i.bottom - h.bottom };
    const share = { across: ink.width / hit.width, down: ink.height / hit.height };
    note(`1 ${id}: the ink past the hit box (css px), its share of the box, the em`, {
      past: Object.fromEntries(Object.entries(past).map(([k, v]) => [k, round(v)])),
      share: { across: round(share.across, 3), down: round(share.down, 3) }, em: em && round(em), hang: round(hang),
    });
    for (const [side, by] of Object.entries(past)) if (by > hang) problems.push(`${id}: ink ${round(by)} css px past the box's ${side}`);
    for (const [way, of] of Object.entries(share)) {
      const most = INK.most + (2 * hang) / (way === "across" ? hit.width : hit.height);
      if (of < INK.least || of > most) problems.push(`${id}: the ink ${round(of, 3)} of the box ${way}`);
    }
  }
  expect(problems).toEqual([]);
});

// ── 2: zoomed in, the text is sharp ─────────────────────────────────────────

// Sharpness at 400 % of the fit: the Laplacian RMS of the screenshot's part of the text
// over that of the same part at the fit stretched to the size it has now, as a picture of
// it at the fit's density would be seen. A stage that draws the text again at the screen's
// density reads well above 1, one that stretches what it drew at the fit about 1. Measured
// (R5's C0, the DOM's text): 6.34 in the default window, 6.00 in CI's, 5.73 with the layers
// panel open; held above SHARP (by platform: limitOf).
const SHARP = { darwin: 3 };

test("2: zoomed in to 400 %, a text is as sharp as at the fit, not stretched", async () => {
  await open(photos.paper);
  await putLayers([text("sharp", { text: "Sharp edges", fontWeight: 700, fontSize: 70, x: 0.5, y: 0.5 })]);
  const fit = await viewShot();
  const fitBox = await hitBox("sharp");
  await zoomAt({ x: fitBox.x + fitBox.width / 2, y: fitBox.y + fitBox.height / 2 }, 4);
  const zoomed = await viewShot();
  const box = await hitBox("sharp");
  const s = await state();
  const { left, width, height } = s.stageBounds;
  // The part of the text on the stage now, as fractions of its box.
  const seen = {
    x0: Math.max(box.x, zoomed.box.x + left + 8), y0: Math.max(box.y, zoomed.box.y + 8),
    x1: Math.min(box.x + box.width, zoomed.box.x + left + width - 8), y1: Math.min(box.y + box.height, zoomed.box.y + height - 8),
  };
  expect(seen.x1 - seen.x0, "some of the text is on the stage").toBeGreaterThan(40);
  const u = { x0: (seen.x0 - box.x) / box.width, x1: (seen.x1 - box.x) / box.width, y0: (seen.y0 - box.y) / box.height, y1: (seen.y1 - box.y) / box.height };
  const now = onShot(zoomed, { x: seen.x0, y: seen.y0, width: seen.x1 - seen.x0, height: seen.y1 - seen.y0 });
  const then = onShot(fit, { x: fitBox.x + u.x0 * fitBox.width, y: fitBox.y + u.y0 * fitBox.height, width: (u.x1 - u.x0) * fitBox.width, height: (u.y1 - u.y0) * fitBox.height });
  const ofNow = crop(zoomed.raw, now);
  const thenPart = crop(fit.raw, then);
  const { data, info } = await sharp(thenPart.data, { raw: { width: then.w, height: then.h, channels: 4 } })
    .resize(now.w, now.h, { fit: "fill", kernel: "cubic" }).raw().toBuffer({ resolveWithObject: true });
  const stretched = { data, width: info.width, height: info.height };
  const ratio = laplacianRms(ofNow) / laplacianRms(stretched);
  note("2: zoom, the box's width now over at the fit, and the sharpness against the fit stretched", { zoom: round(s.viewTransform?.scale ?? 1, 3), widths: round(box.width / fitBox.width, 3), ratio: round(ratio, 3), size: [now.w, now.h] });
  expect(box.width / fitBox.width, "zoomed in about 4 times").toBeGreaterThan(3.5);
  expect(ratio).toBeGreaterThanOrEqual(limitOf("2", SHARP));
});

// ── 3: the stage's glow, shadow and outline are the file's ──────────────────

// The stage's screenshot against the saved file, over each layer's third of the output
// (INSET px in from its edges, the window C0 measured over), where either has ink: the mean
// difference, unmoved. The file is saved at the output's width on the screen (Export size, a
// width, as 173 saves it) and read as it is, neither resampled (R5's C4b, audit R5H-2), of a
// photo wider than any of these outputs (large: the size can be no larger than the photo's
// own) with mid's layers made as many times as large. Before C4b the file was mid's at its
// own size made as large as the screen's output (sharp's resize), held to 17, 8, 7 and in a
// frame 26, 12, 3: the resize, not the drawing, was most of that.
// Before C4 the DOM drew the stage, a few px off the file (C0 found the text best at [1, -2]
// device px in CI's window): C0 read 15.7, 3.0, 2.2 (outlined text, gradient text, sticker)
// at the best offset within 16 px in the default window, 19.4, 6.1, 5.0 in CI's, 16.0, 3.8,
// 2.2 with the layers panel open, held to 24 and 7.
// What is left, and so each limit's cause (R5's C4b, 2026-12-15, this Mac; outlined text,
// gradient text, sticker; the most of the three windows with half as much again to spare):
// - LIMIT, no frame: the stage has the output's corner where the layout has the photo, a
//   part of a px past a whole one (R5's plan 4.1), and puts each text's and sticker's picture
//   on a whole px of its canvas (layerRaster's wholePixel); the file has it on its own (0, 0).
//   Where the corner's part and a layer's own add past a half the two round a px apart. The
//   corner [0, 0.5] (default) read 0.03, 0.06, 0.33; [0.52, 0.45] (CI's, DPR 1, a px twice
//   the default's) 7.41, 4.06, 1.96; [0.2, 0] (panel) 0.32, 0.20, 0.37: 11.2, 6.1, 3.0.
//   GitHub's macOS VM gives CI's window 681 css px, not 684: [0.52, 0.95], 0.18, 2.18, 1.22.
// - FRAMED_LIMIT, in a frame (margins of FRAMED_PAD), until R5's C5b: the stage had the artboard on whole px
//   at the size the layout gives it, each side rounded, and draws the plan of the photo's
//   own size stretched to it; the file draws the plan at its width, on that width's own
//   lattice. That has the artboard a row taller where the layout's height rounds apart, its
//   photo too (edges on the stage and on the file, noted: bottom 1166 against 1167 in the
//   default window, 373 against 374 with the panel open, the same in CI's), and the layers
//   on the photo half a px lower: a px once put on whole px. Not only where the heights
//   round apart: 173's bar-id at 1440 × 892, DPR 2, has the two artboards the same size
//   and the model's words a row apart. Read 2.29, 1.17, 0.39 (default), 0.02, 0.05, 0.25
//   (CI's: the same rows), 0.03, 0.05, 1.13 (panel): 3.5, 1.8, 1.7.
// Against the save's plan and layers drawn at the screen's density where the stage has the
// output (renderPreviewAt; with no frame at the stage's own corner, a part of a px and all,
// drawnAtStage: R5's C4b, audit R5H-1), what the stage is drawn as, held to PLAN_LIMIT (as
// R5's plan has 181's case 4: a mean of 1 at most) in every window, framed or not: read 0.02
// to 0.18 (no frame), 0.02 to 0.06 and 0.16 to 0.18 for the sticker (in a frame). With no
// frame the layers drawn are the stage's own nodes (the view plan at the photo's own size):
// until 2026-12-16 they were the plan's at the scale's, sized for a target round(width) px
// wide, which read 0.03 to 0.39 here, and on a software canvas (CI's windows-latest; this
// Mac with --disable-gpu --disable-gpu-compositing) 1.19 for the gradient's glow, a CPU
// blur's window being a whole px (editorTestApi's previewAt). So this holds the stage to
// its own plan; how far that is from a save at the screen's size (on a software canvas a
// glow a px narrower) is LIMIT's, against the file. A break of the stage's own (its
// output's corner rounded to a whole px with no frame) read 1.19 for the sticker in CI's
// window, the texts unmoved (put on whole px either way), and 7.37 for the outlined text at
// 1024 × 684 (its corner's y 0.45 past a whole px, not 0.95). In a
// frame the case checks that the plan is drawn at the stage's size (`drawnAt`): with 5 %
// margins the plan drawn at the panel window's width was a row taller than the stage's
// artboard (FramedCanvas rounds the layout's height, renderPreviewAt the width's scale), and
// the plan resampled read 8.09 for the outlined text. Each layer's third is of the photo's
// box, the margins left out.
// By platform (limitOf): R4's first CI run saw the file's text unlike the page's on
// windows-latest, so its entry comes from the first CI run.
const INSET = 16;
const LIMIT = { darwin: { "fx-outlined": 11.2, "fx-gradient": 6.1, "fx-sticker": 3.0 } };
const PLAN_LIMIT = { darwin: 1 };
// In a frame: its margins, a share of the photo's short side, and the limits against the file.
const FRAMED_PAD = 0.03;
// From R5's C5b (the owner's 「按导出格子画」) the stage in a frame is the file's lattice at its
// width, the photo's edges the file's (checked above), and FRAMED_LIMIT's cause is gone: read
// 0.03, 0.06, 0.15 (default and the Mac mini's 1440 × 920), 0.02, 0.05, 0.17 (CI's and 684's),
// 0.03, 0.05, 0.19 (layers panel), 0.02, 0.05, 0.16 (a software canvas), 0.03, 0.05, 0.12
// (dpr 1.5): every reading below 0.5, so the plan's limit, PLAN_LIMIT's 1 (were 3.5, 1.8, 1.7).
const FRAMED_LIMIT = { darwin: { "fx-outlined": 1, "fx-gradient": 1, "fx-sticker": 1 } };

for (const framed of [false, true]) {
  const name = framed ? "3 in a frame" : "3";
  const k = LARGE;
  test(`${name}: text and a sticker with a glow, a shadow and an outline: the stage against the file and the plan`, async () => {
    test.setTimeout(120_000);
    await open(photos.large);
    if (framed) {
      await backdoor("setPad", { top: FRAMED_PAD, right: FRAMED_PAD, bottom: FRAMED_PAD, left: FRAMED_PAD });
      await expect.poll(async () => (await state()).board.size.pad.bottom).toBe(FRAMED_PAD);
    }
    const square = `data:image/png;base64,${(await sharp({ create: { width: 64, height: 64, channels: 4, background: "#303030" } }).png().toBuffer()).toString("base64")}`;
    // Mid's layers (C0's), each size `k` times as large on a photo as many times as large.
    const layers = [
      text("fx-outlined", { text: "Glow", fontWeight: 800, fontSize: 120 * k, x: 1 / 6, y: 0.5, strokeEnabled: true, strokeColor: "#101010", strokeWidth: 6 * k, fillColor: "#f0f0f0", ...glowOf(20 * k, 2), ...shadowOf(0, 24 * k, 8 * k) }),
      text("fx-gradient", { text: "Fade", fontWeight: 800, fontSize: 120 * k, x: 3 / 6, y: 0.5, fillMode: "gradient", ...glowOf(16 * k, 2), ...shadowOf(20 * k, 24 * k, 10 * k) }),
      {
        id: "fx-sticker", type: "image", src: square, natural: { w: 64, h: 64 }, scale: 0.08, anchor: { u: 5 / 6, v: 0.5 },
        rotation: 0, opacity: 100, outlineWidth: 16 * k, outlineColor: "#ffffff", outlineOpacity: 100, ...glowOf(16 * k, 3), ...shadowOf(30 * k, 30 * k, 10 * k),
      },
    ];
    await putLayers(layers);
    const limit = limitOf(name, framed ? FRAMED_LIMIT : LIMIT);
    const planLimit = limitOf(`${name} plan`, PLAN_LIMIT);
    await settle();
    const shot = await viewShot();
    const { outputRect: rect, outputContentRect: content, stageRect, stageLattice } = await state();
    // In a frame the stage is the export's lattice at its width (R5's C5b): W × H where
    // stageRect has it.
    if (framed) expect(stageLattice?.exact, "the stage on the export's lattice").toBe(true);
    const at = framed
      ? { x: Math.round(stageRect.x * shot.k), y: Math.round(stageRect.y * shot.k), w: stageLattice.W, h: stageLattice.H }
      : { x: Math.round(rect.x * shot.k), y: Math.round(rect.y * shot.k), w: Math.round(rect.width * shot.k), h: Math.round(rect.height * shot.k) };
    // The photo's box in the output's px: all of it with no frame.
    const photo = framed
      ? { x: Math.round((content.x - rect.x) * shot.k), y: Math.round((content.y - rect.y) * shot.k), w: Math.round(content.width * shot.k), h: Math.round(content.height * shot.k) }
      : { x: 0, y: 0, w: at.w, h: at.h };
    // The save's plan and layers as the stage draws them (renderPreviewAt): in a frame at the
    // output's size, its corner on a whole screen px as the stage puts it; with none where
    // the stage has the output, a part of a px and all (drawnAtStage).
    const plan = framed ? await drawnOnScreen() : await drawnAtStage(shot);
    const planned = plan.raw;
    const screen = crop(shot.raw, at);
    const atPlan = framed ? screen : crop(shot.raw, { x: plan.at.x, y: plan.at.y, w: plan.raw.width, h: plan.raw.height });
    // The file at the output's width on the screen (Export size, a width, as 173 saves it),
    // read as it is: drawn at the stage's size, neither resampled (R5's C4b, audit R5H-2).
    const doc = await backdoor("getDocument");
    doc.artboards[0].export.scale = { mode: "width", px: at.w };
    await backdoor("loadDocument", doc);
    await settle();
    const file = path.join(tmp, framed ? "fx-framed.png" : "fx.png");
    await backdoor("saveAs", file);
    await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
    const toasts = ctx.window.getByTestId("toast-card");
    for (let n = await toasts.count(); n > 0; n = await toasts.count()) await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
    const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const saved = { data, width: info.width, height: info.height };
    note(`${name}: the photo's box (output px); the output's size on the stage, the file's, the plan's as drawn`, {
      photo, output: [at.w, at.h], file: [saved.width, saved.height], plan: [plan.raw.width, plan.raw.height], drawnAt: plan.drawnAt ?? null, corner: plan.corner ?? null,
    });
    expect(saved.width, "the file at the output's width on the screen").toBe(at.w);
    // In a frame the stage is the file's lattice (R5's C5b): as high. Without one, within a px.
    if (framed) expect(saved.height, "and as high").toBe(at.h);
    else expect(Math.abs(saved.height - at.h), "and its height within a px").toBeLessThanOrEqual(1);
    // In a frame the stage draws the plan at its width one to one (the lattice), as
    // renderPreviewAt at that width does.
    if (framed) expect(plan.drawnAt, "the plan drawn at the stage's size, not resampled").toEqual([at.w, at.h]);
    // Where the photo's edges are past the output's corner, on the stage and on the file: in a
    // frame the same lattice, so the same place (before R5's C5b FRAMED_LIMIT's cause).
    if (framed) {
      const edges = { stage: edgesOf(screen, photo), file: edgesOf(saved, photo) };
      note(`${name}: the photo's edges (left, top, right, bottom) on the stage and on the file`, edges);
      for (const [i, side] of ["left", "top", "right", "bottom"].entries()) {
        expect(Math.abs(edges.stage[i] - edges.file[i]), `the photo's ${side} edge on the stage and on the file`).toBeLessThanOrEqual(0.1);
      }
    }
    for (const layer of layers) {
      // The mean difference of two pictures over the layer's third of the photo, INSET px
      // in, where either has ink (helpers/pixels.js's inkApart).
      const x0 = photo.x + Math.round((layer.anchor.u - 1 / 6) * photo.w) + INSET, x1 = photo.x + Math.round((layer.anchor.u + 1 / 6) * photo.w) - INSET;
      const third = { area: { x: x0, y: photo.y + INSET, w: x1 - x0, h: photo.h - 2 * INSET }, ground: MID };
      const [mean, fromPlan] = [inkApart(screen, saved, third), inkApart(atPlan, planned, third)];
      note(`${name} ${layer.id}: mean difference where there is ink, unmoved, from the file at the output's width and from the plan drawn where the stage has the output`, {
        mean: round(mean), plan: round(fromPlan), size: [at.w, at.h],
      });
      expect(mean, `${layer.id}, from the file`).toBeLessThanOrEqual(limit[layer.id]);
      expect(fromPlan, `${layer.id}, from the plan drawn`).toBeLessThanOrEqual(planLimit);
    }
  });
}

// ── 4: dragged wholly off the artboard ───────────────────────────────────────

// A layer grabbed at its middle and put down with its middle at `to`.
async function dragTo(id, to) {
  const from = await hitBox(id);
  await ctx.window.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps: 12 });
  await ctx.window.mouse.up();
  await backdoor("waitForRender");
}
// Clear of where the canvas snaps what is dragged (within 6 px), as 141 and 159 have it.
const CLEAR_OF_SNAP_PX = 16;

async function savedMagenta(name) {
  const file = path.join(tmp, `${name}.png`);
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  const toasts = ctx.window.getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let count = 0;
  for (let i = 0; i < data.length; i += 4) if (isMagenta(data[i], data[i + 1], data[i + 2])) count += 1;
  return { count, size: [info.width, info.height] };
}

// Off the artboard, wholly: seen on the stage where its hit box is, in no file (R5's 甲2:
// what is dragged off stays seen). A text on the photo with no margin stays the photo's
// (attached; 159); one of the user's own on an artboard with margins is the artboard's.
for (const how of ["attached to the photo", "on the artboard"]) {
  test(`4: a text ${how}, dragged wholly off the artboard, is seen on the stage and is in no file`, async () => {
    await wideStage(ctx.window); // its px are counted
    await open(photos.tall);
    const onBoard = how === "on the artboard";
    if (onBoard) {
      await backdoor("setPad", { top: 0.04, right: 0.04, bottom: 0.04, left: 0.04 });
      await expect.poll(async () => (await state()).board.size.pad.right).toBe(0.04);
    }
    // (As large on either: the photo is a portrait one, its width its shorter side.)
    const place = onBoard ? { at: await atPhoto(ctx.window, 0.7, 0.4) } : { x: 0.7, y: 0.4 };
    await putLayers([text("away", { text: "Away", fontSize: 80, fontWeight: 800, fillColor: MAGENTA, ...place })]);
    expect((await state()).artboardLayers.some(({ id }) => id === "away"), "on the artboard").toBe(onBoard);
    // Beside the artboard on the side with more of the stage, clear of where the canvas snaps
    // and wholly on the stage: in a small window a portrait photo leaves little room, and the
    // view is zoomed out for it.
    const view = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
    let s, board, room, side, width;
    for (let zoom = 1; ; zoom *= 0.7) {
      if (zoom < 1) await zoomAt({ x: board.x + board.w / 2, y: board.y + board.h / 2 }, zoom);
      s = await state();
      board = { x: view.x + s.outputRect.x, y: view.y + s.outputRect.y, w: s.outputRect.width, h: s.outputRect.height };
      const stage = { left: view.x + s.stageBounds.left, right: view.x + s.stageBounds.left + s.stageBounds.width };
      room = { right: stage.right - (board.x + board.w), left: board.x - stage.left };
      side = room.right >= room.left ? "right" : "left";
      ({ width } = await hitBox("away"));
      if (room[side] > width + 2 * CLEAR_OF_SNAP_PX || zoom < 0.3) break;
    }
    expect(room[side], `room ${side} of the artboard for the text`).toBeGreaterThan(width + 2 * CLEAR_OF_SNAP_PX);
    const to = side === "right" ? board.x + board.w + CLEAR_OF_SNAP_PX + width / 2 : board.x - CLEAR_OF_SNAP_PX - width / 2;
    await dragTo("away", { x: to, y: board.y + board.h * 0.4 });
    await settle();
    const box = await hitBox("away");
    if (side === "right") expect(box.x, `${JSON.stringify(box)} right of the artboard's right at ${board.x + board.w}`).toBeGreaterThan(board.x + board.w);
    else expect(box.x + box.width, `${JSON.stringify(box)} left of the artboard's left at ${board.x}`).toBeLessThan(board.x);
    const after = await state();
    expect(after.attachedLayers.includes("away"), "the photo's still").toBe(!onBoard);
    const shot = await viewShot();
    const ink = inkBox(shot, onShot(shot, box, 4), isMagenta);
    note(`4 ${how}: on the stage, its ink and its hit box`, { ink, box });
    // Its ink fills about 28 % of its hit box (C0, each window): a fifth at least.
    expect(ink?.count ?? 0, "seen on the stage").toBeGreaterThan(0.2 * box.width * box.height * shot.k ** 2);
    const inside = sides(box);
    expect(ink.x, "where its hit box is").toBeGreaterThanOrEqual(inside.left - HANG);
    expect(ink.x + ink.width, "where its hit box is").toBeLessThanOrEqual(inside.right + HANG);
    const saved = await savedMagenta(`off-${onBoard ? "board" : "photo"}`);
    note(`4 ${how}: magenta pixels in the file`, saved);
    expect(saved.count, "in no file").toBe(0);
  });
}

// The same of a text behind the subject (R5's C4b; the owner's 甲2): the photo's right half
// near, the text on it, hidden there. Dragged half off the artboard its part off it is seen,
// and dragged wholly off, all of it: nothing hides it off the photo. Up to C4b's fix the
// layer canvas cut it at the artboard's edge (none of it seen past it).
test("4b: a text behind the subject dragged half off the artboard, then wholly, is seen off it on the stage and is in no file", async () => {
  test.setTimeout(90_000);
  await wideStage(ctx.window); // its px are counted
  await open(photos.tall);
  await backdoor("loadTestDepth", await nearOnTheRight(FIELD));
  await putLayers([text("behind-off", { text: "Away", fontSize: 80, fontWeight: 800, fillColor: MAGENTA, x: 0.7, y: 0.4, occlusion: 0.5 })]);
  await expect.poll(async () => !!(await backdoor("getLayerMask", "behind-off")), { timeout: 15_000 }).toBe(true);
  const view = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
  let s, board, room, side, width;
  for (let zoom = 1; ; zoom *= 0.7) {
    if (zoom < 1) await zoomAt({ x: board.x + board.w / 2, y: board.y + board.h / 2 }, zoom);
    s = await state();
    board = { x: view.x + s.outputRect.x, y: view.y + s.outputRect.y, w: s.outputRect.width, h: s.outputRect.height };
    const stage = { left: view.x + s.stageBounds.left, right: view.x + s.stageBounds.left + s.stageBounds.width };
    room = { right: stage.right - (board.x + board.w), left: board.x - stage.left };
    side = room.right >= room.left ? "right" : "left";
    ({ width } = await hitBox("behind-off"));
    if (room[side] > width + 2 * CLEAR_OF_SNAP_PX || zoom < 0.3) break;
  }
  expect(room[side], `room ${side} of the artboard for the text`).toBeGreaterThan(width + 2 * CLEAR_OF_SNAP_PX);
  const edge = side === "right" ? board.x + board.w : board.x;
  const behindDrawn = async (how) => {
    const [node] = nodesOf(await layerCanvas(), "behind-off");
    expect(node, `${how}: composed behind the subject and drawn`).toEqual(expect.objectContaining({ occluded: true, drawn: true }));
  };

  // Half off: its middle on the artboard's edge.
  await dragTo("behind-off", { x: edge, y: board.y + board.h * 0.4 });
  await settle();
  let box = await hitBox("behind-off");
  expect(box.x < edge && box.x + box.width > edge, `${JSON.stringify(box)} across the artboard's ${side} at ${edge}`).toBe(true);
  await behindDrawn("half off");
  let shot = await viewShot();
  // Off the artboard, a css px clear of its edge.
  const off = side === "right"
    ? { x: edge + 1, y: box.y, width: box.x + box.width - edge - 1, height: box.height }
    : { x: box.x, y: box.y, width: edge - 1 - box.x, height: box.height };
  const offInk = inkBox(shot, onShot(shot, off), isMagenta);
  note("4b half off: its ink off the artboard, and the part of its hit box there", { ink: offInk, off });
  // 4's text's ink fills about 28 % of its hit box: a tenth of the part off at least.
  expect(offInk?.count ?? 0, "its part off the artboard seen").toBeGreaterThan(0.1 * off.width * off.height * shot.k ** 2);

  // Wholly off, as 4.
  const to = side === "right" ? edge + CLEAR_OF_SNAP_PX + width / 2 : edge - CLEAR_OF_SNAP_PX - width / 2;
  await dragTo("behind-off", { x: to, y: board.y + board.h * 0.4 });
  await settle();
  box = await hitBox("behind-off");
  if (side === "right") expect(box.x, `${JSON.stringify(box)} right of the artboard's right at ${edge}`).toBeGreaterThan(edge);
  else expect(box.x + box.width, `${JSON.stringify(box)} left of the artboard's left at ${edge}`).toBeLessThan(edge);
  await behindDrawn("wholly off");
  shot = await viewShot();
  const ink = inkBox(shot, onShot(shot, box, 4), isMagenta);
  note("4b wholly off: on the stage, its ink and its hit box", { ink, box });
  expect(ink?.count ?? 0, "seen on the stage").toBeGreaterThan(0.2 * box.width * box.height * shot.k ** 2);
  const inside = sides(box);
  expect(ink.x, "where its hit box is").toBeGreaterThanOrEqual(inside.left - HANG);
  expect(ink.x + ink.width, "where its hit box is").toBeLessThanOrEqual(inside.right + HANG);
  const saved = await savedMagenta("behind-off");
  note("4b: magenta pixels in the file", saved);
  expect(saved.count, "in no file").toBe(0);
  await clearLayers(ctx.window);
});

// ── 5: a hidden layer ────────────────────────────────────────────────────────

test("5: a hidden layer has no pixels on the stage", async () => {
  await open(photos.paper);
  await putLayers([text("hidden", { text: "Hidden", fontSize: 140, fontWeight: 800, fillColor: MAGENTA, x: 0.5, y: 0.5 })]);
  // Clear of the cards and the bars, whose colours are their own.
  const stage = await stageClear();
  const all = async () => {
    const shot = await viewShot();
    return inkBox(shot, onShot(shot, stage), isMagenta)?.count ?? 0;
  };
  const shown = await all();
  expect(shown, "seen before it is hidden").toBeGreaterThan(500);
  await backdoor("setLayerFields", ["hidden"], { visible: false });
  await settle();
  const hidden = await all();
  note("5: magenta pixels on the stage, shown and hidden", { shown, hidden });
  expect(hidden).toBe(0);
});

// ── 6: a handwriting on the artboard ─────────────────────────────────────────

// Through the modal, asked for from a text's panel, whose place it takes (24-handwriting's
// addHandwriting).
async function addHandwriting(words) {
  const before = (await state()).leaves.map(({ id }) => id);
  const added = async () => (await state()).leaves.filter(({ id }) => !before.includes(id));
  await insertText(ctx.window);
  await ctx.window.getByTestId("text-handwriting").click();
  await ctx.window.getByTestId("handwriting-text-input").fill(words);
  await ctx.window.getByTestId("handwriting-generate").click();
  await expect(ctx.window.getByTestId("handwriting-candidate-0")).toBeVisible({ timeout: 30_000 });
  await ctx.window.getByTestId("handwriting-add").click();
  await expect.poll(async () => (await added()).map(({ type }) => type)).toEqual(["image"]);
  return (await added())[0].id;
}

// Its hit box is the box round its ink, as the picture it is drawn from is its ink (R4:
// handwriting by its ink, TextCanvas.stickerShape): the matte crops the generation to its
// ink with a margin of 1.5 % of the generation's long side (render/handwritingMatte.js),
// the same all round. So the ink's box is the hit box less one margin, each side within
// EDGE css px of the others (measured, C0: the annotations), the margin a small part of
// the box.
const EDGE = 2;
const MARGIN_OF_BOX = 0.15;

test("6: a handwriting on the artboard is hit where its ink is", async () => {
  test.setTimeout(90_000);
  await wideStage(ctx.window); // its strokes' thin ends are seen by their px
  await open(photos.paper, "artboard");
  await backdoor("setPad", { bottom: 0.3 });
  await expect.poll(async () => (await state()).board.size.pad.bottom).toBe(0.3);
  await ctx.window.locator('[data-bg-color="#000000"]').click();
  await expect.poll(async () => (await state()).board.fill?.color ?? null).toBe("#000000");
  await openTool(ctx.window, "none");
  const id = await addHandwriting("墨迹的框");
  await backdoor("waitForRender");
  // Into the middle of the black margin below the photo.
  const s = await state();
  const view = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
  const photoBottom = view.y + s.outputContentRect.y + s.outputContentRect.height;
  const boardBottom = view.y + s.outputRect.y + s.outputRect.height;
  await dragTo(id, { x: view.x + s.outputRect.x + s.outputRect.width / 2, y: (photoBottom + boardBottom) / 2 });
  await backdoor("selectLayers", []);
  await settle();
  expect((await state()).artboardLayers.some((layer) => layer.id === id && layer.kind === "own"), "on the artboard").toBe(true);
  const hit = await hitBox(id);
  const shot = await viewShot();
  // White ink on the black margin, the box grown into the margin only.
  const ink = inkBox(shot, onShot(shot, hit, 12), (r, g, b) => Math.min(r, g, b) > 60);
  expect(ink, "its ink on the stage").not.toBe(null);
  const [h, i] = [sides(hit), sides(ink)];
  const inside = { left: i.left - h.left, top: i.top - h.top, right: h.right - i.right, bottom: h.bottom - i.bottom };
  const margin = (inside.left + inside.top + inside.right + inside.bottom) / 4;
  note("6: the ink's box inside the hit box by (css px), and the hit box", { ...Object.fromEntries(Object.entries(inside).map(([k, v]) => [k, round(v)])), hit });
  for (const [side, by] of Object.entries(inside)) expect(Math.abs(by - margin), `the ink's ${side} a margin in from the box's`).toBeLessThanOrEqual(EDGE);
  expect(margin, "a margin, not a box of another shape").toBeGreaterThanOrEqual(-EDGE);
  expect(margin).toBeLessThanOrEqual(MARGIN_OF_BOX * Math.max(hit.width, hit.height));
});

// ── 7: left- and right-aligned lines, the stage's against the file's ────────────

// The box round what `is` says in `raw` (RGBA) within `area` (its px): px, or null.
function inkOf(raw, area, is) {
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let y = area.y; y < area.y + area.h; y++) for (let x = area.x; x < area.x + area.w; x++) {
    const i = (y * raw.width + x) * 4;
    if (!is(raw.data[i], raw.data[i + 1], raw.data[i + 2])) continue;
    l = Math.min(l, x); t = Math.min(t, y); r = Math.max(r, x + 1); b = Math.max(b, y + 1);
  }
  return l === Infinity ? null : { left: l, top: t, right: r, bottom: b };
}

// R5's C1: the file's left- and right-aligned lines where the stage's are. Before it the
// file had a left-aligned block a whole block to the right of the stage's and a right-
// aligned one to the left (alignOffsetX's sign, since c2fa1caa), and every line 0.06 to
// 0.13 em higher. Each block's ink in its half of the output, in css px of the stage.
// Across, this bites by about 142 css px. Up and down the lines drawn 0.068 em higher, about
// where C0 drew them, read 2.6 css px in the default window. 28's capitals hold the baseline.
// The mean of the stage at five widths: the stage and the file each round the font's height and
// each baseline to a whole px, and at DPR 1 what that comes to goes back and forth with the
// width of the stage: over 34 windows 6 px apart, on Windows, between -1.24 and 2.31 css px at
// one, between -0.14 and 1.52 in the mean of five.
const WIDTHS = [0, 6, 12, 18, 24]; // px narrower than the window is
test("7: two lines aligned left and two aligned right: the stage's ink box against the file's within 2 css px, over five widths of it", async () => {
  await open(photos.paper);
  await putLayers([
    text("left", { text: "Left\nside words", align: "left", fontWeight: 700, fillColor: MAGENTA, x: 0.3, y: 0.35 }),
    text("right", { text: "Right\nside words", align: "right", fontWeight: 700, fillColor: MAGENTA, x: 0.7, y: 0.7 }),
  ]);
  const file = path.join(tmp, "aligned.png");
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  const saved = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const fileRaw = { data: saved.data, width: saved.info.width, height: saved.info.height };
  const view = ctx.window.locator("[data-editor-viewport]");
  const halves = { left: [0, 0.5], right: [0.5, 1] }; // each in its half of the output, across
  const read = { left: [], right: [] };
  const [width, height] = await (await ctx.app.browserWindow(ctx.window)).evaluate((win) => win.getSize());
  for (const less of WIDTHS) {
    await atWindowSize(ctx, [width - less, height], async () => {
      await stageSettled();
      const box = await view.boundingBox();
      const shot = await sharp(await captureElement(ctx.app, ctx.window, view)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const raw = { data: shot.data, width: shot.info.width, height: shot.info.height };
      const k = raw.width / box.width;
      const o = (await state()).outputRect;
      const f = o.width / fileRaw.width; // css px a file px
      for (const [id, half] of Object.entries(halves)) {
        const stage = inkOf(raw, { x: Math.round((o.x + half[0] * o.width) * k), y: Math.round(o.y * k), w: Math.round(0.5 * o.width * k), h: Math.round(o.height * k) }, isMagenta);
        const inFile = inkOf(fileRaw, { x: Math.round(half[0] * fileRaw.width), y: 0, w: Math.round(0.5 * fileRaw.width), h: fileRaw.height }, isMagenta);
        expect(stage, `${id}: ink on the stage`).not.toBe(null);
        expect(inFile, `${id}: ink in the file`).not.toBe(null);
        read[id].push(Object.fromEntries(Object.keys(stage).map((s) => (
          [s, inFile[s] * f - (stage[s] / k - (s === "left" || s === "right" ? o.x : o.y))]))));
      }
    });
  }
  const problems = [];
  for (const [id, each] of Object.entries(read)) {
    note(`7 ${id}: the file's ink box from the stage's at each width (css px)`, each.map((apart) => Object.values(apart).map((v) => round(v))));
    for (const s of Object.keys(each[0])) {
      const mean = round(each.reduce((sum, apart) => sum + apart[s], 0) / each.length);
      if (Math.abs(mean) > 2) problems.push(`${id}: ${s} ${mean} css px apart`);
    }
  }
  expect(problems).toEqual([]);
});

// ── 8 to 12: the layer canvas (R5's C4) ─────────────────────────────────────

const layerCanvas = () => backdoor("getLayerCanvas");
// A depth field's side (12, 16): far on its left half, near on its right.
const FIELD = 64;
const nodesOf = (stats, id) => stats?.nodes.filter((node) => node.id === id) ?? [];
// A picture of one colour, `size` px square, as a data URL.
async function squareOf(color, size = 64) {
  return `data:image/png;base64,${(await sharp({ create: { width: size, height: size, channels: 4, background: color } }).png().toBuffer()).toString("base64")}`;
}
// A selected layer's bottom right handle (SelectionHandles' last resize handle).
const cornerOf = (id) => ctx.window.locator(`[data-editor-layer-wrapper="${id}"] [data-selection-handle="resize"]`).last();
// A pointer gesture from the middle of `box` by (dx, dy) css px, in `steps`, with the layer
// canvas's composes traced from its start to its end (traceLayerCanvas): each node's size
// before it, and what the canvas was asked to draw while it went on, and when.
async function traced(box, dx, dy, steps) {
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await ctx.window.mouse.move(from.x, from.y);
  const { sizes } = await backdoor("traceLayerCanvas", true);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(from.x + dx, from.y + dy, { steps });
  await ctx.window.mouse.up();
  return Object.assign(await backdoor("traceLayerCanvas", false), { sizes });
}

// R5's 乙6: a node held while its size changes is made at its size once it has been still
// STILL_MS (stageLattice's RESIZE_SETTLE_MS), whether the gesture is over or not: the
// plan's "停 150 ms 后恰好 1" for each stop. Playwright's steps are ms apart, but a slow
// machine can leave more than that between two: CI run 50122456336 (GitHub's macOS VM) made
// the sticker at one of its sizes before the last (its note does not say which), then at
// its last; 200 ms between two steps by hand reads the same, and so does the renderer
// stalled that long (the hold is timed by its clock). So each compose traced is read by its
// own time: one STILL_MS or more after the size it is drawn at came (the size it had before:
// long still) is not held, and the first such at a size makes that size's picture; every
// other is held and makes none, the composes its size changed in among them, whatever the
// pauses. Once still, it is made at its last size, unless it was there already. With no
// such pause (the steps ms apart): held at every compose, nothing made while it goes, one
// picture once still, as before.
const STILL_MS = 150;
function holdsOf(composes, id) {
  let [size, since, made, madeAt] = [composes.sizes[id], -Infinity, 0, composes.sizes[id]];
  return composes.map(({ sizes, time }) => {
    if (sizes[id] !== size) [size, since] = [sizes[id], time];
    const still = time - since >= STILL_MS;
    if (still && size !== madeAt) [made, madeAt] = [made + 1, size];
    return { still, made, ms: time - since };
  });
}
// `name`'s problems: a compose held that was still, or not held that was not; the pictures
// made by a compose other than the sizes it was still at by then; in all, once still, other
// than those and its last.
function heldProblems(name, id, composes, before, after) {
  const reads = holdsOf(composes, id);
  const problems = [];
  composes.forEach((c, i) => {
    const held = c.held === true || !!c.held?.includes(id);
    const { still, made, ms } = reads[i];
    if (held === still) problems.push(`${name}: compose ${i} ${held ? "held" : "not held"}, ${round(ms)} ms after its size came`);
    if (c.rasters - before !== made) problems.push(`${name}: compose ${i} made ${c.rasters - before} by then, not ${made}`);
  });
  const all = (reads.at(-1)?.made ?? 0) + (reads.at(-1)?.still ? 0 : 1);
  if (after - before !== all) problems.push(`${name}: ${after - before} made in all, not ${all}`);
  return { problems, still: reads.filter((r) => r.still).map((r) => round(r.ms)) };
}

// R5's 4.2 and 乙6: a node's picture is made for what it looks like at a size, not for
// where it is. Dragged, a text is made never, nor once it is let go of. A sticker with a
// 16 px outline resized is drawn from the picture it had, stretched, while its size
// changes, and made at its size once it has been still 150 ms (holdsOf). A plain text
// resized is made at once at each size it is composed at (the trace: each compose's sizes),
// and no more once it stops. A text with a glow resized by its handle is held as the
// sticker is, since C4's bench (risk 18's fallback, holdTextResize: one with a shadow and a
// glow made at each size it went through was 1.6 ms an event over C0 at the fit, G15).
test("8: a drag makes no picture; a sticker with an outline and a text with a glow resized are held as they go, made once still; a plain text at each size it had", async () => {
  test.setTimeout(90_000);
  await open(photos.paper);
  const outlined = {
    id: "outlined", type: "image", src: await squareOf("#303030"), natural: { w: 64, h: 64 }, scale: 0.08, anchor: { u: 0.7, v: 0.5 },
    rotation: 0, opacity: 100, outlineWidth: 16, outlineColor: "#ffffff", outlineOpacity: 100,
  };
  await putLayers([
    text("moved", { text: "Moved", fontSize: 90, x: 0.3, y: 0.3 }), outlined,
    text("glowing", { text: "Glow", fontSize: 90, x: 0.3, y: 0.7, ...glowOf(16, 2) }),
  ]);
  const problems = [];

  // Dragged.
  let before = (await layerCanvas()).rasters;
  const from = await hitBox("moved");
  const dragged = await traced(from, 60, 40, 10);
  await settle();
  const to = await hitBox("moved");
  const afterDrag = (await layerCanvas()).rasters;
  note("8 drag: composes, the pictures made in them and once still, the hit box moved by (css px)", {
    composes: dragged.length, during: dragged.length ? dragged.at(-1).rasters - before : null, after: afterDrag - before,
    moved: [round(to.x - from.x), round(to.y - from.y)],
  });
  expect(Math.hypot(to.x - from.x, to.y - from.y), "it was dragged").toBeGreaterThan(40);
  expect(dragged.length, "drawn as it went").toBeGreaterThan(2);
  if (dragged.some((c) => c.rasters !== before)) problems.push("drag: a picture made while it went");
  if (afterDrag !== before) problems.push(`drag: ${afterDrag - before} made once it was let go of`);

  // The sticker with an outline, resized.
  await backdoor("selectLayers", ["outlined"]);
  await settle();
  before = (await layerCanvas()).rasters;
  // As far as keeps it off the corner of the text beside it in a small window: what lies
  // over a layer is over its handles too.
  const resized = await traced(await cornerOf("outlined").boundingBox(), 16, 16, 8);
  const scales = [...new Set(resized.map((c) => c.sizes.outlined))];
  await settle();
  const afterResize = (await layerCanvas()).rasters;
  const sticker = heldProblems("sticker", "outlined", resized, before, afterResize);
  note("8 sticker: composes, its scales, held, the ms after its size came of each still, the pictures made while it was resized and once still", {
    composes: resized.length, scales: scales.map((v) => round(v, 4)), held: resized.filter((c) => c.held === true || c.held?.includes("outlined")).length,
    still: sticker.still, during: resized.length ? resized.at(-1).rasters - before : null, after: afterResize - before,
  });
  expect(scales.length, "resized as it went").toBeGreaterThan(2);
  problems.push(...sticker.problems);

  // The text, resized.
  await backdoor("selectLayers", ["moved"]);
  await settle();
  before = (await layerCanvas()).rasters;
  const startSize = leafOf(await state(), "moved").fontSize;
  const grown = await traced(await cornerOf("moved").boundingBox(), 40, 30, 8);
  // Those it had not been at before: the one it was at was made.
  const sizes = [...new Set(grown.map((c) => c.sizes.moved))].filter((size) => size !== grown.sizes.moved);
  await settle();
  const afterGrow = (await layerCanvas()).rasters;
  const during = grown.length ? grown.at(-1).rasters - before : 0;
  const endSize = leafOf(await state(), "moved").fontSize;
  note("8 text: composes, the sizes it was composed at (on the output), held, the pictures made while it was resized and once still; its font size before and after", {
    composes: grown.length, sizes: sizes.map((v) => round(v, 3)), held: grown.filter((c) => c.held === true || c.held?.includes("moved")).length,
    during, after: afterGrow - before, fontSize: [startSize, endSize],
  });
  expect(sizes.length, "resized as it went").toBeGreaterThan(1);
  if (during !== sizes.length) problems.push(`text: ${during} made while it was resized, for ${sizes.length} sizes`);
  if (afterGrow - before !== during) problems.push(`text: ${afterGrow - before - during} more made once it was still`);

  // The text with a glow, resized.
  await backdoor("selectLayers", ["glowing"]);
  await settle();
  before = (await layerCanvas()).rasters;
  const glowed = await traced(await cornerOf("glowing").boundingBox(), 40, 30, 8);
  const glowSizes = [...new Set(glowed.map((c) => c.sizes.glowing))].filter((size) => size !== glowed.sizes.glowing);
  await settle();
  const afterGlow = (await layerCanvas()).rasters;
  const glow = heldProblems("text with a glow", "glowing", glowed, before, afterGlow);
  note("8 text with a glow: composes, the sizes it was composed at (on the output), held, the ms after its size came of each still, the pictures made while it was resized and once still", {
    composes: glowed.length, sizes: glowSizes.map((v) => round(v, 3)), held: glowed.filter((c) => c.held === true || c.held?.includes("glowing")).length,
    still: glow.still, during: glowed.length ? glowed.at(-1).rasters - before : null, after: afterGlow - before,
  });
  expect(glowSizes.length, "resized as it went").toBeGreaterThan(1);
  problems.push(...glow.problems);
  expect(problems).toEqual([]);
});

// A group less than fully opaque is drawn as one, on a canvas of its own (docs/edit-document.md
// 5.3): put where it is while all of it is dragged, and by a part of a px drawn again once it
// has been still STILL_MS. A pause that long within the drag draws it again too (each compose
// traced says when it was); with none, never. One of what is in it dragged by itself is drawn
// on that canvas anew, once a compose at most. No picture of a layer is made by either.
test("8b: a group at 50 % dragged is drawn from the canvas it has; one of its layers dragged, on it once a move", async () => {
  test.setTimeout(90_000);
  await open(photos.paper);
  await putLayers([
    text("a", { text: "Over", fontSize: 120, x: 0.3, y: 0.3 }), text("b", { text: "lapping", fontSize: 90, x: 0.36, y: 0.34, ...glowOf(16, 2) }),
    { id: "c", type: "image", src: await squareOf("#303030"), natural: { w: 64, h: 64 }, scale: 0.08, anchor: { u: 0.42, v: 0.42 }, rotation: 0, opacity: 100 },
    text("beside", { x: 0.75, y: 0.7 }),
  ]);
  const doc = await backdoor("getDocument");
  const [board] = doc.artboards;
  const { children } = board.children.find((node) => node.id === board.driver);
  const inIt = children.splice(children.findIndex((node) => node.id === "a"), 3);
  expect(inIt.map((node) => node.id)).toEqual(["a", "b", "c"]);
  children.unshift({ id: "g", type: "group", kind: "group", name: null, visible: true, locked: false, opacity: 50, blend: "normal", children: inIt });
  await backdoor("loadDocument", doc);
  await settle();
  const ids = ["a", "b", "c"];
  const places = async () => Promise.all(ids.map(hitBox));
  const wentBy = (from, to) => to.map((box, i) => [round(box.x - from[i].x, 1), round(box.y - from[i].y, 1)]);
  // How many times it was drawn at each compose, and those a pause of STILL_MS came before.
  const drawnAt = (composes, before) => composes.map((c, i) => c.groupComposes - (i ? composes[i - 1].groupComposes : before));
  const pauses = (composes) => composes.filter((c, i) => i && c.time - composes[i - 1].time >= STILL_MS - 1).length;

  // All of it, by one of them.
  let [before, from] = [await layerCanvas(), await places()];
  expect(before.groupComposes, "it is drawn as one").toBeGreaterThan(0);
  let composes = await traced(from[1], 63, 41, 10);
  await settle();
  let after = await layerCanvas();
  let went = wentBy(from, await places());
  let drawn = drawnAt(composes, before.groupComposes);
  note("8b the group: composes, the group's canvas drawn at each and once still, pauses, how far each layer went (css px)", {
    composes: composes.length, during: drawn, after: after.groupComposes - before.groupComposes, pauses: pauses(composes), went,
  });
  expect(await backdoor("getState").then((s) => [...s.selectedIds])).toEqual(["g"]);
  expect(composes.length, "drawn as it went").toBeGreaterThan(2);
  expect(Math.hypot(...went[0]), "it was dragged").toBeGreaterThan(40);
  for (const way of went) expect(Math.hypot(way[0] - went[0][0], way[1] - went[0][1]), "all of it").toBeLessThan(0.5);
  const during = composes.at(-1).groupComposes - before.groupComposes;
  expect(during, "drawn again only where it stood still").toBeLessThanOrEqual(pauses(composes));
  expect(after.groupComposes - before.groupComposes - during, "once at most when it stopped").toBeLessThanOrEqual(1);
  expect(after.rasters, "no picture of a layer").toBe(before.rasters);

  // One of them.
  await backdoor("selectLayers", ["c"]);
  await settle();
  [before, from] = [await layerCanvas(), await places()];
  composes = await traced(from[2], -47, 38, 10);
  await settle();
  after = await layerCanvas();
  went = wentBy(from, await places());
  drawn = drawnAt(composes, before.groupComposes);
  note("8b one of its layers: composes, the group's canvas drawn at each and once still, how far each layer went (css px)", {
    composes: composes.length, during: drawn, after: after.groupComposes - before.groupComposes, went,
  });
  expect([went[0], went[1]]).toEqual([[0, 0], [0, 0]]);
  expect(Math.hypot(...went[2]), "it was dragged").toBeGreaterThan(40);
  expect(Math.max(...drawn), "the group once a compose").toBe(1);
  expect(after.rasters, "no picture of a layer").toBe(before.rasters);
});

// R5's plan 4.4: a text dragged from the photo into a margin changes hands (141) as it goes.
// At every frame the layer canvas has drawn it once, its block where its hit box is.
const NODE_AT_HIT = 1; // css px

test("9: a text dragged into a margin: at every frame drawn once, where its hit box is", async () => {
  test.setTimeout(90_000);
  await open(photos.paper);
  await backdoor("setPad", { bottom: 0.5 });
  await expect.poll(async () => (await state()).board.size.pad.bottom).toBe(0.5);
  await putLayers([text("words", { text: "Margin", fontSize: 90, fillColor: MAGENTA, x: 0.5, y: 0.85 })]);
  expect((await state()).attachedLayers).toEqual(["words"]);
  const s = await state();
  const view = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
  const photoBottom = view.y + s.outputContentRect.y + s.outputContentRect.height;
  const boardBottom = view.y + s.outputRect.y + s.outputRect.height;
  const from = await hitBox("words");
  // Into the margin, clear of where the canvas snaps (its middle line and the edges).
  const to = { x: from.x + from.width / 2 + 24, y: (photoBottom + boardBottom) / 2 + 14 };
  await ctx.window.evaluate(() => {
    const seen = { frames: [], on: true };
    const tick = () => {
      if (!seen.on) return;
      const hit = document.querySelector('[data-editor-layer-wrapper="words"] > div')?.getBoundingClientRect();
      const stats = window.__afterframeTest.getLayerCanvas();
      seen.frames.push({
        hit: hit ? { x: hit.x, y: hit.y, width: hit.width, height: hit.height } : null,
        nodes: stats?.nodes.filter((node) => node.id === "words").map(({ box, drawn }) => ({ box, drawn })) ?? null,
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window.__layerFrames = seen;
  });
  await ctx.window.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(to.x, to.y, { steps: 24 });
  await ctx.window.mouse.up();
  await settle();
  const frames = await ctx.window.evaluate(() => {
    window.__layerFrames.on = false;
    return window.__layerFrames.frames;
  });
  const after = await state();
  expect(after.artboardLayers.some((layer) => layer.id === "words" && layer.kind === "own"), "the artboard's now").toBe(true);
  const problems = [];
  let most = 0;
  for (const [i, { hit, nodes }] of frames.entries()) {
    if (!hit) continue;
    if (nodes?.length !== 1 || !nodes[0].drawn) {
      problems.push(`frame ${i}: drawn ${nodes?.filter((node) => node.drawn).length ?? 0} times`);
      continue;
    }
    const { box } = nodes[0];
    const off = Math.max(...Object.keys(sides(hit)).map((side) => Math.abs(sides(box)[side] - sides(hit)[side])));
    most = Math.max(most, off);
    if (off > NODE_AT_HIT) problems.push(`frame ${i}: its block ${round(off)} css px from its hit box`);
  }
  note("9: frames looked at, the most a block was from its hit box (css px)", { frames: frames.length, most: round(most) });
  expect(frames.length, "frames as it went").toBeGreaterThan(10);
  expect(problems).toEqual([]);
});

// R5's plan 4.2 (丙16): a sticker whose picture has not come is not drawn, and is drawn
// when it has (the layer canvas loads it, LayerCanvas's loadStickers). Its picture a file
// of some MB: it is still coming when the layers are first drawn.
test("10: a sticker whose picture comes late is not drawn, then drawn when it comes", async () => {
  test.setTimeout(90_000);
  await open(photos.paper);
  const file = path.join(tmp, "late-sticker.png");
  await sharp({ create: { width: 2400, height: 1600, channels: 4, background: "#ff00ff" } })
    .composite([{ input: { create: { width: 2400, height: 1600, channels: 4, noise: { type: "gaussian", mean: 128, sigma: 60 } } }, blend: "multiply" }])
    .png({ compressionLevel: 1 }).toFile(file);
  const late = {
    id: "late", type: "image", src: file, natural: { w: 2400, h: 1600 }, scale: 0.3, anchor: { u: 0.5, v: 0.5 },
    rotation: 0, opacity: 100,
  };
  // From the commit the layers are put in until it is drawn, as each draw had it.
  const seen = await ctx.window.evaluate(async (layer) => {
    const t = window.__afterframeTest;
    const records = [];
    t.putLayers([layer]);
    const start = performance.now();
    while (performance.now() - start < 15_000) {
      const node = t.getLayerCanvas()?.nodes.find((n) => n.id === layer.id);
      if (node && (!records.length || records.at(-1).drawn !== node.drawn)) records.push({ drawn: node.drawn, at: Math.round(performance.now() - start) });
      if (node?.drawn) break;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return records;
  }, late);
  await backdoor("selectLayers", []);
  await settle();
  note("10: whether it was drawn, from the layers put in (ms)", seen);
  expect(seen[0], "first not drawn").toEqual(expect.objectContaining({ drawn: false }));
  expect(seen.at(-1), "then drawn").toEqual(expect.objectContaining({ drawn: true }));
  const hit = await hitBox("late");
  const shot = await viewShot();
  const ink = inkBox(shot, onShot(shot, hit), (r, g, b) => r > b - 30 && r > 60 && g < r - 40);
  expect(ink?.count ?? 0, "its pixels on the stage where its hit box is").toBeGreaterThan(0.5 * hit.width * hit.height * shot.k * shot.k);
});

// R5's plan 4.2: a text whose font has not loaded is drawn in the face standing in for it,
// and made again when the font has come (the fonts' loadingdone); none of what is kept
// then is of the face that stood in (provisional), and its ink is as wide as the plan
// draws it: in a frame (the stage puts the output's corner on a whole px there, as the
// plan's), and with none (R5's C4b, audit R5H-1: the plan drawn where the stage has the
// output, a part of a px and all, drawnAtStage). A font menu opened (its previews load
// fonts: loadingdone) makes nothing again (in a frame). Inter at 100 and at 200, faces
// nothing else here uses.
const LATE_FONT = { fontFamily: "Inter", fontWeight: 100 };
const LATE_UNFRAMED = { fontFamily: "Inter", fontWeight: 200 };
// How far the ink of a text on the stage may be from as wide as the plan draws it (11, 15:
// measured with 15).
const INK_WIDTH = 0.5;
// As wide is not in its face, with no frame (2026-12-16): "Late face" in the face that
// stands in for Inter here (sans-serif: Helvetica on macOS) has its ink 162 px wide at CI's
// 40 px, as Inter's 200 has. A build that never made it again in its face (layerCompositor's
// `provisional` always false) read 162 and 162 there and passed; the default window caught
// it (277.5 against 275.5), the panel's did not (88.5 against 88). So the stage's words are
// held to the plan's glyph for glyph too: the mean difference over the text's box where
// either has ink (inkApart), to PLAN_LIMIT (3's). Read 0 in every window; that build 77.33
// (CI's), 82.83 (default), 76.69 (panel); the plan drawn at the scale's (3's, until
// 2026-12-16) 1.06 with the panel open. Both checks hold only where the stage is composited
// in sRGB, as the plan is drawn (helpers/app.js's --force-color-profile=srgb): without it, a
// worker's last three of four launches here were given Display P3 and read 160 against 162
// wide and 11.46 apart in CI's window, their magenta edges blended paler and out of
// isMagenta (its first, in sRGB, 162 and 0).
// What a text's first drawing was made of: put in, and read from the layer canvas once it
// is drawn; null if it is not within 5 s. `face` is what document.fonts.check is asked.
async function firstDrawn(layer, face) {
  return ctx.window.evaluate(async ([given, font]) => {
    const t = window.__afterframeTest;
    t.putLayers([given]);
    const start = performance.now();
    while (performance.now() - start < 5_000) {
      const stats = t.getLayerCanvas();
      if (stats?.nodes.some((n) => n.id === given.id && n.drawn)) {
        return { provisional: stats.provisional, rasters: stats.rasters, loaded: document.fonts.check(font) };
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return null;
  }, [layer, face]);
}

// The first half of 11 with no frame: first drawn in the face standing in (as in a frame),
// then the face come late drawn as wide as the plan draws it where the stage has the
// output, and glyph for glyph.
test("11 with no frame: a text whose font comes late is drawn again when it comes, as wide as the plan draws it", async () => {
  test.setTimeout(90_000);
  await open(photos.paper);
  const face = `${LATE_UNFRAMED.fontWeight} 90px "${LATE_UNFRAMED.fontFamily}"`;
  expect(await ctx.window.evaluate((f) => document.fonts.check(f), face), "the face not loaded yet").toBe(false);
  const first = await firstDrawn(text("late", { text: "Late face", fontSize: 140, fillColor: MAGENTA, x: 0.5, y: 0.4, ...LATE_UNFRAMED }), face);
  await expect.poll(() => ctx.window.evaluate((f) => document.fonts.check(f), face), { timeout: 10_000 }).toBe(true);
  await backdoor("selectLayers", []);
  await settle();
  note("11 with no frame: first drawn (pictures kept made in the face standing in, whether the face had loaded when that was read)", first && { provisional: first.provisional, loaded: first.loaded });
  expect(first, "drawn").not.toBe(null);
  expect(first.provisional, "first made in the face standing in").toBeGreaterThan(0);
  expect((await layerCanvas()).provisional, "none kept of the face that stood in").toBe(0);
  const hit = await hitBox("late");
  const shot = await viewShot();
  const onStage = inkBox(shot, onShot(shot, hit, HANG + 4), isMagenta);
  const drawn = await drawnAtStage(shot);
  const inPlan = inkBox(drawn, onShot(drawn, hit, HANG + 4), isMagenta);
  const apart = inkApart(shot.raw, drawn.raw, { area: onShot(shot, hit, HANG + 4), ground: PAPER, dx: -drawn.at.x, dy: -drawn.at.y });
  note("11 with no frame: its ink wide on the stage and as the plan draws it where the stage has the output (css px), the output's corner past a whole px, and the mean difference of the two where either has ink", {
    stage: onStage && round(onStage.width), drawn: inPlan && round(inPlan.width), corner: drawn.corner, apart: round(apart),
  });
  expect(Math.abs(onStage.width - inPlan.width), "drawn in its face").toBeLessThanOrEqual(INK_WIDTH);
  expect(apart, "drawn in its face, glyph for glyph").toBeLessThanOrEqual(limitOf("11 with no frame", PLAN_LIMIT));
  await clearLayers(ctx.window);
});

test("11: a text whose font comes late is drawn again when it comes; a font menu opened makes nothing again", async () => {
  test.setTimeout(90_000);
  await open(photos.paper);
  await backdoor("setPad", { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 });
  await expect.poll(async () => (await state()).board.size.pad.bottom).toBe(0.05);
  expect(await ctx.window.evaluate(() => document.fonts.check('100 90px "Inter"')), "the face not loaded yet").toBe(false);
  const before = (await layerCanvas())?.rasters ?? 0;
  const layer = text("late", { text: "Late face", fontSize: 140, fillColor: MAGENTA, x: 0.5, y: 0.4, ...LATE_FONT });
  const first = await firstDrawn(layer, '100 90px "Inter"');
  await backdoor("selectLayers", []);
  await settle();
  const now = await layerCanvas();
  note("11: first drawn (pictures kept made in the face standing in, made so far, whether the face had loaded when that was read) and once settled", {
    first: first && { ...first, rasters: first.rasters - before }, settled: { provisional: now.provisional, rasters: now.rasters - before },
  });
  expect(first, "drawn").not.toBe(null);
  expect(first.provisional, "first made in the face standing in").toBeGreaterThan(0);
  expect(now.provisional, "none kept of the face that stood in").toBe(0);
  expect(now.rasters - first.rasters, "made again in its face").toBeGreaterThanOrEqual(1);
  const hit = await hitBox("late");
  const shot = await viewShot();
  const onStage = inkBox(shot, onShot(shot, hit, HANG + 4), isMagenta);
  const drawn = await drawnOnScreen();
  const inPlan = inkBox(drawn, onShot(drawn, hit, HANG + 4), isMagenta);
  note("11: its ink wide on the stage and as the plan draws it (css px)", { stage: onStage && round(onStage.width), drawn: inPlan && round(inPlan.width) });
  expect(Math.abs(onStage.width - inPlan.width), "drawn in its face").toBeLessThanOrEqual(INK_WIDTH);

  // A font menu.
  await backdoor("selectLayers", ["late"]);
  const menu = ctx.window.getByTestId("font-select");
  await expect(menu).toBeVisible();
  await settle();
  const made = (await layerCanvas()).rasters;
  await ctx.window.evaluate(() => {
    window.__fontsDone = 0;
    document.fonts.addEventListener("loadingdone", () => { window.__fontsDone += 1; });
  });
  await menu.click();
  // And a face loaded as a menu's preview would (one nothing else here uses): a loadingdone
  // whatever the menu's previews had loaded before.
  await ctx.window.evaluate(() => document.fonts.load('900 40px "Inter"'));
  await expect.poll(() => ctx.window.evaluate(() => window.__fontsDone)).toBeGreaterThan(0);
  await settle();
  const opened = (await layerCanvas()).rasters;
  note("11: fonts' loadingdone with the menu open, pictures made", { loadingdone: await ctx.window.evaluate(() => window.__fontsDone), made: opened - made });
  await ctx.window.keyboard.press("Escape");
  expect(opened, "nothing made again").toBe(made);
});

// R5's plan 4.5 (丙11): what is behind the subject is made for the output's size and the
// depth, not for where the output is: a pan (by hand, then a sideways scroll, as 131's)
// makes no occluded picture again (occlusionBuilds), and getLayerMask's mask, of the output
// view, is the same. Its block goes as far as its hit box.
test("12: a pan makes nothing behind the subject again; getLayerMask's mask is the same", async () => {
  test.setTimeout(90_000);
  await open(photos.mid);
  await backdoor("loadTestDepth", await nearOnTheRight(FIELD));
  await putLayers([text("behind", { text: "Behind it", fontSize: 160, fontWeight: 800, fillColor: MAGENTA, x: 0.5, y: 0.5, occlusion: 0.5 })]);
  await expect.poll(async () => !!(await backdoor("getLayerMask", "behind")), { timeout: 15_000 }).toBe(true);
  await settle();
  const mask = await backdoor("getLayerMask", "behind");
  const start = await layerCanvas();
  const [node] = nodesOf(start, "behind");
  expect(node, "drawn behind the subject").toEqual(expect.objectContaining({ drawn: true, occluded: true }));
  const hit0 = await hitBox("behind");
  const photo = await ctx.window.locator("[data-editor-photo-pan-hotspot='true']").boundingBox();
  const bare = { x: photo.x + photo.width * 0.9, y: photo.y + photo.height * 0.15 };
  const readings = [];
  const check = async (how) => {
    await settle();
    const now = await layerCanvas();
    const [moved] = nodesOf(now, "behind");
    const hit = await hitBox("behind");
    const same = (await backdoor("getLayerMask", "behind"))?.url === mask.url;
    const off = { x: round(moved.box.x - node.box.x - (hit.x - hit0.x), 3), y: round(moved.box.y - node.box.y - (hit.y - hit0.y), 3) };
    readings.push({ how, builds: now.occlusionBuilds - start.occlusionBuilds, same, moved: [round(hit.x - hit0.x), round(hit.y - hit0.y)], off });
    expect(Math.hypot(hit.x - hit0.x, hit.y - hit0.y), `${how}: the view moved`).toBeGreaterThan(5);
    expect(now.occlusionBuilds, `${how}: nothing behind the subject made again`).toBe(start.occlusionBuilds);
    expect(same, `${how}: getLayerMask's mask the same`).toBe(true);
    expect(moved.occluded && moved.drawn, `${how}: still drawn behind the subject`).toBe(true);
    for (const [axis, by] of Object.entries(off)) expect(Math.abs(by), `${how}: its block moved as its hit box, ${axis}`).toBeLessThanOrEqual(1 / start.dpr + 0.01);
  };
  await ctx.window.mouse.move(bare.x, bare.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(bare.x + 20, bare.y + 12, { steps: 6 });
  await ctx.window.mouse.up();
  await check("by hand");
  await ctx.window.mouse.move(bare.x, bare.y);
  await ctx.window.mouse.wheel(40, 0);
  await check("a sideways scroll");
  note("12: per pan, occluded pictures made, the mask the same, the hit box moved by, the block's move from the hit box's (css px)", readings);
  await clearLayers(ctx.window);
});

// R5's C4b (audit R5H-18): without a frame a sideways scroll by a part of a px moves the photo
// by that much in the layout. On screen the photo goes by whole px, as the browser paints it, and
// from 2026-12-25 (234) so does what is on it: what is behind the subject is not made again, and
// its block is where a twin's in front is (unturned texts of one look at one x, each put on the
// whole px nearest its place). Four pairs, a quarter of a screen px apart: with the layers where
// the layout has the photo, one of them was a px off the twin after a pan by 0.4 of one or so,
// wherever the text's corner fell when made, until it was made again.
test("12b: a pan by a part of a px moves the photo and what is on it by whole px, what is behind the subject with the one in front, and makes nothing again", async () => {
  test.setTimeout(90_000);
  await open(photos.mid);
  await backdoor("loadTestDepth", await nearOnTheRight(FIELD));
  await putLayers([text("probe", { text: "Behind it", x: 0.5, y: 0.5 })]);
  await settle();
  // The output's width in the layer canvas's px, which a layer's x is a share of.
  const width = (await state()).outputRect.width * (await layerCanvas()).density;
  const look = { text: "Behind it", fontSize: 80, fontWeight: 800, fillColor: MAGENTA };
  const pairs = [0, 1, 2, 3].map((k) => ({ k, x: 0.55 + (k * 0.25) / width }));
  await putLayers(pairs.flatMap(({ k, x }) => [
    text(`behind${k}`, { ...look, x, y: 0.4 + k * 0.1, occlusion: 0.5 }), text(`twin${k}`, { ...look, x, y: 0.35 + k * 0.1 }),
  ]));
  await expect.poll(async () => !!(await backdoor("getLayerMask", "behind0")), { timeout: 15_000 }).toBe(true);
  await settle();
  // Panned by hand first, into the room a sideways scroll has back to the fit (12's).
  const photo = await ctx.window.locator("[data-editor-photo-pan-hotspot='true']").boundingBox();
  const bare = { x: photo.x + photo.width * 0.9, y: photo.y + photo.height * 0.15 };
  await ctx.window.mouse.move(bare.x, bare.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(bare.x + 20, bare.y + 12, { steps: 6 });
  await ctx.window.mouse.up();
  await settle();
  const readings = [];
  let builds = (await layerCanvas()).occlusionBuilds;
  let hit = await hitBox("behind0");
  let laid = (await state()).outputRect;
  for (const [i, by] of [0.3, 5.3, -2.45, 0.3].entries()) {
    // A wheel event to each place: one where the last went is taken for the same scroll.
    await ctx.window.mouse.move(bare.x + i + 1, bare.y);
    await ctx.window.mouse.wheel(by, 0);
    await settle();
    const now = await layerCanvas();
    const was = { hit, laid };
    hit = await hitBox("behind0");
    laid = (await state()).outputRect;
    const off = pairs.map(({ k }) => {
      const [behind] = nodesOf(now, `behind${k}`);
      const [twin] = nodesOf(now, `twin${k}`);
      expect(behind.occluded && behind.drawn, `${by}: ${k} drawn behind the subject`).toBe(true);
      return round((behind.box.x - twin.box.x) * now.dpr, 3);
    });
    // By the layout, and on screen.
    const [moved, shown] = [laid.x - was.laid.x, hit.x - was.hit.x].map((v) => round(v * now.dpr, 3));
    const reading = { by, moved, shown, builds: now.occlusionBuilds - builds, off };
    readings.push(reading);
    builds = now.occlusionBuilds;
    expect(reading.builds, `${by}: none made again`).toBe(0);
    expect(shown, `${by}: by whole px of the screen`).toBeCloseTo(Math.round(shown), 1);
    expect(Math.abs(shown - moved), `${by}: less than a px from where the layout has it`).toBeLessThan(1);
    for (const [k, by_] of off.entries()) expect(Math.abs(by_), `${by}: ${k}'s block where its twin's is, in the screen's px`).toBeLessThan(0.01);
  }
  note("12b: per sideways scroll (css px), what the layout and the hit box moved by (the screen's px), made again, each pair's block x off the twin's (the screen's px)", readings);
  expect(readings.some(({ moved }) => Math.abs(moved - Math.round(moved)) > 0.1), "a pan by a part of a screen px").toBe(true);
  await clearLayers(ctx.window);
});

// ── 13: past the cap, a piece of the view (R5's C6) ──────────────────────────

// From R5's C6 a text or a sticker past the stage's cap (4096 px a side or 16 MP at the
// stage's density: MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS) is drawn as a piece of the view at that
// density over its stand-in, not as the whole at the density it fits at, stretched. Each step
// is a fresh document of one node, zoomed ZOOMED times about it, and each reads first that the
// layer canvas is not over its budget. Read against the same node drawn whole at the stage's
// density by a compositor of its own (renderStageLayers: the same calls, uncapped), over the
// layer canvas's px; the bite, the same with the stage's caps: the stretched whole the stage
// drew before C6 (what the compositor says of itself against its own drawing, as 8 to 12).
//
// The geometry is fixed in the stage's px (W: the output's width on the layer canvas at the
// zoom used). The text "Effects", Inter 700, is fontSize 200 of a stage 18800 px wide (10× of
// the default window's fit), its glow and shadow 184's (16 × 2; 0, 4, 8) at that size: its
// glyphs' canvas 6752 × 2377 px, its reach 8634 × 4259 (C6's step 0, plans.local/r5/
// c6-notes.md). Every size is scaled by PAST_W / W, so the node is as many px in every window
// and the limits below hold in each: past the cap whole by 1.65 (glyphs) and 2.11 (with its
// glow and shadow), its reach within 12000 px a side and 64 MP (the reference pressed at k 1).
const PAST_W = 18800;
const ZOOMED = 10;
const PIECE_MARGIN = 256; // the stage's px about what it shows (stageWindow.js VIEW_MARGINS[0])
// The stage's compositor's maxBytes on a layer canvas of up to LAYER_BYTES_PIXELS; past that as
// much more as the canvas is larger, up to 24 MP (13c's LAYER_CANVAS_PIXELS): layerBytesOf, of
// getLayerCanvas's backing (R5's C6d, stageLattice.js layerCacheBytesOf). LAYER_BYTES in every
// window but 13d's emulated page: the layer canvas is about 5 MP in the default one.
const LAYER_BYTES = 96 * 2 ** 20;
const LAYER_BYTES_PIXELS = 16e6;
const layerBytesOf = (lc) => (LAYER_BYTES * Math.min(LAYER_CANVAS_PIXELS, Math.max(LAYER_BYTES_PIXELS, lc.width * lc.height))) / LAYER_BYTES_PIXELS;
// Measured at C6's step 0 (2026-12-17, this Mac; the default window's, 684's and the layers
// panel's view of the text's middle, its left end and a glyph's edge), per px the largest
// channel's difference:
// - glyphs only (the same calls at another whole px): the plan's mean ≤ 0.5 level and 99.5 %
//   within 2 levels; read 0 to 5 px of 0.65 M to 4.9 M off by more than 8 (max 24).
// - with its glow and shadow (the stand-in's, drawn W / d_s as large under the glyphs):
//   2 × the worst reading, mean 0.307 → 0.614 level and p995 3 → 99.5 % within 6 levels;
//   the ink's centroid within 1 device px each way (read 0.88 at most; in runs 0.89 in the
//   default window, and in C6's review 0.95 in one of 1512 × 945 and 0.94 in the mini's
//   1440 × 920, both at dpr 2). That centroid is of the whole's ink, glyphs and all: it does
//   not see the glow and shadow 2 px off (moved by the first baseline's difference, 1.95 px
//   here: with that move left out it read within 0.2 px of these). The compositor's unit
//   tests hold where they go.
// - both: at most 0.01 % of px off by more than 8 levels (path 1 read ≤ 0.00015 %).
// The bite: the capped whole off by more than 8 levels on at least PAST_BITE of px (read
// 0.25 % to 1.20 %). Its mean (0.16 to 0.58) and p995 (4 to 31) cannot be 2 × outside the
// mean and 99.5 % limits: most of a node's reach is flat ink or a smooth blur, where a
// stretched picture is as right as a sharp one; it is wrong at the glyphs' edges.
const PAST_LIMIT = {
  glyphs: { darwin: { mean: 0.5, level: 2, within: 0.995, over8: 1e-4, centroid: Infinity } },
  effects: { darwin: { mean: 0.614, level: 6, within: 0.995, over8: 1e-4, centroid: 1 } },
};
const PAST_BITE = 2e-4;
// Read at once after a pan past the piece's margin, the soft stand-in where the last piece is
// not: its ink (px more than 16 levels off the ground) within a quarter of the reference's,
// that it is drawn there at all. Read within 1.1 % (C6b, 1bc6bcd7: 56258 / 55648 glyphs and
// 322389 / 322756 effects in the default window, 38977 / 38637 and 116668 / 116121 at 684,
// 174813 / 174601 and 237809 / 235801 in the panel's); how sharp it is, the soft stand-in's,
// is not held here.
const STAND_IN_INK = 0.25;

const effectsText = (id, k, rest = {}) => text(id, {
  text: "Effects", fontWeight: 700, fontSize: 200 * k, x: 0.5, y: 0.5, ...glowOf(16 * k, 2), ...shadowOf(0, 4 * k, 8 * k), ...rest,
});
const glyphsText = (id, k, rest = {}) => text(id, { text: "Effects", fontWeight: 700, fontSize: 200 * k, x: 0.5, y: 0.5, ...rest });

// A fresh document on the mid grey photo (`before` done on it first; or `opened`'s) with the
// layers `make(k)` gives, k = PAST_W / W at the zoom used, zoomed ZOOMED times (or to the
// view's scale `zoom`) about the first's middle: { lc, W, k }.
async function pastTheCap(make, before = null, { opened = () => open(photos.mid), zoom = ZOOMED } = {}) {
  await opened();
  if (before) await before();
  const dpr = await ctx.window.evaluate(() => window.devicePixelRatio);
  const guess = PAST_W / (zoom * (await state()).outputRect.width * dpr);
  const first = make(guess);
  await putLayers(first);
  const hit = await hitBox(first[0].id);
  await zoomAt({ x: hit.x + hit.width / 2, y: hit.y + hit.height / 2 }, zoom);
  const W = (await layerCanvas()).target.width;
  const k = PAST_W / W;
  await putLayers(make(k));
  const lc = await layerCanvas();
  expect(lc.overBudget, "the layer canvas within its budget").toBe(false);
  expect(lc.failed, "its nodes had").toBe(false);
  expect(lc.bytes, "what it keeps within its bytes").toBeLessThanOrEqual(layerBytesOf(lc));
  return { lc, W, k };
}

// A node past its cap drawn from a piece of what is seen and PIECE_MARGIN about it at the
// stage's density, with its stand-in made. The piece (where it is drawn, the box round it
// turned) covers the layer canvas where the node reaches; unturned, past it by at most the
// margin (and the px each way the piece is rounded out by), and as much as the view has
// moved since it was made (`moved`, the stage's px: a pan within the margin).
async function expectPiece(id, what, { turned = false, moved = 0 } = {}) {
  const lc = await layerCanvas();
  const [node] = nodesOf(lc, id);
  const box = await ctx.window.locator("canvas[data-layer-canvas]").boundingBox();
  expect(node, `${what}: a piece at the stage's density (W ${lc.target.width})`).toEqual(expect.objectContaining({
    drawn: true, cut: true, covered: true, standIn: "made", fits: false, density: lc.target.width,
  }));
  const reach = (PIECE_MARGIN + 2 + Math.abs(moved)) / lc.density + 0.01;
  const p = node.piece;
  const past = { left: box.x - p.x, top: box.y - p.y, right: p.x + p.width - box.x - box.width, bottom: p.y + p.height - box.y - box.height };
  note(`13 ${what}: the piece past the layer canvas's sides (css px)`, Object.fromEntries(Object.entries(past).map(([k, v]) => [k, round(v)])));
  for (const [side, by] of Object.entries(past)) {
    if (!turned) expect(by, `${what}: the piece past the layer canvas's ${side} by at most its margin (css px)`).toBeLessThanOrEqual(reach);
  }
  return { lc, node };
}

// The reference: node `id` drawn by renderStageLayers over `area` of the layer canvas.
async function stageLayer(area, options) {
  const { png } = await backdoor("renderStageLayers", area, options);
  return readRaw(Buffer.from(png, "base64"));
}
// The ground the photo is under the node: each channel's most common value of the stage's px
// where the reference has nothing.
// The photo's grey (MID) where there are none.
function groundOf(stage, ref) {
  const counts = [0, 1, 2].map(() => new Uint32Array(256));
  let bare = 0;
  for (let i = 0; i < stage.width * stage.height; i++) {
    if (ref.data[i * 4 + 3] !== 0) continue;
    bare += 1;
    for (let c = 0; c < 3; c++) counts[c][stage.data[i * 4 + c]] += 1;
  }
  return bare ? counts.map((h) => h.indexOf(Math.max(...h))) : [MID, MID, MID];
}
// The stage's px against a reference drawn over `ground`: per px the largest channel's
// difference; the mean of every channel's (levels), the share within `level`, the share off by
// more than 8, and how far apart their ink's centroids are (|px − ground| of each, device px).
function pastApart(stage, ref, ground, level) {
  const n = stage.width * stage.height;
  let [sum, within, over8] = [0, 0, 0];
  const centre = [[0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const a = ref.data[i * 4 + 3] / 255;
    const [x, y] = [i % stage.width, Math.floor(i / stage.width)];
    let [most, inkS, inkR] = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const r = Math.round(ref.data[i * 4 + c] * a + ground[c] * (1 - a));
      const s = stage.data[i * 4 + c];
      const d = Math.abs(s - r);
      sum += d;
      most = Math.max(most, d);
      inkS += Math.abs(s - ground[c]);
      inkR += Math.abs(r - ground[c]);
    }
    if (most <= level) within += 1;
    if (most > 8) over8 += 1;
    for (const [j, w] of [[0, inkS], [1, inkR]]) {
      centre[j][0] += w * x;
      centre[j][1] += w * y;
      centre[j][2] += w;
    }
  }
  const [s, r] = centre.map(([cx, cy, w]) => [cx / w, cy / w]);
  return { mean: sum / (3 * n), within: within / n, over8: over8 / n, dx: s[0] - r[0], dy: s[1] - r[1], px: n };
}
// Px of `raw` (over `ground`) more than 16 levels off it on a channel; `ref` drawn over it.
function inkCount(raw, ground, over = false) {
  let count = 0;
  for (let i = 0; i < raw.width * raw.height; i++) {
    const a = over ? raw.data[i * 4 + 3] / 255 : 1;
    let off = 0;
    for (let c = 0; c < 3; c++) off = Math.max(off, Math.abs(Math.round(raw.data[i * 4 + c] * a + ground[c] * (1 - a)) - ground[c]));
    if (off > 16) count += 1;
  }
  return count;
}

// What of the viewport is the stage's (css px of the page): left of the panel, or of the rail
// where none is open, right of the layers panel (or its button) and above the insert bar, which
// are over it, CHROME_SHADOW clear of their shadows (read: the panel's shades the stage up to 41
// screen px, 20.5 css px, left of its box in the default window).
const CHROME_SHADOW = 40;
function stageClear() {
  return ctx.window.evaluate((shade) => {
    const boxOf = (selector) => document.querySelector(selector)?.getBoundingClientRect();
    const v = boxOf("[data-editor-viewport]");
    const left = boxOf('[data-testid="layers-panel"]') ?? boxOf('[data-testid="layers-panel-open"]');
    const right = boxOf("[data-editor-panel]") ?? boxOf("[data-photo-rail]");
    const [x0, x1] = [Math.max(v.left, left.right + shade), Math.min(v.right, right.left - shade)];
    return { x: x0, y: v.top, width: x1 - x0, height: boxOf("[data-insert-bar]").top - shade - v.top };
  }, CHROME_SHADOW);
}

// The layer canvas as the screen shows it: the shot, where the canvas's corner is on it (its
// px), and the part of the canvas seen, INSET px in from what of the viewport is the stage's
// ({ x, y, width, height }, the canvas's px). `captured`: viewShot's.
async function layerShot({ captured = null } = {}) {
  const lc = await layerCanvas();
  const shot = await viewShot({ captured });
  const canvasBox = await ctx.window.locator("canvas[data-layer-canvas]").boundingBox();
  const clear = await stageClear();
  expect(lc.density, "the layer canvas one to one on the screen's px").toBe(lc.dpr);
  // captureElement crops the window's capture at the viewport's box, floored to its px; the
  // canvas's corner is on a whole px of it.
  const at = { x: Math.round(canvasBox.x * lc.dpr) - Math.floor(shot.box.x * lc.dpr), y: Math.round(canvasBox.y * lc.dpr) - Math.floor(shot.box.y * lc.dpr) };
  const onCanvas = (v, from) => Math.round((v - from) * lc.dpr);
  const [x0, y0] = [Math.max(0, -at.x, onCanvas(clear.x, canvasBox.x)) + INSET, Math.max(0, -at.y, onCanvas(clear.y, canvasBox.y)) + INSET];
  const x1 = Math.min(lc.width, shot.raw.width - at.x, onCanvas(clear.x + clear.width, canvasBox.x)) - INSET;
  const y1 = Math.min(lc.height, shot.raw.height - at.y, onCanvas(clear.y + clear.height, canvasBox.y)) - INSET;
  return { lc, shot, at, canvasBox, seen: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } };
}
const shotOf = ({ shot, at }, area) => crop(shot.raw, { x: at.x + area.x, y: at.y + area.y, w: area.width, h: area.height });
// What of layerShot's `seen` is in `t` (a rect of the layer canvas's px), INSET px in: the output
// (the layer canvas's `target`) or a node's block (blockOnCanvas).
function seenIn({ seen }, t) {
  const x0 = Math.max(seen.x, Math.ceil(t.x) + INSET);
  const y0 = Math.max(seen.y, Math.ceil(t.y) + INSET);
  const x1 = Math.min(seen.x + seen.width, Math.floor(t.x + t.width) - INSET);
  const y1 = Math.min(seen.y + seen.height, Math.floor(t.y + t.height) - INSET);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
// Node `id`'s block (getLayerCanvas's `box`, css px of the page) on the layer canvas, its px.
function blockOnCanvas({ lc, canvasBox }, id) {
  const { box } = nodesOf(lc, id)[0];
  const d = lc.density;
  return { x: (box.x - canvasBox.x) * d, y: (box.y - canvasBox.y) * d, width: box.width * d, height: box.height * d };
}

// Node `id` on the stage against its reference over what is seen of the layer canvas, held to
// PAST_LIMIT[kind]; the capped reference past PAST_BITE. `pastCap` false: a node within its cap,
// whose capped reference is the reference itself, so there is none; `onOutput`: only what is
// seen of the output (the layer canvas's `target`), INSET px in, where the photo does not fill
// the stage (13c's, at the fit); `onBlock`: only what is seen of the node's block, INSET px in,
// where another node is drawn beside it (13d's: an opaque sticker over a text).
async function expectSharp(id, kind, what, { pastCap = true, onOutput = false, onBlock = false } = {}) {
  await settle();
  const view = await layerShot();
  const area = onBlock ? seenIn(view, blockOnCanvas(view, id)) : onOutput ? seenIn(view, view.lc.target) : view.seen;
  const stage = shotOf(view, area);
  const whole = await stageLayer(area, { id });
  const capped = pastCap ? await stageLayer(area, { id, capped: true }) : null;
  const ground = groundOf(stage, whole);
  const limit = limitOf(`13 ${what} (${kind})`, PAST_LIMIT[kind]);
  const [got, bite] = [pastApart(stage, whole, ground, limit.level), capped && pastApart(stage, capped, ground, limit.level)];
  const shown = (r) => r && ({ mean: round(r.mean, 3), within: round(r.within * 100, 3), over8: round(r.over8 * 100, 4), dx: round(r.dx, 2), dy: round(r.dy, 2) });
  note(`13 ${what} (${kind}): the stage against the node drawn whole (mean level, % within ${limit.level}, % off by more than 8, ink centroid dx, dy px), and against it capped; the ground, the px read`, {
    stage: shown(got), capped: shown(bite), ground, px: got.px, area,
  });
  expect(got.mean, `${what}: the mean difference`).toBeLessThanOrEqual(limit.mean);
  expect(got.within, `${what}: the share within ${limit.level} levels`).toBeGreaterThanOrEqual(limit.within);
  expect(got.over8, `${what}: the share off by more than 8 levels`).toBeLessThanOrEqual(limit.over8);
  expect(Math.abs(got.dx), `${what}: the ink's centroid across`).toBeLessThanOrEqual(limit.centroid);
  expect(Math.abs(got.dy), `${what}: and down`).toBeLessThanOrEqual(limit.centroid);
  if (bite) expect(bite.over8, `${what}: the capped whole (the stage before C6) off by more than 8 levels`).toBeGreaterThanOrEqual(PAST_BITE);
}

// A sideways scroll by `px` of the screen's (whole px: nothing behind the subject made again
// for a part of one, 12b), dispatched on the viewport's middle with the pointer left where it
// is; the layer canvas read two frames after, before it has been still 150 ms.
function panAndRead(px) {
  return ctx.window.evaluate(async (by) => {
    const view = document.querySelector("[data-editor-viewport]").getBoundingClientRect();
    const [x, y] = [view.left + view.width / 2, view.top + view.height / 2];
    const from = performance.now();
    document.elementFromPoint(x, y).dispatchEvent(new WheelEvent("wheel", {
      deltaX: by / window.devicePixelRatio, deltaY: 0, clientX: x, clientY: y, bubbles: true, cancelable: true, composed: true,
    }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { lc: window.__afterframeTest.getLayerCanvas(), ms: performance.now() - from };
  }, px);
}

for (const kind of ["glyphs", "effects"]) {
  test(`13 (${kind}): past the cap, a text is a piece of the view: sharp zoomed in, soft only where a pan has just uncovered, sharp again once still`, async () => {
    test.setTimeout(240_000);
    await wideStage(ctx.window);
    const make = (k) => [(kind === "effects" ? effectsText : glyphsText)("past", k)];
    const { lc: start } = await pastTheCap(make);
    await expectPiece("past", "zoomed in");
    await expectSharp("past", kind, "zoomed in");
    // A pan within the piece's margin: nothing made, still covered.
    const within = await panAndRead(120);
    await settle();
    const after = await layerCanvas();
    const moved = after.target.x - start.target.x;
    note(`13 (${kind}): a pan within the margin, the output moved by (the stage's px), pieces made`, { moved, pieceRasters: after.pieceRasters - start.pieceRasters, ms: round(within.ms) });
    expect(Math.abs(moved), "the view moved, within the margin").toBeGreaterThan(5);
    expect(Math.abs(moved)).toBeLessThan(PIECE_MARGIN);
    expect(after.pieceRasters, "a pan within the margin: no piece made").toBe(start.pieceRasters);
    await expectPiece("past", "panned within the margin", { moved });
    // Past it: at once the last piece and, where it is not, the stand-in; then a piece made
    // once still. Read off the screen while nothing has been made (pieceRasters as the window's
    // picture was taken as before the pan), the pan tried again the other way if the shot came
    // late. Far enough that what the last piece does not cover reaches 200 px into what of the
    // stage is seen (the layers panel open over its left: 624 px of it in that window).
    const { seen } = await layerShot();
    const far = PIECE_MARGIN + seen.x + 64 + 256;
    let caught = null;
    const tries = [];
    for (const by of [-far, 2 * far, -2 * far]) {
      const before = await layerCanvas();
      const read = await panAndRead(by);
      let late = null;
      const view = await layerShot({ captured: async () => { late = await layerCanvas(); } });
      const [node] = nodesOf(read.lc, "past");
      tries.push({ by, ms: round(read.ms), made: late.pieceRasters - before.pieceRasters, covered: node.covered });
      if (late.pieceRasters === before.pieceRasters && !nodesOf(late, "past")[0].covered) {
        caught = { before, read, view, node };
        break;
      }
      await settle();
    }
    note(`13 (${kind}): pans past the margin read at once (the stage's px; ms to the read; pieces made by the shot's end)`, tries);
    expect(caught, "a shot taken before the piece was made").not.toBe(null);
    const { before, read, view, node } = caught;
    expect(read.lc.pieceRasters, "at once: no piece made").toBe(before.pieceRasters);
    expect(read.lc.settled, "at once: not settled").toBe(false);
    expect(node, "at once: the last piece and the stand-in drawn").toEqual(expect.objectContaining({ drawn: true, cut: true, covered: false, standIn: "drawn" }));
    // Where the last piece is not: the stand-in's ink within a quarter of the reference's.
    const box = await ctx.window.locator("canvas[data-layer-canvas]").boundingBox();
    const toCanvas = (x) => Math.round((x - box.x) * view.lc.density);
    const [p0, p1] = [toCanvas(node.piece.x), toCanvas(node.piece.x + node.piece.width)];
    const [left, right] = [Math.min(p0, view.seen.x + view.seen.width) - view.seen.x, view.seen.x + view.seen.width - Math.max(p1, view.seen.x)];
    const strip = left >= right
      ? { x: view.seen.x, y: view.seen.y, width: left, height: view.seen.height }
      : { x: Math.max(p1, view.seen.x), y: view.seen.y, width: right, height: view.seen.height };
    expect(strip.width, "a strip the last piece does not cover").toBeGreaterThan(16);
    await settle();
    const ref = await stageLayer(strip, { id: "past" });
    const shown = shotOf(view, strip);
    const ground = groundOf(shown, ref);
    const ink = { stage: inkCount(shown, ground), reference: inkCount(ref, ground, true) };
    note(`13 (${kind}): at once, the ink of the strip the last piece does not cover (the stand-in) and of the reference there`, { ...ink, strip });
    expect(ink.reference, "the reference has ink there").toBeGreaterThan(500);
    expect(Math.abs(ink.stage - ink.reference) / ink.reference, "the stand-in's ink there").toBeLessThanOrEqual(STAND_IN_INK);
    // Once still: one piece more, covered and sharp.
    const done = await layerCanvas();
    expect(done.pieceRasters, "once still: one piece made").toBe(before.pieceRasters + 1);
    await expectPiece("past", "once still after a pan past the margin");
    await expectSharp("past", kind, "once still after a pan past the margin");
    expect(done.bytes).toBeLessThanOrEqual(layerBytesOf(done));
    await clearLayers(ctx.window);
  });
}

test("13 (turned): past the cap, a text turned 30° is a piece of the view, sharp zoomed in", async () => {
  test.setTimeout(180_000);
  await pastTheCap((k) => [glyphsText("past", k, { rotation: 30 })]);
  await expectPiece("past", "turned, zoomed in", { turned: true });
  await expectSharp("past", "glyphs", "turned, zoomed in");
  await clearLayers(ctx.window);
});

// A face that has not loaded when a node past its cap is first drawn: its piece laid out by
// what is measured once it has (C6's review, skeptic 1: Inter 900 put in past the cap read a
// mean of 6.36 levels against the whole and its ink's centroid 34 px up, settled, its glyph
// canvas and baselines those of the face that stood in). Inter 300, which nothing else here
// uses.
const LATE_PAST = { fontFamily: "Inter", fontWeight: 300 };
test("13 (late face): past the cap, a text whose face comes late is measured again when it comes, sharp once settled", async () => {
  test.setTimeout(180_000);
  const face = `${LATE_PAST.fontWeight} 90px "${LATE_PAST.fontFamily}"`;
  const { k } = await pastTheCap((at) => [glyphsText("past", at)]);
  expect(await ctx.window.evaluate((f) => document.fonts.check(f), face), "the face not loaded yet").toBe(false);
  // In its place, a node of its own (firstDrawn waits for its id to be drawn).
  const first = await firstDrawn(glyphsText("late", k, LATE_PAST), face);
  await expect.poll(() => ctx.window.evaluate((f) => document.fonts.check(f), face), { timeout: 10_000 }).toBe(true);
  await settle();
  note("13 (late face): first drawn (pictures kept made in the face standing in, whether its face had loaded when that was read)", first && { provisional: first.provisional, loaded: first.loaded });
  expect(first, "drawn").not.toBe(null);
  expect(first.provisional, "first made in the face standing in").toBeGreaterThan(0);
  expect((await layerCanvas()).provisional, "none kept of the face that stood in").toBe(0);
  await expectPiece("late", "its face come late");
  await expectSharp("late", "glyphs", "its face come late");
  await clearLayers(ctx.window);
});

// The Riso preset (textState.js PRESETS): a near-white fill over a hard red shadow, 5, 5, no
// blur, too sharp to come from the stand-in (R5's C6 path 2: pressed for each piece). Its
// shadow at W is as sharp as its glyphs: the glyphs' limits over both.
const RISO = { fillColor: "#fffdf5", shadow: true, shadowColor: "#e03616", shadowOpacity: 90, shadowX: 5, shadowY: 5, shadowBlur: 0 };
test("13 (Riso): past the cap, a text with a hard shadow is a piece of the view, its shadow pressed for it: sharp zoomed in", async () => {
  test.setTimeout(180_000);
  await pastTheCap((k) => [glyphsText("past", k, { ...RISO, shadowX: 5 * k, shadowY: 5 * k })]);
  await expectPiece("past", "Riso, zoomed in");
  await expectSharp("past", "glyphs", "Riso, zoomed in");
  await clearLayers(ctx.window);
});

// A sticker drawn as many px as its picture has (PAST_W / W of the stage's width), so that
// neither the reference nor the stage draws it larger than it is: a checker of 80 px squares,
// 6400 × 1600, with a white outline 24 px wide. Past the cap whole by 1.58.
const CHECKER = { width: 6400, height: 1600, square: 80 };
async function checkerSticker({ width, height, square } = CHECKER) {
  const px = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = (Math.floor(x / square) + Math.floor(y / square)) % 2 ? 0x30 : 0xe0;
      px.fill(v, (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  }
  const png = await sharp(px, { raw: { width, height, channels: 3 } }).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

test("13 (sticker): past the cap, a sticker with an outline is a piece of the view, sharp zoomed in", async () => {
  test.setTimeout(180_000);
  const picture = await checkerSticker();
  await pastTheCap((k) => [{
    id: "past", type: "image", src: picture, natural: { w: CHECKER.width, h: CHECKER.height },
    scale: (CHECKER.width / PAST_W) * k, anchor: { u: 0.5, v: 0.5 }, rotation: 0, opacity: 100,
    outlineWidth: 24, outlineColor: "#ffffff", outlineOpacity: 100,
  }]);
  await expectPiece("past", "a sticker, zoomed in");
  await expectSharp("past", "glyphs", "a sticker, zoomed in");
  await clearLayers(ctx.window);
});

test("13 (dragged): past the cap, a text dragged by hand makes no piece while it moves and one once still, its block where its hit box is", async () => {
  test.setTimeout(180_000);
  const { lc: start } = await pastTheCap((k) => [glyphsText("past", k)]);
  await expectPiece("past", "before the drag");
  const view = await ctx.window.locator("[data-editor-viewport]").boundingBox();
  const from = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
  const hit0 = await hitBox("past");
  const [node0] = nodesOf(start, "past");
  // Past the piece's margin: 400 of the screen's px.
  const by = 400 / start.dpr;
  await backdoor("traceLayerCanvas", true);
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(from.x + by, from.y + by / 4, { steps: 12 });
  await ctx.window.mouse.up();
  await ctx.window.mouse.move(2, 2);
  await settle();
  const composes = await backdoor("traceLayerCanvas", false);
  const now = await layerCanvas();
  const [node] = nodesOf(now, "past");
  const hit = await hitBox("past");
  // Each compose's pictures made, and how long after the compose before it.
  const steps = composes.map(({ rasters, time }, i) => ({
    made: rasters - (i ? composes[i - 1].rasters : start.rasters), after: i ? round(time - composes[i - 1].time, 1) : null,
  }));
  const off = { x: round(node.box.x - node0.box.x - (hit.x - hit0.x), 3), y: round(node.box.y - node0.box.y - (hit.y - hit0.y), 3) };
  note("13 (dragged): per compose, pictures made and ms after the one before; the block's move from the hit box's (css px)", { steps, off, moved: [round(hit.x - hit0.x), round(hit.y - hit0.y)] });
  expect(hit.x - hit0.x, "dragged past the margin").toBeGreaterThan((PIECE_MARGIN + 16) / start.dpr);
  // A piece only once what it needs has been still STILL_MS: not while it moves.
  for (const [i, { made, after }] of steps.entries()) {
    if (made > 0) expect(after, `compose ${i}: a piece made only after ${STILL_MS} ms still`).toBeGreaterThanOrEqual(STILL_MS - 1);
  }
  expect(now.rasters - start.rasters, "one piece made (its stand-in the one it had)").toBe(1);
  expect(now.pieceRasters - start.pieceRasters).toBe(1);
  await expectPiece("past", "once still after the drag");
  for (const [axis, d] of Object.entries(off)) expect(Math.abs(d), `its block moved as its hit box, ${axis}`).toBeLessThanOrEqual(1 / start.dpr + 0.01);
  await clearLayers(ctx.window);
});

test("13 (behind the subject): past the cap, a text behind the subject is cut to the piece; a pan within the margin builds none, one past it builds one once still", async () => {
  test.setTimeout(180_000);
  const field = await nearOnTheRight(FIELD);
  const { lc: start } = await pastTheCap((k) => [glyphsText("past", k, { occlusion: 0.5 })], () => backdoor("loadTestDepth", field));
  await expect.poll(async () => !!(await backdoor("getLayerMask", "past")), { timeout: 15_000 }).toBe(true);
  await settle();
  const first = await layerCanvas();
  expect(nodesOf(first, "past")[0], "drawn behind the subject from its piece").toEqual(expect.objectContaining({
    drawn: true, occluded: true, cut: true, covered: true, standIn: "made", density: first.target.width,
  }));
  const readings = [];
  const within = await panAndRead(120);
  await settle();
  const afterWithin = await layerCanvas();
  readings.push({ pan: 120, builds: afterWithin.occlusionBuilds - first.occlusionBuilds, pieces: afterWithin.pieceRasters - first.pieceRasters, ms: round(within.ms) });
  expect(afterWithin.occlusionBuilds, "a pan within the margin: none built").toBe(first.occlusionBuilds);
  // Past it, read at once while its piece waits (tried again the other way if the read came
  // after the piece was made: 150 ms still), and once still.
  let caught = null;
  for (const by of [-700, 1400, -1400]) {
    const before = await layerCanvas();
    const past = await panAndRead(by);
    await settle();
    const done = await layerCanvas();
    readings.push({
      pan: by, atOnce: past.lc.occlusionBuilds - before.occlusionBuilds, builds: done.occlusionBuilds - before.occlusionBuilds,
      pieces: done.pieceRasters - before.pieceRasters, ms: round(past.ms), covered: nodesOf(past.lc, "past")[0].covered,
    });
    if (past.lc.pieceRasters === before.pieceRasters) {
      caught = { before, atOnce: past.lc, done };
      break;
    }
  }
  note("13 (behind the subject): per pan (the screen's px), occluded pictures built at once and once still, pieces made", readings);
  expect(caught, "a read before the piece was made").not.toBe(null);
  const { before, atOnce, done } = caught;
  expect(nodesOf(atOnce, "past")[0], "at once: drawn behind the subject, not covered").toEqual(expect.objectContaining({ drawn: true, occluded: true, covered: false }));
  expect(atOnce.occlusionBuilds, "at once: none built while its piece waits").toBe(before.occlusionBuilds);
  expect(done.occlusionBuilds, "past the margin: one built, once its piece is made").toBe(before.occlusionBuilds + 1);
  expect(done.pieceRasters).toBe(before.pieceRasters + 1);
  expect(nodesOf(done, "past")[0]).toEqual(expect.objectContaining({ drawn: true, occluded: true, cut: true, covered: true }));
  expect(done.bytes).toBeLessThanOrEqual(layerBytesOf(done));
  expect(start.overBudget).toBe(false);
  await clearLayers(ctx.window);
});

// ── 13b: a frame past its caps, its window (R5's C6, the plan's 2.13) ─────────

// The framed artboard past its caps (4096 px a side, 16 MP) is drawn on a canvas stretched
// over its box; what of it is seen and 256 px about it is drawn over that at the stage's
// density (PlanCanvas's window, data-plan-window). Read where the stretch is at least
// FRAMED_STRETCH: 10 × the fit in the default window (4.13 measured at C6's step 0), 20 × in
// CI's and with the layers panel open (2.68 in CI's, 10 × there being 1.34).
const FRAMED_ZOOMS = [10, 20];
const FRAMED_STRETCH = 2.5;
// The photo's bottom edge against bar-id's white bar, its 10 % to 90 % step down a column in
// the screen's px (the median of 11 columns 8 px apart, 60 px each way): 0.8 unstretched in
// every window (C6's step 0, at the fit and at 4 × in CI's), 3.51 at 10 × in the default window
// and 2.36 at 20 × in CI's stretched. With the window held to BAR_EDGE: a hard edge on the
// screen's px, antialiased, is 0.8 on a px's edge to 1.6 half way between (one px between the
// two greys, read between px middles), and the window's is where its box puts it (read 0.8 in
// each window, 1.55 in the default window's full run). Without it (hidden by its style, the
// stage before C6) past BAR_EDGE: stretched FRAMED_STRETCH × at least, 0.8 × 2.5 = 2 px at
// least (read 2.36 to 3.6). And the photo's steps in it, down (BAR_BAND) and across
// (BAR_STEP_X), as soft with the window as without it (the photo is the preview's, of fewer px
// than these zooms show): their 50 % points the window's where the canvas under it has them,
// within BAR_AT screen px (read 0.07 to 0.13 down, 0 to 0.07 across).
const BAR_EDGE = 1.65;
const BAR_AT = 0.5;
const lum = (raw, x, y) => {
  const i = (y * raw.width + x) * 4;
  return 0.299 * raw.data[i] + 0.587 * raw.data[i + 1] + 0.114 * raw.data[i + 2];
};
// The step of `raw` at (x, y), down its column (`down`) or along its row, `reach` px each way:
// { width, at }, its 10 % to 90 % width and its 50 % point's px (null where it is no step:
// under 20 levels), each the crossing nearest (x, y).
function stepAt(raw, x, y, reach, down) {
  const [from, to] = down ? [Math.max(0, y - reach), Math.min(raw.height, y + reach)] : [Math.max(0, x - reach), Math.min(raw.width, x + reach)];
  const vs = [];
  for (let i = from; i < to; i++) vs.push(down ? lum(raw, x, i) : lum(raw, i, y));
  const [lo, hi] = [Math.min(...vs), Math.max(...vs)];
  if (hi - lo < 20) return null;
  const mid = (down ? y : x) - from;
  const crossing = (f) => {
    const v = lo + f * (hi - lo);
    let best = null;
    for (let i = 0; i < vs.length - 1; i++) {
      if ((vs[i] - v) * (vs[i + 1] - v) <= 0 && vs[i] !== vs[i + 1]) {
        const p = i + (v - vs[i]) / (vs[i + 1] - vs[i]);
        if (best === null || Math.abs(p - mid) < Math.abs(best - mid)) best = p;
      }
    }
    return best;
  };
  const [a, b, half] = [crossing(0.1), crossing(0.9), crossing(0.5)];
  return a === null || b === null || half === null ? null : { width: Math.abs(b - a), at: from + half };
}
// The photo's steps on a viewShot: its bottom edge a third across (columns -40 to 40 px of
// it), the band's down there, and the step across (rows 40 to 120 px above the band), each the
// median of its 11 reads; and where the layout has them, on the shot's px as stepAt counts
// them (a px's middle at +0.5).
async function photoEdges() {
  const shot = await viewShot();
  const c = (await state()).outputContentRect;
  const [bottom, band] = [(c.y + c.height) * shot.k, (c.y + (c.height * (BAR_PHOTO.height - BAR_BAND)) / BAR_PHOTO.height) * shot.k];
  const [third, across] = [(c.x + c.width / 3) * shot.k, (c.x + (c.width * BAR_STEP_X) / BAR_PHOTO.width) * shot.k];
  const median = (reads) => {
    const got = reads.filter(Boolean);
    const of = (key) => got.map((r) => r[key]).sort((a, b) => a - b)[Math.floor(got.length / 2)];
    return got.length === reads.length ? { width: round(of("width"), 3), at: round(of("at"), 3) } : { width: null, at: null, reads: reads.length - got.length };
  };
  const reads = (read) => Array.from({ length: 11 }, (_, i) => read(i));
  const [col, rows] = [Math.round(third), [Math.round(bottom), Math.round(band)]];
  return {
    bottom: median(reads((i) => stepAt(shot.raw, col - 40 + 8 * i, rows[0], 60, true))),
    band: median(reads((i) => stepAt(shot.raw, col - 40 + 8 * i, rows[1], 60, true))),
    across: median(reads((i) => stepAt(shot.raw, Math.round(across), rows[1] - 40 - 8 * i, 60, false))),
    layout: { bottom: round(bottom - 0.5, 3), band: round(band - 0.5, 3), across: round(across - 0.5, 3) },
  };
}
// The view panned (two wheel events whose sideways parts cancel, the editor's pan) till the
// photo's bottom edge, a third across, is at `at` (page px), within a css px.
async function bringEdgeTo(at) {
  for (let i = 0; i < 60; i++) {
    const vp = await ctx.window.locator("[data-editor-viewport]").boundingBox();
    const c = (await state()).outputContentRect;
    const [dx, dy] = [at.x - (vp.x + c.x + c.width / 3), at.y - (vp.y + c.y + c.height)];
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) break;
    await ctx.window.mouse.move(at.x, at.y);
    const wheel = async (wx, wy) => {
      await ctx.window.mouse.wheel(wx, wy);
      await new Promise((resolve) => setTimeout(resolve, 16));
    };
    const [mx, my] = [Math.max(-100, Math.min(100, dx)), Math.max(-100, Math.min(100, dy))];
    if (Math.abs(my) >= 0.5) {
      await wheel(Math.abs(my), -my / 2);
      await wheel(-Math.abs(my), -my / 2);
    }
    if (Math.abs(mx) >= 0.5) await wheel(-mx, 0);
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

// The zoom 13b reads at, from the fit: the first of FRAMED_ZOOMS × the fit (the view's scale no
// more than 20) at which the artboard's canvas is stretched FRAMED_STRETCH × or more.
async function framedZoom(what) {
  const fit = await state();
  const dpr = await ctx.window.evaluate(() => window.devicePixelRatio);
  const fitScale = fit.viewTransform?.scale ?? 1;
  const stretchAt = (z) => {
    const by = Math.min(20, fitScale * z) / fitScale;
    const rect = { width: fit.outputRect.width * by, height: fit.outputRect.height * by };
    return (rect.width * dpr) / backingPast(rect, dpr)[0];
  };
  const z = FRAMED_ZOOMS.find((at) => stretchAt(at) >= FRAMED_STRETCH);
  note(`${what}: the fit, the zoom read at and the stretch there`, { fitScale: round(fitScale, 3), dpr, artboard: [round(fit.outputRect.width * dpr), round(fit.outputRect.height * dpr)], stretch: FRAMED_ZOOMS.map((at) => [at, round(stretchAt(at), 3)]), zoom: z });
  expect(z, `a zoom of ${FRAMED_ZOOMS.join(" or ")} × the fit stretching the artboard's canvas ${FRAMED_STRETCH} × or more`).toBeDefined();
  return { dpr, z, zoom: Math.min(20, fitScale * z) };
}

test("13b: in a frame past its caps, what is seen is drawn at the stage's density: the bar's edge sharp, a text a piece over it, a pan past its margin drawn once still", async () => {
  test.setTimeout(240_000);
  await wideStage(ctx.window);
  const opened = async () => {
    await open(photos.midCamera, "artboard", { record: true });
    await expect.poll(async () => {
      await backdoor("applyFramePreset", "bar-id");
      return (await backdoor("getDocument")).artboards[0].children.some((node) => node.id === "frame");
    }, { timeout: 30_000 }).toBe(true);
    await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model"), { timeout: 15_000 }).toBe(true);
    await openTool(ctx.window, "none");
  };
  await opened();
  await stageSettled();
  const { dpr, zoom } = await framedZoom("13b");

  // A text past its cap in the frame, on the photo: a piece, sharp, over the window.
  await pastTheCap((k) => [glyphsText("past", k)], null, { opened: () => undefined, zoom });
  await stageSettled();
  let plan = await backdoor("getPlanCanvas");
  const out = (await state()).outputRect;
  const stretch = round((out.width * dpr) / plan.width, 3);
  note("13b: zoomed in, the artboard's canvas, its stretch and the window", { backing: [plan.width, plan.height], stretch, window: plan.window, windowDraws: plan.windowDraws });
  expect(stretch, "the artboard's canvas stretched").toBeGreaterThanOrEqual(FRAMED_STRETCH);
  expect(plan.window, "the window drawn for what is seen").toEqual(expect.objectContaining({ settled: true }));
  await expectPiece("past", "in a frame, zoomed in");
  await expectSharp("past", "glyphs", "in a frame, zoomed in");

  // The photo's bottom edge on the bar at the stage's middle: as sharp as on the screen's px;
  // the window hidden, the canvas stretched, not. Its steps in it where the canvas under the
  // window has them. (Down, the viewport's middle: at 20 × they reach some 275 css px above it.)
  await putLayers([]);
  const clear = await stageClear();
  const view = await ctx.window.locator("[data-editor-viewport]").boundingBox();
  await bringEdgeTo({ x: clear.x + clear.width / 2, y: view.y + view.height / 2 });
  await stageSettled();
  plan = await backdoor("getPlanCanvas");
  expect(plan.window, "the window drawn for what is seen at the edge").toEqual(expect.objectContaining({ settled: true }));
  const sharp = await photoEdges();
  // A frame drawn so before the screenshot: capturePage copies the last frame (173 #15 in a
  // whole run copied one with the window still shown).
  const hide = (hidden) => ctx.window.evaluate((h) => {
    for (const el of document.querySelectorAll("canvas[data-plan-window]")) el.style.visibility = h ? "hidden" : "";
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve))));
  }, hidden);
  let soft;
  try {
    await hide(true);
    soft = await photoEdges();
  } finally {
    await hide(false);
  }
  note("13b: the photo's bottom edge on the bar and its steps, with the window and without (the screen's px: the 10 % to 90 % width and the 50 % point, the medians)", { sharp, soft, window: plan.window });
  for (const edge of ["bottom", "band", "across"]) {
    expect(sharp[edge].width, `the ${edge} step with the window`).not.toBe(null);
    expect(soft[edge].width, `the ${edge} step without it`).not.toBe(null);
  }
  expect(sharp.bottom.width, "the bottom edge with the window").toBeLessThanOrEqual(BAR_EDGE);
  expect(soft.bottom.width, "the bottom edge without it, its canvas stretched").toBeGreaterThan(BAR_EDGE);
  for (const edge of ["band", "across"]) {
    expect(Math.abs(sharp[edge].at - soft[edge].at), `the ${edge} step where the canvas under the window has it`).toBeLessThanOrEqual(BAR_AT);
  }

  // A pan past its margin (256 px of the screen's: 600 here): at once neither the window nor
  // the canvas under it drawn, the window not drawn for what is seen; once still, the window
  // drawn once, the canvas not.
  const before = await backdoor("getPlanCanvas");
  const atOnce = await ctx.window.evaluate(async (by) => {
    const view = document.querySelector("[data-editor-viewport]").getBoundingClientRect();
    const [x, y] = [view.left + view.width / 2, view.top + view.height / 2];
    document.elementFromPoint(x, y).dispatchEvent(new WheelEvent("wheel", {
      deltaX: by / window.devicePixelRatio, deltaY: 0, clientX: x, clientY: y, bubbles: true, cancelable: true, composed: true,
    }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return window.__afterframeTest.getPlanCanvas();
  }, 600);
  await stageSettled();
  const after = await backdoor("getPlanCanvas");
  const counts = (p) => ({ draws: p.draws, windowDraws: p.windowDraws, window: p.window });
  note("13b: a pan past the window's margin: before, at once and once still", { before: counts(before), atOnce: counts(atOnce), after: counts(after) });
  expect(atOnce.windowDraws, "at once: the window not drawn").toBe(before.windowDraws);
  expect(atOnce.window?.settled, "at once: the window not drawn for what is seen").toBe(false);
  expect(after.windowDraws, "once still: the window drawn once").toBe(before.windowDraws + 1);
  expect(after.window?.settled).toBe(true);
  expect(after.draws, "the canvas under it not drawn for a pan").toBe(before.draws);
});

// ── 13c: a viewport of up to 24 MP at its dpr (R5's C6c) ─────────────────────

// The layer canvas is drawn at the screen's density up to LAYER_CANVAS_PIXELS of the stage's
// viewport and lower past it (stageLattice.js layerDensityOf: dpr × √(24 MP / ((w·dpr + 1)
// (h·dpr + 1))), w × h the viewport's css px): 24 MP since R5's C6c (the owner's 「提到 2400
// 万」, 2026-12-18), 16 MP before. In a frame the stage is on the export's lattice only where
// the layer canvas is at the screen's density (EditorOverlay's latticeOn), its window over the
// artboard past the caps; a window, as a piece, stays within PICTURE_PIXELS. Read with the page
// emulated by CDP (Emulation.setDeviceMetricsOverride, as C6's measure and the bench's WINDOW
// do), inside whatever window the run has, at DPR 2: BIG.within, a Studio Display at "More
// Space" full screen, and BIG.past, past 24 MP. Read (C6c, 2026-12-18, in the default, CI's,
// 684's, the layers panel's and the mini's windows alike): BIG.within's viewport 3200 × 1756 css,
// 22.487 MP at DPR 2, 6.3 % under 24 MP (C6's measure's 3200 × 1900 was 23.8 MP, 0.8 % under:
// not used), the layer canvas 6401 × 3513 at 2; BIG.past's 3600 × 2156, 31.058 MP, 29 % over,
// the layer canvas 6331 × 3792 at 1.7581 (at 16 MP it was 1.4355; a bite at 32 MP gives 2).
const LAYER_CANVAS_PIXELS = 24e6;
const PICTURE_PIXELS = 16e6; // canvasHelpers.js MAX_CANVAS_PIXELS: a piece's, a window's
const BIG = { within: { width: 3200, height: 1800 }, past: { width: 3600, height: 2200 } };
// 13b's photo (6000 px wide) in bar-id on BIG.within: at the fit W 3867 × 3038, not past the
// caps. WITHIN_CAPS_W: past them (4096 px a side) with what is seen of it within PICTURE_PIXELS
// at DPR 2: its window read 4300 × 3379 at 2 (14.5 MP, 9 % under; zoomAt lands within 2 %, 4387
// × 3447 at most, 15.1 MP). PAST_VIEW_W: what is seen of it past PICTURE_PIXELS (5800 wide, past
// the viewport's 3512 px high), its window within them at the density that fits, C6c's known
// limit: read 5081 × 3128 at 1.781 (15.89 MP; 5120 × 3101 at 1.766 with the layers panel
// open), 1.12× soft. Both below the photo's own width, so on the lattice.
const WITHIN_CAPS_W = 4300;
const PAST_VIEW_W = 5800;

async function emulateBig(cdp, { width, height }) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await ctx.window.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h && devicePixelRatio === 2, [width, height], { timeout: 10_000 });
}
// The stage's viewport, css px, and its px at the page's dpr as layerDensityOf counts them.
async function viewportPx() {
  const vp = await ctx.window.locator("[data-editor-viewport]").boundingBox();
  const dpr = await ctx.window.evaluate(() => window.devicePixelRatio);
  return { width: vp.width, height: vp.height, dpr, px: (vp.width * dpr + 1) * (vp.height * dpr + 1) };
}
// The framed window's canvas: its backing and its px a css px, or null where there is none.
const planWindow = () => ctx.window.evaluate(() => {
  const el = document.querySelector("canvas[data-plan-window]");
  if (!el || getComputedStyle(el).display === "none") return null;
  const box = el.getBoundingClientRect();
  return { width: el.width, height: el.height, density: el.width / box.width };
});
// 13b's photo in bar-id, nothing selected, the stage read by installStageReader.
async function openFramedBig() {
  await open(photos.midCamera, "artboard", { record: true });
  await expect.poll(async () => {
    await backdoor("applyFramePreset", "bar-id");
    return (await backdoor("getDocument")).artboards[0].children.some((node) => node.id === "frame");
  }, { timeout: 30_000 }).toBe(true);
  await openTool(ctx.window, "none");
  await installStageReader();
  await stageSettled();
}

// What of a stage (installStageReader's) is off the export's lattice, at DPR 2, as 13c reads it:
// W the artboard's width on the screen's px (windowed past the caps or not, as asked), the
// layer canvas at 2, one canvas painting the artboard, at the fit its backing W × H, the frame's
// canvas and the layer canvas's view where stageRect has the box. None where it is on it.
function offLattice(what, now, { windowed }) {
  const L = now.lattice;
  if (!L?.exact || L.windowed !== windowed) return [`${what}: not on the export's lattice${windowed ? " past the caps" : ""} (${JSON.stringify(L)})`];
  const problems = [];
  const W = Math.round(now.outputRect.width * now.dpr);
  if (L.W !== W) problems.push(`${what}: W ${L.W}, the artboard ${W} screen px wide`);
  if (now.layers.density !== 2) problems.push(`${what}: the layer canvas at ${now.layers.density}`);
  if (now.canvases !== 1) problems.push(`${what}: ${now.canvases} canvases paint the artboard`);
  if (!windowed && (now.backing[0] !== L.W || now.backing[1] !== L.H)) problems.push(`${what}: the frame's canvas ${now.backing.join(" × ")}, not ${L.W} × ${L.H}`);
  const box = pageBox(now);
  for (const side of ["x", "y", "width", "height"]) {
    if (!(Math.abs(now.painted[side] - box[side]) <= 1e-3)) problems.push(`${what}: the frame's canvas ${side} ${now.painted[side]}, stageRect's ${box[side]}`);
    if (!(Math.abs(now.layers.view[side] - box[side]) <= 1e-3)) problems.push(`${what}: the layer canvas's view ${side} ${now.layers.view[side]}, stageRect's ${box[side]}`);
  }
  return problems;
}

test("13c: on a viewport of up to 24 MP at its dpr the layers are at the screen's density, a text at the fit sharp, a frame on the lattice with its window past the caps; past 24 MP lower, as layerDensityOf says", async () => {
  test.setTimeout(300_000);
  // The window's own density, before the page is emulated at DPR 2.
  const ownDpr = await ctx.window.evaluate(() => window.devicePixelRatio);
  const cdp = await ctx.window.context().newCDPSession(ctx.window);
  const readings = { ownDpr };
  const problems = [];
  try {
    await emulateBig(cdp, BIG.within);
    await open(photos.mid);
    // Within 24 MP: the layer canvas at DPR 2, its backing the viewport's; a text at the fit
    // (not past its cap) drawn as the node drawn whole at the stage's density is.
    const within = await viewportPx();
    readings.within = { page: BIG.within, viewport: [within.width, within.height], MP: round(within.px / 1e6, 3), under24: `${round((1 - within.px / LAYER_CANVAS_PIXELS) * 100, 2)} %` };
    expect(within.dpr).toBe(2);
    expect(within.px, "the stage's viewport within 24 MP at its dpr").toBeLessThanOrEqual(LAYER_CANVAS_PIXELS);
    await putLayers([glyphsText("fit", 1)]);
    let lc = await layerCanvas();
    readings.within.layerCanvas = { backing: [lc.width, lc.height], density: lc.density, node: nodesOf(lc, "fit")[0] };
    expect(lc.density, "the layer canvas at the screen's density").toBe(2);
    expect([lc.width, lc.height], "its backing the viewport's at it").toEqual([Math.ceil(within.width * 2 + 1), Math.ceil(within.height * 2 + 1)]);
    expect(nodesOf(lc, "fit")[0], "the text drawn whole, within its cap").toEqual(expect.objectContaining({ drawn: true, fits: true, cut: false }));
    // Read off the screen where the window's own density is the page's, 2: in a window forced
    // to 1 (CI's, 684's) capturePage copies it at 1 (3200 × 1800 for the page's 6400 × 3600),
    // and CDP's Page.captureScreenshot at 2 has the stage half a device px off (read in CI's
    // window: the ink's centroid 0.44, 0.49 px off, 0.11 % of px off by more than 8 levels). Held
    // to 13's glyphs limits: read mean 0, all within 2 levels, none off by more than 8, in the
    // default window (either way of reading), with the layers panel open and in the mini's.
    if (ownDpr === 2) await expectSharp("fit", "glyphs", "13c, at the fit on 3200 × 1800 at DPR 2", { pastCap: false, onOutput: true });
    else note("13c: the text at the fit not read off the screen", `the window's own density is ${ownDpr}`);

    // In a frame: on the export's lattice at the fit (W the artboard's width on the screen's px,
    // the frame's canvas W × H where stageRect has it, the layer canvas's view that box); past
    // the caps with all of it on the stage, windowed, its window drawn at DPR 2 for what is seen;
    // past PICTURE_PIXELS of it seen, a window within PICTURE_PIXELS (at the density that fits:
    // C6c's known limit, read).
    await openFramedBig();
    const onLattice = (what, now, how) => problems.push(...offLattice(what, now, how));
    let now = await stageNow();
    readings.framedFit = { W: now.lattice?.W, H: now.lattice?.H, windowed: now.lattice?.windowed, backing: now.backing, window: await planWindow() };
    onLattice("framed, at the fit", now, { windowed: false });
    if (now.plan.window) problems.push("framed, at the fit: a window over a canvas not stretched");
    const at = await middleOfStage();
    const toWidth = async (W) => {
      const s = await stageNow();
      await zoomAt(at, s.scale * (W / (s.outputRect.width * s.dpr)));
      await stageSettled();
      return stageNow();
    };
    now = await toWidth(WITHIN_CAPS_W);
    let win = await planWindow();
    readings.framedPastCaps = { W: now.lattice?.W, H: now.lattice?.H, windowed: now.lattice?.windowed, backing: now.backing, window: win, settled: now.plan.window?.settled };
    onLattice(`framed, past the caps at ${WITHIN_CAPS_W}`, now, { windowed: true });
    if (!now.plan.window?.settled || !win) problems.push(`framed, past the caps at ${WITHIN_CAPS_W}: the window not drawn for what is seen`);
    // Its box read to a 64th of a css px: its density to 1e-5 (read 2).
    else if (Math.abs(win.density - 2) > 1e-3) problems.push(`framed, past the caps at ${WITHIN_CAPS_W}: the window at ${win.density} px a css px, not 2`);
    now = await toWidth(PAST_VIEW_W);
    win = await planWindow();
    readings.framedPastView = { W: now.lattice?.W, H: now.lattice?.H, windowed: now.lattice?.windowed, window: win, settled: now.plan.window?.settled };
    onLattice(`framed, past the caps at ${PAST_VIEW_W}`, now, { windowed: true });
    if (!now.plan.window?.settled || !win) problems.push(`framed, past the caps at ${PAST_VIEW_W}: the window not drawn for what is seen`);
    else if (win.width * win.height > PICTURE_PIXELS) problems.push(`framed, past the caps at ${PAST_VIEW_W}: the window ${win.width} × ${win.height}, past 16 MP`);

    // Past 24 MP: the layer canvas lower, at what layerDensityOf gives; in a frame no lattice.
    await emulateBig(cdp, BIG.past);
    await open(photos.mid);
    const past = await viewportPx();
    const lower = 2 * Math.sqrt(LAYER_CANVAS_PIXELS / past.px);
    readings.past = { page: BIG.past, viewport: [past.width, past.height], MP: round(past.px / 1e6, 3), density: lower };
    expect(past.px, "the stage's viewport past 24 MP at its dpr").toBeGreaterThan(LAYER_CANVAS_PIXELS);
    await putLayers([glyphsText("fit", 1)]);
    lc = await layerCanvas();
    readings.past.layerCanvas = { backing: [lc.width, lc.height], density: lc.density };
    expect(lc.density, "past 24 MP: the layer canvas at layerDensityOf's density").toBeCloseTo(lower, 9);
    expect(lc.density, "below the screen's").toBeLessThan(2);
    await openFramedBig();
    now = await stageNow();
    readings.past.framed = { lattice: now.lattice, density: now.layers.density, window: await planWindow() };
    if (now.lattice !== null) problems.push(`past 24 MP, framed: on a lattice (${JSON.stringify(now.lattice)})`);
    if (Math.abs(now.layers.density - lower) > 1e-9) problems.push(`past 24 MP, framed: the layer canvas at ${now.layers.density}, not ${lower}`);
  } finally {
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await cdp.detach();
  }
  note("13c: the viewports (css px, MP at DPR 2), the layer canvas and the frame at each", readings);
  expect(problems).toEqual([]);
});

// 13d (R5's C6d; the lead's decision of 2026-12-18 on C6c's review, S2 #1): past 16 MP of
// viewport the compositor keeps as much more as the layer canvas is larger (layerBytesOf), so
// that what C6c makes at the screen's density there is not halved beside a piece. On BIG.within
// at 4× the fit: 13's text past its cap at the middle (its piece within PICTURE_PIXELS at the
// stage's density, about 63 MB, and its stand-in, about 16 MB), and over it, its bottom
// STICKER_GAP px above the text's middle so that it is what is furthest from the middle, an
// opaque sticker drawn one to one (13 (sticker)'s checker, STICKER_13D's px with a 24 px outline:
// about 44.6 MB). What is seen needs more than LAYER_BYTES and less than the 22.5 MP layer
// canvas's budget (134.9 MiB). With LAYER_BYTES (C6c's, the bite) the sticker is made at half the
// density: over budget, and 2× soft on the screen. Read where the window's own density is 2, as
// 13c reads (only its block, INSET px in: the text is under its edge). Read at C6d (default
// window, 6401 × 3513, 22.487 MP): kept 122.82 MiB of 134.92 (the piece 58.37, its stand-in
// 15.25), not over budget, the sticker at W (19443.712); on the screen against it drawn whole:
// mean 0, 100 % within 2 levels, none off by more than 8 (PAST_LIMIT.glyphs: 0.5, 99.5 %,
// 0.01 %). The bite, the compose's budget maxBytes (96 MiB): over budget (pastTheCap fails);
// without the counters' checks, kept 90.9, the sticker at W / 2 (9721.856), on the screen mean
// 2.436, 85.5 % within 2, 4.96 % off by more than 8.
const STICKER_13D = { width: 3600, height: 3000, square: 80 };
const STICKER_GAP = 256;

test("13d: past 16 MP of viewport the compositor keeps more: beside a text past its cap at 4× the fit, a sticker at the screen's density, none halved", async () => {
  test.setTimeout(300_000);
  const ownDpr = await ctx.window.evaluate(() => window.devicePixelRatio);
  const cdp = await ctx.window.context().newCDPSession(ctx.window);
  const picture = await checkerSticker(STICKER_13D);
  const readings = { ownDpr };
  try {
    await emulateBig(cdp, BIG.within);
    // The output's height in the stage's px at k (mid's photo, 1600 × 1000).
    const outputH = (k) => (PAST_W / k) * (1000 / 1600);
    const { lc } = await pastTheCap((k) => [glyphsText("past", k), {
      id: "stk", type: "image", src: picture, natural: { w: STICKER_13D.width, h: STICKER_13D.height },
      scale: (STICKER_13D.width / PAST_W) * k, anchor: { u: 0.5, v: 0.5 - (STICKER_13D.height / 2 + STICKER_GAP) / outputH(k) },
      rotation: 0, opacity: 100, outlineWidth: 24, outlineColor: "#ffffff", outlineOpacity: 100,
    }], null, { zoom: 4 });
    const MiB = (v) => round(v / 2 ** 20, 2);
    const [sticker] = nodesOf(lc, "stk");
    readings.layerCanvas = {
      backing: [lc.width, lc.height], MP: round((lc.width * lc.height) / 1e6, 3), density: lc.density, W: lc.target.width,
      zoom: round((await state()).viewTransform?.scale ?? 1, 3), keptMiB: MiB(lc.bytes), budgetMiB: MiB(layerBytesOf(lc)),
      pieceMiB: MiB(lc.pieceBytes), standInMiB: MiB(lc.standInBytes), overBudget: lc.overBudget,
    };
    readings.sticker = { density: sticker?.density, fits: sticker?.fits, box: sticker?.box && Object.fromEntries(Object.entries(sticker.box).map(([k, v]) => [k, round(v)])) };
    note("13d: the layer canvas (its backing, MP, density, W at 4×; MiB kept, its budget, of pieces and stand-ins) and the sticker", readings);
    expect(lc.density, "the layer canvas at the screen's density").toBe(2); // read 2 (13c's)
    // None halved (the compositor's counters): the text's piece and the sticker at the stage's
    // density (read W, 19443.712; the bite's W / 2).
    await expectPiece("past", "13d, the text past its cap at 4× on 3200 × 1800 at DPR 2");
    expect(sticker, "the sticker drawn whole at the stage's density, not half").toEqual(expect.objectContaining({
      drawn: true, cut: false, fits: true, density: lc.target.width,
    }));
    // What it keeps within the layer canvas's budget (pastTheCap's) and past LAYER_BYTES: held by
    // the budget past 16 MP (read 122.82 MiB of 134.92; the bite's 90.9, over budget).
    expect(lc.bytes, "what it keeps past 96 MiB").toBeGreaterThan(LAYER_BYTES);
    if (ownDpr === 2) await expectSharp("stk", "glyphs", "13d, the sticker beside a text past its cap at 4× on 3200 × 1800 at DPR 2", { pastCap: false, onBlock: true });
    else note("13d: the sticker not read off the screen", `the window's own density is ${ownDpr}`);
  } finally {
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await cdp.detach();
  }
  await clearLayers(ctx.window);
});

// ── 13e to 13g: the window while a panel's control moves (R5's C6d) ──────────

// While a change is on its way from the panel (a slider dragged, a number scrubbed or typed: no
// step yet, editHistory.isOnItsWay), the framed window at most WINDOW_DEFER_GAIN denser than the
// canvas under it (stageWindow.js windowPutOff; the lead's decision of 2026-12-18 on C6c's
// review, S2 #2) is not drawn while the change moves: hidden, the canvas under it, drawn at each
// step, seen. It is drawn once, at once, when the release makes the step, or once what it shows
// has been still STILL_MS on the screen (counted from two frames after the change: PlanCanvas;
// a pointer held, a number typed in a field kept focused: no step yet, and none known to be
// coming; C6d's review), on the lattice again. Read at C6d (eb69689a): at the fit on a stage
// of 3200 × 1856 css at DPR 2 (DEFERRED; BIG.within's has no window) its 4106 × 3226 px a
// 1.0024 × denser than the 4096 × 3218 under it (blur-card's 1.0066), at C6c drawn at each of a
// drag's steps (106 a drag, frame p95 16.8 ms against 10.1 at 16 MP). A denser one is drawn at
// each step as before (73feb68d): zoomed in past the caps it is 1.65 to 4.15 × denser in the
// default window at 4 × to 10 × the fit, 1.34 to 2.68 in CI's at 10 × and 20 ×, and hidden the
// artboard is seen as much softer (13b). A change made a step at once (a click, an undo) draws
// it at once. WINDOW_DEFER_GAIN is stageWindow.js's, as stageWindow.test.js pins it (a copy, as
// this spec's other limits are: change both).
const WINDOW_DEFER_GAIN = 1.25; // stageWindow.js
// The stage's viewport (css px) 13e is at the fit on, at DPR 2: its artboard just past the
// caps (4106 px wide), its layer canvas within 24 MP (6401 × 3713, 23.77 MP). The page is
// emulated taller than it by what the editor's head and what is above it take on this platform
// (deferredStage): on a Mac 44 css px (the page 3200 × 1900, C6d's); on Windows its title strip
// (html.platform-win32, 36 css px) as much more. GitHub's Windows runner, 2026-12-18:
// BIG.within's 3200 × 1800 page a viewport of 3200 × 1720 (1756 on a Mac), the artboard at the
// fit 3781 px wide (3867 on a Mac). At the 3200 × 1900 page the stage there is 3200 × 1820 and
// the artboard 4020 (this Mac with the strip), under the caps: no window.
const DEFERRED = { width: 3200, height: 1856 };
// A change that came less than STILL_MS after the last step was read, by STEP_SLACK, the window
// put off was not drawn between them; one more than STILL_MS after, by as much, it was, once
// (still that long on the screen); between, either. Put off, PlanCanvas counts still from two
// frames after a change, the frame its read is in (two frames are waited for, the change lands
// within the frame its input came in) or the one before: so the count is the change's time
// from the read within a frame, 17 ms at 60 Hz, 33 at 30 (a software-composited VM), and from
// the read to the next change is the test's own time, not the time a step takes to show. Read
// 2026-12-18: GitHub's Windows runner 164 to 203 ms read to read in 13f and 13g (still counted
// from the change at 170b1f02, the window drawn between steps; how much of that was the time a
// step takes to show is not read there); this Mac in its window (1024 × 684 at DPR 1,
// composited without the GPU, its title strip) 148 to 176 ms from a step's input to the next
// frame and 9 to 23 from a read to the next input, 6 to 12 with still so counted. At C6d's
// review: steps 23 to 34 ms apart in the default window.
const STEP_SLACK = 50;
// The framed window's px a css px over the canvas's under it, read off the page.
const windowGain = () => ctx.window.evaluate(() => {
  const density = (el) => el.width / el.getBoundingClientRect().width;
  return density(document.querySelector("canvas[data-plan-window]")) / density(document.querySelector("canvas[data-plan-canvas]"));
});
// The stage while a panel's slider `testId` moves, in one call two frames after the last input:
// when (the page's clock), when the last change came (`changedAt`: the page's last input event,
// a slider moved, a key typed in a field; dragSlider listens), the plan's counts, the slider's
// value and the window as it is shown (null where hidden or none).
const readDrag = (testId) => ctx.window.evaluate(async (id) => {
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const el = document.querySelector("canvas[data-plan-window]");
  const shown = el && getComputedStyle(el).display !== "none" ? { width: el.width, height: el.height, density: el.width / el.getBoundingClientRect().width } : null;
  return {
    at: performance.now(), changedAt: window.__changedAt ?? null, plan: window.__afterframeTest.getPlanCanvas(),
    value: Number(document.querySelector(`[data-testid="${id}"]`).value), shown,
  };
}, testId);
// The page's clock at each input event (a change from the panel), for readDrag.
const listenForChanges = () => ctx.window.evaluate(() => {
  if (window.__changedAt !== undefined) return;
  window.__changedAt = null;
  document.addEventListener("input", () => { window.__changedAt = performance.now(); }, true);
});
// A panel's slider (its range input) dragged by the pointer: pressed at `from` of its width (its
// value there, the drag's first step), moved `by` css px `steps` times, each read (readDrag) at
// once; `hold(last, moveOn)` before it is let go (the pointer still down: `moveOn()` moves it a
// step more and reads it); read again two frames after it is let go.
async function dragSlider(testId, { from = 0.25, steps = 5, by = 8, hold = null } = {}) {
  await listenForChanges();
  const box = await ctx.window.getByTestId(testId).boundingBox();
  const at = { x: box.x + box.width * from, y: box.y + box.height / 2 };
  await ctx.window.mouse.move(at.x, at.y);
  await ctx.window.mouse.down();
  const during = [await readDrag(testId)];
  for (let i = 1; i <= steps; i++) {
    await ctx.window.mouse.move(at.x + i * by, at.y);
    during.push(await readDrag(testId));
  }
  const held = hold && await hold(during.at(-1), async () => {
    await ctx.window.mouse.move(at.x + (steps + 1) * by, at.y);
    return readDrag(testId);
  });
  await ctx.window.mouse.up();
  return { during, held, atRelease: await readDrag(testId) };
}
// Read again (readDrag) until the window has been drawn since `last`, for about a second at most.
async function untilDrawn(testId, last) {
  let now = last;
  for (let i = 0; i < 40 && now.plan.windowDraws === last.plan.windowDraws; i++) now = await readDrag(testId);
  return now;
}
// How long each of `reads` (readDrag's) was still on the screen before the next change: from
// its read to the next one's change (the first, the press, none).
const stillBefore = (reads) => reads.map((r, i) => (i === 0 ? 0 : r.changedAt - reads[i - 1].at));
// What of a drag whose window is put off is not as the steps' times say (STEP_SLACK): drawn
// since the last read not at all, or once where the last was still STILL_MS or more before
// this one's change came.
function putOffSteps(what, reads, from) {
  const problems = [];
  const still = stillBefore(reads);
  reads.forEach((r, i) => {
    const drawn = r.plan.windowDraws - (i === 0 ? from : reads[i - 1].plan.windowDraws);
    const may = still[i] < STILL_MS - STEP_SLACK ? [0] : still[i] > STILL_MS + STEP_SLACK ? [1] : [0, 1];
    if (!may.includes(drawn)) problems.push(`${what}: the window drawn ${drawn} × at step ${i}, its change ${round(still[i])} ms after the last was read`);
  });
  return problems;
}
// The page emulated by CDP at DPR 2 so that the stage's viewport is `stage` (css px): first as
// on a Mac (the editor's head 44 css px), then, once the editor is open, by what is around the
// viewport on this platform (Windows's title strip), the stage settled at it.
async function deferredStage(cdp, stage, open) {
  const page = { width: stage.width, height: stage.height + 44 };
  await emulateBig(cdp, page);
  await open();
  const was = await ctx.window.locator("[data-editor-viewport]").boundingBox();
  const at = { width: page.width + Math.round(stage.width - was.width), height: page.height + Math.round(stage.height - was.height) };
  if (at.width !== page.width || at.height !== page.height) {
    await emulateBig(cdp, at);
    await stageSettled();
  }
  const now = await ctx.window.locator("[data-editor-viewport]").boundingBox();
  expect([now.width, now.height], `the stage's viewport on a page of ${at.width} × ${at.height}`).toEqual([stage.width, stage.height]);
  return { page: at, first: [was.width, was.height] };
}
// 13b's photo in bar-id, at the photo's panel (its sliders), the stage read by
// installStageReader.
async function openFramedPanel() {
  await open(photos.midCamera, "artboard", { record: true });
  await expect.poll(async () => {
    await backdoor("applyFramePreset", "bar-id");
    return (await backdoor("getDocument")).artboards[0].children.some((node) => node.id === "frame");
  }, { timeout: 30_000 }).toBe(true);
  await openTool(ctx.window, "photo");
  await expect(ctx.window.getByTestId("frame-photo-radius")).toBeVisible();
  await installStageReader();
  await stageSettled();
}
const strictlyUp = (values) => values.every((v, i) => i === 0 || v > values[i - 1]);
const RADIUS = "frame-photo-radius";
const counts = (r) => ({ value: r.value, draws: r.plan.draws, windowDraws: r.plan.windowDraws, hidden: r.plan.window?.hidden, shown: !!r.shown, at: round(r.at) });

test("13e: at the fit past the caps a panel's slider moved does not draw the window: hidden, drawn once held still and at its release, on the lattice; a number typed and kept, once still; a click and an undo at once", async () => {
  test.setTimeout(240_000);
  const cdp = await ctx.window.context().newCDPSession(ctx.window);
  const problems = [];
  try {
    const emulated = await deferredStage(cdp, DEFERRED, openFramedPanel);
    let now = await stageNow();
    problems.push(...offLattice("at the fit", now, { windowed: true }));
    const before = now.plan;
    expect(before.window, "a window at the fit, drawn for what is seen").toEqual(expect.objectContaining({ settled: true, hidden: false }));
    const gain = await windowGain();
    note("13e: at the fit on a stage of 3200 × 1856 at DPR 2 (the page, its viewport as first emulated), the window and its gain", { ...emulated, lattice: now.lattice, window: before.window, gain: round(gain, 4), win: await planWindow() });
    expect(gain, "the window a little denser than the canvas under it").toBeLessThanOrEqual(WINDOW_DEFER_GAIN);

    // The corners' slider dragged: at each step the canvas under it drawn, the window not and
    // hidden. Held still, the pointer down: drawn once, shown, on the lattice; moved again,
    // hidden. At its release drawn once, at once, shown, and once settled no more.
    const { during, held, atRelease } = await dragSlider(RADIUS, {
      hold: async (last, moveOn) => {
        const still = await untilDrawn(RADIUS, last);
        const stage = await stageNow();
        return { still, stage, moved: await moveOn() };
      },
    });
    await stageSettled();
    now = await stageNow();
    note("13e: the slider dragged, at each step (ms between reads, and from a read to the next change), held still, moved again, at its release and once settled", {
      before: { draws: before.draws, windowDraws: before.windowDraws }, during: during.map(counts), gaps: during.slice(1).map((r, i) => round(r.at - during[i].at)), still: stillBefore(during).slice(1).map(round),
      held: { still: counts(held.still), after: round(held.still.at - during.at(-1).at), moved: counts(held.moved) }, atRelease: counts(atRelease),
      settled: { draws: now.plan.draws, windowDraws: now.plan.windowDraws, window: now.plan.window },
    });
    expect(strictlyUp(during.map((r) => r.value)), `the corners at each step: ${during.map((r) => r.value)}`).toBe(true);
    expect(strictlyUp([before.draws, ...during.map((r) => r.plan.draws)]), "the canvas under the window drawn at each step").toBe(true);
    problems.push(...putOffSteps("the drag", during, before.windowDraws));
    expect(during.map((r) => [r.plan.window?.hidden, r.shown]), "the window hidden at each step").toEqual(during.map(() => [true, null]));
    const atLast = during.at(-1).plan.windowDraws;
    expect(held.still.plan.windowDraws, "held still: the window drawn once").toBe(atLast + 1);
    expect(held.still.plan.window, "for what is seen, shown, the pointer still down").toEqual(expect.objectContaining({ settled: true, hidden: false }));
    problems.push(...offLattice("held still", held.stage, { windowed: true }));
    expect([held.moved.plan.windowDraws, held.moved.plan.window?.hidden, held.moved.shown], "moved again: hidden, not drawn").toEqual([atLast + 1, true, null]);
    expect(atRelease.plan.windowDraws, "at its release the window drawn once").toBe(atLast + 2);
    expect(atRelease.plan.window, "at once, for what is seen, shown").toEqual(expect.objectContaining({ settled: true, hidden: false }));
    expect(now.plan.windowDraws, "once settled, no more").toBe(atLast + 2);
    problems.push(...offLattice("after the drag", now, { windowed: true }));
    const win = await planWindow();
    if (!win || Math.abs(win.density - 2) > 1e-3) problems.push(`after the drag: the window ${JSON.stringify(win)}, not at 2 px a css px`);

    // A number typed in the corners' field and the field kept (no step till Enter or a blur):
    // hidden at each key, drawn once still, shown, on the lattice; Enter draws nothing more.
    const digits = atRelease.value === 37 ? "62" : "37";
    await ctx.window.getByTestId(RADIUS).locator("xpath=..").locator("input[type=number]").click();
    const keys = [];
    for (const key of digits) {
      await ctx.window.keyboard.press(key);
      keys.push(await readDrag(RADIUS));
    }
    const kept = await untilDrawn(RADIUS, keys.at(-1));
    const focused = await ctx.window.evaluate(() => document.activeElement?.type ?? null);
    const typedStage = await stageNow();
    await ctx.window.keyboard.press("Enter");
    const entered = await readDrag(RADIUS);
    note("13e: a number typed in the corners' field, at each key, kept focused till drawn, at Enter", {
      digits, keys: keys.map(counts), kept: { ...counts(kept), after: round(kept.at - keys.at(-1).at), focused }, entered: counts(entered),
    });
    expect(keys.map((r) => r.value), "each key applied as it is typed").toEqual([Number(digits[0]), Number(digits)]);
    expect(keys.map((r) => [r.plan.window?.hidden, r.shown]), "the window hidden at each key").toEqual(keys.map(() => [true, null]));
    expect(focused, "the field still focused").toBe("number");
    expect(kept.plan.windowDraws, "the number kept: the window drawn once still").toBe(keys.at(-1).plan.windowDraws + 1);
    expect(kept.plan.window, "for what is seen, shown").toEqual(expect.objectContaining({ settled: true, hidden: false }));
    problems.push(...offLattice("a number typed and kept", typedStage, { windowed: true }));
    expect(entered.plan.windowDraws, "Enter: nothing more").toBe(kept.plan.windowDraws);
    expect(entered.plan.window).toEqual(expect.objectContaining({ settled: true, hidden: false }));

    // A click on a background (a step made at once) and its undo: each draws the window at once,
    // two frames after, well inside STILL_MS.
    await openTool(ctx.window, "artboard");
    const bg = (await state()).board.fill?.color === "#000000" ? "#ffffff" : "#000000";
    const atOnce = (how) => ctx.window.evaluate(async ({ how: what, bg: color }) => {
      if (what === "click") document.querySelector(`[data-bg-color="${color}"]`).click();
      else window.__afterframeTest.undo();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return window.__afterframeTest.getPlanCanvas();
    }, { how, bg });
    const clicked = await atOnce("click");
    const undone = await atOnce("undo");
    note("13e: a background clicked and undone, two frames after each", { bg, clicked: { windowDraws: clicked.windowDraws, window: clicked.window }, undone: { windowDraws: undone.windowDraws, window: undone.window } });
    expect(clicked.windowDraws, "a click: the window drawn at once").toBe(entered.plan.windowDraws + 1);
    expect(clicked.window).toEqual(expect.objectContaining({ settled: true, hidden: false }));
    expect(undone.windowDraws, "an undo: the window drawn at once").toBe(entered.plan.windowDraws + 2);
    expect(undone.window).toEqual(expect.objectContaining({ settled: true, hidden: false }));
  } finally {
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await cdp.detach();
  }
  expect(problems).toEqual([]);
});

// A drag of the corners' slider whose window is drawn at each step (not put off): +1 at each,
// shown, for what is seen; its release nothing more.
function drawnAtEachStep(what, { before, during, atRelease, settled }) {
  expect(strictlyUp(during.map((r) => r.value)), `${what}: the corners at each step: ${during.map((r) => r.value)}`).toBe(true);
  expect(during.map((r) => r.plan.windowDraws), `${what}: the window drawn once at each step`).toEqual(during.map((_, i) => before.windowDraws + i + 1));
  expect(during.map((r) => [r.plan.window?.settled, r.plan.window?.hidden, !!r.shown]), `${what}: shown, for what is seen, at each step`).toEqual(during.map(() => [true, false, true]));
  expect([atRelease.plan.windowDraws, settled.windowDraws], `${what}: its release changes nothing on it`).toEqual([before.windowDraws + during.length, before.windowDraws + during.length]);
}

test("13f: zoomed in past the caps (13b's zoom) a panel's slider dragged draws the window at each step, shown", async () => {
  test.setTimeout(240_000);
  await wideStage(ctx.window);
  await openFramedPanel();
  const { zoom } = await framedZoom("13f");
  await zoomAt(await middleOfStage(), zoom);
  await stageSettled();
  const gain = await windowGain();
  const before = await backdoor("getPlanCanvas");
  expect(before.window, "a window drawn for what is seen").toEqual(expect.objectContaining({ settled: true, hidden: false }));
  expect(gain, "the window much denser than the canvas under it").toBeGreaterThan(WINDOW_DEFER_GAIN);
  const { during, atRelease } = await dragSlider(RADIUS);
  await stageSettled();
  const settled = await backdoor("getPlanCanvas");
  note("13f: zoomed in, the gain, the slider dragged at each step, at its release and once settled", { gain: round(gain, 4), before: before.windowDraws, during: during.map(counts), atRelease: counts(atRelease), settled: settled.windowDraws });
  drawnAtEachStep("13f", { before, during, atRelease, settled });
});

// Zoomed in just past the caps, on any screen (R5's C6d review: the line is by how much denser,
// not by the fit): in the run's own window, at BAND.under the window is put off as at the fit
// (hidden at each step, drawn once at its release); at BAND.over, past WINDOW_DEFER_GAIN, drawn
// at each step. Each 4 % from the line (zoomAt lands within 0.2 % here): 1.2 and 1.3, this Mac's
// window at 2.9 × and 3.15 × the fit, CI's at 8.95 × and 9.7 × (the band put off: 2.42 × to 3.03
// × in the one, 7.46 × to 9.33 × in the other; C6d's review).
const BAND = { under: WINDOW_DEFER_GAIN * 0.96, over: WINDOW_DEFER_GAIN * 1.04 };

test("13g: zoomed in just past the caps in the run's own window, a window little denser than the canvas under it is put off while a slider moves; past WINDOW_DEFER_GAIN drawn at each step", async () => {
  test.setTimeout(240_000);
  await openFramedPanel();
  const fit = await state();
  const fitScale = fit.viewTransform?.scale ?? 1;
  const dpr = await ctx.window.evaluate(() => window.devicePixelRatio);
  const fitW = Math.round(fit.outputRect.width * dpr);
  const problems = [];
  for (const [which, target] of Object.entries(BAND)) {
    // The artboard target × 4096 px wide on the lattice: the window as much denser.
    await zoomAt(await middleOfStage(), (fitScale * target * 4096) / fitW, { within: 0.002 });
    await stageSettled();
    const gain = await windowGain();
    const before = await backdoor("getPlanCanvas");
    const drag = await dragSlider(RADIUS);
    await stageSettled();
    const now = await stageNow();
    note(`13g: ${which}, the gain, the slider dragged at each step (ms between reads, and from a read to the next change), at its release and once settled`, {
      target, gain: round(gain, 4), zoom: round(now.scale / fitScale, 3), lattice: now.lattice, before: before.windowDraws, during: drag.during.map(counts),
      gaps: drag.during.slice(1).map((r, i) => round(r.at - drag.during[i].at)), still: stillBefore(drag.during).slice(1).map(round), atRelease: counts(drag.atRelease), settled: now.plan.windowDraws,
    });
    expect(before.window, `${which}: a window drawn for what is seen`).toEqual(expect.objectContaining({ settled: true, hidden: false }));
    if (which === "over") {
      expect(gain, "over: past the line").toBeGreaterThan(WINDOW_DEFER_GAIN);
      drawnAtEachStep("13g over", { before, ...drag, settled: now.plan });
      continue;
    }
    expect(gain, "under: a window, at most WINDOW_DEFER_GAIN denser").toBeGreaterThan(1);
    expect(gain).toBeLessThanOrEqual(WINDOW_DEFER_GAIN);
    expect(strictlyUp(drag.during.map((r) => r.value)), `under: the corners at each step: ${drag.during.map((r) => r.value)}`).toBe(true);
    problems.push(...putOffSteps("13g under", drag.during, before.windowDraws));
    expect(drag.during.map((r) => [r.plan.window?.hidden, r.shown]), "under: the window hidden at each step").toEqual(drag.during.map(() => [true, null]));
    expect(drag.atRelease.plan.windowDraws, "under: at its release drawn once").toBe(drag.during.at(-1).plan.windowDraws + 1);
    expect(drag.atRelease.plan.window, "under: at once, shown").toEqual(expect.objectContaining({ settled: true, hidden: false }));
    expect(now.lattice, "under: after the drag, on the lattice past the caps").toEqual(expect.objectContaining({ exact: true, windowed: true }));
  }
  expect(problems).toEqual([]);
});

// ── 14 and 15: what the plan places (R5's C3) ────────────────────────────────

// The output as renderPreviewAt draws it with its layers (the save's plan and layers, which
// 173's 9b holds to the file's), on the output's box on the screen at its density, as the
// stage stretches the plan's artboard over that box and viewShot gives the stage: its raw
// picture, its px per css px, and the page rect of the output. On the export's lattice (R5's
// C5b) the stage's own plan at its width, W × H where stageRect has it, not resized. Off it
// (past the photo's own width, as 14 to 16's photos 41 px wide), the box the stage stretches the
// plan over is the output's put on the screen's px edge by edge (PlanCanvas's canvas, and
// LayerCanvas's view of it): the plan drawn W × H of those px and read one to one, as viewShot
// reads the stage. Over the layout's own box, a part of a px off and read by its width's
// px per css px both ways, the plan was read lower than the stage draws it, by up to a screen px
// and a half at the bottom (16's wash 1.51 css px in the Mac mini's 1440 × 920 at DPR 1, CI
// 2026-12-17). What is left there, a screen px at an edge (16's wash 0, -1, 0, -1 css px, its
// hot zone 0.78 at most; 0 or 1 in the other windows), is the reference's: renderPreviewAt
// takes no height, so the plan is drawn at one scale (553 × 691 there) and its rows resampled
// to the canvas's (692).
async function drawnOnScreen() {
  const view = await ctx.window.locator("[data-editor-viewport]").boundingBox();
  const { outputRect: out, stageRect, stageLattice } = await state();
  if (stageLattice?.exact) {
    const board = { x: view.x + stageRect.x, y: view.y + stageRect.y, width: stageRect.width, height: stageRect.height };
    const raw = await previewRaw(ctx.window, null, { width: stageLattice.W, layers: true });
    return { raw, k: stageLattice.W / board.width, box: board, drawnAt: [raw.width, raw.height] };
  }
  const canvas = ctx.window.locator("canvas[data-plan-canvas]");
  const board = await canvas.boundingBox();
  const { dpr, W, H } = await canvas.evaluate((c) => ({ dpr: window.devicePixelRatio, W: c.width, H: c.height }));
  // The stage's canvas: the output's box on the screen's px, as many of them as it covers.
  // Its corner on the screen px nearest the layout's (PlanCanvas's `at`, as LayerCanvas puts
  // its view), half a screen px either way; its right and bottom take its size's rounding as
  // well, a screen px.
  const layout = { x: view.x + out.x, y: view.y + out.y, width: out.width, height: out.height };
  const edges = [
    ["left", board.x, layout.x, 0.5], ["top", board.y, layout.y, 0.5],
    ["right", board.x + board.width, layout.x + layout.width, 1], ["bottom", board.y + board.height, layout.y + layout.height, 1],
  ];
  for (const [side, at, of, px] of edges) {
    expect(Math.abs(at - of), `the stage's canvas's ${side} edge, within ${px} screen px of the output's`).toBeLessThanOrEqual(px / dpr + 1e-3);
  }
  expect([W, H], "its px, the screen's").toEqual([Math.round(board.width * dpr), Math.round(board.height * dpr)]);
  const own = (await previewRaw(ctx.window, 1)).width;
  const drawn = await previewRaw(ctx.window, W / own, { layers: true });
  const raw = await resizedRaw(drawn, W, H);
  // `drawnAt`: the size renderPreviewAt drew it at, before it was made the output's size.
  return { raw, k: W / board.width, box: board, drawnAt: [drawn.width, drawn.height] };
}

// Where the edges of `box` (a photo's, of one grey on another, its rounded box) are on
// `raw`, a part of a px and all: left, top, right, bottom, each where its green crosses
// halfway from the outside's to the inside's within three px of the rounded edge, a tenth of
// the other side in (away from 3's layers).
function edgesOf(raw, box) {
  const green = (x, y) => raw.data[(y * raw.width + x) * 4 + 1];
  const along = (at, from, inward) => {
    const [outside, inside] = [at(from - 3 * inward), at(from + 3 * inward)];
    const half = (outside + inside) / 2;
    for (let i = from - 3; i < from + 3; i++) {
      const [a, b] = [at(i), at(i + 1)];
      if ((a - half) * (b - half) <= 0 && a !== b) return round(i + 0.5 + (half - a) / (b - a), 2);
    }
    return null;
  };
  const [row, column] = [Math.round(box.y + box.h / 10), Math.round(box.x + box.w / 10)];
  return [
    along((i) => green(i, row), box.x, 1), along((i) => green(column, i), box.y, 1),
    along((i) => green(i, row), box.x + box.w, -1), along((i) => green(column, i), box.y + box.h, -1),
  ];
}

// The same with no frame where the stage has the output (R5's C4b, audit R5H-1), stageRect: the
// photo's edges on whole px of the screen, as the browser paints them (234), what a crop keeps of
// it with its corner a part of a px past one; and the layers drawn for a target there, as the stage's layer canvas draws them (renderPreviewAt's `at`), at the
// screen's density: its raw picture, its px per css px, the page rect of its (0, 0) on (as
// viewShot's `box`); `at`, where that is on `shot` (viewShot's), and `corner`, the output's
// corner past it (screen px).
async function drawnAtStage(shot) {
  const out = (await state()).stageRect;
  const dpr = await ctx.window.evaluate(() => window.devicePixelRatio);
  const corner = { x: (shot.box.x + out.x) * dpr, y: (shot.box.y + out.y) * dpr };
  const whole = { x: Math.floor(corner.x), y: Math.floor(corner.y) };
  const [width, height] = [out.width * dpr, out.height * dpr];
  const own = (await previewRaw(ctx.window, 1)).width;
  const raw = await previewRaw(ctx.window, width / own, { layers: true, at: { x: corner.x - whole.x, y: corner.y - whole.y, width, height } });
  return {
    raw, k: dpr, box: { x: whole.x / dpr, y: whole.y / dpr, width: raw.width / dpr, height: raw.height / dpr },
    at: { x: whole.x - Math.floor(shot.box.x * dpr), y: whole.y - Math.floor(shot.box.y * dpr) },
    corner: [round(corner.x - whole.x, 3), round(corner.y - whole.y, 3)],
  };
}

// R5's C3 (乙7): on a photo of a few px the plan puts the photo and what is around it on
// the file's whole px, up to 22.5 device px from where the layout has them (R5's plan, its
// probe), and the hit boxes, the snap lines and what is drawn go by the plan. bar-id on a
// photo 41 px wide, of the paper's shape (its bar 5 px of 31 in the plan, 0.122 of 1.122
// in the layout: its words about 5 css px higher by the plan): its model's words dragged
// DRAG css px go as far with the pointer; dragged on to where they snap to the artboard's
// left edge, the snap line is on the hit box's; let go, the words the save's plan draws
// are in the hit box, where the stage has them. The file itself, at the photo's own size,
// is 41 px wide and its words under a px high: they are read off renderPreviewAt, the
// save's plan and layers, at the screen's density.
const DRAG = 20;
const SNAP_PX = 6; // as near as TextCanvas snaps from

test("14: on a photo 41 px wide in a frame, a template's words dragged: the hit box goes with the pointer, the snap line is on it, the words are drawn in it", async () => {
  test.setTimeout(120_000);
  // Its words are a few css px high: the stage as wide as it gets for them.
  await wideStage(ctx.window);
  await open(photos.tinyCamera, "artboard", { record: true });
  await expect.poll(async () => {
    await backdoor("applyFramePreset", "bar-id");
    return (await backdoor("getDocument")).artboards[0].children.some((node) => node.id === "frame");
  }, { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model"), { timeout: 15_000 }).toBe(true);
  await openTool(ctx.window, "none");
  await settle();
  const { id } = (await state()).artboardLayers.find(({ element }) => element === "model");
  const view = await ctx.window.locator("[data-editor-viewport]").boundingBox();
  const out = (await state()).outputRect;
  const board = { left: view.x + out.x, top: view.y + out.y, right: view.x + out.x + out.width, bottom: view.y + out.y + out.height };
  const before = await hitBox(id);
  // What it snaps to across: the artboard's edges and middle, the others' boxes.
  const targets = [board.left, (board.left + board.right) / 2, board.right];
  const others = await ctx.window.locator("[data-editor-layer-wrapper]").evaluateAll((els, own) => els
    .filter((el) => el.dataset.editorLayerWrapper !== own && el.firstElementChild)
    .map((el) => el.firstElementChild.getBoundingClientRect())
    .map(({ x, width }) => [x, x + width / 2, x + width]), id);
  targets.push(...others.flat());
  const clear = (dx) => [before.x, before.x + before.width / 2, before.x + before.width]
    .every((edge) => targets.every((t) => Math.abs(edge + dx - t) > SNAP_PX + 2));
  const dx = [DRAG, -DRAG].find(clear);
  expect(dx, `a way ${DRAG} css px clear of what it snaps to`).toBeDefined();
  const from = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(from.x + dx, from.y, { steps: 8 });
  await backdoor("waitForRender");
  const moved = await hitBox(id);
  note("14: the hit box moved by (css px), for the pointer's", { moved: round(moved.x - before.x), pointer: dx, down: round(moved.y - before.y) });
  expect(Math.abs(moved.x - before.x - dx), "the hit box with the pointer").toBeLessThanOrEqual(1);
  expect(Math.abs(moved.y - before.y), "nor up or down").toBeLessThanOrEqual(1);
  // On to where its left edge is 3 css px right of the artboard's and its top 3 css px
  // under the logo's: it snaps both ways, up and down by its top, middle or bottom to the
  // logo's, whichever is nearest (in CI's window the middles). Across, the plan has it
  // where the layout does; up and down, about 5 css px from there, the logo too.
  const logo = await hitBox("frame/logo");
  await ctx.window.mouse.move(from.x + (board.left + 3 - before.x), from.y + (logo.y + 3 - before.y), { steps: 8 });
  await backdoor("waitForRender");
  const snapped = await hitBox(id);
  const lines = {};
  for (const axis of ["x", "y"]) {
    const guide = ctx.window.locator(`[data-snap-guide="${axis}"]`);
    await expect(guide, `a snap line ${axis === "x" ? "down" : "across"}`).toHaveCount(1);
    lines[axis] = (await guide.boundingBox())[axis];
  }
  const across = (box) => [box.y, box.y + box.height / 2, box.y + box.height];
  const nearest = (at, to) => Math.min(...to.map((line) => Math.abs(at - line)));
  note("14: the snap lines; the hit box's left edge, and its top, middle and bottom; the artboard's left edge; the logo's top, middle and bottom (css px)", {
    lines: { x: round(lines.x), y: round(lines.y) }, hit: { left: round(snapped.x), across: across(snapped).map(round) },
    board: round(board.left), logo: across(logo).map(round),
  });
  expect(Math.abs(lines.x - snapped.x), "the snap line on the hit box's left edge").toBeLessThanOrEqual(1);
  expect(nearest(lines.y, across(snapped)), "the snap line across the hit box's top, middle or bottom").toBeLessThanOrEqual(1);
  expect(nearest(lines.y, across(logo)), "and the logo's").toBeLessThanOrEqual(1);
  await ctx.window.mouse.up();
  // Nothing selected or under the pointer: no outline on the stage's words.
  await backdoor("selectLayers", []);
  await ctx.window.mouse.move(view.x + 2, view.y + 2);
  await settle();
  const hit = await hitBox(id);
  // The words the save's plan draws, in the hit box, and where the stage has its words:
  // the model's ink (#1a1a1a) on the bar's white, a css px in from the artboard's edge (the
  // stage round it is dark), and no lens's, which would be ink too (#6e6e6e): the photo has
  // none. Its faint strokes too: at 160 the last letter, a thin one at DPR 1, was read on the
  // plan and not on the stage at some widths, 3 css px of it; at 110 both end where it does.
  expect((await state()).artboardLayers.map(({ element }) => element), "no lens's words under them").not.toContain("lens");
  const isInk = darkerThan(255, 110);
  const grown = { x: hit.x - HANG - 4, y: hit.y - HANG - 4, width: hit.width + 2 * (HANG + 4), height: hit.height + 2 * (HANG + 4) };
  const [x0, y0] = [Math.max(grown.x, board.left + 1), Math.max(grown.y, board.top + 1)];
  const area = {
    x: x0, y: y0,
    width: Math.min(grown.x + grown.width, board.right - 1) - x0, height: Math.min(grown.y + grown.height, board.bottom - 1) - y0,
  };
  const shot = await viewShot();
  const onStage = inkBox(shot, onShot(shot, area), isInk);
  const drawn = await drawnOnScreen();
  const ink = inkBox(drawn, onShot(drawn, area), isInk);
  expect(onStage, "its words on the stage").not.toBe(null);
  expect(ink, "its words drawn").not.toBe(null);
  const [h, i, o] = [sides(hit), sides(ink), sides(onStage)];
  const past = { left: h.left - i.left, top: h.top - i.top, right: i.right - h.right, bottom: i.bottom - h.bottom };
  const off = Object.fromEntries(Object.keys(i).map((side) => [side, i[side] - o[side]]));
  const r = (at) => Object.fromEntries(Object.entries(at).map(([k, v]) => [k, round(v)]));
  note("14: the drawn words past the hit box, and from the stage's (css px); the hit box", { past: r(past), off: r(off), hit });
  for (const [side, by] of Object.entries(past)) expect(by, `the drawn words past the hit box's ${side}`).toBeLessThanOrEqual(HANG);
  for (const [side, by] of Object.entries(off)) expect(Math.abs(by), `the drawn words' ${side} from the stage's`).toBeLessThanOrEqual(1.5);
});

// R5's C3 (乙9, review N43): a text on the photo bound to its camera's model, its words
// stored as another camera's, and the photo's EXIF late: the editor reads a photo's EXIF
// once something on the artboard needs it (useLayoutEnv's `needed`), here a template put
// on after the text. Then the tools, the hit box and the editor read the words the layout
// gives it, which the save's plan draws: the hit box as wide as the block the plan draws
// (its background, solid and with no padding, renderPreviewAt's at the screen's density),
// and a double click puts those words in the editor. From R5's C4 the layer canvas draws
// the words: their ink on the stage as wide as the plan draws them, within INK_WIDTH css
// px. At C3 the DOM drew them, 1.02 css px apart in CI's window (DPR 1), and this was only
// noted. Measured (R5's C4, 2026-12-14, this Mac): 0.05 css px in the default window, 0.02
// in CI's, 0.10 with the layers panel open (11's late font: 0, 0.01, 0.06); held to half a
// css px, half a screen px at DPR 1.
test("15: a text on the photo bound to the camera, the EXIF late: the hit box and the editor have the words drawn", async () => {
  test.setTimeout(90_000);
  await open(photos.camera, "none", { record: true });
  await putLayers([text("bound", {
    text: "Leica Q3", bind: { content: "{camera_model}", from: "driver", resolved: "Leica Q3" }, fontSize: 90, fontWeight: 700, fillColor: MAGENTA, x: 0.5, y: 0.4,
    bgMode: "solid", bgColor: BLOCK, bgOpacity: 100, bgPadTop: 0, bgPadRight: 0, bgPadBottom: 0, bgPadLeft: 0, bgRadius: 0,
  })]);
  const box = ctx.window.locator('[data-editor-layer-wrapper="bound"] > div').first();
  // No EXIF read yet: the words it last had.
  expect((await box.innerText()).trim()).toBe("Leica Q3");
  await openTool(ctx.window, "artboard");
  await expect.poll(async () => {
    await backdoor("applyFramePreset", "bar-id");
    return (await backdoor("getDocument")).artboards[0].children.some((node) => node.id === "frame");
  }, { timeout: 30_000 }).toBe(true);
  // The EXIF has come: the template's words read the camera.
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model"), { timeout: 15_000 }).toBe(true);
  await openTool(ctx.window, "none");
  await settle();
  const words = (await box.innerText()).trim();
  const hit = await hitBox("bound");
  const shot = await viewShot();
  const onStage = inkBox(shot, onShot(shot, hit, HANG + 4), isMagenta);
  const drawn = await drawnOnScreen();
  const whole = { x: 0, y: 0, w: drawn.raw.width, h: drawn.raw.height };
  const inPlan = inkBox(drawn, whole, isMagenta);
  const block = inkBox(drawn, whole, (r, g, b) => isBlock(r, g, b) || isMagenta(r, g, b));
  note("15: the hit box's words and width, the block the plan draws, the words' ink wide on the stage and as the plan draws them (css px)", {
    words, hit: round(hit.width), block: block && round(block.width), stage: onStage && round(onStage.width), drawn: inPlan && round(inPlan.width),
  });
  // The camera's model as the app labels it ("Canon EOS R6m2" is the R6 Mark II).
  expect(words, "the camera's words, not those stored").toBe("Canon EOS R6 Mark II");
  expect(onStage, "its words on the stage").not.toBe(null);
  expect(inPlan, "its words drawn").not.toBe(null);
  expect(block, "its block drawn").not.toBe(null);
  expect(Math.abs(hit.width - block.width), "the hit box as wide as the block the plan draws").toBeLessThanOrEqual(1);
  expect(Math.abs(onStage.width - inPlan.width), "its words on the stage as wide as the plan draws them").toBeLessThanOrEqual(INK_WIDTH);
  // Edited, the words in the editor are those.
  await box.dblclick();
  const editor = ctx.window.locator('[data-editor-layer-wrapper="bound"] [contenteditable]');
  await expect(editor).toHaveCount(1);
  expect((await editor.innerText()).trim()).toBe(words);
  // The layer canvas draws its words while it is typed in (R5's C5: the editor is
  // transparent), those typed as they are (its draft), and the document's again once Escape
  // has left it as it was. Until C5 it left them to the editor (`skipped`).
  expect(nodesOf(await layerCanvas(), "bound").map((n) => [!!n.skipped, n.drawn]), "its words drawn while typed in").toEqual([[false, true]]);
  await ctx.window.keyboard.press("End");
  await ctx.window.keyboard.type("!");
  await expect.poll(async () => (await layerCanvas()).drafts, { message: "the words typed, drawn" }).toEqual({ bound: `${words}!` });
  expect(nodesOf(await layerCanvas(), "bound").map((n) => [!!n.skipped, n.drawn])).toEqual([[false, true]]);
  await ctx.window.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => nodesOf(await layerCanvas(), "bound").map((n) => [!!n.skipped, n.drawn])).toEqual([[false, true]]);
  expect((await layerCanvas()).drafts, "no words typed drawn once it is left").toEqual({});
});

// R5's C3 (乙7): the rest of what goes where the plan puts the photo. A photo 41 px wide in a
// 4:5 frame with margins, black (as 173's 13; the plan has it up to about 13 css px from
// where the layout does): its pan hot zone, a wash over its lower half and where its depth
// hides a layer behind its subject, against where renderPreviewAt (the save's plan and
// layers) draws the photo, the wash and the cut on the output's box at the screen's
// density. The depth is near on the right half of the photo; a red sticker over all of it
// is behind the subject: along the photo's middle row it is red where the photo is far and
// the photo where it is near, and the cut is the middle of the photo as the plan draws it.
// The loading picture goes by the same rect as the hot zone (EditorOverlay's planPhotoRect);
// no case holds it, it is there only while the photo loads.
const PLACED = 1.5; // css px: a screen pixel either way, and as much for the canvas put on the screen's
const isPhoto = (r, g, b) => r > MID / 2 && Math.abs(r - g) < 30 && Math.abs(g - b) < 30;
const isWash = (r, g, b) => r > 180 && g > 180 && b < 90;
const isRed = (r, g, b) => r - g > 110 && r - b > 110;

// The right edge of the run of `is` that starts at or after `from` along the page row `y`
// (css px), in a picture from viewShot or drawnOnScreen; null with none.
function runEnd({ raw, k, box }, y, from, is) {
  const row = Math.round((y - box.y) * k);
  let x = Math.max(0, Math.floor((from - box.x) * k));
  const pixel = (at) => {
    const i = (row * raw.width + at) * 4;
    return is(raw.data[i], raw.data[i + 1], raw.data[i + 2]);
  };
  while (x < raw.width && !pixel(x)) x += 1;
  if (x >= raw.width) return null;
  while (x < raw.width && pixel(x)) x += 1;
  return box.x + x / k;
}

test("16: on a photo 41 px wide in a frame, its hot zone, a wash on it and where its depth hides a layer are where the plan draws them", async () => {
  test.setTimeout(120_000);
  await open(photos.tiny, "artboard");
  await backdoor("setPad", { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 });
  await ctx.window.locator("[data-frame-aspect]").getByRole("button", { name: "4:5", exact: true }).click();
  await expect.poll(async () => (await state()).board.size.aspect).toBe("4:5");
  await ctx.window.locator('[data-bg-color="#000000"]').click();
  await openTool(ctx.window, "none");
  await expect(ctx.window.locator('canvas[data-frame-background="solid"]')).toHaveCount(1);
  await settle();
  const view = await ctx.window.locator("[data-editor-viewport]").boundingBox();
  const out = (await state()).outputRect;
  const board = { x: view.x + out.x, y: view.y + out.y, width: out.width, height: out.height };
  const layout = (await state()).outputContentRect;
  const r = (at) => at && Object.fromEntries(Object.entries(at).map(([key, v]) => [key, round(v)]));
  const apart = (a, b) => Object.fromEntries(Object.keys(a).map((side) => [side, round(a[side] - b[side])]));
  const problems = [];
  const hold = (what, off) => {
    for (const [side, by] of Object.entries(off)) if (Math.abs(by) > PLACED) problems.push(`${what}: ${side} ${by} css px`);
  };

  // The photo and its hot zone.
  let drawn = await drawnOnScreen();
  const photo = inkBox(drawn, onShot(drawn, board), isPhoto);
  expect(photo, "the photo drawn").not.toBe(null);
  const hot = await ctx.window.locator("[data-editor-photo-pan-hotspot]").boundingBox();
  expect(hot, "the photo's hot zone").not.toBe(null);
  const hotOff = apart(sides(hot), sides(photo));
  note("16: the photo as the plan draws it, the layout's photo, and the hot zone from the plan's photo (css px)", {
    photo: r(sides(photo)), layout: layout && r(sides({ ...layout, x: view.x + layout.x, y: view.y + layout.y })), hot: hotOff,
  });
  hold("the hot zone", hotOff);

  // A wash over its lower half.
  await putNodes(ctx.window, [{ id: "wash", type: "shape", mode: "solid", color: "#ffff00", opacity: 100, edge: "bottom", coverage: 0.5 }]);
  await backdoor("selectLayers", []);
  await settle();
  let shot = await viewShot();
  const washOnStage = inkBox(shot, onShot(shot, board), isWash);
  drawn = await drawnOnScreen();
  const washDrawn = inkBox(drawn, onShot(drawn, board), isWash);
  expect(washOnStage, "the wash on the stage").not.toBe(null);
  expect(washDrawn, "the wash drawn").not.toBe(null);
  const washOff = apart(sides(washOnStage), sides(washDrawn));
  note("16: the wash on the stage from the wash drawn (css px)", washOff);
  hold("the wash", washOff);

  // A layer behind the subject, which is the right half of the photo.
  await backdoor("loadTestDepth", await nearOnTheRight(FIELD));
  const red = await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ff0000" } }).png().toBuffer();
  await putNodes(ctx.window, [{
    id: "behind", type: "image", src: `data:image/png;base64,${red.toString("base64")}`, natural: { w: 64, h: 64 },
    scale: 1, anchor: { u: 0.5, v: 0.5 }, rotation: 0, opacity: 100, occlusion: 0.5,
  }]);
  await backdoor("selectLayers", []);
  await expect.poll(async () => !!(await backdoor("getLayerMask", "behind")), { timeout: 15_000 }).toBe(true);
  await settle();
  const middle = photo.y + photo.height / 2;
  shot = await viewShot();
  drawn = await drawnOnScreen();
  const cut = { stage: runEnd(shot, middle, photo.x, isRed), drawn: runEnd(drawn, middle, photo.x, isRed) };
  note("16: where the depth cuts the layer along the photo's middle row: on the stage, drawn; the plan's photo's middle and the layout's (css px)", {
    ...r(cut), photo: round(photo.x + photo.width / 2), layout: layout && round(view.x + layout.x + layout.width / 2),
  });
  expect(cut.stage, "the layer on the stage, red").not.toBe(null);
  expect(cut.drawn, "the layer drawn, red").not.toBe(null);
  hold("the depth's cut", { across: round(cut.stage - cut.drawn) });
  await clearLayers(ctx.window);
  expect(problems).toEqual([]);
});

// ── 17: in a frame, the stage on the file's lattice ───────────────────────────

// R5's C5b (the owner's decision, 2026-12-16): in a frame the stage draws the artboard as a
// file saved at its width on the screen is drawn, the save's plan at that width one to one
// (stageLattice): W × H of the screen's px where stageRect has it, the frame's canvas so large
// and there, the layer canvas's view the same box. It settles on that lattice 150 ms after a
// zoom, a window resize or the layers panel moved the artboard (useStageWidth); while the
// gesture goes on both canvases are stretched onto the layout's box by one map and nothing is
// made. A pan keeps W. Past the photo's own width the stage is today's stretch (owner's Q4);
// past 4096 px a side or 16 MP below it, the lattice too (R5's C6b-2; until C6 today's
// stretch), what is seen of it drawn by the frame's window. Read here, in css px of the page,
// by a reader put on the page once: the frame's canvas's box and backing, the layer canvas's
// view and counts, the stage's lattice, the frame's window, and `c`, where the viewport's
// corner is off the screen's px (0 in the windows the specs run in; at a UI zoom it need not
// be).
async function installStageReader() {
  await ctx.window.evaluate(() => {
    window.__stageNow = async () => {
      const t = window.__afterframeTest;
      const s = await t.getState();
      const viewport = document.querySelector("[data-editor-viewport]");
      const origin = viewport.getBoundingClientRect();
      const canvases = viewport.querySelectorAll("canvas[data-plan-canvas]");
      const r = canvases[0]?.getBoundingClientRect() ?? null;
      const dpr = window.devicePixelRatio;
      const lc = t.getLayerCanvas();
      const hit = document.querySelector('[data-editor-layer-wrapper="words"] > div')?.getBoundingClientRect() ?? null;
      const box = (b) => b && { x: b.x, y: b.y, width: b.width, height: b.height };
      return {
        dpr, canvases: canvases.length, view: { x: origin.left, y: origin.top },
        c: { x: (Math.round(origin.left * dpr) - origin.left * dpr) / dpr, y: (Math.round(origin.top * dpr) - origin.top * dpr) / dpr },
        lattice: s.stageLattice, stageRect: s.stageRect, outputRect: s.outputRect, scale: s.viewTransform?.scale ?? 1,
        painted: box(r), backing: canvases[0] ? [canvases[0].width, canvases[0].height] : null,
        layers: lc && {
          view: lc.view, rasters: lc.rasters, draws: lc.draws, transformed: lc.transformed, settled: lc.settled, density: lc.density,
          words: lc.nodes.find((n) => n.id === "words")?.box ?? null, nodes: lc.nodes.length,
        },
        hit: box(hit), plan: t.getPlanCanvas(),
      };
    };
  });
}
const stageNow = () => ctx.window.evaluate(() => window.__stageNow());
const pageBox = (now) => now.lattice.exact
  ? { x: now.view.x + now.stageRect.x + now.c.x, y: now.view.y + now.stageRect.y + now.c.y, width: now.lattice.W / now.dpr, height: now.lattice.H / now.dpr }
  : null;
// What a frame's canvas is given past the lattice (render/artboardBacking.js): the box on the
// screen's px, made smaller to 4096 px a side and 16 MP.
function backingPast(rect, dpr) {
  const [w, h] = [rect.width * dpr, rect.height * dpr];
  const k = Math.min(1, 4096 / Math.max(w, h), Math.sqrt(16e6 / (w * h)));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}
// Settled: the stage's width (stageLattice.settled), the layer canvas and the frame's picture.
async function stageSettled() {
  await settle();
  await expect.poll(async () => (await backdoor("getPlanCanvas")).settled, { timeout: 10_000 }).toBe(true);
  await expect.poll(async () => (await state()).stageLattice?.settled ?? true, { timeout: 10_000 }).toBe(true);
  await settle();
}
// `count` wheel events at the artboard's middle, 8 ms apart (as wheelZoom and the bench's go),
// read two frames after the last: well inside the 150 ms the stage settles after.
function wheelGesture(at, count, deltaY) {
  return ctx.window.evaluate(async ({ p, n, d }) => {
    for (let i = 0; i < n; i++) {
      document.elementFromPoint(p.x, p.y).dispatchEvent(new WheelEvent("wheel", {
        deltaY: d, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true, composed: true,
      }));
      await new Promise((resolve) => setTimeout(resolve, 8));
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return window.__stageNow();
  }, { p: at, n: count, d: deltaY });
}
const middleOfStage = async () => {
  const now = await stageNow();
  return { x: now.view.x + now.outputRect.x + now.outputRect.width / 2, y: now.view.y + now.outputRect.y + now.outputRect.height / 2 };
};

test("17: in a frame, the stage is drawn on the file's lattice at the width it has: after a zoom, a pan, the layers panel and a window resize", async () => {
  test.setTimeout(300_000);
  await wideStage(ctx.window);
  await open(photos.largeCamera, "artboard", { record: true });
  await expect.poll(async () => {
    await backdoor("applyFramePreset", "bar-id");
    return (await backdoor("getDocument")).artboards[0].children.some((node) => node.id === "frame");
  }, { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model"), { timeout: 15_000 }).toBe(true);
  await openTool(ctx.window, "none");
  await putLayers([
    {
      id: "glowing", type: "image", src: await squareOf("#303030"), natural: { w: 64, h: 64 }, scale: 0.08, anchor: { u: 0.7, v: 0.4 },
      rotation: 0, opacity: 100, ...glowOf(16, 2),
    },
    text("words", { text: "Lattice", fontSize: 120, x: 0.3, y: 0.4 }),
  ]);
  await installStageReader();
  await stageSettled();
  const problems = [];
  const readings = {};
  // Settled on the lattice: W the artboard's width on the screen's px, the canvas W × H where
  // stageRect has it, the layer canvas's view that box.
  const onLattice = (what, now) => {
    const { lattice: L } = now;
    if (!L?.exact) return problems.push(`${what}: not on the export's lattice (${JSON.stringify(L)})`);
    const W = Math.round(now.outputRect.width * now.dpr);
    if (L.W !== W) problems.push(`${what}: W ${L.W}, the artboard ${W} screen px wide`);
    if (now.canvases !== 1) problems.push(`${what}: ${now.canvases} canvases paint the artboard`);
    if (now.backing[0] !== L.W || now.backing[1] !== L.H) problems.push(`${what}: the frame's canvas ${now.backing.join(" × ")}, not ${L.W} × ${L.H}`);
    const box = pageBox(now);
    for (const side of ["x", "y", "width", "height"]) {
      if (!(Math.abs(now.painted[side] - box[side]) <= 1e-3)) problems.push(`${what}: the frame's canvas ${side} ${now.painted[side]}, stageRect's ${box[side]}`);
      if (!(Math.abs(now.layers.view[side] - box[side]) <= 1e-3)) problems.push(`${what}: the layer canvas's view ${side} ${now.layers.view[side]}, stageRect's ${box[side]}`);
    }
    return null;
  };
  const r = (b) => b && Object.fromEntries(Object.entries(b).map(([k, v]) => [k, round(v, 4)]));

  // At the fit: H the file's at W, saved once.
  let now = await stageNow();
  onLattice("at the fit", now);
  const doc = await backdoor("getDocument");
  doc.artboards[0].export.scale = { mode: "width", px: now.lattice.W };
  await backdoor("loadDocument", doc);
  await stageSettled();
  const file = path.join(tmp, "lattice.png");
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  const toasts = ctx.window.getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  const saved = await sharp(file).metadata();
  readings.fit = { W: now.lattice.W, H: now.lattice.H, file: [saved.width, saved.height], dpr: now.dpr, c: now.c };
  if (saved.width !== now.lattice.W || saved.height !== now.lattice.H) problems.push(`at the fit: the file ${saved.width} × ${saved.height}, the stage ${now.lattice.W} × ${now.lattice.H}`);
  await stageSettled();

  // A zoom: three wheel events, read two frames after (the stage not settled yet), then settled.
  // In the gesture nothing is made and the frame's picture is not drawn; the two canvases are
  // on the layout's box by one map, the words' node where their hit box is. Settled: one draw
  // of the frame's picture, each node's picture made once at its new density, one compose.
  let mid = null;
  for (let tries = 0; tries < 3 && !mid; tries++) {
    const before = await stageNow();
    const at = await middleOfStage();
    const during = await wheelGesture(at, 3, tries % 2 ? 30 : -30);
    await stageSettled();
    const after = await stageNow();
    if (during.lattice?.settled !== false) continue;
    mid = { before, during, after };
  }
  expect(mid, "a gesture read before the stage settled, in three tries").not.toBe(null);
  {
    const { before, during, after } = mid;
    const d = during.dpr;
    const layout = { x: during.view.x + during.outputRect.x + during.c.x, y: during.view.y + during.outputRect.y + during.c.y, width: during.outputRect.width, height: during.outputRect.height };
    readings.gesture = {
      W: [before.lattice.W, during.lattice.W, after.lattice.W], painted: r(during.painted), layout: r(layout), layerView: r(during.layers.view),
      words: { node: r(during.layers.words), hit: r(during.hit) },
      draws: [before.plan.draws, during.plan.draws, after.plan.draws], rasters: [before.layers.rasters, during.layers.rasters, after.layers.rasters],
      layerDraws: [before.layers.draws, during.layers.draws, after.layers.draws], nodes: after.layers.nodes,
    };
    if (during.plan.draws !== before.plan.draws) problems.push(`in the gesture: the frame's picture drawn ${during.plan.draws - before.plan.draws} times`);
    if (during.layers.rasters !== before.layers.rasters) problems.push(`in the gesture: ${during.layers.rasters - before.layers.rasters} pictures made`);
    for (const side of ["x", "y", "width", "height"]) {
      if (!(Math.abs(during.painted[side] - layout[side]) <= 0.5 / d + 1e-6)) problems.push(`in the gesture: the frame's canvas ${side} ${during.painted[side]}, the layout's ${layout[side]}`);
    }
    const [a, b] = [sides(during.layers.view), sides(during.painted)];
    for (const side of Object.keys(a)) {
      if (!(Math.abs(a[side] - b[side]) <= 0.5 / d + 1e-6)) problems.push(`in the gesture: the layer canvas's ${side} ${a[side]}, the frame's ${b[side]}`);
    }
    if (during.layers.transformed !== true) problems.push("in the gesture: the layer canvas not stretched");
    const centre = (box) => [box.x + box.width / 2, box.y + box.height / 2];
    const [n, h] = [centre(during.layers.words), centre(during.hit)];
    if (Math.hypot(n[0] - h[0], n[1] - h[1]) > 1) problems.push(`in the gesture: the words' node ${n} from their hit box ${h}`);
    if (after.lattice.W === before.lattice.W) problems.push("the zoom did not change W");
    if (after.plan.draws - before.plan.draws !== 1) problems.push(`settled: the frame's picture drawn ${after.plan.draws - before.plan.draws} times, not once`);
    if (after.layers.rasters - before.layers.rasters !== after.layers.nodes) problems.push(`settled: ${after.layers.rasters - before.layers.rasters} pictures made for ${after.layers.nodes} nodes`);
    // Composed once, as the stage settles on its new lattice (LayerCanvas's `settled`): not
    // once when its own hold of the zoom ends and again when the plan at the new W comes.
    if (after.layers.draws - before.layers.draws !== after.layers.nodes) problems.push(`settled: ${after.layers.draws - before.layers.draws} nodes drawn, not one compose of ${after.layers.nodes}`);
    onLattice("after a zoom", after);
  }

  // A pan: W kept, nothing drawn or made, the canvas moved by whole screen px.
  {
    const before = await stageNow();
    const at = await middleOfStage();
    await ctx.window.mouse.move(at.x, at.y);
    await ctx.window.mouse.wheel(41, 0);
    await stageSettled();
    const after = await stageNow();
    const moved = { x: (after.painted.x - before.painted.x) * after.dpr, y: (after.painted.y - before.painted.y) * after.dpr };
    readings.pan = { W: [before.lattice.W, after.lattice.W], moved: r(moved), draws: after.plan.draws - before.plan.draws, rasters: after.layers.rasters - before.layers.rasters };
    if (!moved.x && !moved.y) problems.push("the pan did not move the stage");
    if (after.lattice.W !== before.lattice.W || after.lattice.H !== before.lattice.H) problems.push("a pan changed W × H");
    if (after.plan.draws !== before.plan.draws) problems.push("a pan drew the frame's picture");
    if (after.layers.rasters !== before.layers.rasters) problems.push("a pan made pictures");
    for (const axis of ["x", "y"]) if (Math.abs(moved[axis] - Math.round(moved[axis])) > 1e-3) problems.push(`a pan moved the canvas ${moved[axis]} screen px along ${axis}`);
    onLattice("after a pan", after);
  }

  // The layers panel the other way.
  const panelWas = (await state()).layersPanel.open;
  try {
    await backdoor("setLayersPanel", !panelWas);
    await expect.poll(async () => (await state()).layersPanel.shown).toBe(!panelWas);
    await stageSettled();
    now = await stageNow();
    readings.panel = { open: !panelWas, W: now.lattice?.W, H: now.lattice?.H };
    onLattice(`the layers panel ${panelWas ? "closed" : "open"}`, now);
  } finally {
    await backdoor("setLayersPanel", panelWas);
  }
  await stageSettled();

  // The window made smaller.
  const win = await ctx.app.browserWindow(ctx.window);
  const was = await win.evaluate((w) => ({ size: w.getSize(), minimum: w.getMinimumSize() }));
  try {
    await sizeWindow(ctx.app, ctx.window, [was.size[0] - 80, was.size[1] - 50]);
    await stageSettled();
    now = await stageNow();
    readings.resized = { window: [was.size[0] - 80, was.size[1] - 50], W: now.lattice?.W, H: now.lattice?.H };
    onLattice("the window made smaller", now);
  } finally {
    await sizeWindow(ctx.app, ctx.window, was.size, was.minimum);
  }
  await stageSettled();

  // At a UI zoom (127's interfaceScale): the screen's px a part of a css px off the page's.
  const interfaceScale = (factor) => ctx.app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(f), factor);
  try {
    await interfaceScale(1.1);
    await expect.poll(() => ctx.window.evaluate(() => window.devicePixelRatio)).not.toBe(readings.fit.dpr);
    await stageSettled();
    now = await stageNow();
    const d = now.dpr;
    const corners = { frame: [now.painted.x * d, now.painted.y * d], layers: [now.layers.view.x * d, now.layers.view.y * d] };
    readings.uiZoom = { dpr: d, c: r(now.c), corners: Object.fromEntries(Object.entries(corners).map(([k, v]) => [k, v.map((x) => round(x, 4))])), W: now.lattice?.W, backing: now.backing };
    for (const [what, xy] of Object.entries(corners)) {
      for (const v of xy) if (Math.abs(v - Math.round(v)) > 1e-3) problems.push(`at a UI zoom of 1.1: the ${what} canvas's corner at ${v} screen px`);
    }
    for (const i of [0, 1]) if (Math.abs(corners.frame[i] - corners.layers[i]) > 0.5) problems.push(`at a UI zoom of 1.1: the two canvases' corners ${corners.frame[i]} and ${corners.layers[i]}`);
    if (!now.lattice?.exact) problems.push("at a UI zoom of 1.1: not on the export's lattice");
    else if (now.backing[0] !== now.lattice.W || now.backing[1] !== now.lattice.H) problems.push(`at a UI zoom of 1.1: the frame's canvas ${now.backing.join(" × ")}, not ${now.lattice.W} × ${now.lattice.H}`);
  } finally {
    await interfaceScale(1);
  }
  await expect.poll(() => ctx.window.evaluate(() => window.devicePixelRatio)).toBe(readings.fit.dpr);
  await stageSettled();

  // Past the photo's own width: today's stretch, the native plan on a canvas of the box.
  {
    const at = await middleOfStage();
    let past = null;
    for (let i = 0; i < 16 && !past; i++) {
      await zoomAt(at, (await stageNow()).scale * 1.15);
      await stageSettled();
      const step = await stageNow();
      if (!step.lattice?.exact) past = step;
    }
    expect(past, "zoomed past the photo's own width").not.toBe(null);
    const box = backingPast(past.outputRect, past.dpr);
    readings.pastOwn = { W: past.lattice?.W, onScreen: Math.round(past.outputRect.width * past.dpr), backing: past.backing, box };
    if (past.lattice.W > Math.round(past.outputRect.width * past.dpr)) problems.push(`past its own width: W ${past.lattice.W} is wider than the artboard on the screen`);
    if (past.backing[0] !== box[0] || past.backing[1] !== box[1]) problems.push(`past its own width: the frame's canvas ${past.backing.join(" × ")}, not ${box.join(" × ")}`);
  }

  // Past the caps (4096 px a side, 16 MP) below the photo's own width: 6000 × 4000 in a solid
  // margin. Its own width read past it (not on a lattice there); then zoomed to 4400 px, and in
  // steps to 70 % to 99 % of its own width. On the export's lattice at each (R5's C6b-2; until
  // C6 the native plan, not on a lattice): W the artboard's on the screen's px, stageRect exact
  // and windowed, the frame's canvas there the plan at the photo's own size at the caps, the
  // same at each step and not drawn again, and the layer canvas's view the same box. Over it
  // its window (R5's C6), on the lattice drawn whatever its density, for what is seen at each
  // step; off it (past its own width, at 9000) exactly where the canvas is stretched and the
  // layer canvas's density more than 2 % above the canvas's px a css px (stageWindow.js's
  // WINDOW_GAIN): read drawn and settled there in every window.
  const windowWanted = (step) => {
    if (step.lattice?.exact) return true;
    const full = [Math.max(1, Math.round(step.outputRect.width * step.dpr)), Math.max(1, Math.round(step.outputRect.height * step.dpr))];
    const stretched = step.backing[0] !== full[0] || step.backing[1] !== full[1];
    return stretched && step.layers.density > 1.02 * (step.backing[0] / step.outputRect.width);
  };
  const windowProblems = (what, step) => {
    if (!!step.plan.window !== windowWanted(step)) return [`${what}: the window ${step.plan.window ? "drawn" : "not drawn"}, the canvas ${step.backing.join(" × ")} for ${round(step.outputRect.width * step.dpr)} px at a density of ${step.layers.density}`];
    return step.plan.window && !step.plan.window.settled ? [`${what}: the window not drawn for what is seen`] : [];
  };
  {
    const big = path.join(tmp, "big.png");
    await sharp({ create: { width: 6000, height: 4000, channels: 3, background: { r: MID, g: MID, b: MID } } }).png().toFile(big);
    await registerPhoto(ctx.window, big);
    await open(big);
    await backdoor("setPad", { top: FRAMED_PAD, right: FRAMED_PAD, bottom: FRAMED_PAD, left: FRAMED_PAD });
    await expect.poll(async () => (await state()).board.size.pad.bottom).toBe(FRAMED_PAD);
    await stageSettled();
    const at = await middleOfStage();
    const toWidth = async (W) => {
      const s = await stageNow();
      await zoomAt(at, s.scale * (W / (s.outputRect.width * s.dpr)));
      await stageSettled();
      return stageNow();
    };
    const windowOf = (step) => step.plan.window && { width: round(step.plan.window.width), height: round(step.plan.window.height), settled: step.plan.window.settled, draws: step.plan.windowDraws };
    const stepOf = (step) => ({
      at: Math.round(step.outputRect.width * step.dpr), W: step.lattice?.W, exact: step.lattice?.exact, windowed: step.lattice?.windowed,
      backing: step.backing, draws: step.plan.draws, window: windowOf(step),
    });
    const beyond = await toWidth(9000);
    const own = { W: beyond.lattice?.W, H: beyond.lattice?.H };
    if (beyond.lattice?.exact !== false) problems.push(`past its own width at 9000: on a lattice at ${beyond.lattice?.W}`);
    problems.push(...windowProblems("past its own width at 9000", beyond));
    const ownBacking = backingPast({ width: own.W, height: own.H }, 1);
    const first = await toWidth(4400);
    const pastCaps = (what, step) => {
      const L = step.lattice;
      if (!L?.exact || !L.windowed) return problems.push(`${what}: not on the export's lattice past the caps (${JSON.stringify(L)})`);
      const W = Math.round(step.outputRect.width * step.dpr);
      if (L.W !== W) problems.push(`${what}: W ${L.W}, the artboard ${W} screen px wide`);
      if (step.canvases !== 1) problems.push(`${what}: ${step.canvases} canvases paint the artboard`);
      if (step.backing[0] !== ownBacking[0] || step.backing[1] !== ownBacking[1]) problems.push(`${what}: the frame's canvas ${step.backing.join(" × ")}, not ${ownBacking.join(" × ")}, its own ${own.W} × ${own.H} at the caps`);
      if (step.plan.draws !== first.plan.draws) problems.push(`${what}: the frame's picture drawn ${step.plan.draws - first.plan.draws} times`);
      const box = pageBox(step);
      for (const side of ["x", "y", "width", "height"]) {
        if (!(Math.abs(step.painted[side] - box[side]) <= 1e-3)) problems.push(`${what}: the frame's canvas ${side} ${step.painted[side]}, stageRect's ${box[side]}`);
        if (!(Math.abs(step.layers.view[side] - box[side]) <= 1e-3)) problems.push(`${what}: the layer canvas's view ${side} ${step.layers.view[side]}, stageRect's ${box[side]}`);
      }
      problems.push(...windowProblems(what, step));
      return null;
    };
    const steps = [stepOf(first)];
    pastCaps("past the caps at 4400", first);
    for (const share of [0.7, 0.8, 0.9, 0.99]) {
      const step = await toWidth(own.W * share);
      steps.push(stepOf(step));
      pastCaps(`past the caps at ${share}`, step);
    }
    readings.pastCaps = { own, ownBacking, beyond: stepOf(beyond), steps };
  }

  // From Crop, which has no lattice, to Properties: on the lattice of the box fitted to the
  // window view from the first frame Properties is drawn in, and the frame's
  // picture drawn once (the render that turns the lattice on is rendered again with the
  // fitted box before it is committed; G17).
  {
    await openTool(ctx.window, "crop");
    await stageSettled();
    const before = await stageNow();
    const first = await ctx.window.evaluate(() => new Promise((resolve, reject) => {
      const t = window.__afterframeTest;
      t.openTool("none").catch(reject);
      const tick = () => {
        const s = t.getState();
        if (s.mode === "properties" && s.stageLattice) return resolve({ W: s.stageLattice.W, settled: s.stageLattice.settled });
        return requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    await stageSettled();
    const after = await stageNow();
    readings.fromCrop = { first, W: after.lattice?.W, draws: after.plan.draws - before.plan.draws };
    if (first.settled !== true || first.W !== after.lattice?.W) problems.push(`from Crop: the first frame at W ${first.W} (settled ${first.settled}), then ${after.lattice?.W}`);
    if (after.plan.draws - before.plan.draws !== 1) problems.push(`from Crop: the frame's picture drawn ${after.plan.draws - before.plan.draws} times, not once`);
    onLattice("from Crop", after);
  }
  note("17: the stage's lattice at each step (screen px; boxes in css px of the page)", readings);
  expect(problems).toEqual([]);
});
