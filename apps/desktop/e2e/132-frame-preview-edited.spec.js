// What a frame makes of the photo (its blur, its colours, a camera's display) it
// makes of the edited photo: cropped, straightened and under its LUT, on screen as
// in the file. So are the templates' thumbnails, and the colours text and logos are
// given. They used to be made of the photo as it was before all that, and only the
// photo itself was shown edited.
//
// The artboard is read off its own canvas where colours are compared (a screenshot
// has them in the display's colour space), and off the screen where it is greys.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, openEditorOn, openTool, expectSoundDocument, lacks, pickTool } = require("./helpers/app");
const { captureComposed } = require("./helpers/screenshot");
const { addTextLayer, clearLayers, isCameraLogo, isPersonalLogo, mockupOf, ofFrame } = require("./helpers/document");

const W = 1600;
const H = 1000;
const GREEN = [0, 200, 0];
const MAGENTA = [200, 0, 200];
// Above and below; under the LUT that swaps red and blue, and half under it.
const TOP = [200, 40, 80];
const BOTTOM = [150, 180, 20];
const swapped = ([r, g, b]) => [b, g, r];
const half = (c) => c.map((v, i) => (v + swapped(c)[i]) / 2);
// The one that looks like no turn or mirror of itself, in greys.
const DISCS = [
  { x: 300, y: 240, r: 90, grey: 255 }, { x: 560, y: 720, r: 120, grey: 0 },
  { x: 1180, y: 300, r: 110, grey: 0 }, { x: 1320, y: 780, r: 70, grey: 255 },
];
// The photo of detail the preview cannot hold: stripes 4 px from one to the next
// along both axes.
const DETAIL_SIZE = [6000, 4000];
const STRIPES = [60, 200];
// The photo the depth map lies over: darker on the left half, as the map is.
const STEP = [100, 156];
// The photo light at its foot, up to this row. The corner of it that is seen is, level;
// straightened, what is seen there is from above the row, where it would be under it
// on the photo as it was.
const HORIZON = 750;
// The dark photo, light once it is inverted, and the camera it is from.
const DARK = 40;
const INVERTED = 255 - DARK;
const CAMERA = {
  IFD0: { Make: "Canon", Model: "Canon EOS R6m2" },
  IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" },
};

let ctx;
let tmp;
let logo; // of mine, of one colour
const photos = {};
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const artboardState = () => ctx.window.evaluate(() => window.__afterframeTest.getArtboard());
const viewport = () => ctx.window.locator("[data-editor-viewport='true']");
const camera = () => ctx.window.locator('[data-frame-mockup][data-mockup-ready="true"]');

async function rendered() {
  await ctx.window.evaluate(() => window.__afterframeTest.waitForRender());
  return state();
}

const twoFrames = () => ctx.window.evaluate(() => new Promise((done) => {
  requestAnimationFrame(() => requestAnimationFrame(() => done()));
}));

async function writePhoto(name, width, height, channels, at, exif = null) {
  const pixels = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = at(x, y);
      if (channels === 1) pixels[y * width + x] = value;
      else pixels.set(value, (y * width + x) * channels);
    }
  }
  photos[name] = path.join(tmp, `${name}.jpg`);
  let image = sharp(pixels, { raw: { width, height, channels } }).toColourspace("srgb");
  if (exif) image = image.withExif(exif);
  await image.jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toFile(photos[name]);
  // In the catalog, so the editor may read it (it opens by path).
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photos[name]);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), photos[name]),
    { timeout: 20_000 },
  ).toBeTruthy();
}

async function clearToasts() {
  const toasts = ctx.window.getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click();
  }
}

// The editor just opened on the photo, in Crop.
async function open(photo) {
  if (await ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen())) {
    await expectSoundDocument(ctx.window);
    await closeEditor(ctx.window);
  }
  await clearToasts();
  await openEditorOn(ctx.window, photo);
  await expect.poll(async () => (await state()).panel).toBe("crop");
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

// In Crop: turned about 12°.
async function straighten() {
  const ruler = await ctx.window.getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  await ctx.window.mouse.move(zero.x, zero.y);
  await ctx.window.mouse.down();
  // 600 px track over ±45°: +80 px is 12°.
  await ctx.window.mouse.move(zero.x + 80, zero.y, { steps: 12 });
  await ctx.window.mouse.up();
  await expect.poll(async () => (await state()).photo.geometry.angle).toBeCloseTo(12, 0);
  return rendered();
}

// What tells the templates used here apart: their camera's layout, or their background.
const TEMPLATES = {
  "bar-id": "solid", "blur-card": "blur", "palette-card": "palette", "camera-screen": "screen", "camera-screen-stack": "stack",
};
// The template's margins, background and camera alone: its texts and logos are
// layers, over the artboard on screen and in the file.
async function frameWith(template) {
  await pickTool(ctx.window, "frame");
  await ctx.window.evaluate((id) => window.__afterframeTest.applyFramePreset(id), template);
  await expect.poll(async () => {
    const s = await state();
    const { size: { pad }, fill } = s.board;
    return pad.bottom > 0.05 ? mockupOf(s)?.layout ?? fill?.mode ?? fill?.kind ?? "solid" : "no margins";
  }).toBe(TEMPLATES[template]);
  await rendered();
  await clearLayers(ctx.window);
  await expect.poll(async () => (await state()).leaves.length).toBe(0);
  if (mockupOf(await state())) await expect(camera()).toBeVisible({ timeout: 10_000 });
  return rendered();
}

// The artboard is drawn as it was last asked for, at the size it has on screen.
async function settled() {
  await rendered();
  await expect.poll(async () => (await artboardState())?.settled, { timeout: 10_000 }).toBe(true);
  return artboardState();
}

