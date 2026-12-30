// What the stage shows of the photo is what Save As writes (docs/edit-document.md, R4): the
// stage's picture of the photo, drawn again by the editor at a size of the spec's choosing
// (the test api's renderPreviewAt), against the saved file resized to it with lanczos3,
// in memory, past the screen and its colour management. The layers, the photo part
// transparent under a LUT (6), the stage itself (11) and the stage back from another mode
// or page (12) and a palette background's colours (16) are read off the stage or a screenshot.
// The numbers each test measured go into its annotations.
//
// The photos are made here (helpers/parity.js), of low-frequency patterns only, none in
// e2e/fixtures but the HEIC, which is copied.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const {
  launchApp, closeApp, closeEditor, openEditorOn, openTool, expectSoundDocument, atCiWindow, sizeWindow, lacks,
} = require("./helpers/app");
const { captureElement, captureComposed } = require("./helpers/screenshot");
const { readRaw, pixelAt, nearOnTheRight } = require("./helpers/pixels");
const { registerPhoto } = require("./helpers/slices");
const {
  writeBlocks, writeTranslucent, writeGradient, previewRaw, fileRaw, resizedRaw, gridDiff, laplacianRms, discShift, over, meanDiff,
  EDGE_BAND,
} = require("./helpers/parity");
const { mockupOf, putLayers } = require("./helpers/document");

const HEIC_FIXTURE = path.resolve(__dirname, "fixtures", "heic", "iphone-style.heic");
const HEIC_SIZE = { width: 800, height: 533 }; // as 159-save-document has it
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };

// 11b, how sharp the stage is against renderPreviewAt, as measured (Laplacian RMS of the
// screenshot over that of renderPreviewAt at the same size): fitted, and wheel-zoomed to
// about 100 %. The test holds the stage to its platform's numbers less 0.1, or to the
// software ones when Chromium composites in software (getGPUFeatureStatus()'s
// gpu_compositing is "disabled_software"), whatever the platform; a platform not measured
// yet goes by this Mac's until it is.
// Only the fitted ratio catches a soft stage: the part read at about 100 % is a smooth
// gradient, its RMS (about 0.55) is of the 8-bit steps, and the stage's part blurred or at
// half its density still reads above 0.94 there. A part with an edge in it is for R5.
// darwin: R4's C0, 2026-12-11, a dev Mac at dpr 2, compositing on the GPU (1.0087 and
// 1.0001); CI's macos-15 at dpr 1 passes on it.
// software: fitted from R4's PR's first CI run (#610, 2026-12-12), windows-latest, which
// has no GPU: 0.8643 in both tries. That reading matches compositing in software, and 11b's
// "the GPU's features" line says which it was. Its 1024 × 720 page has a 36 px title bar,
// so its stage is a Mac's at 1024 × 684 (292000 px² in both traces), where the compositor
// shrinks the stage's 1000 × 1600 canvas to 0.42 and turns it 7°: on the CPU that is
// softer than on the GPU, and renderPreviewAt goes soft less. On a Mac at 1024 × 684 dpr 1
// with --disable-gpu-compositing (or --disable-gpu) the screenshot's RMS falls from 8.35
// to 5.31 and renderPreviewAt's from 8.44 to 6.18: fitted 0.860 / 0.865, and C0 (050a8ff5)
// 0.853 / 0.859 with stage pixels identical to R4's, so the softness is the compositing's.
// hundred: that Mac in software, 0.998 / 1.106 (CI's first run did not print it).
const SHARPNESS = {
  darwin: { fitted: 1.009, hundred: 1.0 },
  software: { fitted: 0.864, hundred: 0.998 },
};
const sharpnessKey = (platform, compositing) => {
  if (compositing === "disabled_software") return "software";
  return platform in SHARPNESS ? platform : "darwin";
};

let ctx;
let tmp;
const photos = {};
const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => backdoor("getState");
// Each number goes into the test's annotations and, a line each, to stdout: CI's list
// reporter prints the latter, not the former.
const note = (type, value) => {
  const description = typeof value === "string" ? value : JSON.stringify(value);
  test.info().annotations.push({ type, description });
  console.log(`[173] ${type}: ${description}`);
};
const round = (v, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;

// A JPEG of soft greys with a camera's EXIF: what a template's text reads, and what keeps
// the screen's colour management out of the comparisons made on a screenshot.
async function writeGreys(file, { width = 1600, height = 1000, exif = null } = {}) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.round(90 + (80 * x) / width + 12 * Math.sin((2 * Math.PI * y) / height));
      buf.fill(v, (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  }
  const image = sharp(buf, { raw: { width, height, channels: 3 } });
  await (exif ? image.withExif(exif) : image).jpeg({ quality: 95 }).toFile(file);
}

// 16's photo: green above; below it orange and blue side by side, each the other with red and
// blue swapped, so that a pixel of the one weighs as much as one of the other where the
// photo's colours are picked. PAIR's cut has a file pixel more of the blue than of the orange.
// The preview has a pixel for three of them, and its whole ones nearest to the cut begin a
// file pixel before it: there it is a pixel more of the orange.
const PAIR = { width: 6600, height: 900, cut: { x: 3001, y: 300, w: 297, h: 300 }, orange: 148 };
const [GREEN, ORANGE, BLUE] = [[60, 160, 70], [200, 110, 40], [40, 110, 200]];
async function writePair(file) {
  const { width, height, cut, orange } = PAIR;
  const upper = { left: 0, top: 0, input: { create: { width, height: cut.y + cut.h / 2, channels: 3, background: rgbOf(GREEN) } } };
  const right = cut.x + orange;
  const lower = { left: right, top: 0, input: { create: { width: width - right, height, channels: 3, background: rgbOf(BLUE) } } };
  await sharp({ create: { width, height, channels: 3, background: rgbOf(ORANGE) } }).composite([lower, upper]).png().toFile(file);
}
const rgbOf = ([r, g, b]) => ({ r, g, b });

test.beforeAll(async () => {
  test.setTimeout(240_000);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-preview-parity-"));
  ctx = await launchApp({ testName: "preview-export-parity" });
  const made = {
    o1: ["o1.jpg", (file) => writeBlocks(file, { width: 1600, height: 1000 })],
    o3: ["o3.jpg", (file) => writeBlocks(file, { width: 1600, height: 1000, orientation: 3 })],
    o6: ["o6.jpg", (file) => writeBlocks(file, { width: 1600, height: 1000, orientation: 6 })],
    o8: ["o8.jpg", (file) => writeBlocks(file, { width: 1600, height: 1000, orientation: 8 })],
    edited: ["edited.png", (file) => writeBlocks(file, { width: 1600, height: 1000, format: "png" })],
    // 11d's: black and white stripes in its middle, hard edges a soft stage loses.
    edges: ["edges.png", (file) => writeBlocks(file, { width: 1600, height: 1000, format: "png", edge: true })],
    margins: ["margins.jpg", (file) => writeBlocks(file, { width: 1600, height: 1000 })],
    gradient: ["gradient.png", (file) => writeGradient(file)],
    translucent: ["translucent.png", (file) => writeTranslucent(file)],
    heic: ["iphone-style.heic", (file) => fs.promises.copyFile(HEIC_FIXTURE, file)],
    big: ["big.jpg", (file) => writeBlocks(file, { width: 6000, height: 4000 })],
    greys: ["greys.jpg", (file) => writeGreys(file)],
    // Larger than the artboard is on screen, which the file of it is saved at (10).
    camera: ["camera.jpg", (file) => writeGreys(file, { width: 2400, height: 1500, exif: CANON })],
    pair: ["pair.png", writePair],
    // 15's: wider than the framed canvas's caps.
    bigCamera: ["big-camera.jpg", (file) => writeGreys(file, { width: 6000, height: 4000, exif: CANON })],
  };
  for (const [key, [name, write]] of Object.entries(made)) {
    photos[key] = path.join(tmp, name);
    await write(photos[key]);
    await registerPhoto(ctx.window, photos[key]);
  }
  // The frame reads the camera from the catalog's record.
  for (const photo of [photos.camera, photos.bigCamera]) {
    await expect.poll(async () => (await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo))?.image_metadata?.camera_model ?? null, { timeout: 20_000 }).toBeTruthy();
  }
  if (!lacks("lut")) {
    // Swapping red and blue is affine: the interpolation reproduces it exactly (67-lut).
    const pack = path.join(tmp, "Parity Pack");
    fs.mkdirSync(pack);
    const rows = [];
    for (const b of [0, 0.5, 1]) for (const g of [0, 0.5, 1]) for (const r of [0, 0.5, 1]) rows.push([b, g, r].map((v) => v.toFixed(6)).join(" "));
    fs.writeFileSync(path.join(pack, "Swap RB.cube"), `LUT_3D_SIZE 3\n${rows.join("\n")}\n`);
    const { imported } = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), pack);
    expect(imported).toHaveLength(1);
  }
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  if (await backdoor("getEditorOpen")) await expectSoundDocument(ctx.window);
});

// ── Steps ────────────────────────────────────────────────────────────────────

// The editor fresh on the photo, its right card at `key` (openTool), rendered: with no layer
// selected, whose handles would be on the stage. `record`: opened on its catalog record, as
// the grid opens it, which carries what a template reads (its camera).
async function open(file, key = "artboard", { record = false } = {}) {
  if (await backdoor("getEditorOpen")) await closeEditor(ctx.window);
  const item = record ? await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file) : file;
  await openEditorOn(ctx.window, item);
  await openTool(ctx.window, key);
  await backdoor("waitForRender");
}

