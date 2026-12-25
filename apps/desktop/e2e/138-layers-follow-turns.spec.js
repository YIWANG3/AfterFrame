// What is put on a photo belongs to its picture. A text and a sticker are on the same of
// it, as large against it, after a turn, a mirror, a straightening, a crop panned at an
// angle and the crop panel's Reset, on screen and in the file, and they are upright
// however the photo lies. They used to stay where they were on the output, which was
// somewhere else on the picture, and a quarter turn made them another size.
// A photo with layers keeps its crop in a turn too, in a frame as well: the frame is laid
// out again by its template around the photo as it now lies.
//
// The photo is grey, with a red dot under the sticker and a green one under the text. The
// sticker is four squares, which look like none of their turns and mirrors. How far from
// the middle of its dot a layer is, and how large against it, is measured in the picture:
// before and after, in one run, as a window is another size on every machine. What is put
// on the dots is grey: that is the same on every display, which red and green are not.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { launchApp, closeApp, closeEditor, openEditorOn, expectSoundDocument, pickTool } = require("./helpers/app");
const { captureComposed } = require("./helpers/screenshot");
const { layOut, ofFrame, putLayers } = require("./helpers/document");

const W = 1200, H = 800;
// Must live in e2e/fixtures/: the app's media:// allowlist covers it.
const DOTS = path.join(__dirname, "fixtures", "layers-follow-dots.jpg");
const PLAIN = path.join(__dirname, "fixtures", "layers-follow-plain.jpg");
// A preview of it is 2200 × 1467, which is not quite its shape.
const PLAIN_SIZE = [3000, 2000];
// What bar-id has texts and a logo of.
const CAMERA = {
  IFD0: { Make: "Canon", Model: "Canon EOS R6m2" },
  IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" },
};

const GREY = [96, 96, 96];
const RED = [240, 96, 96];
const GREEN = [96, 240, 96];
// How light: top left, top right, bottom left, bottom right.
const CELLS = [20, 90, 170, 250];
// In the photo's px. Both are inside cropOffCentre's box, and no edge of a layer is in
// line with an edge of the other, the middle or an end of the output (a drag would snap
// to it), whichever way the photo lies.
const DOT = { x: 240, y: 160, r: 70 };
const SPOT = { x: 520, y: 270, r: 60 };
const STICKER = "four-squares";
const TEXT = "letter";
const STICKER_PX = 84;

// Where a button puts a point of the output, 0..1 across it.
const SEEN = {
  "90° R": ([x, y]) => [1 - y, x],
  "90° L": ([x, y]) => [y, 1 - x],
  "Flip H": ([x, y]) => [1 - x, y],
  "Flip V": ([x, y]) => [x, 1 - y],
};
const seenBy = (buttons) => (point) => buttons.reduce((at, name) => SEEN[name](at), point);

let app, window, userDataDir, tmp, squares, red, nearRight;
let saves = 0;
const photos = {}; // as the catalog has them

const hook = (name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => hook("getState");
const viewport = () => window.locator("[data-editor-viewport='true']");
const wrapper = (id) => window.locator(`[data-editor-layer-wrapper="${id}"]`);
const button = (name) => window.getByRole("button", { name, exact: true });
const undoKey = () => window.keyboard.press("ControlOrMeta+z");
const redoKey = () => window.keyboard.press("ControlOrMeta+Shift+z");

async function rendered() {
  await hook("waitForRender");
  return state();
}

// Whatever was changed last, drawn.
async function drawn() {
  const s = await rendered();
  await window.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve)));
  }));
  return s;
}

// What `edit` leaves, one step further than before.
async function step(edit) {
  const before = await rendered();
  await edit();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + 1);
  return rendered();
}

async function undo() {
  await hook("undo");
  return rendered();
}

async function redo() {
  await hook("redo");
  return rendered();
}

async function select(...ids) {
  await hook("selectLayers", ids);
  await expect.poll(async () => (await state()).selectedIds).toEqual(ids);
  return rendered();
}

// Out of Crop, nothing selected: no handles in the picture.
const showLayers = () => pickTool(window, "artboard");

const press = (name) => step(() => button(name).click());

async function drag(from, to) {
  await window.mouse.move(from.x, from.y);
  await window.mouse.down();
  await window.mouse.move(to.x, to.y, { steps: 12 });
  await window.mouse.up();
}

// In Crop: the ruler's 600 px are ±45°. Pressed at its zero.
function straighten(degrees) {
  return step(async () => {
    const ruler = await window.getByTestId("angle-ruler").boundingBox();
    const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
    await drag(zero, { x: zero.x + (degrees * 600) / 90, y: zero.y });
  });
}

// The crop box as fractions of the turned photo: of one render, in Crop.
function box({ cropRectRendered: c, imageRect: r }) {
  return { x: (c.x - r.x) / r.width, y: (c.y - r.y) / r.height, width: c.width / r.width, height: c.height / r.height };
}