// A picture of the whole artboard, read like captureComposed: (fx, fy) => [r, g, b].
async function picture(input) {
  const { data, info } = await sharp(input).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const at = (fx, fy) => {
    const i = (Math.floor(fy * info.height) * info.width + Math.floor(fx * info.width)) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { width: info.width, height: info.height, channels: info.channels, data, at };
}

// As it is drawn on screen.
async function shown() {
  await settled();
  const url = await ctx.window.evaluate(() => {
    const canvas = document.querySelector("canvas[data-frame-background]");
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    copy.getContext("2d").drawImage(canvas, 0, 0);
    return copy.toDataURL("image/png");
  });
  return picture(Buffer.from(url.split(",")[1], "base64"));
}

async function saved(name) {
  const file = path.join(tmp, `${name}.png`);
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  // That it is saved is said once the library was read again, and lies over the stage.
  await expect(ctx.window.getByTestId("toast-card")).not.toHaveCount(0);
  await clearToasts();
  return picture(file);
}

// My logo into the frame of a photo that has none of mine: the colour it is given.
async function addLogo() {
  const mineButton = ctx.window.locator("[data-frame-my-logos]");
  if ((await mineButton.getAttribute("aria-expanded")) !== "true") await mineButton.click();
  await ctx.window.locator(`[data-my-logo="${logo.id}"] > button`).first().click();
  const mine = async () => (await state()).leaves.filter(isPersonalLogo).map(({ tint }) => tint?.color);
  await expect.poll(async () => (await mine()).length, { timeout: 10_000 }).toBe(1);
  return (await mine())[0];
}

// A template's thumbnail in the frame's panel, as it is now.
async function thumbnail(template) {
  const src = await ctx.window.locator(`[data-frame-template="${template}"] img`).getAttribute("src", { timeout: 30_000 });
  return picture(Buffer.from(src.split(",")[1], "base64"));
}

const distance = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const isColor = (pixel, color, tolerance = 10) => distance(pixel, color) <= tolerance;

// The picture in CELLS × CELLS cells, the mean of each: an edge half a pixel off
// hardly counts, a part that is turned, graded or missing does.
const CELLS = 24;
const PER_CELL = 20;
function cells(at) {
  const means = [];
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const sum = [0, 0, 0];
      for (let n = 0; n < PER_CELL * PER_CELL; n++) {
        const fx = (i + ((n % PER_CELL) + 0.5) / PER_CELL) / CELLS;
        const fy = (j + (Math.floor(n / PER_CELL) + 0.5) / PER_CELL) / CELLS;
        at(fx, fy).forEach((v, c) => { sum[c] += v; });
      }
      means.push(...sum.map((v) => v / (PER_CELL * PER_CELL)));
    }
  }
  return means;
}
async function expectAlike(a, b, label) {
  const [one, other] = [cells(a), cells(b)];
  const off = one.map((v, i) => Math.abs(v - other[i]));
  // Where it is most off, and both pictures' cells, to be seen when it fails on a machine
  // of CI's only.
  const most = Math.max(...off);
  const cell = Math.floor(off.indexOf(most) / 3);
  const rgb = (means) => means.slice(cell * 3, cell * 3 + 3).map((v) => Math.round(v)).join(",");
  const where = `cell (${cell % CELLS}, ${Math.floor(cell / CELLS)}) of ${CELLS}: ${rgb(one)} for ${rgb(other)}`;
  if (most >= 24) {
    for (const [name, means] of [["first", one], ["second", other]]) {
      const png = await sharp(Buffer.from(means.map((v) => Math.round(v))), { raw: { width: CELLS, height: CELLS, channels: 3 } })
        .resize(CELLS * 8, CELLS * 8, { kernel: "nearest" }).png().toBuffer();
      await test.info().attach(`${label}, ${name}`, { body: png, contentType: "image/png" });
    }
  }
  expect(off.reduce((sum, d) => sum + d, 0) / off.length, `${label}: how far off`).toBeLessThan(4);
  expect(most, `${label}: how far off at most, ${where}`).toBeLessThan(24);
}

// A point of the photo, as fractions of the whole artboard.
function inContent({ outputRect: out, outputContentRect: content }) {
  return (fx, fy) => [(content.x - out.x + fx * content.width) / out.width, (content.y - out.y + fy * content.height) / out.height];
}

// Points of the four margins of the templates used here.
const MARGINS = { top: [0.5, 0.02], bottom: [0.5, 0.96], left: [0.014, 0.35], right: [0.986, 0.35] };
function expectSameMargins(a, b, label) {
  for (const [side, point] of Object.entries(MARGINS)) {
    expect(distance(a.at(...point), b.at(...point)), `${label}, ${side}: ${a.at(...point)} for ${b.at(...point)}`).toBeLessThanOrEqual(8);
  }
}

// Where a row of the artboard goes from green to magenta, 0..1 across it.
function seam({ at }, fy) {
  for (let n = 0; n <= 1000; n++) {
    const fx = 0.1 + 0.8 * (n / 1000);
    const [r, g] = at(fx, fy);
    if (r >= g) return fx;
  }
  return NaN;
}

test.beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-frame-edited-")));
  ctx = await launchApp({ testName: "frame-preview-edited" });
  await writePhoto("seam", W, H, 3, (x) => (x < W / 2 ? GREEN : MAGENTA));
  await writePhoto("blocks", W, H, 3, (x, y) => (y < H / 2 ? TOP : BOTTOM));
  await writePhoto("shapes", W, H, 1, (x, y) => (
    DISCS.find((d) => (x - d.x) ** 2 + (y - d.y) ** 2 < d.r ** 2)?.grey ?? Math.round(60 + (90 * x) / W + (60 * y) / H)
  ));
  await writePhoto("step", W, H, 1, (x) => STEP[x < W / 2 ? 0 : 1]);
  await writePhoto("detail", ...DETAIL_SIZE, 1, (x, y) => STRIPES[(x + y) % 4 < 2 ? 0 : 1]);
  await writePhoto("horizon", W, H, 1, (x, y) => (y < HORIZON ? 30 : 225));

  // Its corners are round: the import trims the empty margin, and without any
  // transparent pixels left the logo keeps its own colour.
  const svg = path.join(tmp, "Studio Mark.svg");
  fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80"><rect x="10" y="10" width="220" height="60" rx="10" fill="#1d4ed8"/></svg>');
  ({ logo } = await ctx.window.evaluate((p) => window.mediaWorkspace.importPersonalLogo(p), svg));
  expect(logo.tintable).toBe(true);
});