// The photo's geometry patched ({ orient, angle, crop }), as one step; then through Crop
// and back to its panel, as the user's crop comes, which fits the view to it (a document
// loaded leaves the view as it was, the crop shown at the photo's scale).
async function setGeometry(patch) {
  const doc = await backdoor("getDocument");
  const photo = doc.artboards[0].children.find(({ id }) => id === "photo");
  Object.assign(photo.geometry, patch);
  await backdoor("loadDocument", doc);
  await openTool(ctx.window, "crop");
  await openTool(ctx.window, "artboard");
  await backdoor("waitForRender");
}

// An export's toast stays over the panel; one may expire as it is clicked.
async function clearToasts() {
  const toasts = ctx.window.getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  }
}

// Save As, to a PNG of its own name.
async function save(name) {
  const file = path.join(tmp, `${name.replace(/[^a-z0-9]+/gi, "-")}.png`);
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  await clearToasts();
  return file;
}

// Margins all round, the artboard 4:5, on a background of `mode` (solid: black).
async function marginsOf(mode) {
  await openTool(ctx.window, "artboard");
  await backdoor("setPad", { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 });
  await ctx.window.locator("[data-frame-aspect]").getByRole("button", { name: "4:5", exact: true }).click();
  await expect.poll(async () => (await state()).board.size.aspect).toBe("4:5");
  if (mode === "solid") await ctx.window.locator('[data-bg-color="#000000"]').click();
  else await ctx.window.locator(`[data-bg-mode="${mode}"]`).click();
  await expect.poll(async () => {
    const { fill } = (await state()).board;
    return fill?.mode ?? fill?.kind;
  }).toBe(mode);
  await expect(ctx.window.locator(`canvas[data-frame-background="${mode}"]`)).toHaveCount(1);
  await settled();
}

// A template on, as a click on its thumbnail puts it on.
async function templateOf(id) {
  await openTool(ctx.window, "frame");
  await expect.poll(async () => {
    await backdoor("applyFramePreset", id);
    return (await backdoor("getDocument")).artboards[0].children.some((node) => node.id === "frame");
  }, { timeout: 30_000 }).toBe(true);
  await settled();
}

// The stage's picture of the photo drawn, as large as it is shown, of what was asked last.
async function settled() {
  await backdoor("waitForRender");
  await expect.poll(async () => (await backdoor("getPlanCanvas")).settled, { timeout: 10_000 }).toBe(true);
  await ctx.window.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve)))));
}

// The LUT on at a strength (percent), on the photo's LUTs page.
const halfLut = () => lutAt(50);
async function lutAt(percent) {
  await openTool(ctx.window, "lut");
  await backdoor("refreshLuts");
  const cell = ctx.window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Swap RB']");
  await expect(cell).toHaveCount(1, { timeout: 10_000 });
  await cell.click();
  await expect.poll(async () => (await backdoor("getLutState")).lut?.name).toBe("Swap RB");
  await expect.poll(async () => (await backdoor("getLutState")).gradedReady, { timeout: 15_000 }).toBe(true);
  await ctx.window.getByTestId("lut-strength").fill(String(percent));
  await expect.poll(async () => (await backdoor("getLutState")).lut?.strength).toBe(percent / 100);
  await settled();
}

// renderPreviewAt at `scale` against the file Save As writes, resized to it: their mean
// difference, held to `most`.
async function expectParity(label, { scale = 0.5, most = 2, opts = {} } = {}) {
  const shown = await previewRaw(ctx.window, scale, opts);
  const file = await save(label);
  const inFile = await fileRaw(file, shown.width, shown.height);
  const diff = meanDiff(shown, inFile);
  note(`${label}: mean difference, renderPreviewAt against the file`, round(diff));
  expect(diff, label).toBeLessThanOrEqual(most);
  return { shown, inFile, file };
}

// ── 1 to 5: the stage's picture against the file ────────────────────────────

const ORIENTED = [1, 3, 6, 8].map((tag) => ({
  name: `EXIF orientation ${tag}, opened as it is`,
  photo: `o${tag}`,
  discs: true,
}));
const PARITY = [
  ...ORIENTED,
  {
    name: "turned, mirrored, straightened 7° and cropped, together",
    photo: "edited",
    discs: true,
    setup: () => setGeometry({ orient: { q: 1, flop: true }, angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 } }),
  },
  ...["solid", "palette", "blur"].map((mode) => ({
    name: `4:5 margins on a ${mode} background`,
    photo: "margins",
    most: mode === "blur" ? 3 : 2,
    setup: () => marginsOf(mode),
  })),
  ...["camera-screen-plain", "camera-screen-stack-plain"].map((id) => ({
    name: `the camera of ${id}`,
    photo: "margins",
    scale: 0.25,
    setup: async () => {
      await templateOf(id);
      await expect(ctx.window.locator('canvas[data-mockup-ready="true"]')).toHaveCount(1, { timeout: 15_000 });
      await settled();
    },
  })),
  {
    name: "a LUT at half strength on an opaque gradient",
    photo: "gradient",
    lut: true,
    setup: halfLut,
  },
];

for (const c of PARITY) {
  test(`${c.name}: the stage's picture is the file's`, async () => {
    test.skip(!!c.lut && lacks("lut"), "the LUTs are macOS-only for now (features/lut/manifest.mjs)");
    await open(photos[c.photo]);
    await c.setup?.();
    await settled();
    const { shown, inFile } = await expectParity(c.name, { scale: c.scale ?? 0.5, most: c.most ?? 2 });
    if (c.discs) {
      const shift = discShift(shown, inFile);
      note(`${c.name}: the discs, furthest apart (of the picture)`, round(shift, 5));
      expect(shift).toBeLessThan(0.005);
    }
  });
}

// ── 6: part transparent, under a LUT (N22) ───────────────────────────────────

test("a photo part transparent under a LUT at half strength looks on the stage as in the file", async () => {
  test.skip(process.platform !== "darwin" || lacks("lut"), "the LUTs are macOS-only for now");
  // N22: the stage laid the graded picture over the plain one, which covers more where both
  // are part transparent; the file adds the two, and since R4's C4 the stage does too.
  await open(photos.translucent);
  await halfLut();
  const file = await save("translucent-lut");
  const saved = await readRaw(file);
  const backdrop = await ctx.window.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--app-bg").trim().split(/\s+/).map(Number));
  expect(backdrop).toHaveLength(3);
  const worst = { channel: 0, alpha: 0 };
  const points = [];
  for (const fy of [0.2, 0.5, 0.8]) {
    for (const fx of [0.3, 0.45, 0.6, 0.75]) {
      const inFile = pixelAt(saved, Math.floor(fx * saved.width), Math.floor(fy * saved.height));
      expect(inFile[3], `alpha at ${fx}, ${fy}`).toBeGreaterThanOrEqual(64);
      expect(inFile[3], `alpha at ${fx}, ${fy}`).toBeLessThanOrEqual(224);
      const onStage = await backdoor("sampleVisiblePixel", fx, fy);
      const [a, b] = [over(onStage, backdrop), over(inFile, backdrop)];
      const channel = Math.max(...a.map((v, i) => Math.abs(v - b[i])));
      const alpha = Math.abs(onStage[3] - inFile[3]);
      points.push({ at: [fx, fy], stage: onStage, file: inFile, channel: round(channel, 1), alpha });
      worst.channel = Math.max(worst.channel, channel);
      worst.alpha = Math.max(worst.alpha, alpha);
    }
  }
  note("over the stage's background: the largest difference of a channel, and of alpha", { channel: round(worst.channel, 1), alpha: worst.alpha });
  note("each point", points);
  // Once drawn as the file is: up to 1.4 on the stage's background, 2.6 with the file's own
  // premultiplied round trip (the plan's probes lutBlendProbe.mjs, n22real.mjs).
  expect(worst.channel).toBeLessThanOrEqual(4);
  expect(worst.alpha).toBeLessThanOrEqual(2);
});

// ── 7: a HEIC ────────────────────────────────────────────────────────────────

test("a HEIC: the stage's picture is what the page draws of it", async () => {
  await open(photos.heic);
  const shown = await previewRaw(ctx.window, 1);
  expect({ width: shown.width, height: shown.height }).toEqual(HEIC_SIZE);
  // As 159-save-document reads what the editor shows: the media:// render, at its size.
  const view = await ctx.window.evaluate(async ({ url, size }) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, size.width, size.height);
    return Array.from(context.getImageData(0, 0, size.width, size.height).data);
  }, { url: `media://${photos.heic.split(path.sep).map((segment) => encodeURIComponent(segment)).join("/")}`, size: HEIC_SIZE });
  const diff = meanDiff(shown, { data: Buffer.from(view), ...HEIC_SIZE });
  note("mean difference, renderPreviewAt against the page's media:// render", round(diff));
  expect(diff).toBeLessThan(8);
});

// ── 8: the sharp raster ──────────────────────────────────────────────────────

// The large photo cut tight, in Properties, with the sharp raster shown.
async function openTight() {
  await open(photos.big);
  await setGeometry({ crop: { cx: 0.5, cy: 0.5, w: 0.3, h: 0.3 } });
  await expect.poll(async () => (await state()).planTier, { timeout: 20_000 }).toBe("roi");
  await settled();
}

test("the sharp raster: the stage's picture at its own density is the file's", async () => {
  await openTight();
  const { scale } = await backdoor("getRoi");
  expect(scale).toBeGreaterThan(0);
  note("the raster's px per photo px", round(scale, 4));
  await expectParity("the sharp raster", { scale, opts: { tier: "roi" } });
});

// ── 9: depth ─────────────────────────────────────────────────────────────────