function expectBox(actual, expected, label) {
  for (const key of ["x", "y", "width", "height"]) {
    expect(Math.abs(actual[key] - expected[key]), `${label}: ${key} ${actual[key]} for ${expected[key]}`).toBeLessThan(1e-6);
  }
}

function mapped(b, seen) {
  const [x0, y0] = seen([b.x, b.y]);
  const [x1, y1] = seen([b.x + b.width, b.y + b.height]);
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
}

// In Crop, with the whole photo in the box: a free crop of 0.5 × 0.4 of it, off
// its middle and off its edges. Both dots are in it.
async function cropOffCentre() {
  await hook("setAspect", "free");
  const { cropRectRendered: full } = await rendered();
  const at = await viewport().boundingBox();
  // The corner goes where the pointer is and the box stays in the middle of the stage, the
  // photo going with it by its top left corner.
  await step(() => drag(
    { x: at.x + full.x + full.width - 12, y: at.y + full.y + full.height - 12 },
    { x: at.x + full.x + full.width * 0.75, y: at.y + full.y + full.height * 0.7 },
  ));
  const middle = { x: at.x + full.x + full.width / 2, y: at.y + full.y + full.height / 2 };
  const s = await step(() => drag(middle, { x: middle.x - 0.055 * full.width, y: middle.y - 0.05 * full.height }));
  const b = box(s);
  for (const [key, about] of Object.entries({ x: 0.055, y: 0.05, width: 0.5, height: 0.4 })) {
    expect(Math.abs(b[key] - about), `${key} ${b[key]}`).toBeLessThan(0.02);
  }
  return s;
}

// ── The layers ───────────────────────────────────────────────────────────────

// On the photo as its file has it, however it lies: where they are and how large, which is
// against its own width.
const anchorOn = ({ x, y }) => ({ u: x / W, v: y / H });
const sticker = (over = {}) => ({
  id: STICKER, type: "image", src: squares, natural: { w: 240, h: 240 },
  anchor: anchorOn(DOT), scale: STICKER_PX / W, rotation: 0, opacity: 100, ...over,
});
// A letter that looks like none of its turns and mirrors.
const text = (over = {}) => ({
  id: TEXT, type: "text", text: "F", anchor: anchorOn(SPOT), fontSize: 112,
  fontFamily: "Plus Jakarta Sans", fontWeight: 800, italic: false, lineHeight: 1, tracking: 0, align: "center", textCase: "none",
  rotation: 0, opacity: 100, fillMode: "solid", fillColor: "#000000", fillOpacity: 100,
  bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false, ...over,
});

async function put(...layers) {
  await window.evaluate(() => document.fonts.load('800 100px "Plus Jakarta Sans"', "F").then(() => undefined));
  await step(() => putLayers(window, layers));
  await select();
  return drawn();
}

// What there is of the layers: what is said of them, which a turn of the photo leaves alone,
// and where that is and how large, on the artboard and as the canvas has it. (Their font was
// there before they were: put.)
const layersIn = ({ leaves, displayLayers }) => ({ leaves, displayLayers });

// Where a layer's middle is on the page.
async function centreOf(id) {
  const { displayLayers, outputRect: out } = await rendered();
  const at = await viewport().boundingBox();
  const { x, y } = displayLayers.find((layer) => layer.id === id);
  return { x: Math.round(at.x + out.x + x * out.width), y: Math.round(at.y + out.y + y * out.height) };
}

// ── What is in a picture ─────────────────────────────────────────────────────

const distance = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));

// How red a pixel is and how green, which no grey is.
const redOf = ([r, g]) => r - g;
const greenOf = ([r, g]) => g - r;
// A third of what the dots are. And they are light, which the red of a camera's logo is not.
const isColoured = (rgb, colour) => colour(rgb) > 50 && Math.min(...rgb) > 80;

// How much of the way from one value to another, 0..1: how much of a pixel at an edge is
// covered, which is what makes it exact to a small part of a pixel.
const between = (value, from, to) => Math.min(1, Math.max(0, (value - from) / (to - from)));