test.afterEach(() => expectSoundDocument(ctx.window));

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ── Straightened, turned, mirrored ───────────────────────────────────────────

test("a straightened photo's blurred margins are of the straightened photo", async () => {
  const rows = { top: MARGINS.top[1], bottom: MARGINS.bottom[1] };
  await open(photos.seam);
  await frameWith("blur-card");
  const level = await shown();
  for (const [side, row] of Object.entries(rows)) expect(Math.abs(seam(level, row) - 0.5), side).toBeLessThan(0.01);

  await pickTool(ctx.window, "crop");
  await straighten();
  await pickTool(ctx.window, "frame");
  const preview = await shown();
  const file = await saved("straight-blur");
  for (const [side, row] of Object.entries(rows)) {
    const [on, inFile] = [seam(preview, row), seam(file, row)];
    expect(Math.abs(on - inFile), `${side}: ${on} for ${inFile}`).toBeLessThan(0.015);
    expect(Math.abs(on - 0.5), `${side}: ${on}`).toBeGreaterThan(0.03);
  }
  // One way above the photo, the other way under it.
  expect((seam(preview, rows.top) - 0.5) * (seam(preview, rows.bottom) - 0.5)).toBeLessThan(0);
});

for (const [name, steps] of [
  ["as it is", []],
  ["turned, mirrored and straightened", ["90° R", "Flip H", "straighten"]],
]) {
  test(`the whole artboard is on screen as it is in the file: ${name}`, async () => {
    test.setTimeout(120_000);
    await open(photos.shapes);
    for (const step of steps) {
      if (step === "straighten") {
        await straighten();
        continue;
      }
      const { historyIndex } = await state();
      await ctx.window.getByRole("button", { name: step, exact: true }).click();
      await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
    }
    for (const template of Object.keys(TEMPLATES)) {
      await frameWith(template);
      await settled();
      await expect.poll(async () => {
        const { outputRect: r, stageBounds } = await state();
        return Math.round(Math.max(r.width / stageBounds.width, r.height / stageBounds.height) * 100);
      }, { message: "fitted to the stage" }).toBe(94);
      const drawn = await shown();
      const onScreen = await captureComposed(ctx.app, ctx.window);
      const { leaves: layers, stageLattice } = await state();
      expect(layers).toEqual([]);
      // In a frame the stage is the file saved at the artboard's width on screen (R5's C5b,
      // the export's lattice at W), so that is the file it is held to. A file at another
      // width is laid out on whole px of its own: on CI's window, where the stack's artboard
      // is 167 px wide, the turned photo's edge read 26.4 off in a cell against the file at
      // its default size, and 4.06 against the file at W (one 268 px wide, 14.2 from it).
      if (stageLattice?.exact) {
        const doc = await ctx.window.evaluate(() => window.__afterframeTest.getDocument());
        doc.artboards[0].export.scale = { mode: "width", px: stageLattice.W };
        await ctx.window.evaluate((d) => window.__afterframeTest.loadDocument(d), doc);
        await settled();
      }
      const file = await saved(`whole-${template}-${steps.length}`);
      if (stageLattice?.exact) expect([file.width, file.height], `${template}: the file at the stage's width`).toEqual([stageLattice.W, stageLattice.H]);
      expect(drawn.width / drawn.height).toBeCloseTo(file.width / file.height, 2);
      await expectAlike(drawn.at, file.at, `${template}, as drawn`);
      await expectAlike(onScreen, file.at, `${template}, on screen`);
    }
  });
}

test("the templates' thumbnails are of the straightened photo", async () => {
  test.setTimeout(120_000);
  // On the photo itself, and in the margins of it blurred.
  const rows = { "bar-id": [0.1, 0.75], "blur-card": [MARGINS.top[1], MARGINS.bottom[1]] };
  // As close as a picture 260 px wide can be.
  const expectSeam = (template, row, at) => expect.poll(
    async () => Math.abs(seam(await thumbnail(template), row) - at),
    { timeout: 30_000, message: `${template}'s seam at ${row}, for ${at}` },
  ).toBeLessThan(0.02);
  await open(photos.seam);
  await pickTool(ctx.window, "frame");
  for (const [template, at] of Object.entries(rows)) for (const row of at) await expectSeam(template, row, 0.5);

  await pickTool(ctx.window, "crop");
  await straighten();
  for (const [template, at] of Object.entries(rows)) {
    await frameWith(template);
    const artboard = await shown();
    for (const row of at) {
      const there = seam(artboard, row);
      expect(Math.abs(there - 0.5), `${template}, on the artboard at ${row}: ${there}`).toBeGreaterThan(0.03);
      await expectSeam(template, row, there);
    }
  }
});

for (const [what, color] of [["level", "#141414"], ["straightened", "#ffffff"]]) {
  test(`a logo on the photo is black or white by what is behind it: ${what}`, async () => {
    await open(photos.horizon);
    if (what === "straightened") await straighten();
    await pickTool(ctx.window, "frame");
    expect(await addLogo()).toBe(color);
  });
}

// ── The frame's text is no part of the photo ─────────────────────────────────