// 9 and 9b: renderPreviewAt's layers against the file, the mean difference at each scale
// (from R5's C2 drawn by a compositor of renderPreviewAt's own, placed with the file's own
// calls). At 1 the two are drawn alike: 0 for both on a dev Mac in the default and CI
// windows (C2, 2026-12-14), and 0 for 9b on CI's windows-latest in software (R5's draft PR
// #625, C1's drawing). At 0.5 the file is resized and the layers drawn at half the size:
// 9b 0.5 on the Mac, 0.557 on windows-latest; 9 0.029. What the limits catch (C2's review,
// the Mac): 9b with a node behind the subject 3 px off on its canvas reads 0.337 at 1 and
// 1.149 at 0.5; with every node at half the density, 0.367 and 1.352. 9's sticker covers
// the photo in one grey, so only where it is hidden shows: neither of those moves it.
const LAYERS_PARITY = { 1: 0.1, 0.5: 1 };

test("a layer behind the near half: the stage's picture is the file's, and the layer is where it is in the file", async () => {
  await open(photos.greys);
  await backdoor("loadTestDepth", await nearOnTheRight());
  await settled();
  const base = await save("depth-base");
  const shown = await previewRaw(ctx.window, 0.5);
  const diff = meanDiff(shown, await fileRaw(base, shown.width, shown.height));
  note("mean difference, renderPreviewAt against the file", round(diff));
  expect(diff).toBeLessThanOrEqual(2);

  // A dark grey sticker over all of the photo, behind what is near.
  const square = `data:image/png;base64,${(await sharp({ create: { width: 64, height: 64, channels: 4, background: "#303030" } }).png().toBuffer()).toString("base64")}`;
  await putLayers(ctx.window, [{
    id: "behind", type: "image", src: square, natural: { w: 64, h: 64 },
    scale: 1.7, anchor: { u: 0.5, v: 0.5 }, rotation: 0, opacity: 100, occlusion: 0.5,
  }]);
  await backdoor("selectLayers", []);
  await expect(ctx.window.locator('[data-editor-layer-wrapper="behind"]')).toBeAttached();
  await settled();
  const saved = await save("depth-layer");
  // The layer as the file draws it, the whole picture (R5's C2): renderPreviewAt's layers
  // are placed by a compositor of their own, the one behind what is near taken away on a
  // canvas its own size.
  for (const scale of [1, 0.5]) {
    const shown = await previewRaw(ctx.window, scale, { layers: true });
    const inFile = await fileRaw(saved, shown.width, shown.height);
    const diff = meanDiff(shown, inFile);
    const bare = meanDiff(await previewRaw(ctx.window, scale), inFile);
    note(`at ${scale}: mean difference, renderPreviewAt with the layer against the file`, round(diff));
    note(`at ${scale}: and without it`, round(bare));
    expect(bare, `the layer is what is drawn at ${scale}`).toBeGreaterThan(diff + 2);
    expect(diff, `at ${scale}`).toBeLessThanOrEqual(LAYERS_PARITY[scale]);
  }
  // On the screen, where the stage's layers are still the DOM's: the layer is where it is
  // in the file.
  const file = await readRaw(saved);
  const onScreen = await captureComposed(ctx.app, ctx.window);
  const at = (fx, fy) => pixelAt(file, Math.floor(fx * file.width), Math.floor(fy * file.height)).slice(0, 3);
  let worst = 0;
  const seen = [];
  for (const [fx, fy, near] of [
    [0.15, 0.3, false], [0.35, 0.3, false], [0.15, 0.7, false], [0.35, 0.7, false],
    [0.65, 0.3, true], [0.85, 0.3, true], [0.65, 0.7, true], [0.85, 0.7, true],
  ]) {
    const [screen, saved] = [onScreen(fx, fy), at(fx, fy)];
    // In front of what is far the sticker shows; behind what is near the photo does.
    expect(saved[0] < 70, `the file at ${fx}, ${fy}: ${saved}`).toBe(!near);
    const most = Math.max(...screen.map((v, c) => Math.abs(v - saved[c])));
    seen.push({ at: [fx, fy], near, screen, file: saved });
    worst = Math.max(worst, most);
  }
  note("the screenshot against the file, the largest difference of a channel", worst);
  note("each point", seen);
  expect(worst).toBeLessThanOrEqual(24);
});

// ── 9b: the layers, drawn as the file draws them (R5's C0) ───────────────────