// The dots and the layers on them, in px of a picture that is read as at(fx, fy) (0..1
// across it), or of an area of it (0..1 as well). Null without both dots.
function measure(at, width, height, area) {
  const left = Math.ceil(area.x * width);
  const top = Math.ceil(area.y * height);
  const right = Math.floor((area.x + area.width) * width) - 1;
  const bottom = Math.floor((area.y + area.height) * height) - 1;
  const pixel = (x, y) => at((x + 0.5) / width, (y + 0.5) / height);

  const found = [redOf, greenOf].map((colour) => ({ colour, values: [], x0: Infinity, y0: Infinity, x1: -1, y1: -1 }));
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const rgb = pixel(x, y);
      for (const dot of found) {
        if (!isColoured(rgb, dot.colour)) continue;
        dot.values.push(dot.colour(rgb));
        dot.x0 = Math.min(dot.x0, x);
        dot.x1 = Math.max(dot.x1, x);
        dot.y0 = Math.min(dot.y0, y);
        dot.y1 = Math.max(dot.y1, y);
      }
    }
  }
  if (found.some(({ values }) => !values.length)) return null;

  // The middle and the area of what `weight` says is there, in a dot's box.
  function weigh({ x0, y0, x1, y1 }, weight) {
    let sum = 0, sumX = 0, sumY = 0;
    for (let y = Math.max(top, y0 - 2); y <= Math.min(bottom, y1 + 2); y++) {
      for (let x = Math.max(left, x0 - 2); x <= Math.min(right, x1 + 2); x++) {
        const w = weight(pixel(x, y), x + 0.5, y + 0.5);
        sum += w;
        sumX += w * (x + 0.5);
        sumY += w * (y + 0.5);
      }
    }
    return { x: sumX / sum, y: sumY / sum, width: Math.sqrt(sum) };
  }
  // A dot, and what is on it, which is the grey in it.
  const [[dot, sticker], [spot, text]] = found.map((box) => {
    const x = (box.x0 + box.x1 + 1) / 2;
    const y = (box.y0 + box.y1 + 1) / 2;
    const r = (box.x1 - box.x0 + box.y1 - box.y0 + 2) / 4;
    const full = box.values.sort((a, b) => a - b)[Math.floor(box.values.length / 2)];
    const within = (px, py, share) => Math.hypot(px - x, py - y) < share * r;
    return [
      weigh(box, (rgb, px, py) => (within(px, py, 0.9) ? 1 : between(box.colour(rgb), 0, full))),
      weigh(box, (rgb, px, py) => (within(px, py, 0.96) ? between(box.colour(rgb), full, 0) : 0)),
    ];
  });
  // Which of the squares is where each of them should be, -1 for none.
  const cells = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([dx, dy]) => {
    const [x, y] = [sticker.x + (dx * sticker.width) / 4, sticker.y + (dy * sticker.width) / 4].map(Math.floor);
    if (!(x >= left && x <= right && y >= top && y <= bottom)) return -1;
    const rgb = pixel(x, y);
    return Math.abs(redOf(rgb)) < 50 ? CELLS.findIndex((light) => Math.abs(rgb[1] - light) < 30) : -1;
  });
  return { dot, spot, sticker: { ...sticker, cells }, text };
}

// What is wrong with where the layers are, `was` being the same before, in a picture of
// its own size. The limits: how many px off and what share larger or smaller each may be,
// in a picture of `scale` px to one.
function problems(now, was, limits, scale = 1) {
  if (!now) return ["the dots are not in the picture"];
  const { dot, spot, sticker: four, text: ink } = now;
  const found = [];
  const off = distance([four.x, four.y], [dot.x, dot.y]);
  if (!(off < limits.sticker.px * scale)) found.push(`the sticker is ${off} px from the middle of its dot`);
  if (four.cells.join() !== "0,1,2,3") found.push(`its squares are ${four.cells}`);
  if (!(ink.width > 0.15 * spot.width)) found.push(`there is ${ink.width} px of text`);
  if (!was) return found;

  // The letter is not in the middle of its box: it is as far from it as it was.
  const fromSpot = ({ text: t, spot: s }) => [(t.x - s.x) / s.width, (t.y - s.y) / s.width];
  const moved = distance(fromSpot(now), fromSpot(was)) * spot.width;
  if (!(moved < limits.text.px * scale)) found.push(`the text is ${moved} px from where it was on its dot`);
  for (const [name, on] of [["sticker", "dot"], ["text", "spot"]]) {
    const size = (seen) => seen[name].width / seen[on].width;
    const larger = size(now) / size(was);
    if (!(Math.abs(larger - 1) < limits[name].by)) found.push(`the ${name} is ${larger} of what it was against its dot`);
  }
  return found;
}

// A letter is drawn on whole px, before and after. On the page it is 20 to 30 of them
// high, and the lines it is in are whole ones too.
const ON_SCREEN = { sticker: { px: 2, by: 0.05 }, text: { px: 3, by: 0.1 } };
const IN_FILE = { sticker: { px: 1, by: 0.01 }, text: { px: 1.5, by: 0.02 } };

// The content, 0..1 across the output: what is on screen and saved.
function contentArea({ outputRect: out, outputContentRect: content }) {
  return {
    x: (content.x - out.x) / out.width, y: (content.y - out.y) / out.height,
    width: content.width / out.width, height: content.height / out.height,
  };
}

// The output's px on screen: in a frame on the export's lattice (R5's C5b) the lattice's W × H,
// which captureComposed holds the painted box to; else the layout's box at the density.
async function onScreen() {
  const s = await state();
  const dpr = await window.evaluate(() => devicePixelRatio);
  const at = await captureComposed(app, window);
  const [width, height] = s.stageLattice?.exact
    ? [s.stageLattice.W, s.stageLattice.H]
    : [s.outputRect.width, s.outputRect.height].map((side) => Math.round(side * dpr));
  return { seen: measure(at, width, height, contentArea(s)), dpr };
}