test("the blurred margins are of the photo alone, whatever is written on it", async () => {
  await open(photos.shapes);
  await frameWith("blur-card");
  const before = await settled();
  const drawnBefore = await shown();
  const without = await saved("edge-without-text");

  // White, at the photo's bottom edge: what the margin under it is blurred from.
  await ctx.window.evaluate(() => document.fonts.load('400 200px "Plus Jakarta Sans"', "MMMM"));
  await ctx.window.evaluate(() => {
    window.__afterframeTest.putLayers([{
      id: "at-the-edge", type: "text", text: "MMMM", anchor: { u: 0.5, v: 0.9 }, rotation: 0, opacity: 100, align: "center",
      fontFamily: "Plus Jakarta Sans", fontSize: 200, fontWeight: 400, fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100,
      bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false,
    }]);
    window.__afterframeTest.selectLayers([]);
  });
  await expect.poll(async () => (await state()).leaves.length).toBe(1);
  const after = await settled();
  expect(after.key).toBe(before.key);
  expect(Buffer.compare((await shown()).data, drawnBefore.data), "the artboard on screen").toBe(0);
  const onIt = await saved("edge-with-text");

  expect([onIt.width, onIt.height, onIt.channels]).toEqual([without.width, without.height, without.channels]);
  const point = inContent(await state());
  const [[x0, y0], [x1, y1]] = [point(0, 0), point(1, 1)];
  const { width, height, channels } = onIt;
  const changed = { photo: 0, margins: 0 };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      if (onIt.data[i] === without.data[i] && onIt.data[i + 1] === without.data[i + 1] && onIt.data[i + 2] === without.data[i + 2]) continue;
      const inside = x + 1 >= x0 * width && x <= x1 * width && y + 1 >= y0 * height && y <= y1 * height;
      changed[inside ? "photo" : "margins"] += 1;
    }
  }
  expect(changed.photo, "the text is in the file").toBeGreaterThan(5000);
  expect(changed.margins).toBe(0);
});

// ── A LUT ────────────────────────────────────────────────────────────────────