// A text on the photo with all the fields the editor gives one (createDefaultLayer's), dark on
// the greys, its middle at x, y of it.
const textLayer = (id, { x, y, ...rest }) => ({
  id, type: "text", anchor: { u: x, v: y }, text: "Hm", fontFamily: "Inter", fontSize: 110, fontWeight: 800, bold: false, italic: false,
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

test("9b: renderPreviewAt's layers are the file's: glows, shadows, outlines, a gradient, and behind the subject", async () => {
  await open(photos.greys);
  await backdoor("loadTestDepth", await nearOnTheRight());
  const square = `data:image/png;base64,${(await sharp({ create: { width: 64, height: 64, channels: 4, background: "#303030" } }).png().toBuffer()).toString("base64")}`;
  const sticker = (id, { x, y, ...rest }) => ({
    id, type: "image", src: square, natural: { w: 64, h: 64 }, scale: 0.08, anchor: { u: x, v: y },
    rotation: 0, opacity: 100, outlineWidth: 0, glow: false, shadow: false, ...rest,
  });
  await putLayers(ctx.window, [
    textLayer("glowing", { text: "Glow", x: 0.22, y: 0.2, strokeEnabled: true, strokeColor: "#f0f0f0", strokeWidth: 6, ...glowOf(24, 2), ...shadowOf(0, 30, 8) }),
    textLayer("gradient", { text: "Fade", x: 0.22, y: 0.5, rotation: -12, fillMode: "gradient", strokeEnabled: true, strokeWidth: 4, ...shadowOf(20, 24, 10) }),
    sticker("outlined", { x: 0.22, y: 0.8, outlineWidth: 16, outlineColor: "#ffffff", outlineOpacity: 100, ...glowOf(16, 3), ...shadowOf(30, 30, 10) }),
    // Over the far half and the near one, behind what is near (the right half).
    textLayer("behind-text", { text: "Behind", x: 0.62, y: 0.3, fontSize: 160, occlusion: 0.5, ...shadowOf(0, 20, 6) }),
    sticker("behind-sticker", { x: 0.55, y: 0.72, scale: 0.3, occlusion: 0.5, outlineWidth: 8, outlineColor: "#f0f0f0", outlineOpacity: 100 }),
  ]);
  await backdoor("selectLayers", []);
  await expect(ctx.window.locator('[data-editor-layer-wrapper="behind-sticker"]')).toBeAttached();
  await ctx.window.evaluate(() => document.fonts.ready.then(() => undefined));
  await settled();
  const file = await save("layers-9b");
  for (const scale of [1, 0.5]) {
    const shown = await previewRaw(ctx.window, scale, { layers: true });
    const inFile = await fileRaw(file, shown.width, shown.height);
    const diff = meanDiff(shown, inFile);
    // What the layers are of it: the photo alone against the same file.
    const bare = meanDiff(await previewRaw(ctx.window, scale), inFile);
    note(`9b at ${scale}: mean difference, renderPreviewAt with its layers against the file`, round(diff));
    note(`9b at ${scale}: and without them`, round(bare));
    expect(bare, `the layers are what is drawn at ${scale}`).toBeGreaterThan(diff + 2);
    expect(diff, `at ${scale}`).toBeLessThanOrEqual(LAYERS_PARITY[scale]);
  }
  // Behind the subject indeed: the sticker behind it is drawn over the far half (left of
  // the middle) and not over the near one, in renderPreviewAt as in the file.
  const withLayers = await previewRaw(ctx.window, 1, { layers: true });
  const bare = await previewRaw(ctx.window, 1);
  const apartOver = (x0, x1) => {
    const y = Math.round(0.72 * withLayers.height);
    let sum = 0;
    let n = 0;
    for (let x = Math.round(x0 * withLayers.width); x < Math.round(x1 * withLayers.width); x++) {
      const i = (y * withLayers.width + x) * 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(withLayers.data[i + c] - bare.data[i + c]);
      n += 3;
    }
    return sum / n;
  };
  const far = apartOver(0.42, 0.48);
  const near = apartOver(0.6, 0.68);
  note("9b: the sticker behind the subject, over the far half and over the near one (mean difference from the bare photo)", { far: round(far), near: round(near) });
  expect(far, "drawn over what is far").toBeGreaterThan(20);
  expect(near, "hidden by what is near").toBeLessThan(2);
});

// ── 10: a template's text ────────────────────────────────────────────────────

// bar-id on the camera's photo, saved: what the two tests below compare, made once.
let barId = null;
async function barIdSaved() {
  if (barId) return barId;
  await open(photos.camera, "artboard", { record: true });
  await templateOf("bar-id");
  // Its words read off the photo's record: the camera's model among them (141-text-into-margin).
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model"), { timeout: 15_000 }).toBe(true);
  await backdoor("selectLayers", []);
  await ctx.window.evaluate(() => document.fonts.ready.then(() => undefined));
  await settled();
  // The file at the artboard's width on screen, in the screen's px (Export size, a width):
  // the words drawn at one size on both, neither resampled. The stage draws the artboard on
  // the export's lattice at that width (R5's C5b): the save's plan, W × H of the screen's px
  // where stageRect has it.
  const view = ctx.window.locator("[data-editor-viewport]");
  const viewBox = await view.boundingBox();
  const shot = sharp(await captureElement(ctx.app, ctx.window, view));
  const kx = (await shot.metadata()).width / viewBox.width;
  const { stageRect, stageLattice } = await state();
  expect(stageLattice?.exact, "the stage on the export's lattice").toBe(true);
  const area = { left: Math.round(stageRect.x * kx), top: Math.round(stageRect.y * kx), width: stageLattice.W, height: stageLattice.H };
  const doc = await backdoor("getDocument");
  doc.artboards[0].export.scale = { mode: "width", px: area.width };
  await backdoor("loadDocument", doc);
  await settled();
  const layout = await backdoor("getLayout");
  const shown = await previewRaw(ctx.window, 0.5);
  // Before the save: in a small window its Saved card covers the words as it fades in.
  const screen = await toRaw(sharp(await captureElement(ctx.app, ctx.window, view)).extract(area));
  const file = await save("bar-id");
  expect((await sharp(file).metadata()).width).toBe(area.width);
  barId = { layout, shown, file, area, screen };
  return barId;
}

// Compare the margin below the photo wherever either image has ink.
async function barIdWords() {
  const { layout, file, area, screen } = await barIdSaved();
  // The file at its own pixels, not resized to the screen's. It is saved at the artboard's
  // width on screen, and the stage draws that file's lattice (R5's C5b): the two as high.
  // Before C5b the stage put the artboard's corner and size each on whole screen px and the
  // two heights could be a px apart (R5's C4, a window 894 css px high: 1335 on screen, 1334
  // in the file at 1805 wide); resized 1334 to 1335 the file's words were resampled, and read
  // 29.63 against the stage's where unresized they read 4.55.
  const saved = await toRaw(sharp(file));
  expect(saved.width, "the file as wide as the artboard on screen").toBe(area.width);
  expect(saved.height, "the file as high as the artboard on screen").toBe(area.height);
  const photoBottom = Math.round(((layout.photo.y + layout.photo.h) / layout.size.h) * area.height) + 4;
  const band = { x: 0, y: photoBottom, w: area.width, h: Math.min(area.height, saved.height) - photoBottom };
  const paper = pixelAt(saved, 2, saved.height - 3).slice(0, 3);
  const { best, at } = bestInk(screen, saved, band, paper, 16);
  const heights = { screen: inkHeight(screen, band, paper), file: inkHeight(saved, band, paper) };
  const pictures = [];
  for (const [name, raw] of [["words on screen", screen], ["words in the file", saved]]) {
    const part = cropOf(raw, band);
    pictures.push([name, await sharp(part.data, { raw: { width: band.w, height: band.h, channels: 4 } }).png().toBuffer()]);
  }
  return { best, at, heights, pictures };
}

async function noteWords({ best, at, heights, pictures }) {
  for (const [name, body] of pictures) await test.info().attach(name, { body, contentType: "image/png" });
  note("the words: mean difference where there is ink, at the best offset", round(best, 2));
  note("the words: the file moved by", at);
  note("the words: ink box height, screen and file (px of the screen)", heights);
}

test("bar-id: the stage's picture is the file's", async () => {
  const { layout, shown, file } = await barIdSaved();
  const inFile = await fileRaw(file, shown.width, shown.height);
  // The photo's box, a couple of px in: the words are in the margin.
  const k = shown.width / layout.size.w;
  const box = {
    x: Math.ceil(layout.photo.x * k) + 2, y: Math.ceil(layout.photo.y * k) + 2,
    w: Math.floor(layout.photo.w * k) - 4, h: Math.floor(layout.photo.h * k) - 4,
  };
  const base = meanDiff(cropOf(shown, box), cropOf(inFile, box));
  note("the photo: mean difference, renderPreviewAt against the file", round(base));
  expect(base).toBeLessThanOrEqual(2);
});

test("bar-id: the words match the saved file in position, height and pixels", async () => {
  const words = await barIdWords();
  await noteWords(words);
  const { best, at, heights } = words;
  expect(at, "the file's words where the stage's are").toEqual([0, 0]);
  expect(Math.min(heights.screen, heights.file), "ink on both").toBeGreaterThan(0);
  expect(heights.screen, "the ink as high on the stage as in the file").toBe(heights.file);
  // R5 C5b draws both on the same lattice. The largest measured difference
  // was 0.19 (software canvas). Stretching by one row on the mini gave 1.19.
  expect(best, `file moved by ${at}`).toBeLessThan(0.5);
});

function cropOf(raw, { x, y, w, h }) {
  const data = Buffer.alloc(w * h * 4);
  for (let row = 0; row < h; row++) raw.data.copy(data, row * w * 4, ((y + row) * raw.width + x) * 4, ((y + row) * raw.width + x + w) * 4);
  return { data, width: w, height: h };
}

async function toRaw(image) {
  const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

const inkOf = (raw, x, y, paper) => {
  const i = (y * raw.width + x) * 4;
  return Math.max(...paper.map((v, c) => Math.abs(raw.data[i + c] - v)));
};

// Where `a` and `b` differ least over the pixels of `band` either has ink on, `b` moved by
// up to `reach` px each way: { best, at }. Only the rows with ink on either are gone over.
function bestInk(a, b, band, paper, reach) {
  const inked = (raw) => {
    const ink = new Uint8Array(raw.width * raw.height);
    for (let y = band.y; y < band.y + band.h; y++) for (let x = band.x; x < band.x + band.w; x++) ink[y * raw.width + x] = inkOf(raw, x, y, paper) > 4 ? 1 : 0;
    return ink;
  };
  const [inkA, inkB] = [inked(a), inked(b)];
  const rows = [];
  for (let y = band.y + reach; y < band.y + band.h - reach; y++) {
    let any = false;
    for (let x = band.x; x < band.x + band.w && !any; x++) any = inkA[y * a.width + x] || inkB[y * b.width + x];
    if (any) rows.push(y);
  }
  // A row of `a` with no ink of its own is gone over still where `b` moved onto it has some.
  const near = new Set(rows.flatMap((y) => Array.from({ length: 2 * reach + 1 }, (_, k) => y + k - reach)));
  const ys = [...near].filter((y) => y >= band.y + reach && y < band.y + band.h - reach).sort((m, n) => m - n);
  let best = Infinity;
  let at = [0, 0];
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      let sum = 0;
      let drawn = 0;
      for (const y of ys) {
        for (let x = band.x + reach; x < band.x + band.w - reach; x++) {
          if (!inkA[y * a.width + x] && !inkB[(y + dy) * b.width + x + dx]) continue;
          const i = (y * a.width + x) * 4;
          const j = ((y + dy) * b.width + x + dx) * 4;
          let diff = 0;
          for (let c = 0; c < 3; c++) diff = Math.max(diff, Math.abs(a.data[i + c] - b.data[j + c]));
          sum += diff;
          drawn += 1;
        }
      }
      const mean = drawn ? sum / drawn : Infinity;
      if (mean < best) [best, at] = [mean, [dx, dy]];
    }
  }
  return { best, at };
}

// How high the ink in `band` is, top row to bottom row of it.
function inkHeight(raw, band, paper) {
  let top = null;
  let bottom = null;
  for (let y = band.y; y < band.y + band.h; y++) {
    for (let x = band.x; x < band.x + band.w; x++) {
      if (inkOf(raw, x, y, paper) > 24) {
        top ??= y;
        bottom = y;
        break;
      }
    }
  }
  return top === null ? 0 : bottom - top + 1;
}

// ── 11: the stage is renderPreviewAt ─────────────────────────────────────────

// The stage's picture of the photo as a screenshot, at the screen's pixels: what is
// composed (in a frame the artboard, else the content), with a border of 2 px left out.
// On the export's lattice (R5's C5b) the artboard is drawn where stageRect has it, W × H.
async function stageShot() {
  const s = await state();
  const pad = s.board.size.pad;
  const framed = !!(pad.top || pad.right || pad.bottom || pad.left || s.board.size.aspect || mockupOf(s));
  const lattice = framed && s.stageLattice?.exact ? s.stageLattice : null;
  const rect = lattice ? s.stageRect : framed ? s.outputRect : s.outputContentRect;
  const view = ctx.window.locator("[data-editor-viewport]");
  const box = await view.boundingBox();
  const shot = sharp(await captureElement(ctx.app, ctx.window, view));
  const k = (await shot.metadata()).width / box.width;
  const area = { left: Math.ceil(rect.x * k), top: Math.ceil(rect.y * k), width: Math.floor(rect.width * k) - 1, height: Math.floor(rect.height * k) - 1 };
  return { raw: await toRaw(shot.extract(area)), area, k, rect, stage: s.stageBounds, lattice };
}

// The screenshot against renderPreviewAt drawn at the screen's size, cell by cell; and
// renderPreviewAt at a quarter against `quarter` (that of the default window), if given.
// renderPreviewAt is drawn at the size the stage has on the screen and cut where the
// screenshot is: not the whole of it stretched onto the cut, which is a pixel narrower
// and starts up to a pixel in, and would put the photo's edge a pixel off against the
// margin (at a density of 1, CI's, 25 in a last column of cells 7 px wide). In a frame on the
// export's lattice (R5's C5b) it is the stage's own plan at its width (renderPreviewAt's
// `width`), W × H, the stage's px one to one: cut, never resized.
async function expectStageIsPreview(label, { quarter = null } = {}) {
  await settled();
  const { raw, area, k, rect, stage, lattice } = await stageShot();
  // Not a sliver: at least a twentieth of the stage, in its own pixels.
  expect(area.width * area.height, label).toBeGreaterThan(0.05 * stage.width * stage.height * k * k);
  const { width: boardW } = await previewRaw(ctx.window, 1);
  const full = lattice ? await previewRaw(ctx.window, null, { width: lattice.W }) : await previewRaw(ctx.window, (rect.width * k) / boardW);
  if (lattice) expect([full.width, full.height], `${label}: the stage's plan at its width`).toEqual([lattice.W, lattice.H]);
  const at = { x: area.left - Math.round(rect.x * k), y: area.top - Math.round(rect.y * k) };
  let drawn = cropOf(full, {
    x: Math.max(0, at.x), y: Math.max(0, at.y), w: Math.min(raw.width, full.width - at.x), h: Math.min(raw.height, full.height - at.y),
  });
  if (lattice) expect([drawn.width, drawn.height], `${label}: cut, not resized`).toEqual([raw.width, raw.height]);
  if (drawn.width !== raw.width || drawn.height !== raw.height) drawn = await resizedRaw(drawn, raw.width, raw.height);
  const inner = { x: 2, y: 2, w: raw.width - 4, h: raw.height - 4 };
  const grid = gridDiff(cropOf(raw, inner), cropOf(drawn, inner));
  note(`${label}: the screenshot against renderPreviewAt, 24 px cells`, { mean: round(grid.mean, 2), max: round(grid.max, 2), size: [raw.width, raw.height] });
  // Lined up, they read a mean of 0.5 and a cell of 3.75 at most (R4's fix step, 2026-12-12:
  // a density of 1 and 2, the default window and CI's); a pixel off at the photo's edge is
  // a cell of about 25. On the export's lattice the stage is the plan renderPreviewAt draws
  // at W, the same pixels: 11a and 11c in a frame read 0 and 0 in every window (R5's C5b:
  // default, the Mac mini's 1440 × 920, CI's, 684's, the layers panel's, a software canvas,
  // dpr 1.5; at dpr 1.5 C5's head read 0.14 and 3.84 for 11c's 4:5 margins).
  if (lattice) {
    expect(grid.mean, `${label}: on the export's lattice, the same pixels`).toBe(0);
    expect(grid.max, `${label}: on the export's lattice, the same pixels`).toBe(0);
  } else {
    expect(grid.mean, label).toBeLessThan(1);
    expect(grid.max, label).toBeLessThan(8);
  }
  const now = await previewRaw(ctx.window, 0.25);
  if (quarter) {
    const diff = meanDiff(now, quarter);
    note(`${label}: renderPreviewAt(0.25) against the default window's`, round(diff, 3));
    expect(diff, label).toBeLessThanOrEqual(1);
  }
  return now;
}

// The same, in the window CI's runners give the app with the layers panel open.
async function inCiWindowToo(label, quarter, more = async () => {}) {
  await atCiWindow(ctx, async () => {
    const was = (await state()).layersPanel.open;
    await backdoor("setLayersPanel", true);
    try {
      await expect.poll(async () => (await state()).layersPanel.shown).toBe(true);
      await settled();
      await expectStageIsPreview(`${label}, 1024 × 684 with the layers panel`, { quarter });
      await more();
    } finally {
      await backdoor("setLayersPanel", was);
    }
  });
}

test("11a: in a frame, the stage is renderPreviewAt", async () => {
  test.setTimeout(120_000);
  await open(photos.o6);
  await marginsOf("solid");
  const quarter = await expectStageIsPreview("11a");
  await inCiWindowToo("11a", quarter);
});

// A view zoomed by the wheel at the middle of the content until the content is shown at
// about `factor` of what it is.
async function wheelZoom(factor) {
  const s = await state();
  const c = s.outputContentRect;
  const box = await ctx.window.locator("[data-editor-viewport]").boundingBox();
  const point = { x: box.x + c.x + c.width / 2, y: box.y + c.y + c.height / 2 };
  const target = c.width * factor;
  for (let i = 0; i < 60; i++) {
    const now = (await state()).outputContentRect.width;
    if (Math.abs(Math.log(now / target)) < 0.03) break;
    // The wheel's rule (utils/wheelZoom.js, 109-wheel-zoom): ×e^(0.003 px) an event.
    const deltaY = Math.max(-80, Math.min(80, -Math.log(target / now) / 0.003));
    await ctx.window.evaluate(({ p, d }) => {
      document.elementFromPoint(p.x, p.y).dispatchEvent(new WheelEvent("wheel", {
        deltaY: d, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true, composed: true,
      }));
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, { p: point, d: deltaY });
  }
  await settled();
}

// How sharp the stage is against renderPreviewAt, over the middle of the stage: the
// screenshot's Laplacian RMS over that of renderPreviewAt drawn at the screen's size, the
// same part of the content. `soft`: also renderPreviewAt drawn at half that density and
// stretched to it, over the same (`soft`, its RMS over the sharp one's): what a stage
// drawn soft reads, that the measure tells from a sharp one (11d).
async function sharpness({ soft = false } = {}) {
  const s = await state();
  const c = s.outputContentRect;
  const { left, width, height } = s.stageBounds;
  const view = ctx.window.locator("[data-editor-viewport]");
  const box = await view.boundingBox();
  const middle = { x: left + width / 2, y: box.height / 2 };
  const seen = {
    x0: Math.max(c.x, middle.x - width / 4), y0: Math.max(c.y, middle.y - height / 4),
    x1: Math.min(c.x + c.width, middle.x + width / 4), y1: Math.min(c.y + c.height, middle.y + height / 4),
  };
  const shot = sharp(await captureElement(ctx.app, ctx.window, view));
  const k = (await shot.metadata()).width / box.width;
  const area = {
    left: Math.ceil(seen.x0 * k), top: Math.ceil(seen.y0 * k),
    width: Math.floor((seen.x1 - seen.x0) * k) - 1, height: Math.floor((seen.y1 - seen.y0) * k) - 1,
  };
  const screen = await toRaw(shot.extract(area));
  // renderPreviewAt with the content as many px as it has on the screen, cut to the part.
  const { width: boardW } = await previewRaw(ctx.window, 1);
  const scale = (c.width * k) / boardW;
  const drawn = await previewRaw(ctx.window, scale);
  const kx = drawn.width / c.width;
  const ky = drawn.height / c.height;
  const part = {
    x: Math.round((area.left / k - c.x) * kx), y: Math.round((area.top / k - c.y) * ky),
    w: Math.min(area.width, drawn.width), h: Math.min(area.height, drawn.height),
  };
  part.w = Math.min(part.w, drawn.width - part.x);
  part.h = Math.min(part.h, drawn.height - part.y);
  const ofDrawn = cropOf(drawn, part);
  const ofScreen = cropOf(screen, { x: 0, y: 0, w: part.w, h: part.h });
  const got = { ratio: laplacianRms(ofScreen) / laplacianRms(ofDrawn), shown: round((c.width * k) / boardW, 3), size: [part.w, part.h] };
  if (!soft) return got;
  const half = await resizedRaw(await previewRaw(ctx.window, scale / 2), drawn.width, drawn.height);
  return { ...got, soft: laplacianRms(cropOf(half, part)) / laplacianRms(ofDrawn) };
}

test("11b: without a frame, turned, mirrored, straightened and cropped, the stage is renderPreviewAt, as sharp", async () => {
  test.setTimeout(120_000);
  await open(photos.edited);
  await setGeometry({ orient: { q: 1, flop: true }, angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 } });
  await settled();
  const quarter = await expectStageIsPreview("11b");
  const fitted = await sharpness();
  note("11b: sharpness fitted, the screenshot's over renderPreviewAt's", fitted);
  // What the numbers are of: GPU or software compositing (which picks SHARPNESS's entry),
  // and the picture the stage's canvas holds.
  const gpu = await ctx.app.evaluate(({ app }) => app.getGPUFeatureStatus());
  note("11b: the GPU's features", { compositing: gpu.gpu_compositing, canvas: gpu["2d_canvas"], raster: gpu.rasterization });
  const { tier, width, height } = await backdoor("getPlanCanvas");
  note("11b: the stage's canvas", { tier, width, height });
  const key = sharpnessKey(process.platform, gpu.gpu_compositing);
  const wanted = SHARPNESS[key];
  note("11b: held to SHARPNESS's entry, less 0.1", { [key]: wanted });
  await wheelZoom((await previewRaw(ctx.window, 1)).width / ((await state()).outputContentRect.width * (await ctx.window.evaluate(() => devicePixelRatio))));
  const hundred = await sharpness();
  note("11b: sharpness at about 100 %, the screenshot's over renderPreviewAt's", hundred);
  expect(fitted.ratio, "fitted").toBeGreaterThan(wanted.fitted - 0.1);
  expect(hundred.ratio, "at about 100 %").toBeGreaterThan(wanted.hundred - 0.1);
  await open(photos.edited);
  await setGeometry({ orient: { q: 1, flop: true }, angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 } });
  await inCiWindowToo("11b", quarter);
});