async function pixelsOf(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (fx, fy) => {
    const i = (Math.floor(fy * info.height) * info.width + Math.floor(fx * info.width)) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { at, width: info.width, height: info.height };
}

async function dismissToasts() {
  const toasts = window.getByTestId("toast-card");
  await expect.poll(async () => {
    if (await toasts.count()) await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 1000 }).catch(() => {});
    return toasts.count();
  }, { timeout: 15_000 }).toBe(0);
}

async function save() {
  const file = path.join(tmp, `${saves += 1}.png`);
  await hook("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  // That it is saved, over the corner the next screenshot is of. It comes once the library
  // was read again.
  await expect(window.getByTestId("toast-card")).not.toHaveCount(0);
  await dismissToasts();
  return pixelsOf(file);
}

// Nothing selected: the layers are on their dots, on screen and in the file, upright and
// as large as they were (`was`: what this came to before).
async function check(name, was = null) {
  const s = await drawn();
  let screen;
  await expect.poll(async () => {
    const { seen, dpr } = await onScreen();
    screen = seen;
    return problems(seen, was?.screen, ON_SCREEN, dpr);
  }, { message: `${name}: on screen`, timeout: 15_000 }).toEqual([]);
  const { at, width, height } = await save();
  const file = measure(at, width, height, contentArea(s));
  expect(problems(file, was?.file, IN_FILE), `${name}: in the file`).toEqual([]);
  return { screen, file, size: [width, height] };
}

// ── The photos ───────────────────────────────────────────────────────────────

const picture = (pixels, width, height, channels = 3) => sharp(pixels, { raw: { width, height, channels } });
const png = async (image) => `data:image/png;base64,${(await image.png().toBuffer()).toString("base64")}`;

async function writeDots() {
  const pixels = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const on = ({ x: cx, y: cy, r }) => Math.min(1, Math.max(0, r + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)));
      const [dot, spot] = [on(DOT), on(SPOT)];
      pixels.set(GREY.map((grey, i) => Math.round(grey + dot * (RED[i] - grey) + spot * (GREEN[i] - grey))), (y * W + x) * 3);
    }
  }
  await picture(pixels, W, H).withExif(CAMERA).jpeg({ quality: 100, chromaSubsampling: "4:4:4" }).toFile(DOTS);
}

async function writeSquares() {
  const side = 240;
  const pixels = Buffer.alloc(side * side * 3);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const light = CELLS[(y < side / 2 ? 0 : 2) + (x < side / 2 ? 0 : 1)];
      pixels.set([light, light, light], (y * side + x) * 3);
    }
  }
  return png(picture(pixels, side, side));
}

async function register(name, file, { camera = false } = {}) {
  await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  await expect.poll(async () => {
    photos[name] = await window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
    return !!photos[name]?.asset_id && (!camera || !!photos[name].image_metadata?.camera_model);
  }, { timeout: 20_000 }).toBe(true);
}

test.beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-layers-follow-")));
  await writeDots();
  const [width, height] = PLAIN_SIZE;
  await sharp({ create: { width, height, channels: 3, background: "#606060" } }).jpeg({ quality: 95 }).toFile(PLAIN);
  squares = await writeSquares();
  red = await png(sharp({ create: { width: 64, height: 64, channels: 3, background: "#ff0000" } }));
  // Near on the photo's right half.
  const depth = Buffer.alloc(64 * 64);
  for (let i = 0; i < depth.length; i++) depth[i] = i % 64 < 32 ? 0 : 255;
  nearRight = await png(picture(depth, 64, 64, 1).toColourspace("srgb"));

  ({ app, window, userDataDir } = await launchApp({ testName: "layers-follow" }));
  await register("dots", DOTS, { camera: true });
  await register("plain", PLAIN);
});