test.describe("under a LUT", () => {
  test.skip(lacks("lut"), "LUTs are macOS-only for now (features/lut/manifest.mjs)");

  // In a pack of its own: a LUT used before is under Recently used as well.
  const cellOf = (name) => `[data-lut-cell][data-lut-group-key*='|'][data-lut-name='${name}']`;
  const lutState = () => ctx.window.evaluate(() => window.__afterframeTest.getLutState());
  const strength = (value) => ctx.window.getByTestId("lut-strength").fill(String(value));

  let dark; // the photo, with what its camera says of itself

  test.beforeAll(async () => {
    const pack = path.join(tmp, "Frame Preview Pack");
    fs.mkdirSync(pack);
    // Affine, so the interpolation reproduces them exactly.
    const write = (name, of) => {
      const rows = [];
      for (const b of [0, 0.5, 1]) for (const g of [0, 0.5, 1]) for (const r of [0, 0.5, 1]) rows.push(of([r, g, b]).map((v) => v.toFixed(6)).join(" "));
      fs.writeFileSync(path.join(pack, `${name}.cube`), `LUT_3D_SIZE 3\n${rows.join("\n")}\n`);
    };
    write("Swap RB", swapped);
    write("Invert", (c) => c.map((v) => 1 - v));
    const { imported } = await ctx.window.evaluate((p) => window.mediaWorkspace.importLuts([p]), pack);
    expect(imported).toHaveLength(2);

    await writePhoto("dark", W, H, 1, () => DARK, CAMERA);
    const detail = () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photos.dark);
    await expect.poll(async () => {
      const { camera_model: model, aperture } = (await detail())?.image_metadata ?? {};
      return !!model && Number(aperture) === 2.8;
    }, { timeout: 20_000 }).toBe(true);
    dark = await detail();
  });

  // On the LUTs' page, the whole of the LUT on.
  async function gradeBy(name) {
    await pickTool(ctx.window, "lut");
    await ctx.window.evaluate(() => window.__afterframeTest.refreshLuts());
    const cell = ctx.window.locator(cellOf(name));
    await expect(cell).toHaveCount(1, { timeout: 10_000 });
    await cell.click();
    await expect.poll(async () => (await lutState()).lut?.name).toBe(name);
    await expect.poll(async () => (await lutState()).gradedReady, { timeout: 15_000 }).toBe(true);
    await strength(100); // it starts at the strength last set
    const { id } = (await lutState()).lut;
    if (await artboardState()) await expect.poll(async () => (await artboardState())?.lutId, { timeout: 10_000 }).toBe(id);
  }
  const swapRedAndBlue = () => gradeBy("Swap RB");
  const frameTexts = async () => (await state()).leaves.filter((l) => l.type === "text" && l.kind !== "attached");
  const modelText = async () => (await frameTexts()).find((l) => /R6 Mark II/.test(l.text));
  const photoAt = async (fx, fy) => (await ctx.window.evaluate(([x, y]) => window.__afterframeTest.sampleVisiblePixel(x, y), [fx, fy])).slice(0, 3);

  test("the blurred margins are of the graded photo", async () => {
    await open(photos.blocks);
    await frameWith("blur-card");
    const before = await shown();
    await swapRedAndBlue();
    const graded = await shown();
    expectSameMargins(graded, await saved("lut-blur"), "graded");
    for (const [side, point] of Object.entries(MARGINS)) {
      expect(distance(graded.at(...point), before.at(...point)), `${side}: ${graded.at(...point)}, ${before.at(...point)} before`).toBeGreaterThan(40);
    }
    expect(isColor(await photoAt(0.5, 0.3), swapped(TOP)), `the photo: ${await photoAt(0.5, 0.3)}`).toBe(true);
  });

  test("the photo's colours are the graded photo's, at any strength, on the swatch too", async () => {
    const swatch = () => ctx.window.locator('[data-bg-mode="palette"] span').evaluate((el) => (
      [...getComputedStyle(el).backgroundImage.matchAll(/rgba?\(([^)]+)\)/g)].map((m) => m[1].split(",").slice(0, 3).map(Number))
    ));
    // The gradient runs from the artboard's top to its bottom. Beside the photo's
    // shadow.
    const ends = ({ at }) => [at(0.01, 0.003), at(0.01, 0.997)];
    // It follows once the photo has been still.
    const expectSwatch = (preview, label) => expect.poll(async () => {
      const colors = await swatch();
      const there = ends(preview);
      return (colors.length === 2 && there.every((end, i) => distance(colors[i], end) <= 10)) || `${colors.join(" to ")} for ${there.join(" to ")}`;
    }, { timeout: 5_000, message: label }).toBe(true);
    await open(photos.blocks);
    await frameWith("palette-card");
    const before = await shown();
    await expectSwatch(before, "without a LUT");
    const swatchBefore = await swatch();

    await swapRedAndBlue();
    const graded = await shown();
    expectSameMargins(graded, await saved("lut-palette"), "graded");
    ends(graded).forEach((end, i) => {
      expect(distance(end, ends(before)[i]), `${end}, ${ends(before)[i]} before`).toBeGreaterThan(40);
    });
    await strength(50);
    await expect.poll(async () => isColor(await photoAt(0.5, 0.3), half(TOP)), { timeout: 5_000 }).toBe(true);
    const mixed = await shown();
    expectSameMargins(mixed, await saved("lut-palette-half"), "half graded");
    ends(mixed).forEach((end, i) => {
      expect(distance(end, ends(graded)[i]), `${end}, ${ends(graded)[i]} at 100`).toBeGreaterThan(20);
    });

    await pickTool(ctx.window, "frame");
    await expectSwatch(await shown(), "half graded");
    expect(distance((await swatch())[0], swatchBefore[0])).toBeGreaterThan(20);
  });

  test("a camera plays back the graded photo", async () => {
    await open(photos.blocks);
    await frameWith("camera-screen");
    await settled();
    expect(isColor(await photoAt(0.5, 0.3), TOP), `on the display: ${await photoAt(0.5, 0.3)}`).toBe(true);
    await swapRedAndBlue();
    // Here, on the LUTs' page: the camera is what is looked at while the LUT is chosen.
    expect((await state()).panel).toBe("lut");
    await expect(camera()).toBeVisible();
    await settled();
    for (const [fy, color] of [[0.3, TOP], [0.7, BOTTOM]]) {
      const pixel = await photoAt(0.5, fy);
      expect(isColor(pixel, swapped(color)), `on the display, at ${fy}: ${pixel}`).toBe(true);
    }
    const graded = await shown();
    const file = await saved("lut-camera");
    await expectAlike(graded.at, file.at, "the camera");
    const point = inContent(await state());
    for (const fy of [0.3, 0.7]) expect(distance(graded.at(...point(0.5, fy)), file.at(...point(0.5, fy))), `at ${fy}`).toBeLessThanOrEqual(8);
    // Around it nothing is graded.
    expect(distance(graded.at(0.01, 0.01), file.at(0.01, 0.01))).toBeLessThanOrEqual(2);
    expect(Math.min(...graded.at(0.01, 0.01))).toBeGreaterThan(220);

    await strength(50);
    await expect.poll(async () => isColor(await photoAt(0.5, 0.3), half(TOP)), { timeout: 5_000 }).toBe(true);
  });

  test("in a stack the display and the photo under it are graded alike", async () => {
    await open(photos.blocks);
    await frameWith("camera-screen-stack");
    await swapRedAndBlue();
    const graded = await shown();
    const { outputRect: out, outputContentRect: content } = await state();
    const photoTop = (content.y - out.y) / out.height;
    expect(photoTop).toBeGreaterThan(0.3);
    // How much of what is above the photo, or of the photo, is this colour.
    const share = (color, y0, y1) => {
      let count = 0;
      for (let j = 0; j < 100; j++) for (let i = 0; i < 100; i++) {
        if (isColor(graded.at((i + 0.5) / 100, y0 + ((j + 0.5) / 100) * (y1 - y0)), color)) count += 1;
      }
      return count / 10_000;
    };
    for (const [where, y0, y1] of [["the display", 0, photoTop - 0.01], ["the photo", photoTop, 1]]) {
      for (const color of [TOP, BOTTOM]) {
        expect(share(swapped(color), y0, y1), `${where}, graded`).toBeGreaterThan(0.02);
        expect(share(color, y0, y1), `${where}, not graded`).toBeLessThan(0.002);
      }
    }
    await expectAlike(graded.at, (await saved("lut-stack")).at, "the stack");
  });

  test("the templates' thumbnails are of the graded photo, until the LUT is undone", async () => {
    test.setTimeout(120_000);
    // The photo on a bar's thumbnail is as wide as it is, at its top.
    const expectThumbnail = (colors, label) => expect.poll(async () => {
      const { width, height, at } = await thumbnail("bar-id");
      const photo = (width * H) / W / height;
      return colors.map((color, i) => distance(at(0.5, photo * [0.25, 0.75][i]), color)).every((d) => d <= 14) || `${at(0.5, photo * 0.25)}, ${at(0.5, photo * 0.75)}`;
    }, { timeout: 30_000, message: label }).toBe(true);
    await open(photos.blocks);
    await pickTool(ctx.window, "frame");
    await expectThumbnail([TOP, BOTTOM], "without a LUT");
    await swapRedAndBlue();
    await pickTool(ctx.window, "frame");
    await expectThumbnail([swapped(TOP), swapped(BOTTOM)], "graded");

    while ((await lutState()).lut) {
      const { historyIndex } = await state();
      expect(historyIndex).toBeGreaterThan(0);
      await ctx.window.evaluate(() => window.__afterframeTest.undo());
      await rendered();
    }
    await expectThumbnail([TOP, BOTTOM], "undone");
  });

  test("text and logos are black or white by the graded photo behind them", async () => {
    test.setTimeout(120_000);
    // A bar's text when the bar becomes the blurred photo, my logo put on it, and
    // what a template made for the blurred photo has.
    const onBlur = async () => {
      await pickTool(ctx.window, "frame");
      await ctx.window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-full"));
      await expect.poll(async () => (await modelText())?.fillColor).toBe("#1a1a1a"); // on white
      await ctx.window.locator('[data-bg-mode="blur"]').click();
      await expect.poll(async () => (await state()).board.fill?.mode, { timeout: 10_000 }).toBe("blur");
      const bar = (await modelText()).fillColor;
      const logoColor = await addLogo();
      await ctx.window.evaluate(() => window.__afterframeTest.applyFramePreset("blur-card"));
      await expect.poll(async () => (await state()).board.size.pad.top).toBeGreaterThan(0.01);
      const texts = [...new Set((await frameTexts()).map((l) => l.fillColor))];
      const marks = (await state()).leaves.filter((l) => ofFrame(l) && (isCameraLogo(l) || isPersonalLogo(l))).map(({ tint }) => tint?.color);
      return { bar, logo: logoColor, texts, marks };
    };
    // My logo is mine: it stays on when the template is changed, after the template's.
    await open(dark);
    expect(await onBlur()).toEqual({ bar: "#f4f4f4", logo: "#ffffff", texts: ["#ffffff"], marks: ["#f4f4f4", "#ffffff"] });

    await open(dark);
    await gradeBy("Invert");
    expect(await onBlur()).toEqual({ bar: "#1a1a1a", logo: "#141414", texts: ["#141414"], marks: ["#141414", "#141414"] });
  });

  test("a template applied as a LUT is chosen is coloured for the photo under that LUT", async () => {
    await open(dark);
    await pickTool(ctx.window, "frame");
    await expect.poll(async () => !!(await thumbnail("blur-card")).width, { timeout: 30_000 }).toBe(true); // its logos are there
    await gradeBy("Swap RB"); // changes no grey, and leaves the strength at 100
    await ctx.window.evaluate(async (cell) => {
      document.querySelector(cell).click();
      await window.__afterframeTest.waitForRender();
      await window.__afterframeTest.applyFramePreset("blur-card");
    }, cellOf("Invert"));
    await expect.poll(async () => (await state()).board.fill?.mode).toBe("blur");
    expect((await lutState()).lut.name).toBe("Invert");
    expect([...new Set((await frameTexts()).map((l) => l.fillColor))]).toEqual(["#141414"]);
  });

  // In the frame's panel, with the LUT of a step to be redone: its grade is still to be
  // made then. `prepare`: what comes before the LUT.
  async function beforeTheGrade(prepare) {
    await open(dark);
    await prepare?.();
    await gradeBy("Invert");
    await pickTool(ctx.window, "frame");
    await expect.poll(async () => !!(await thumbnail("blur-card")).width, { timeout: 30_000 }).toBe(true); // its logos are there
    while ((await lutState()).lut) {
      await ctx.window.evaluate(() => window.__afterframeTest.undo());
      await rendered();
    }
    return state();
  }

  test("backgrounds chosen while a LUT is graded come in the order they were chosen", async () => {
    const { historyIndex } = await beforeTheGrade();
    // The first waits for the grade, the second has nothing to wait for.
    await ctx.window.evaluate(async () => {
      window.__afterframeTest.redo();
      await window.__afterframeTest.waitForRender();
      document.querySelector('[data-bg-mode="blur"]').click();
      document.querySelector('[data-bg-color="#ffffff"]').click();
    });
    await expect.poll(async () => (await state()).historyIndex, { timeout: 10_000 }).toBe(historyIndex + 3);
    expect((await state()).board.fill).toMatchObject({ kind: "solid", color: "#ffffff" });
    await ctx.window.evaluate(() => window.__afterframeTest.undo());
    expect((await rendered()).board.fill).toMatchObject({ mode: "blur" });
  });

  const OPENED = { "the crop": "crop", "the photo's LUTs": "lut" };
  for (const what of ["None", "an undo", ...Object.keys(OPENED)]) {
    test(`a template chosen while a LUT is graded does not come after ${what}`, async () => {
      await beforeTheGrade();
      await ctx.window.evaluate(async ([then, opened]) => {
        window.__afterframeTest.redo();
        await window.__afterframeTest.waitForRender();
        const applied = window.__afterframeTest.applyFramePreset("blur-card");
        if (opened) window.__afterframeTest.setTool(opened);
        else {
          await new Promise((done) => { setTimeout(done); }); // it waits by now
          if (then === "None") window.__afterframeTest.clearFramePreset();
          else window.__afterframeTest.undo();
        }
        await applied;
      }, [what, OPENED[what] ?? null]);
      const { panel, leaves: layers, board: { size: { pad: canvasPad }, fill: canvasBg } } = await rendered();
      expect([panel, layers, canvasPad?.bottom || 0, canvasBg]).toEqual([OPENED[what] ?? "frame", [], 0, null]);
    });
  }

  // A slider shows each value at once, and its release records it, in turn.
  for (const what of ["an undo", "the photo's panel"]) {
    test(`a blur set while a LUT is graded is a step of its own, though ${what} comes before its turn`, async () => {
      const { historyIndex, board: { fill: canvasBg } } = await beforeTheGrade(async () => {
        await pickTool(ctx.window, "frame");
        await ctx.window.locator('[data-bg-mode="blur"]').click();
        await expect.poll(async () => (await state()).board.fill?.mode).toBe("blur");
      });
      expect(canvasBg.blur).not.toBe(80);
      await ctx.window.evaluate(async (then) => {
        window.__afterframeTest.redo();
        await window.__afterframeTest.waitForRender();
        const slider = document.querySelector('[data-testid="frame-bg-blur"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(slider, "80");
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        await new Promise((done) => { setTimeout(done); }); // it waits by now
        if (then === "the photo's panel") window.__afterframeTest.setTool("photo");
        else window.__afterframeTest.undo();
      }, what);
      if (what === "the photo's panel") {
        const left = await rendered();
        expect([left.panel, left.board.fill.blur, left.historyIndex]).toEqual(["photo", 80, historyIndex + 2]);
        await ctx.window.evaluate(() => window.__afterframeTest.undo());
      }
      const undone = await rendered();
      expect([undone.board.fill, undone.historyIndex]).toEqual([canvasBg, historyIndex + 1]);
      expect((await lutState()).lut?.name).toBe("Invert");
      await ctx.window.evaluate(() => window.__afterframeTest.redo());
      const redone = await rendered();
      expect([redone.board.fill, redone.historyIndex]).toEqual([{ ...canvasBg, blur: 80 }, historyIndex + 2]);
    });
  }

  test("a bar and the text on it are not graded", async () => {
    await open(dark);
    await pickTool(ctx.window, "frame");
    await ctx.window.evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await expect.poll(async () => (await modelText())?.fillColor).toBe("#1a1a1a");
    await gradeBy("Invert");
    await pickTool(ctx.window, "frame");
    const drawn = await shown();
    const file = await saved("lut-bar");
    const point = inContent(await state());
    for (const [label, { at }] of [["on screen", drawn], ["in the file", file]]) {
      expect(isColor(at(...point(0.5, 0.5)), Array(3).fill(INVERTED), 4), `the photo ${label}`).toBe(true);
      // The bar between the text, on its left, and the camera's logo.
      const [, top] = point(0.5, 1);
      for (let n = 0; n < 400; n++) {
        const pixel = at(0.5 + 0.1 * ((n % 20) / 20), top + (1 - top) * (0.15 + 0.7 * (Math.floor(n / 20) / 20)));
        expect(Math.min(...pixel), `the bar ${label}: ${pixel}`).toBe(255);
      }
    }

    // The text's own pixels: those of the model's name, the darkest there are.
    const { id } = await modelText();
    const { x, y } = (await state()).displayLayers.find((l) => l.id === id);
    const darkest = (at) => {
      let found = 255;
      for (let j = 0; j < 60; j++) for (let i = 0; i < 400; i++) {
        found = Math.min(found, Math.max(...at(x + 0.1 * (i / 200 - 1), y + 0.012 * (j / 30 - 1))));
      }
      return found;
    };
    expect(Math.abs(darkest(file.at) - 26), `the darkest in the file: ${darkest(file.at)}`).toBeLessThanOrEqual(3);
    // Thin strokes, in fewer pixels than the file has. Graded, they would be 229.
    expect(darkest(await captureComposed(ctx.app, ctx.window))).toBeLessThan(160);
  });

  test("Compare shows the artboard without the LUT, all of it in the same frame", async () => {
    await open(photos.blocks);
    await frameWith("blur-card");
    const margin = MARGINS.top;
    const plain = { margin: (await shown()).at(...margin), photo: TOP };
    await swapRedAndBlue();
    const graded = { margin: (await shown()).at(...margin), photo: swapped(TOP) };
    expect(distance(plain.margin, graded.margin)).toBeGreaterThan(40);

    // The margin and the photo in each frame, while `gesture` goes on and until the
    // artboard has settled: what they are of, without repeats.
    const seenWhile = async (gesture, lutId) => {
      await ctx.window.evaluate(([fx, fy]) => {
        const watch = { on: true, seen: [] };
        const one = document.createElement("canvas");
        one.width = 2;
        one.height = 1;
        const context = one.getContext("2d", { willReadFrequently: true });
        const frame = () => {
          if (!watch.on) return;
          const canvas = document.querySelector("canvas[data-frame-background]");
          const { content } = window.__afterframeTest.getArtboard();
          [[fx * canvas.width, fy * canvas.height], [content.x + content.width / 2, content.y + 0.3 * content.height]].forEach(([x, y], i) => {
            context.drawImage(canvas, Math.floor(x), Math.floor(y), 1, 1, i, 0, 1, 1);
          });
          const { data } = context.getImageData(0, 0, 2, 1);
          watch.seen.push([[...data.slice(0, 3)], [...data.slice(4, 7)]]);
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
        window.__frameWatch = watch;
      }, margin);
      try {
        await twoFrames(); // the one before the gesture is seen too
        await gesture();
        await expect.poll(async () => (await artboardState())?.lutId, { timeout: 10_000 }).toBe(lutId);
        await twoFrames();
      } finally {
        await ctx.window.evaluate(() => { window.__frameWatch.on = false; });
      }
      const nameOf = (pixel, part) => (isColor(pixel, graded[part]) ? "graded" : isColor(pixel, plain[part]) ? "plain" : `${pixel}`);
      const names = (await ctx.window.evaluate(() => window.__frameWatch.seen))
        .map(([marginPixel, photoPixel]) => `${nameOf(marginPixel, "margin")} margin, ${nameOf(photoPixel, "photo")} photo`);
      return names.filter((name, i) => name !== names[i - 1]);
    };
    const lut = (await lutState()).lut.id;
    await ctx.window.getByTestId("lut-compare").hover();
    expect(await seenWhile(() => ctx.window.mouse.down(), null)).toEqual(["graded margin, graded photo", "plain margin, plain photo"]);
    expect(await seenWhile(() => ctx.window.mouse.up(), lut)).toEqual(["plain margin, plain photo", "graded margin, graded photo"]);
  });
});