test("11c: the sharp raster, without a frame and in one, the stage is renderPreviewAt", async () => {
  test.setTimeout(150_000);
  await openTight();
  const quarter = await expectStageIsPreview("11c");
  await inCiWindowToo("11c", quarter, async () => {
    await expect.poll(async () => (await state()).planTier, { timeout: 20_000 }).toBe("roi");
  });
  await marginsOf("solid");
  await expect.poll(async () => (await state()).planTier, { timeout: 20_000 }).toBe("roi");
  const framed = await expectStageIsPreview("11c, 4:5 margins");
  await inCiWindowToo("11c, 4:5 margins", framed, async () => {
    await expect.poll(async () => (await state()).planTier, { timeout: 20_000 }).toBe("roi");
  });
});

// 11d (R5's C0): the stage at about 100 % against renderPreviewAt, as sharp, on a photo
// with hard edges (writeBlocks' `edge`), which 11b's smooth gradient at 100 % is not
// (SHARPNESS's note). Held to EDGE_SHARPNESS by platform, as 11b to SHARPNESS: not softer
// than renderPreviewAt by a tenth. darwin: R5's C0, 2026-12-14, this Mac at dpr 2 on the GPU.
// software: not measured yet (the first CI run with it gives it); until then, darwin's.
const EDGE_SHARPNESS = { darwin: 0.9 };