test.afterAll(async () => {
  if (app) await closeApp(app, userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  for (const file of [DOTS, PLAIN]) fs.rmSync(file, { force: true });
});

async function open(photo) {
  await openEditorOn(window, photo, "inspect");
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

async function close() {
  await expectSoundDocument(window);
  await closeEditor(window);
}

test.beforeEach(async () => {
  await window.evaluate(() => localStorage.removeItem("afterframe.pref.text.style"));
  await open(photos.dots);
});
test.afterEach(close);

// ── Turns and mirrors ────────────────────────────────────────────────────────

for (const buttons of [["90° R"], ["90° L"], ["Flip H"], ["Flip V"], ["90° R", "Flip H"], ["90° L", "Flip V"]]) {
  test(`a text and a sticker are on the same of the picture, upright and as large: ${buttons.join(", then ")}`, async () => {
    await put(sticker(), text());
    const was = await check("before");

    await pickTool(window, "crop");
    for (const name of buttons) await press(name);
    await showLayers();
    const now = await check(buttons.join(", "), was);
    // The photo was turned, and with it the dots.
    const [width, height] = now.size;
    expect([width, height]).toEqual(buttons.some((name) => name.startsWith("90°")) ? [H, W] : [W, H]);
    for (const [name, { x, y }] of [["dot", DOT], ["spot", SPOT]]) {
      const at = seenBy(buttons)([x / W, y / H]);
      expect(distance([now.file[name].x, now.file[name].y], [at[0] * width, at[1] * height]), name).toBeLessThan(2);
    }
  });
}

// ── Straightening ────────────────────────────────────────────────────────────

test("they follow a straightening, and a pan of the crop at an angle", async () => {
  await put(sticker(), text());
  await pickTool(window, "crop");
  await cropOffCentre();
  await showLayers();
  const was = await check("cropped");

  await pickTool(window, "crop");
  const straightened = await straighten(-8);
  expect(straightened.photo.geometry.angle).toBeCloseTo(-8, 0);
  await showLayers();
  await check("straightened", was);

  // The photo pulled to the left and up: 45 and 15 of its px.
  const { placement, imageRect } = await pickTool(window, "crop");
  const at = await viewport().boundingBox();
  const px = imageRect.width / W;
  const middle = { x: at.x + placement.centerX, y: at.y + placement.centerY };
  const panned = await step(() => drag(middle, { x: middle.x - 45 * px, y: middle.y - 15 * px }));
  expect(distance(
    [panned.photo.geometry.crop.cx * W, panned.photo.geometry.crop.cy * H], [straightened.photo.geometry.crop.cx * W, straightened.photo.geometry.crop.cy * H],
  )).toBeGreaterThan(25);
  await showLayers();
  await check("panned", was);
});

test("they follow a mirror and a turn of a straightened photo, which keep the angle", async () => {
  await put(sticker(), text());
  const was = await check("before");
  await pickTool(window, "crop");
  const { photo: { geometry: { angle: freeAngle } } } = await straighten(-8);
  await showLayers();
  await check("straightened", was);

  await pickTool(window, "crop");
  expect((await press("Flip H")).photo.geometry.angle).toBe(-freeAngle);
  await showLayers();
  await check("straightened, mirrored", was);

  await pickTool(window, "crop");
  expect((await press("90° R")).photo.geometry.angle).toBe(-freeAngle);
  await showLayers();
  await check("straightened, mirrored, turned", was);
});

// ── The crop ─────────────────────────────────────────────────────────────────

test("a crop is kept by turns and mirrors, one step each, and undo and redo go through them", async () => {
  await put(sticker(), text());
  await pickTool(window, "crop");
  const cropped = await cropOffCentre();
  await showLayers();
  const was = await check("cropped");

  await pickTool(window, "crop");
  const seen = (s) => ({ ...layersIn(s), crop: s.photo.geometry.crop });
  const steps = [{ name: "cropped", ...seen(cropped) }];
  let expected = box(cropped);
  for (const name of ["90° R", "Flip H", "90° L", "Flip V"]) {
    const s = await press(name);
    expect(s.historyLength, name).toBe(cropped.historyLength + steps.length);
    expected = mapped(expected, SEEN[name]);
    expectBox(box(s), expected, name);
    steps.push({ name, ...seen(s) });
    if (steps.length > 2) continue;
    await showLayers();
    await check(name, was);
    await pickTool(window, "crop");
  }
  await showLayers();
  await check("all four", was);

  const is = (s, { name, ...was }, how) => expect(seen(s), `${how} to ${name}`).toEqual(was);
  for (const to of steps.slice(0, -1).reverse()) is(await undo(), to, "undone");
  for (const to of steps.slice(1)) is(await redo(), to, "redone");
});

// ── In a frame ───────────────────────────────────────────────────────────────

const frameLayers = (s) => s.leaves.filter(ofFrame);

async function frameIt() {
  await pickTool(window, "artboard");
  const s = await step(() => hook("applyFramePreset", "bar-id"));
  expect(s.board.size.pad.bottom).toBeGreaterThan(0.05);
  expect(frameLayers(s).length).toBeGreaterThan(0);
  return showLayers();
}

// Where the middles of the frame's layers are on the page, 0..1 across the content.
async function framePlaces() {
  const s = await drawn();
  const at = await viewport().boundingBox();
  const { x, y, width, height } = s.outputContentRect;
  const places = {};
  for (const { id } of frameLayers(s)) {
    const on = await wrapper(id).locator("div").first().boundingBox();
    places[id] = [(on.x + on.width / 2 - at.x - x) / width, (on.y + on.height / 2 - at.y - y) / height];
  }
  return { places, width, height };
}

// The frame's layers as its template lays them out on the photo as it is, of a document
// of its own (layoutOfTemplate): the edit's, laid out again afterwards.
async function templateOnThePhoto(id) {
  const laidOut = await hook("layoutOfTemplate", id);
  await hook("layOutTheEdit");
  await rendered();
  return frameLayers(laidOut);
}

// Every one of the frame's layers in the bar under the content, across it.
const inTheBar = ({ places }) => Object.values(places).every(([x, y]) => x > 0 && x < 1 && y > 1);

test("in a frame a turn lays the frame out again on the turned photo, and those on the photo follow it", async () => {
  await put(sticker(), text());
  await frameIt();
  const was = await check("framed");
  expect(inTheBar(await framePlaces())).toBe(true);

  await pickTool(window, "crop");
  const turned = await press("90° R");
  expectBox(box(turned), { x: 0, y: 0, width: 1, height: 1 }, "turned");
  await showLayers();
  await check("framed, turned", was);
  const laidOut = frameLayers(await rendered());
  expect(laidOut.length).toBeGreaterThan(0);
  expect(laidOut).toEqual(await templateOnThePhoto("bar-id"));
  expect(inTheBar(await framePlaces())).toBe(true);
});

test("in a frame a turn and a mirror keep the crop and the angle, and what is on the photo follows them", async () => {
  await put(sticker(), text());
  await pickTool(window, "crop");
  const cropped = await cropOffCentre();
  await frameIt();
  const was = await check("cropped, framed");

  const framed = await pickTool(window, "crop");
  expectBox(box(framed), box(cropped), "framed");
  const turned = await press("90° R");
  expectBox(box(turned), mapped(box(cropped), SEEN["90° R"]), "turned");
  await showLayers();
  await check("cropped, framed, turned", was);

  await pickTool(window, "crop");
  const undone = await undo();
  expectBox(box(undone), box(cropped), "undone");
  expect(layersIn(undone)).toEqual(layersIn(framed));

  // A turn keeps the angle, a mirror the other way round; both keep the crop on the photo.
  const straightened = await straighten(-8);
  const onPhoto = async () => {
    const { artboards: [board] } = await hook("getDocument");
    return board.children.find(({ id }) => id === board.driver).children;
  };
  const on = await onPhoto();
  for (const [name, angle] of [["90° L", straightened.photo.geometry.angle], ["Flip H", -straightened.photo.geometry.angle]]) {
    const s = await press(name);
    expect(s.photo.geometry.angle, name).toBe(angle);
    expectBox(box(s), mapped(box(straightened), SEEN[name]), name);
    expect(await onPhoto(), name).toEqual(on);
    const back = await undo();
    expect([back.photo.geometry.angle, back.photo.geometry.crop], name).toEqual([straightened.photo.geometry.angle, straightened.photo.geometry.crop]);
  }
});

// ── Looking at them is no edit ───────────────────────────────────────────────

async function edits() {
  const s = await rendered();
  return { ...layersIn(s), historyIndex: s.historyIndex, historyLength: s.historyLength, document: await hook("getDocument") };
}

for (const [name, edit] of [
  ["turned", () => press("90° R")],
  ["mirrored", () => press("Flip H")],
  ["straightened", () => straighten(5)],
]) {
  test(`on a photo that was ${name} a click on a layer, a look at its size, a drag there and back are no steps`, async () => {
    await put(sticker(), text());
    await pickTool(window, "crop");
    await edit();
    await showLayers();
    // A step to redo, which any new one would cut off.
    await step(() => hook("addTextLayer", "Later"));
    await undo();
    const before = await edits();
    expect([before.historyIndex, before.leaves.length]).toEqual([before.historyLength - 2, 2]);

    for (const id of [STICKER, TEXT]) {
      const at = await centreOf(id);
      await window.mouse.click(at.x, at.y);
      await expect.poll(async () => (await state()).selectedIds).toEqual([id]);
      expect(await edits(), `${id}, clicked`).toEqual(before);
    }
    const section = window.locator('[data-editor-section="Font"]');
    const size = section.locator('input[type="number"]').first();
    await size.click();
    await expect(size).toBeFocused();
    await section.getByText("Font", { exact: true }).first().click();
    await expect(size).not.toBeFocused();
    expect(await edits(), "its size, looked at").toEqual(before);

    for (const id of [STICKER, TEXT]) {
      const at = await centreOf(id);
      const shownAt = async () => (await rendered()).displayLayers.find((layer) => layer.id === id);
      const from = await shownAt();
      await window.mouse.move(at.x, at.y);
      await window.mouse.down();
      await window.mouse.move(at.x + 40, at.y + 30, { steps: 8 });
      await expect.poll(async () => (await shownAt()).x).toBeGreaterThan(from.x + 0.02);
      await window.mouse.move(at.x, at.y, { steps: 8 });
      await window.mouse.up();
      await expect.poll(async () => (await shownAt()).x).toBe(from.x);
      expect(await edits(), `${id}, dragged there and back`).toEqual(before);
    }

    await redoKey();
    await expect.poll(async () => (await state()).leaves.length).toBe(3);
  });
}

// ── Reset ────────────────────────────────────────────────────────────────────

test("the crop panel's Reset takes them back along with the photo, in one step", async () => {
  await pickTool(window, "crop");
  await press("90° R");
  await showLayers();
  // Put on the photo as it lies now.
  await put(sticker(), text());
  const was = await check("turned");
  await pickTool(window, "crop");
  await press("Flip V");
  await straighten(5);
  const before = await step(() => hook("setAspect", "4:5"));

  const reset = await press("Reset");
  const opened = ({ photo: { geometry: { orient: { q: quarterTurns, flop: flipX }, angle: freeAngle, aspect: aspectKey, crop } } }) => ({ quarterTurns, flipX, freeAngle, aspectKey, crop });
  expect(opened(reset)).toEqual({
    quarterTurns: 0, flipX: false, freeAngle: 0, aspectKey: "free", crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 },
  });
  const numbers = (all) => all.map((of) => of.map((value) => Number(value.toFixed(9))));
  const [onDot, onSpot] = reset.leaves;
  const middle = ({ box: b }) => [b.x + b.w / 2, b.y + b.h / 2];
  expect(numbers([[onDot.anchor.u, onDot.anchor.v, onDot.scale], [onSpot.anchor.u, onSpot.anchor.v, onSpot.fontSize]]))
    .toEqual(numbers([[DOT.x / W, DOT.y / H, STICKER_PX / W], [SPOT.x / W, SPOT.y / H, 112]]));
  // And there and as large on the photo as it was opened: the sticker as wide, the letter as
  // high, in its px.
  expect(numbers([[...middle(onDot), onDot.box.w * W], [...middle(onSpot), onSpot.box.h * H]]))
    .toEqual(numbers([[DOT.x / W, DOT.y / H, STICKER_PX], [SPOT.x / W, SPOT.y / H, (112 * W) / 1920]]));
  await showLayers();
  await check("reset", was);

  await pickTool(window, "crop");
  const undone = await undo();
  expect([opened(undone), layersIn(undone), undone.historyIndex]).toEqual([opened(before), layersIn(before), before.historyIndex]);
});

// ── The look that is remembered for the next text ────────────────────────────

const fontSize = () => window.locator('[data-editor-section="Font"] input[type="number"]').first();
const shownSize = async () => Number(await fontSize().inputValue());
const remembered = () => window.evaluate(() => localStorage.getItem("afterframe.pref.text.style"));

// Out of Crop, the text selected: undone and done again, with no look remembered.
async function undoAndRedo(shows) {
  for (const [key, expected] of [[undoKey, shows.undone], [redoKey, shows.redone]]) {
    await key();
    await expect.poll(expected.when).toBe(expected.is);
    if (expected.size) await expect.poll(shownSize).toBeCloseTo(expected.size, 0);
    await drawn(); // the panel has had its effects
    expect(await remembered()).toBeNull();
  }
}
const turnsNow = async () => (await state()).photo.geometry.orient.q;

test("an undo of a turn is another size of a text on the panel, and no look to remember", async () => {
  await put(text());
  await select(TEXT);
  await expect.poll(shownSize).toBeCloseTo(112, 0);
  await pickTool(window, "crop");
  await press("90° R");
  await pickTool(window, "inspect");
  await select(TEXT);
  // As large on the photo, which is narrower now.
  await expect.poll(shownSize).toBeCloseTo((112 * W) / H, 0);
  await undoAndRedo({ undone: { when: turnsNow, is: 0, size: 112 }, redone: { when: turnsNow, is: 1, size: (112 * W) / H } });

  // A size that is set is one.
  await fontSize().fill("90");
  await fontSize().press("Enter");
  await expect.poll(async () => JSON.parse(await remembered())?.fontSize ?? 0).toBeCloseTo(90, 6);
});

test("nor is one in a square crop, where the turned size is off in its last digits only", async () => {
  await close();
  await open(photos.plain);
  await put(text());
  await pickTool(window, "crop");
  await step(() => hook("setAspect", "1:1"));
  await press("90° R");
  await pickTool(window, "inspect");
  await select(TEXT);
  await drawn();
  await undoAndRedo({ undone: { when: turnsNow, is: 0 }, redone: { when: turnsNow, is: 1 } });
});

// A size typed on the panel is written in the panel's numbers, and on a photo turned to the
// right some of them do not come back from the document's to the last bit. Which ones depends
// on the crop's width, and a drag leaves another width in every window. In half of the photo 25
// is one of them: worked out again at the angle it would be 24.999999999999996.
test("nor is an undo of a straightening of a turned photo", async () => {
  await pickTool(window, "crop");
  await press("90° R");
  await cropOffCentre();
  await layOut(window, (_board, photo) => { photo.geometry.crop.w = 0.5; });
  const cropped = await rendered();
  expect(cropped.photo.geometry.crop.w).toBe(0.5);
  await showLayers();
  await put(text());
  await select(TEXT);
  const { leaves: [{ fontSize: typed }] } = await step(async () => {
    await fontSize().fill("25");
    await fontSize().press("Enter");
  });
  // Of the crop's width, and said of the photo's own, which is up and down now.
  expect(typed).toBeCloseTo((25 * cropped.photo.geometry.crop.w * H) / W, 9);
  // That was a look to remember.
  await expect.poll(async () => JSON.parse(await remembered())?.fontSize ?? 0).toBeCloseTo(25, 6);
  await window.evaluate(() => localStorage.removeItem("afterframe.pref.text.style"));
  await pickTool(window, "crop");
  const straightened = await straighten(5);
  expect(straightened.photo.geometry.crop).toEqual(cropped.photo.geometry.crop); // there is room for it in the photo
  await pickTool(window, "inspect");
  await select(TEXT);
  await drawn();
  const angleNow = async () => (await state()).photo.geometry.angle;
  await undoAndRedo({ undone: { when: angleNow, is: 0, size: 25 }, redone: { when: angleNow, is: straightened.photo.geometry.angle, size: 25 } });
  // The panel rounds what it shows. The look that is remembered once something else of the text
  // is changed has the size whole: what was typed, to the last bit.
  await window.locator('[data-editor-section="Font"]').getByTitle("Underline", { exact: true }).click();
  await expect.poll(async () => JSON.parse(await remembered())?.fontSize ?? 0).toBe(25);
});

// ── Copy and paste ───────────────────────────────────────────────────────────

async function paste() {
  const { leaves: layers } = await rendered();
  await window.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await state()).leaves.length).toBe(layers.length + 1);
  return drawn();
}