// ── Sharp, and cheap ─────────────────────────────────────────────────────────

test("a tight crop on a camera's display shows the photo's own detail, not the preview's", async () => {
  await open(photos.detail);
  // The photo zoomed all the way in under the crop box: a twentieth of it is left.
  await ctx.window.getByRole("slider", { name: /image scale/i }).focus();
  await ctx.window.keyboard.press("End");
  await expect.poll(async () => (await state()).imageZoom).toBeGreaterThan(19.9);
  await rendered();
  await frameWith("camera-screen");
  await expect.poll(async () => (await artboardState())?.tier, { timeout: 15_000 }).toBe("roi");
  await settled();
  expect(await ctx.window.evaluate(() => window.__afterframeTest.getRoi())).toMatchObject({ shown: true, gradedId: null });
  // It is on the artboard: the stage's one picture of the photo, drawn from the raster.
  await expect(ctx.window.locator("[data-editor-viewport] canvas[data-plan-canvas]")).toHaveCount(1);
  expect((await state()).planTier).toBe("roi");

  // How much the stripes show on the left part of the display: the variance of the
  // greys.
  const point = inContent(await state());
  const contrast = ({ at }, n = 120) => {
    const greys = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) greys.push(at(...point(0.15 + (0.2 * (i + 0.5)) / n, 0.1 + (0.8 * (j + 0.5)) / n))[0]);
    const mean = greys.reduce((sum, grey) => sum + grey, 0) / greys.length;
    return greys.reduce((sum, grey) => sum + (grey - mean) ** 2, 0) / greys.length;
  };
  const preview = contrast(await shown());
  const inFile = contrast(await saved("detail-camera"));
  expect(inFile).toBeGreaterThan(500);
  expect(preview, `${preview}, in the file ${inFile}`).toBeGreaterThan(0.3 * inFile);
});