test("11d: at about 100 %, a photo's hard edges are as sharp on the stage as renderPreviewAt draws them", async () => {
  test.setTimeout(120_000);
  await open(photos.edges);
  await setGeometry({ orient: { q: 1, flop: true }, angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 } });
  await settled();
  await wheelZoom((await previewRaw(ctx.window, 1)).width / ((await state()).outputContentRect.width * (await ctx.window.evaluate(() => devicePixelRatio))));
  const hundred = await sharpness({ soft: true });
  note("11d: sharpness at about 100 %, the screenshot's over renderPreviewAt's; soft: renderPreviewAt at half its density, stretched, over itself", hundred);
  const gpu = await ctx.app.evaluate(({ app }) => app.getGPUFeatureStatus());
  const key = gpu.gpu_compositing === "disabled_software" ? "software" : process.platform;
  const wanted = EDGE_SHARPNESS[key] ?? EDGE_SHARPNESS.darwin;
  note("11d: held to", { [key]: wanted, measured: key in EDGE_SHARPNESS, compositing: gpu.gpu_compositing });
  // The stripes are where it is measured: its middle is the photo's (EDGE_BAND).
  expect(EDGE_BAND.x0 < 0.5 && EDGE_BAND.x1 > 0.5 && EDGE_BAND.y0 < 0.5 && EDGE_BAND.y1 > 0.5).toBe(true);
  // The measure tells a picture drawn soft from a sharp one.
  expect(hundred.soft, "renderPreviewAt at half its density, stretched").toBeLessThan(wanted);
  expect(hundred.ratio, "the stage at about 100 %").toBeGreaterThanOrEqual(wanted);
});

// ── 12: back from another mode or page ───────────────────────────────────────

// The stage's canvas before a trip to another mode or page, marked, and how many times the stage
// had drawn by then (a count of the whole stage's, which never goes down).
async function beforeTrip() {
  await ctx.window.evaluate(() => {
    const canvas = document.querySelector("canvas[data-plan-canvas]");
    if (canvas) canvas.dataset.beforeTrip = "true";
  });
  return (await backdoor("getPlanCanvas")).draws;
}

// The stage's picture of the photo, back from another mode or page: drawn, though its canvas
// is mounted anew (R4's C4: a canvas that kept what it had drawn elsewhere left Crop blank
// after Split), as large as it has pixels for, and the photo where the photo is on screen.
// The photo is not cropped nor straightened: the crop box (Crop) and the window (Properties) are
// all of it. `before`: beforeTrip()'s; a canvas that is not the one marked then is a new
// one, and is drawn since.
async function expectDrawnBack(label, before = null) {
  await settled();
  const shown = ctx.window.locator("canvas[data-plan-canvas]");
  await expect(shown, label).toHaveCount(1);
  await expect(shown, label).toBeVisible();
  const plan = await backdoor("getPlanCanvas");
  note(`${label}: the stage's picture`, plan);
  if (before === null) {
    expect(plan.draws, label).toBeGreaterThan(0);
  } else {
    const kept = (await shown.getAttribute("data-before-trip")) === "true";
    note(`${label}: the same canvas as before`, kept);
    if (!kept) expect(plan.draws, `${label}: a new canvas, drawn`).toBeGreaterThan(before);
  }
  expect(plan.tier, label).not.toBe(null);
  expect(plan.settled, label).toBe(true);
  expect([plan.width, plan.height], label).not.toEqual([300, 150]);
  const s = await state();
  const rect = s.mode === "crop" ? s.cropRect : s.outputContentRect;
  const view = ctx.window.locator("[data-editor-viewport]");
  const box = await view.boundingBox();
  const shot = await toRaw(sharp(await captureElement(ctx.app, ctx.window, view)));
  const k = shot.width / box.width;
  for (const [fx, fy] of [[0.5, 0.5], [0.4, 0.45], [0.6, 0.55]]) {
    const [x, y] = [Math.round((rect.x + fx * rect.width) * k), Math.round((rect.y + fy * rect.height) * k)];
    const seen = [0, 1, 2].map((c) => {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += shot.data[((y + dy) * shot.width + x + dx) * 4 + c];
      return sum / 9;
    });
    const photo = await backdoor("sampleSourcePixel", fx, fy);
    const off = Math.max(...seen.map((v, c) => Math.abs(v - photo[c])));
    note(`${label}: on screen at ${fx}, ${fy} of the photo, against the photo's own`, { seen: seen.map((v) => round(v, 1)), photo: photo.slice(0, 3) });
    expect(off, `${label} at ${fx}, ${fy}`).toBeLessThanOrEqual(12);
  }
}

test("12: back from another mode or page, the stage's picture is drawn, and the photo is where it is", async () => {
  test.setTimeout(150_000);
  // The cut-out is macOS-only for now (04-sticker).
  const cutout = lacks("stickerExtract") ? [] : [["crop", "cutout"], ["artboard", "cutout"]];
  const trips = [["crop", "split"], ["crop", "artboard"], ["crop", "frame"], ["artboard", "split"], ["artboard", "crop"], ...cutout];
  await open(photos.o1, "crop");
  await expectDrawnBack("opened in Crop");
  for (const [key, away] of trips) {
    await openTool(ctx.window, key);
    await settled();
    const before = await beforeTrip();
    await openTool(ctx.window, away);
    await backdoor("waitForRender");
    await openTool(ctx.window, key);
    await expectDrawnBack(`${key} → ${away} → ${key}`, before);
  }
  // In a frame: the artboard's canvas, and the photo's again without one.
  await marginsOf("solid");
  for (const [key, away] of [["artboard", "split"], ["artboard", "crop"], ["frame", "split"]]) {
    await openTool(ctx.window, key);
    await settled();
    const before = await beforeTrip();
    await openTool(ctx.window, away);
    await backdoor("waitForRender");
    await openTool(ctx.window, key);
    await expectDrawnBack(`in a frame, ${key} → ${away} → ${key}`, before);
  }
  await openTool(ctx.window, "crop");
  await expectDrawnBack("in a frame, back in Crop");
});

// ── 13: a photo of a few pixels, in a frame ──────────────────────────────────

// The stage draws it where the plan puts it, on the file's whole pixels, which on a photo
// of a few px are several of the screen's from where the layout has it; its hit zone, its
// outline, the depth map and the layers are there too (R5's C3, 乙7). The outline is there while
// the pointer is on its row, so the layers panel is open.
test("13: a photo of a few pixels in a frame is drawn where its hit zone is", async () => {
  test.setTimeout(120_000);
  let was = null;
  for (const [w, h, pad, aspect] of [[41, 27, 0.05, "4:5"], [130, 87, 0.03, null]]) {
    const label = `${w} × ${h}, margins ${pad}${aspect ? `, ${aspect}` : ""}`;
    const file = path.join(tmp, `tiny-${w}x${h}.png`);
    await sharp({ create: { width: w, height: h, channels: 3, background: { r: 220, g: 40, b: 40 } } }).png().toFile(file);
    await registerPhoto(ctx.window, file);
    await open(file);
    was ??= (await state()).layersPanel.open;
    await backdoor("setLayersPanel", true);
    await expect.poll(async () => (await state()).layersPanel.shown).toBe(true);
    await backdoor("setPad", { top: pad, right: pad, bottom: pad, left: pad });
    if (aspect) {
      await ctx.window.locator("[data-frame-aspect]").getByRole("button", { name: aspect, exact: true }).click();
      await expect.poll(async () => (await state()).board.size.aspect).toBe(aspect);
    }
    await ctx.window.locator('[data-bg-color="#000000"]').click();
    await expect(ctx.window.locator('canvas[data-frame-background="solid"]')).toHaveCount(1);
    await settled();
    const view = ctx.window.locator("[data-editor-viewport]");
    const box = await view.boundingBox();
    const zone = await ctx.window.locator("[data-frame-photo]").boundingBox();
    const board = await ctx.window.locator("canvas[data-plan-canvas]").boundingBox();
    const shot = await toRaw(sharp(await captureElement(ctx.app, ctx.window, view)));
    const k = shot.width / box.width;
    // The red photo on the black artboard: the pixels more than half of it, in the artboard.
    const edges = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    const [bx0, by0] = [Math.max(0, Math.floor((board.x - box.x) * k)), Math.max(0, Math.floor((board.y - box.y) * k))];
    const [bx1, by1] = [Math.min(shot.width, Math.ceil((board.x - box.x + board.width) * k)), Math.min(shot.height, Math.ceil((board.y - box.y + board.height) * k))];
    for (let y = by0; y < by1; y++) {
      for (let x = bx0; x < bx1; x++) {
        const i = (y * shot.width + x) * 4;
        if (shot.data[i] <= 110 || shot.data[i + 1] > 60) continue;
        edges.left = Math.min(edges.left, x);
        edges.top = Math.min(edges.top, y);
        edges.right = Math.max(edges.right, x + 1);
        edges.bottom = Math.max(edges.bottom, y + 1);
      }
    }
    const drawn = { left: edges.left / k, top: edges.top / k, right: edges.right / k, bottom: edges.bottom / k };
    const hit = { left: zone.x - box.x, top: zone.y - box.y, right: zone.x - box.x + zone.width, bottom: zone.y - box.y + zone.height };
    const off = Object.fromEntries(Object.keys(hit).map((side) => [side, round(drawn[side] - hit[side], 2)]));
    note(`${label}: the drawn photo's edges from its hit zone's, css px`, off);
    // A screen pixel's worth either way, and as much again for the canvas put on the screen's.
    for (const side of Object.keys(off)) expect(Math.abs(off[side]), `${label}, ${side}`).toBeLessThan(1.5);
    // With the pointer on its row its outline is round it as it is drawn, as near; being
    // selected gives it none.
    const outline = ctx.window.locator('[data-stage-outline="photo"]');
    await backdoor("selectLayers", ["photo"]);
    await expect(outline).toHaveCount(0);
    await backdoor("selectLayers", []);
    await ctx.window.locator('[data-testid="layers-panel"] [data-layer-row="photo"]').hover();
    await expect(outline).toHaveCount(1);
    const ring = await outline.boundingBox();
    const ringSides = { left: ring.x - box.x, top: ring.y - box.y, right: ring.x - box.x + ring.width, bottom: ring.y - box.y + ring.height };
    const outlineOff = Object.fromEntries(Object.keys(ringSides).map((side) => [side, round(drawn[side] - ringSides[side], 2)]));
    note(`${label}: the drawn photo's edges from its outline's, css px`, outlineOff);
    for (const side of Object.keys(outlineOff)) expect(Math.abs(outlineOff[side]), `${label}, the outline's ${side}`).toBeLessThan(1.5);
    await ctx.window.mouse.move(2, 2);
    await expect(outline).toHaveCount(0);
  }
  await backdoor("setLayersPanel", was);
});