test("copied, the photo turned, pasted: as large on the photo as the one it is a copy of, and beside it", async () => {
  await put(text());
  await showLayers();
  await select(TEXT);
  await window.keyboard.press("ControlOrMeta+c");
  await pickTool(window, "crop");
  await press("90° R");
  await showLayers();
  const { leaves: [original, pasted], displayLayers: [a, b] } = await paste();
  // The one it is a copy of is at its point of the photo, as large on it: as high, in its px
  // (W of them down, now).
  const [x, y] = SEEN["90° R"]([SPOT.x / W, SPOT.y / H]);
  expect([a.x, a.y, original.box.h * W]).toEqual([x, y, (112 * W) / 1920].map((value) => expect.closeTo(value, 6)));
  expect(pasted.fontSize).toBe(original.fontSize);
  expect([b.x - a.x, b.y - a.y].map((value) => Number(value.toFixed(6)))).toEqual([0.02, 0.02]);
  const [was, now] = await Promise.all([original.id, pasted.id].map((id) => wrapper(id).locator("div").first().boundingBox()));
  expect(Math.abs(now.height - was.height)).toBeLessThan(1);
  expect(Math.abs(now.width - was.width)).toBeLessThan(1);
});

test("copied and pasted onto another photo it has the numbers it was copied with", async () => {
  await put(text());
  await pickTool(window, "crop");
  await press("90° R");
  await showLayers();
  await select(TEXT);
  const { leaves: [copied], displayLayers: [from] } = await rendered();
  await window.keyboard.press("ControlOrMeta+c");
  // What is done to that photo after it is none of the other's.
  await pickTool(window, "crop");
  await press("Flip H");
  await close();

  await open(photos.plain);
  await showLayers();
  const { leaves: [pasted], displayLayers: [to] } = await paste();
  // The numbers it had on that photo as it lay, H wide: so much of this one's width, which is
  // not turned.
  expect(pasted.fontSize).toBe((copied.fontSize * W) / H);
  expect(to.x).toBeCloseTo(from.x + 0.02, 9);
  expect(to.y).toBeCloseTo(from.y + 0.02, 9);
});