for (const [selected, key] of [["the photo", "photo"], ["nothing", "none"]]) {
  test(`zooming stretches the artboard, and draws it once it rests: with ${selected} selected`, async () => {
    await open(photos.seam);
    await frameWith("blur-card");
    await pickTool(ctx.window, key);
    const before = await settled();
    const { historyLength, outputRect } = await rendered();

    // Four notches, a frame between them. Every change of the canvas, as it comes: its place
    // and size on screen ("style"), its pixels ("width" and "height"), and when.
    const changes = await ctx.window.evaluate(async () => {
      const canvas = document.querySelector("canvas[data-frame-background]");
      const seen = [];
      const observer = new MutationObserver((records) => seen.push({
        names: [...new Set(records.map((r) => r.attributeName))], at: performance.now(),
      }));
      observer.observe(canvas, { attributes: true, attributeFilter: ["style", "width", "height"] });
      const view = document.querySelector("[data-editor-viewport='true']");
      const { left, top, width, height } = view.getBoundingClientRect();
      for (let n = 0; n < 4; n++) {
        view.dispatchEvent(new WheelEvent("wheel", {
          deltaY: -120, bubbles: true, cancelable: true, clientX: left + width / 2, clientY: top + height / 2,
        }));
        await new Promise((done) => { requestAnimationFrame(done); });
      }
      const zoomed = performance.now();
      while (!seen.some(({ names, at }) => names.includes("width") && at > zoomed) && performance.now() < zoomed + 5000) {
        await new Promise((done) => { setTimeout(done, 20); });
      }
      observer.disconnect();
      return seen;
    });
    const after = await settled();
    const zoomed = await rendered();
    expect(zoomed.outputRect.width).toBeGreaterThan(outputRect.width * 2);
    // Moved first, stretched, and drawn once that has been still (150 ms: RESIZE_SETTLE_MS), at
    // the end or, where a frame takes that long, between two notches. It may be put on its place
    // in the same change: at rest its height is the export's at that width, a px from the
    // stretched one at some.
    const drawn = changes.flatMap(({ names, at }, i) => (names.includes("width")
      ? [at - (changes.slice(0, i).findLast((change) => !change.names.includes("width"))?.at ?? at)] : []));
    expect(drawn.length).toBeGreaterThan(0);
    expect(Math.min(...drawn), "drawn as it was moved").toBeGreaterThan(100);
    expect(after.key).toBe(before.key);
    expect(after.width).toBeGreaterThan(before.width);
    expect(Math.max(after.width, after.height)).toBeLessThanOrEqual(4096);
    // The view's zoom, no step, then or later.
    await ctx.window.waitForTimeout(300);
    expect((await state()).historyLength).toBe(historyLength);
  });
}