// ── 14: in a frame, the stage is the file at its width ───────────────────────

// R5's C5b (the owner's decision, 2026-12-16): in a frame the stage draws the artboard on the
// export's lattice at its width on the screen, W = stageLattice.W: the plan a save at W
// makes, one to one on the screen's px. So the screenshot of the stage's W × H screen px
// where stageRect has it is the file saved at W, not resized, cell by cell. Four documents:
// bar-id's words, a solid 3 % margin, 4:5 margins, and margins with the photo's corners
// rounded and a shadow. bar-id, the one with layers (the frame's words and logo, drawn by
// the layer canvas; the other three are the framed canvas's alone), is laid out a screen px
// taller or shorter than the lattice's H (`round(outputRect.height × dpr) !== H`), where the
// stage before C5b stretched the plan onto the layout's box: if it is not in this window,
// it is opened again and the window made narrower and shorter a css px at a time until it
// is (narrower: in CI's 1024-wide window bar-id fits the stage's width, not its height). Where
// bar-id's laid-out height is the lattice's, a layer canvas put on the layout's box draws
// the same lattice and nothing tells the two apart (the review of C5b: the layer canvas on
// screenOutputRect passed here in CI's and the panel's windows, where only the 4:5 margins
// were a px apart). The two are drawn alike on one lattice; what is left is the photo's own
// pixels (the stage's preview against the file's decode at W) and the compositing. Read (mean
// and max of the four): the default window 0.11 and 1.97 to 2.13 at W 1956 to 1972 (the page
// is 891 to 897 css px high there), CI's 0.1 and 0.67, with the layers panel 0.11 and 0.95, a
// software canvas 0.28 and 0.96, dpr 1.5 0.11 and 1.39. The max is the solid 3 % margin's, at
// the edge of one of big.jpg's discs, and goes up and down with W: 1.48 to 2.13 over 22 widths
// from 1504 to 1964, and to a thousandth the same with the right card 84 css px further in, W
// for W (that stage's own W was 1880: 1.74, and the limit 2). So mean < 0.5, max < 2.5, the
// smallest round numbers above every reading. A stage drawn a px off its lattice reads 6.9 to
// 7.1 at every one of those widths: the box's height from the layout's (stageBoxOf rounding
// rect.h) 7.09, the framed canvas a screen px right 7.08, the layer canvas on the layout's box
// 24.59 (bar-id at the Mac mini's 1384 laid out against 1383).
const LATTICE_FILE = { mean: 0.5, max: 2.5 };

test("14: in a frame, the stage is the file at its width", async () => {
  test.setTimeout(300_000);
  const readings = {};
  let apart = 0;
  // Whether the document read was laid out a screen px off the lattice's height.
  const against = async (label) => {
    await settled();
    const s = await state();
    const L = s.stageLattice;
    expect(L?.exact, `${label}: on the export's lattice`).toBe(true);
    const dpr = await ctx.window.evaluate(() => window.devicePixelRatio);
    const view = ctx.window.locator("[data-editor-viewport]");
    const box = await view.boundingBox();
    const shot = sharp(await captureElement(ctx.app, ctx.window, view));
    const k = (await shot.metadata()).width / box.width;
    const area = { left: Math.round(s.stageRect.x * k), top: Math.round(s.stageRect.y * k), width: L.W, height: L.H };
    const screen = await toRaw(shot.extract(area));
    const doc = await backdoor("getDocument");
    doc.artboards[0].export.scale = { mode: "width", px: L.W };
    await backdoor("loadDocument", doc);
    await settled();
    const saved = await toRaw(sharp(await save(`lattice ${label}`)));
    expect([saved.width, saved.height], `${label}: the file at the stage's width, as high`).toEqual([L.W, L.H]);
    const inner = { x: 2, y: 2, w: L.W - 4, h: L.H - 4 };
    const grid = gridDiff(cropOf(screen, inner), cropOf(saved, inner));
    const laidOut = Math.round(s.outputRect.height * dpr);
    if (laidOut !== L.H) apart += 1;
    readings[label] = { mean: round(grid.mean, 2), max: round(grid.max, 2), W: L.W, H: L.H, laidOut, dpr };
    note(`14 ${label}: the screenshot against the file at W, 24 px cells; the lattice and the layout's height`, readings[label]);
    expect(grid.mean, `${label}: mean`).toBeLessThan(LATTICE_FILE.mean);
    expect(grid.max, `${label}: max`).toBeLessThan(LATTICE_FILE.max);
    return laidOut !== L.H;
  };
  const openBarId = async () => {
    await open(photos.camera, "artboard", { record: true });
    await templateOf("bar-id");
    await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model"), { timeout: 15_000 }).toBe(true);
    await backdoor("selectLayers", []);
    await ctx.window.evaluate(() => document.fonts.ready.then(() => undefined));
  };

  await openBarId();
  let layersApart = await against("bar-id");

  await open(photos.big);
  await backdoor("setPad", { top: 0.03, right: 0.03, bottom: 0.03, left: 0.03 });
  await ctx.window.locator('[data-bg-color="#000000"]').click();
  await expect(ctx.window.locator('canvas[data-frame-background="solid"]')).toHaveCount(1);
  await against("a solid 3 % margin");

  await open(photos.big);
  await marginsOf("solid");
  await against("4:5 margins");

  await open(photos.big);
  await marginsOf("solid");
  await openTool(ctx.window, "photo");
  for (const [name, value] of [["radius", 30], ["shadow", 60]]) {
    const input = ctx.window.getByTestId(`frame-photo-${name}`);
    await input.fill(String(value));
    await input.dispatchEvent("pointerup");
    await expect.poll(async () => (await state()).photo.style?.[name]).toBe(value);
  }
  await openTool(ctx.window, "artboard");
  await against("margins, the photo's corners rounded, a shadow");

  // Not passed by today's stretch, nor by a layer canvas on the layout's box: bar-id, whose
  // layers are the layer canvas's, laid out a screen px off the lattice's height.
  if (!layersApart) {
    await openBarId();
    const win = await ctx.app.browserWindow(ctx.window);
    const was = await win.evaluate((w) => ({ size: w.getSize(), minimum: w.getMinimumSize() }));
    try {
      for (let less = 1; less <= 24 && !layersApart; less++) {
        await sizeWindow(ctx.app, ctx.window, [was.size[0] - less, was.size[1] - less]);
        // A page a part of a css px high (dpr 1.5 and an odd number of screen px: 887.33)
        // has the viewport's last row cut, and captureElement refuses it: not tried.
        if (!(await ctx.window.evaluate(() => visualViewport.height === innerHeight))) continue;
        await settled();
        const s = await state();
        const dpr = await ctx.window.evaluate(() => window.devicePixelRatio);
        if (s.stageLattice?.exact && Math.round(s.outputRect.height * dpr) !== s.stageLattice.H) {
          layersApart = await against(`bar-id, the window ${less} css px narrower and shorter`);
        }
      }
    } finally {
      await sizeWindow(ctx.app, ctx.window, was.size, was.minimum);
    }
  }
  note("14: the documents laid out a screen px off the lattice's height", apart);
  expect(layersApart, "bar-id, with layers, laid out a screen px off the lattice's height").toBe(true);
});

// ── 15: past the caps, the stage is the file at its width too ────────────────

// R5's C6b-2: past 4096 px a side or 16 MP, below the photo's own width, the stage is on the
// export's lattice too: what of it is seen is drawn one to one by the frame's window (C6b-1)
// over the frame's canvas, the plan at the photo's own size at the caps, stretched. So, as in
// 14 within the caps, the screenshot of what the stage shows of the artboard is the file
// saved at W, cell by cell: LATTICE_FILE. bar-id on a 6000 × 4000 photo of soft greys (the
// stage draws its preview, 2200 px wide, which soft greys keep as the file's decode at W
// has them), zoomed to about 5500 px wide and panned to where the photo meets the bar, read
// over the middle half of the stage: the photo's edge, the bar, and its words (the layer
// canvas's). Read (R5's C6b-2): mean 0.01, max 0.05 to 0.07 in this Mac's default window,
// CI's, 684's and with the layers panel (no px more than 1 level from the file's in CI's and
// the panel's). With the window hidden, the frame's canvas stretched alone, the photo's edge
// is soft: its row reads past LATTICE_FILE's max from the file (70.9 in the default, CI's and
// 684's windows, 23.01 with the panel; every row with the window 0.05 at most), so the region
// read is one the window tells apart. Not its cells: the edge's one or two rows averaged with
// 22 others read 3.12, 3, 3 and 1.51 (the panel's, which the edge's softness in the stretched
// canvas makes, not where it is in the cells: put in their middle it read 1.51 again).
// captureComposed checks its window there.
const PAST_CAPS_W = 5500;