// ── Behind the subject ───────────────────────────────────────────────────────

const isRed = ([r, g, b]) => r > 150 && g < 90 && b < 90;

test("a sticker that is half behind a near part of the photo is behind the same of it when it is turned", async () => {
  await hook("loadTestDepth", nearRight);
  // Across the photo's middle, where far and near meet.
  await put(sticker({ src: red, natural: { w: 64, h: 64 }, anchor: { u: 0.5, v: 0.375 }, scale: 0.3, occlusion: 0.5 }));
  // Four points of it, on the photo: those on its far half show.
  const points = [[-90, -90], [90, -90], [-90, 90], [90, 90]].map(([dx, dy]) => ({
    at: [(0.5 * W + dx) / W, (0.375 * H + dy) / H], shows: dx < 0,
  }));
  async function expectHalf(name, seen) {
    await drawn();
    const wrong = (at) => points.filter((point) => isRed(at(...seen(point.at))) !== point.shows).map((point) => point.at);
    await expect.poll(async () => wrong(await captureComposed(app, window)), { message: `${name}: on screen`, timeout: 15_000 }).toEqual([]);
    const { at } = await save();
    expect(wrong(at), `${name}: in the file`).toEqual([]);
  }
  await expectHalf("before", (point) => point);
  for (const name of ["90° R", "90° L", "Flip H"]) {
    await pickTool(window, "crop");
    await press(name);
    await showLayers();
    await expectHalf(name, SEEN[name]);
    await undo();
  }
});