// ── The depth map ────────────────────────────────────────────────────────────

test("the depth map lies over the photo in a frame too, straightened with it", async () => {
  test.skip(lacks("depth"), "scene depth is macOS-only for now (electron/capabilities.js)");
  await open(photos.step);
  // Far on the photo's left half, near on its right one.
  const depth = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000000" } })
    .composite([{ input: await sharp({ create: { width: 32, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer(), left: 32, top: 0 }])
    .png().toBuffer();
  await ctx.window.evaluate((url) => window.__afterframeTest.loadTestDepth(url), `data:image/png;base64,${depth.toString("base64")}`);
  await straighten();
  // Its toggle is in the panel of what can go behind something in the photo: a small text in
  // the middle, clear of where the map is read.
  await openTool(ctx.window, "none");
  await addTextLayer(ctx.window, "T");
  await expect.poll(async () => (await state()).panel).toBe("layer");
  await ctx.window.evaluate(() => window.__afterframeTest.setPad({ top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 }));
  await expect.poll(async () => (await state()).board.size.pad.bottom).toBeCloseTo(0.1, 5);
  await settled();
  const point = inContent(await state());
  const without = await captureComposed(ctx.app, ctx.window);
  expect(isColor(without(...point(0.1, 0.5)), [STEP[0], STEP[0], STEP[0]])).toBe(true);

  await ctx.window.getByLabel(/Show depth map/i).check();
  // 70% of the map over the photo.
  const over = (grey, map) => Math.round(0.3 * grey + 0.7 * map);
  await expect.poll(async () => {
    const at = await captureComposed(ctx.app, ctx.window);
    return isColor(at(...point(0.1, 0.5)), Array(3).fill(over(STEP[0], 0)))
      && isColor(at(...point(0.9, 0.5)), Array(3).fill(over(STEP[1], 255)));
  }, { timeout: 5_000, message: "the map is seen" }).toBe(true);
  const onScreen = await captureComposed(ctx.app, ctx.window);
  // Not past the photo, and not on the artboard.
  expect(Math.min(...onScreen(0.01, 0.5))).toBeGreaterThan(250);
  const [grey] = await ctx.window.evaluate(() => window.__afterframeTest.sampleVisiblePixel(0.1, 0.5));
  expect(Math.abs(grey - STEP[0])).toBeLessThanOrEqual(6);

  // The two halves meet where they do in the file.
  const meet = (at, fy) => {
    for (let n = 0; n <= 800; n++) {
      const fx = 0.1 + 0.8 * (n / 800);
      if (at(...point(fx, fy))[0] >= 128) return fx;
    }
    return NaN;
  };
  const file = await saved("depth");
  for (const fy of [0.15, 0.85]) {
    const [map, photo] = [meet(onScreen, fy), meet(file.at, fy)];
    expect(Math.abs(map - photo), `at ${fy}: ${map} for ${photo}`).toBeLessThan(0.015);
    expect(Math.abs(photo - 0.5), `at ${fy}: ${photo}`).toBeGreaterThan(0.03);
  }

  // On a camera's display there is no photo for it to lie over.
  await frameWith("camera-screen");
  await addTextLayer(ctx.window, "T");
  await ctx.window.getByLabel(/Show depth map/i).check();
  await expect(ctx.window.locator("[data-depth-map]")).toBeAttached();
  await settled();
  const display = inContent(await state());
  const played = await captureComposed(ctx.app, ctx.window);
  for (const [fx, grey] of [[0.1, STEP[0]], [0.9, STEP[1]]]) {
    const pixel = played(...display(fx, 0.5));
    expect(isColor(pixel, Array(3).fill(grey), 12), `on the display, at ${fx}: ${pixel}`).toBe(true);
  }
});