test("15: in a frame past the caps, the stage is the file at its width", async () => {
  test.setTimeout(300_000);
  await open(photos.bigCamera, "artboard", { record: true });
  await templateOf("bar-id");
  await expect.poll(async () => (await state()).artboardLayers.some(({ element }) => element === "model"), { timeout: 15_000 }).toBe(true);
  await backdoor("selectLayers", []);
  await ctx.window.evaluate(() => document.fonts.ready.then(() => undefined));
  await settled();
  const fit = (await state()).stageLattice;
  await wheelZoom(PAST_CAPS_W / fit.W);
  // The photo's bottom edge, a third of the way across, to the middle of the stage.
  const view = ctx.window.locator("[data-editor-viewport]");
  for (let i = 0; i < 60; i++) {
    const [box, s] = [await view.boundingBox(), await state()];
    const c = s.outputContentRect;
    const middle = { x: box.x + s.stageBounds.left + s.stageBounds.width / 2, y: box.y + s.stageBounds.height / 2 };
    const [dx, dy] = [middle.x - (box.x + c.x + c.width / 3), middle.y - (box.y + c.y + c.height)];
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) break;
    await ctx.window.mouse.move(middle.x, middle.y);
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
  // Off the layers, which a pointer over them outlines.
  const box = await view.boundingBox();
  await ctx.window.mouse.move(box.x + (await state()).stageBounds.left + 8, box.y + 8);
  await settled();
  const s = await state();
  const L = s.stageLattice;
  expect(L, "on the export's lattice past the caps").toMatchObject({ exact: true, windowed: true });
  expect(L.W, "past the caps, below the photo's own width").toBeGreaterThan(4096);
  expect((await backdoor("getPlanCanvas")).window, "the frame's window").toMatchObject({ settled: true });
  await captureComposed(ctx.app, ctx.window);
  const dpr = await ctx.window.evaluate(() => window.devicePixelRatio);
  // The middle half of the stage, of the artboard, in the screenshot's px and the file's.
  const { left, width, height } = s.stageBounds;
  const read = async () => {
    const shot = sharp(await captureElement(ctx.app, ctx.window, view));
    const k = (await shot.metadata()).width / box.width;
    const origin = { x: Math.round(s.stageRect.x * k), y: Math.round(s.stageRect.y * k) };
    const x0 = Math.max(Math.ceil((left + width / 4) * k), origin.x + 2);
    const y0 = Math.max(Math.ceil((height / 4) * k), origin.y + 2);
    const x1 = Math.min(Math.floor((left + (3 * width) / 4) * k), origin.x + L.W - 2);
    const y1 = Math.min(Math.floor(((3 * height) / 4) * k), origin.y + L.H - 2);
    return { screen: await toRaw(shot.extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })), inFile: { x: x0 - origin.x, y: y0 - origin.y, w: x1 - x0, h: y1 - y0 } };
  };
  // The window hidden or shown, and a frame drawn so before the screenshot (capturePage
  // copies the last frame: in a whole run it copied one with the window still shown).
  const hide = (hidden) => ctx.window.evaluate((h) => {
    document.querySelector("canvas[data-plan-window]").style.visibility = h ? "hidden" : "";
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve))));
  }, hidden);
  const shown = await read();
  let alone;
  try {
    await hide(true);
    alone = await read();
  } finally {
    await hide(false);
  }
  const doc = await backdoor("getDocument");
  doc.artboards[0].export.scale = { mode: "width", px: L.W };
  await backdoor("loadDocument", doc);
  await settled();
  const saved = await toRaw(sharp(await save("past the caps")));
  expect([saved.width, saved.height], "the file at the stage's width, as high").toEqual([L.W, L.H]);
  const ofFile = cropOf(saved, shown.inFile);
  const grid = gridDiff(shown.screen, ofFile);
  const without = gridDiff(alone.screen, ofFile);
  const rows = { shown: rowWorst(shown.screen, ofFile), alone: rowWorst(alone.screen, ofFile) };
  note("15: the middle of the stage against the file at W, 24 px cells; its worst row; with the window hidden; the lattice", {
    mean: round(grid.mean, 2), max: round(grid.max, 2), row: round(rows.shown, 2),
    without: { mean: round(without.mean, 2), max: round(without.max, 2), row: round(rows.alone, 2) }, W: L.W, H: L.H, area: shown.inFile, dpr,
  });
  expect(grid.mean, "mean").toBeLessThan(LATTICE_FILE.mean);
  expect(grid.max, "max").toBeLessThan(LATTICE_FILE.max);
  // Its worst row too (read 0.04 to 0.05): a window drawn as soft as the canvas under it went
  // under the cells' max in the panel's window (1.8), its worst row 23.01 (C6's review,
  // skeptic 3).
  expect(rows.shown, "its worst row").toBeLessThan(LATTICE_FILE.max);
  expect(rows.alone, "with the window hidden, the frame's canvas stretched alone: its worst row").toBeGreaterThan(LATTICE_FILE.max);
});

// The largest mean difference of a row of two pictures of a size, over their colours.
function rowWorst(a, b) {
  let worst = 0;
  for (let y = 0; y < a.height; y++) {
    let sum = 0;
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(a.data[i + c] - b.data[i + c]);
    }
    worst = Math.max(worst, sum / (a.width * 3));
  }
  return worst;
}

// ── 16: a background of the photo's colours ──────────────────────────────────

// The gradient's ends in a picture of the artboard: 1 % in from its top and its bottom, in the
// middle of the row.
const endsOf = (at) => [0.01, 0.99].map((fy) => at(0.5, fy).slice(0, 3));
async function endsInFile(file) {
  const raw = await readRaw(file);
  return endsOf((fx, fy) => pixelAt(raw, Math.floor(fx * raw.width), Math.floor(fy * raw.height)));
}
// On a canvas of the page.
const endsOn = (selector) => ctx.window.locator(selector).evaluate((canvas) => {
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  const context = copy.getContext("2d", { willReadFrequently: true });
  context.drawImage(canvas, 0, 0);
  return [0.01, 0.99].map((fy) => [...context.getImageData(Math.floor(copy.width / 2), Math.floor(fy * copy.height), 1, 1).data].slice(0, 3));
});
const apart = (a, b) => Math.max(...a.flatMap((end, i) => end.map((v, c) => Math.abs(v - b[i][c]))));
const isOrange = ([r, , b]) => r > b + 60;
const isBlue = ([r, , b]) => b > r + 60;

// The pair's photo on a background of its colours, cut at `left`.
const pairDoc = async (left, change = () => {}) => {
  const doc = await backdoor("getDocument");
  const [board] = doc.artboards;
  const { width, height, cut: { y, w, h } } = PAIR;
  board.children.find(({ id }) => id === "photo").geometry.crop = { cx: (left + w / 2) / width, cy: (y + h / 2) / height, w: w / width, h: h / height };
  change(board);
  return doc;
};
async function openPair() {
  await open(photos.pair);
  await backdoor("loadDocument", await pairDoc(PAIR.cut.x));
  await marginsOf("palette");
}
// The stage's ends, and the file's of a Save As, which are to be the same.
async function expectSameEnds(name) {
  const onStage = await endsOn('canvas[data-frame-background="palette"]');
  const inFile = await endsInFile(await save(name));
  note(`${name}: the stage's ends, the file's`, { onStage, inFile });
  expect(apart(onStage, inFile), `${onStage.join(" to ")} on the stage, ${inFile.join(" to ")} in the file`).toBeLessThanOrEqual(3);
  return onStage;
}

// The strongest hue of a part of the photo is taken whole, so where two are about as strong a
// level of a pixel, or a pixel, tells which: the stage took one of them, of the preview, and
// the file the other, of the photo. A save takes the stage's; the test sees to it that the
// stage's is the one the photo alone would not give (PAIR).
test("16: with two of the photo's hues about as strong, the file's background is in the stage's colours", async () => {
  await openPair();
  const [, bottom] = await expectSameEnds("two hues");
  expect(isOrange(bottom), `the stage's bottom: ${bottom}`).toBe(true);

  // Saved in the same breath as another crop, below all blue: in that one's colours, whether or
  // not the stage has them yet, not in those it had.
  const file = path.join(tmp, "another-crop.png");
  await ctx.window.evaluate(async ([doc, to]) => {
    await window.__afterframeTest.loadDocument(doc);
    await window.__afterframeTest.saveAs(to);
  }, [await pairDoc(PAIR.cut.x + 2 * PAIR.cut.w), file]);
  const [, other] = await endsInFile(file);
  expect(isBlue(other), `the file's bottom, cut where it is blue: ${other}`).toBe(true);
  await clearToasts();
});

test("16b: under a LUT too", async () => {
  test.skip(lacks("lut"), "the LUTs are macOS-only for now (features/lut/manifest.mjs)");
  await openPair();
  await lutAt(90);
  await openTool(ctx.window, "artboard");
  await settled();
  const [, bottom] = await expectSameEnds("two hues under a LUT");
  expect(isBlue(bottom), `the stage's bottom, its orange with red and blue swapped: ${bottom}`).toBe(true);
});

test("16c: Split's panels are in the colours of Split's stage", async () => {
  await openPair();
  // As wide as three panels or more, which are then as high as the artboard.
  await backdoor("loadDocument", await pairDoc(PAIR.cut.x, (board) => {
    board.size = { ...board.size, pad: { top: 0.2, right: 2, bottom: 0.2, left: 2 }, aspect: null };
  }));
  await settled();
  await openTool(ctx.window, "split");
  await expect.poll(async () => (await backdoor("getSplitState")).picture?.status, { timeout: 15_000 }).toBe("ready");
  const { windows, board } = await backdoor("getSplitState");
  expect(windows[0]).toMatchObject({ top: 0, height: board.h });
  const onStage = await endsOn("[data-split-picture]");
  const dir = path.join(tmp, "two-hues-split");
  fs.mkdirSync(dir);
  const [first] = await backdoor("exportSplit", dir, false);
  const inPanel = await endsInFile(first.path);
  note("two hues in Split: its stage's ends, a panel's", { onStage, inPanel });
  expect(isOrange(onStage[1]), `the bottom of Split's stage: ${onStage[1]}`).toBe(true);
  expect(apart(onStage, inPanel), `${onStage.join(" to ")} on Split's stage, ${inPanel.join(" to ")} in a panel`).toBeLessThanOrEqual(3);
  await clearToasts();
});
