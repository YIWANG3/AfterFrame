// A frame is laid out again from its document whenever what it is made with changes.
//
// A crop, a turn, a mirror, a ratio, the margins and another camera lay the template out
// again around the photo as it is now: what the user changed of its elements (the words,
// a colour, where one was dragged along the bar) and what is the user's own on the
// artboard stay, and each of those is a step that one undo takes back. Another template
// keeps the user's own and not what was changed of the one before; None keeps the user's
// own too. A template put on fits the view, the same one again too; an undo or redo across
// another lets go of what was selected of it; words still waiting are a step before it. A
// template's text goes by where it is laid out: dark on a white margin. A colour the user
// picked stays on another background, also one it does not read on. Photo info and logos
// added from the panel go in the margins the artboard has, a ratio's band too, not on the
// photo.
//
// A save is of what the edit is drawn with: it waits for a logo, a font or the pixels a
// colour is read from that are on their way, up to 10 seconds, and then writes them. One
// that failed does not hold it up. One that is still not there after 10 seconds is not
// written without it: nothing is written, and the editor says so. Another camera logo
// chosen is drawn once it has come, the one before until then (as it always was), and
// once it is drawn after an overwrite it is something new to overwrite with.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, closeEditor, expectSoundDocument, lacks, pickTool } = require("./helpers/app");
const { isCameraLogo, leafOf, mockupOf } = require("./helpers/document");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const [W, H] = [1800, 1200];
const GREY = [90, 96, 104];
const CANON = { IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } };
// With a lens and a focal length: bar-full has a line for each.
const WITH_LENS = { IFD0: CANON.IFD0, IFD2: { ...CANON.IFD2, FocalLength: "35/1", LensModel: "RF24-70mm F2.8 L IS USM" } };
// What a save waits for at most (useEditorSave.js), and a hold longer than it.
const SETTLE_LIMIT_MS = 10_000;
const TOO_LATE_MS = SETTLE_LIMIT_MS + 3_000;
const NOT_READY = "Not saved: something the photo is shown with hasn’t loaded yet. Try again in a moment.";
// One of the colour picker's presets (textState.js COLOR_SWATCHES).
const RED = "#f55b5b";
// As much of the artboard as a box may be over an edge: the last digits of a number.
const EPS = 0.002;
const FIELD = 64; // the test depth's side

let ctx;
let tmp;
let photo;
const photos = {}; // the files, by name
const logos = {}; // Canon logos of mine, by name
let mine; // a logo of mine that is no camera's
let ramp; // a depth: far on the left, near on the right

const window = () => ctx.window;
const call = (name, ...args) => window().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const documentNow = () => call("getDocument");
const overwriteButton = () => window().locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
const question = () => window().locator("[data-layer='confirm']");
const notReady = () => window().getByTestId("toast-card").filter({ hasText: NOT_READY });
const cameraLogos = () => window().locator("[data-camera-logos]");
const viewport = () => window().locator("[data-editor-viewport='true']");
const frameText = () => window().locator("[data-frame-text]");
const myLogos = () => window().locator("[data-frame-my-logos]");
const template = (id) => window().locator(`[data-frame-template="${id}"] > button`);
const none = () => window().locator("[data-frame-none] > button");
const reset = () => window().getByRole("button", { name: "Reset", exact: true });
const soft = () => window().getByTestId("depth-feather");
const position = () => window().getByTestId("depth-position");
const editable = () => window().locator('[contenteditable="plaintext-only"]');
// A text as it is drawn on the stage, or edited there.
const textBox = (id) => window().locator(`[data-editor-layer-wrapper="${id}"] > div`).first();
// In a pack of its own: a LUT used before is under Recently used as well.
const invert = () => window().locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Invert']");

// The document's parts: the artboard, the photo on it, the frame (the template's
// instance) and what the user put on the artboard, which is neither.
const boardIn = (doc) => doc.artboards[0];
const photoIn = (doc) => boardIn(doc).children.find((node) => node.id === boardIn(doc).driver);
const frameIn = (doc) => boardIn(doc).children.find((node) => node.type === "instance");
const ownIn = (doc) => boardIn(doc).children.filter((node) => node.id !== boardIn(doc).driver && node.type !== "instance");

// Where an element of the frame is drawn, in fractions of the artboard; null where it is not.
const boxOf = (s, element) => s.artboardLayers.find((layer) => layer.element === element)?.box ?? null;
const middle = (box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

// How light a colour ("#rrggbb") is, 0 to 1.
function lightness(hex) {
  expect(hex, "a colour").toMatch(/^#[0-9a-f]{6}$/i);
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const inkOf = async (id) => lightness(leafOf(await state(), id)?.fillColor ?? "#808080");

async function rendered() {
  await call("waitForRender");
  return state();
}

// The document an edit leaves, `count` steps further than before.
async function step(edit, count = 1) {
  const before = await rendered();
  await edit();
  await expect.poll(async () => (await state()).historyIndex).toBe(before.historyIndex + count);
  await rendered();
  return documentNow();
}

async function drag(from, to) {
  await window().mouse.move(from.x, from.y);
  await window().mouse.down();
  await window().mouse.move(to.x, to.y, { steps: 12 });
  await window().mouse.up();
}

// The editor on a photo, in a panel; the one open before, if any, closed first.
async function open(file, key = "frame") {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(window());
    await closeEditor(window());
  }
  const row = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
  await openEditorOn(window(), row, key);
  await expect.poll(async () => (await state()).stageBounds.width).toBeGreaterThan(200);
  return rendered();
}

// What adds to the frame, and the artboard's ratio, background and camera, are in the
// frame's panel, a text's words and look in its own. Drawn.
const toFrame = () => pickTool(window(), "frame");

// The logo of mine put in from the frame's panel, where they show once they are asked for.
async function placeMine() {
  if ((await myLogos().getAttribute("aria-expanded")) !== "true") await myLogos().click();
  await window().locator(`[data-my-logo="${mine.id}"] > button`).first().click();
}

// In Crop, `edits`, then Done, and on to the frame's panel, drawn.
async function cropped(edits) {
  await pickTool(window(), "crop");
  await edits();
  await window().getByTestId("crop-done").click();
  await expect.poll(async () => (await state()).mode).toBe("properties");
  return toFrame();
}
const press = (name) => step(() => window().getByRole("button", { name, exact: true }).click());

// The ruler pressed beside its zero: 600 px over ±45°.
async function straighten(px) {
  const ruler = await window().getByTestId("angle-ruler").boundingBox();
  const zero = { x: ruler.x + ruler.width / 2, y: ruler.y + ruler.height / 2 };
  return step(() => drag(zero, { x: zero.x + px, y: zero.y }));
}

// A text of the frame selected, and its words written in the panel. Not a step yet: a
// run of typing is one once something else is done, or once nothing more has come for a
// moment (LAYER_COMMIT_MS). `stepped`: until it is, so that what comes next is a step of
// its own however slow the machine is.
async function writeInPanel(id, text, { stepped = false } = {}) {
  await call("selectLayers", [id]);
  await expect.poll(async () => (await state()).selectedIds).toEqual([id]);
  const { historyIndex } = await rendered();
  await window().locator('[data-editor-section="Content"] textarea').fill(text);
  await expect.poll(async () => leafOf(await state(), id)?.text).toBe(text);
  if (stepped) await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
}

// Where the photo is on the artboard, in fractions of it, as it was last drawn.
function photoBox({ outputRect: o, outputContentRect: c }) {
  return { x: (c.x - o.x) / o.width, y: (c.y - o.y) / o.height, w: c.width / o.width, h: c.height / o.height };
}
const within = (b) => b.x >= -EPS && b.y >= -EPS && b.x + b.w <= 1 + EPS && b.y + b.h <= 1 + EPS;
const apart = (b, p) => b.x + b.w <= p.x + EPS || b.x >= p.x + p.w - EPS || b.y + b.h <= p.y + EPS || b.y >= p.y + p.h - EPS;
const ratioOf = ({ outputContentRect: c }) => c.width / c.height;

// Everything on the artboard is on it, and what `apart` says of is off the photo: in the
// margins.
function expectInTheMargins(s, label, { offPhoto = () => true } = {}) {
  const p = photoBox(s);
  expect(s.artboardLayers.length, label).toBeGreaterThan(0);
  for (const { id, kind, box } of s.artboardLayers) {
    const said = `${label}: ${id} at ${JSON.stringify(box)}`;
    expect(within(box), `${said}, on the artboard`).toBe(true);
    if (offPhoto(kind)) expect(apart(box, p), `${said}, off the photo at ${JSON.stringify(p)}`).toBe(true);
  }
}

// Where a box of the artboard (fractions of it) is on the screen: its middle.
async function onScreen(box) {
  const at = await viewport().boundingBox();
  const { outputRect: o } = await state();
  return { x: at.x + o.x + (box.x + box.w / 2) * o.width, y: at.y + o.y + (box.y + box.h / 2) * o.height };
}

// The frame's camera logo where it is drawn: { box } in fractions of the artboard, and
// the picture's aspect. Null while there is none to draw.
async function cameraLogo() {
  const s = await state();
  const drawn = s.artboardLayers.find(({ element }) => element === "logo");
  const logo = s.leaves.find(isCameraLogo);
  if (!drawn || !logo?.picture) return null;
  return { box: drawn.box, aspect: logo.natural.w / logo.natural.h };
}

// The brand's logo chosen in the frame's panel, as a user picks it.
async function chooseBrandLogo(logoId) {
  await cameraLogos().locator("[data-change-camera-logo]").click();
  const picker = cameraLogos().locator("[data-logo-picker]");
  await expect(picker).toBeVisible();
  await picker.locator(`[data-pick-logo="${logoId}"]`).click();
  await expect(picker).toHaveCount(0);
  // The choice is the profile's, which the frame is laid out with from now on.
  await expect(cameraLogos()).toHaveAttribute("data-brand-choice", logoId);
}

async function dismissToasts() {
  const toasts = window().getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  }
}

// Overwrite pressed as soon as the edit is in, and its question answered: written.
async function overwriteAtOnce() {
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click({ timeout: 15_000 });
  await expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });
  await expect(notReady()).toHaveCount(0);
  await dismissToasts();
}

// Whether the file is dark at the middle of `box` (fractions of the artboard).
async function darkAt(file, box) {
  const { data, info } = await sharp(fs.readFileSync(file)).raw().toBuffer({ resolveWithObject: true });
  const x = Math.round((box.x + box.w / 2) * info.width);
  const y = Math.round((box.y + box.h / 2) * info.height);
  const at = (y * info.width + x) * info.channels;
  return Math.max(data[at], data[at + 1], data[at + 2]) < 60;
}

// Of the file within `box` (fractions of the artboard): how much of it is dark and how
// much light.
async function shadesIn(file, box) {
  const { data, info } = await sharp(fs.readFileSync(file)).raw().toBuffer({ resolveWithObject: true });
  const [x0, x1] = [box.x, box.x + box.w].map((f) => Math.round(f * info.width));
  const [y0, y1] = [box.y, box.y + box.h].map((f) => Math.round(f * info.height));
  let [dark, light] = [0, 0];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const at = (y * info.width + x) * info.channels;
      const values = [data[at], data[at + 1], data[at + 2]];
      if (Math.max(...values) < 80) dark++;
      if (Math.min(...values) > 170) light++;
    }
  }
  const all = (x1 - x0) * (y1 - y0);
  return { dark: dark / all, light: light / all };
}

// The frame's EXIF line, settled: dark on the stage, and in the file as it was written.
async function expectDarkExif(file) {
  const s = await rendered();
  expect(lightness(leafOf(s, "frame/exif").fillColor), "on the stage").toBeLessThan(0.3);
  const shades = await shadesIn(file, boxOf(s, "exif"));
  expect(shades.dark, `dark words in the file: ${JSON.stringify(shades)}`).toBeGreaterThan(0.005);
  expect(shades.light, `on a light background: ${JSON.stringify(shades)}`).toBeGreaterThan(0.3);
}

async function svgLogo(name, body, kind = { kind: "camera", brand: "canon" }) {
  const file = path.join(tmp, `${name}.svg`);
  fs.writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" ${body}</svg>`);
  const { logo } = await window().evaluate((o) => window.mediaWorkspace.importPersonalLogo(o), { filePath: file, ...kind });
  return logo;
}

// A photo in the catalog, its EXIF read: `shade(x, y)` gives each pixel's colour.
async function writePhoto(name, shade, exif = CANON) {
  const file = path.join(tmp, `${name}.jpg`);
  const pixels = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) pixels.set(shade(x, y), (y * W + x) * 3);
  await sharp(pixels, { raw: { width: W, height: H, channels: 3 } })
    .toColourspace("srgb").withExif(exif).jpeg({ quality: 95 }).toFile(file);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  await expect.poll(async () => {
    const meta = (await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file))?.image_metadata;
    return !!meta?.camera_model && (!exif.IFD2.LensModel || !!meta.lens_model);
  }, { timeout: 20_000 }).toBe(true);
  return file;
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-frame-relayout-")));
  ctx = await launchApp({ testName: "frame-relayout" });

  photo = await writePhoto("canon", () => GREY);
  photos.framed = await writePhoto("framed", () => GREY, WITH_LENS);
  photos.next = await writePhoto("next", () => GREY);
  photos.dark = await writePhoto("dark", () => [40, 40, 40]);
  // Light above and dark below: the bottom of a frame made of the photo is dark, until
  // the photo is cropped to its light part.
  photos.split = await writePhoto("split", (x, y) => (y < (H * 2) / 3 ? [215, 215, 215] : [40, 40, 40]));

  // Each comes once for the photo: a hold applies to the ones not asked for yet.
  logos.round = await svgLogo("Round", 'viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="#1d4ed8"/>');
  // Not a flat colour all over, which is no logo (personalLogos.js).
  logos.wide = await svgLogo("Wide", 'viewBox="0 0 400 100"><ellipse cx="200" cy="50" rx="200" ry="50" fill="#1d4ed8"/>');
  logos.tall = await svgLogo("Tall", 'viewBox="0 0 100 200"><ellipse cx="50" cy="100" rx="50" ry="100" fill="#1d4ed8"/>');
  mine = await svgLogo("Studio", 'viewBox="0 0 240 80"><rect x="10" y="10" width="220" height="60" rx="10" fill="#1d4ed8"/>', {});

  const toDataUrl = (image) => image.png().toBuffer().then((data) => `data:image/png;base64,${data.toString("base64")}`);
  const depth = Buffer.alloc(FIELD * FIELD);
  for (let i = 0; i < depth.length; i++) depth[i] = Math.round((255 * ((i % FIELD) + 0.5)) / FIELD);
  ramp = await toDataUrl(sharp(depth, { raw: { width: FIELD, height: FIELD, channels: 1 } }).toColourspace("srgb"));

  if (lacks("lut")) return;
  const pack = path.join(tmp, "Relayout Pack");
  fs.mkdirSync(pack);
  const rows = [];
  for (const b of [1, 0]) for (const g of [1, 0]) for (const r of [1, 0]) rows.push(`${r} ${g} ${b}`);
  fs.writeFileSync(path.join(pack, "Invert.cube"), `LUT_3D_SIZE 2\n${rows.join("\n")}\n`);
  const { imported } = await window().evaluate((p) => window.mediaWorkspace.importLuts([p]), pack);
  expect(imported).toHaveLength(1);
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) await expectSoundDocument(window());
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ── 1. Laid out again, with what the user changed and their own ─────────────────

test("a crop, a turn, a mirror, a ratio, the margins and another camera lay the frame out again; what was changed of it and the user's own stay, a step each", async () => {
  test.setTimeout(240_000);
  await open(photos.framed);
  const marks = []; // the document at each step, to undo back to
  const mark = async () => {
    const { historyIndex } = await rendered();
    marks.push({ historyIndex, doc: await documentNow() });
  };
  await mark();

  await step(() => call("applyFramePreset", "bar-full"));
  await expect.poll(async () => (await state()).artboardLayers.map(({ element }) => element).sort()).toEqual(["exif", "lens", "logo", "model"]);
  await mark();
  const applied = marks.at(-1).historyIndex;

  // Of the template: the camera's name in other words and colour, its logo further along.
  await writeInPanel("frame/model", "My R6");
  await window().locator('[data-editor-section="Fill"]').getByTitle("Edit color").click();
  const picker = window().getByTestId("color-picker-popover");
  await picker.getByTitle(RED, { exact: true }).click();
  await window().keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect.poll(async () => leafOf(await state(), "frame/model")?.fillColor).toBe(RED);
  // The words are a step as the colour is picked, and the colour one once nothing more
  // has come for a moment (LAYER_COMMIT_MS). A drag sooner than that would be one step
  // with it, as on main: waited for, so that it is so on a slow machine too.
  await expect.poll(async () => (await state()).historyIndex).toBe(applied + 2);
  const logoWas = boxOf(await rendered(), "logo");
  const from = await onScreen(logoWas);
  await drag(from, { x: from.x - 90, y: from.y });
  await expect.poll(async () => (await state()).historyIndex).toBe(applied + 3);
  const dragged = await rendered();
  const logoNow = boxOf(dragged, "logo");
  expect(logoNow.x).toBeLessThan(logoWas.x - 0.02);
  // Where it is drawn along the bar: so far from the right of the EXIF line, which is
  // pinned right with the logo's inset, in R (the photo's short side).
  const right = (box) => box.x + box.w;
  const gapOf = (s) => ((right(boxOf(s, "exif")) - right(boxOf(s, "logo"))) * s.outputRect.width)
    / Math.min(s.outputContentRect.width, s.outputContentRect.height);
  const gap = gapOf(dragged);
  expect(gap).toBeGreaterThan(0);
  const { overrides } = frameIn(await documentNow());
  expect(Object.keys(overrides).sort()).toEqual(["logo", "model"]);
  expect(overrides.model.text).toBe("My R6");
  // Dragged along the bar, it has a place of its own along it; up and down only where a
  // neighbour it snapped to moved it that way.
  expect(overrides.logo.place).toHaveProperty("h");
  const snapped = Math.abs(middle(logoNow).y - middle(logoWas).y) > 1e-6;
  expect("v" in overrides.logo.place, `moved up or down: ${snapped}`).toBe(snapped);
  await mark();

  // The user's own: a text and a logo of theirs from the frame's panel, which stays open
  // for the next.
  await toFrame();
  await step(() => frameText().click());
  await mark();
  await step(placeMine);
  expect(await state()).toMatchObject({ panel: "frame", selectedIds: ["frame"] });
  await expect.poll(async () => (await state()).artboardLayers.filter(({ kind }) => kind === "own").length).toBe(2);
  await mark();

  const framed = await documentNow();
  const kept = { overrides: frameIn(framed).overrides, own: ownIn(framed), pad: boardIn(framed).size.pad };
  expect(kept.own).toHaveLength(2);
  const expectKept = async (label) => {
    const s = await rendered();
    const doc = await documentNow();
    const frame = frameIn(doc);
    expect(frame?.component, label).toBe(frameIn(framed).component);
    expect([frame.overrides, frame.hidden], label).toEqual([kept.overrides, []]);
    expect(ownIn(doc), label).toEqual(kept.own);
    expect(boardIn(doc).size.pad, label).toEqual(kept.pad);
    expect(boardIn(doc).fill, label).toEqual(boardIn(framed).fill);
    expect(leafOf(s, "frame/model"), label).toMatchObject({ text: "My R6", fillColor: RED });
    expect(gapOf(s), `${label}: the logo along the bar`).toBeCloseTo(gap, 2);
    expectInTheMargins(s, label);
    return s;
  };
  await expectKept("framed");

  // On another background the colour picked for the camera's name stays, also where it
  // does not read: red on red, which main made grey. The user's own text, whose colour
  // is the app's to give, goes light on a dark one. Red reads on black, so it takes the
  // red one to tell. Both undone: as it was.
  const ownText = kept.own.find(({ type }) => type === "text").id;
  const canvas = window().locator("[data-frame-canvas]");
  await toFrame();
  expect(await inkOf(ownText), "the user's text on white").toBeLessThan(0.3);
  await step(() => canvas.locator('[data-bg-color="#000000"]').click());
  expect(await inkOf(ownText), "the user's text on black").toBeGreaterThan(0.7);
  expect(leafOf(await state(), "frame/model").fillColor, "red on black").toBe(RED);
  await step(async () => {
    await canvas.getByTitle("Edit color").click();
    await picker.getByTitle(RED, { exact: true }).click();
  });
  await window().keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  const onRed = await rendered();
  expect(onRed.board.fill?.color).toBe(RED);
  expect(leafOf(onRed, "frame/model").fillColor, "red on red").toBe(RED);
  expect(await inkOf(ownText), "the user's text on red").toBeGreaterThan(0.7);
  await call("undo");
  await call("undo");
  await rendered();
  expect(await documentNow()).toEqual(framed);
  expect(await inkOf(ownText), "the user's text on white again").toBeLessThan(0.3);

  // A colour the user picked for their own text stays too, also on red, which main made
  // grey. The pick is a step once nothing more has come for a moment (LAYER_COMMIT_MS).
  await call("selectLayers", [ownText]);
  await expect.poll(async () => (await state()).selectedIds).toEqual([ownText]);
  await step(async () => {
    await window().locator('[data-editor-section="Fill"]').getByTitle("Edit color").click();
    await picker.getByTitle(RED, { exact: true }).click();
  });
  await window().keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  expect(ownIn(await documentNow()).find(({ id }) => id === ownText).autoColor, "picked").toBe(false);
  await toFrame();
  await step(async () => {
    await canvas.getByTitle("Edit color").click();
    await picker.getByTitle(RED, { exact: true }).click();
  });
  await window().keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  expect(leafOf(await rendered(), ownText).fillColor, "the user's red on red").toBe(RED);
  await call("undo");
  await call("undo");
  await rendered();
  expect(await documentNow()).toEqual(framed);

  // Cropped to 4:5 and straightened.
  const level = await cropped(async () => {
    await step(() => call("setAspect", "4:5"));
    await straighten(40);
  });
  const angle = level.photo.geometry.angle;
  expect(angle).toBeGreaterThan(2);
  expect(ratioOf(level)).toBeCloseTo(4 / 5, 2);
  await expectKept("4:5, straightened");
  await mark();

  // Turned: the crop goes with the photo, the angle stays.
  const turned = await cropped(() => press("90° R"));
  expect([turned.photo.geometry.orient.q, turned.photo.geometry.angle]).toEqual([1, angle]);
  expect(ratioOf(turned)).toBeCloseTo(5 / 4, 2);
  await expectKept("turned");
  await mark();

  const mirrored = await cropped(() => press("Flip H"));
  expect([mirrored.photo.geometry.orient.flop, mirrored.photo.geometry.angle]).toEqual([true, -angle]);
  expect(ratioOf(mirrored)).toBeCloseTo(5 / 4, 2);
  await expectKept("mirrored");
  await mark();

  await step(() => window().locator("[data-frame-aspect]").getByRole("button", { name: "1:1", exact: true }).click());
  const square = await expectKept("1:1");
  expect(square.outputRect.width / square.outputRect.height).toBeCloseTo(1, 2);
  await mark();

  // A1: the camera's name made larger, then other margins, then a crop: still in the bar.
  // The size is a step once nothing more has come for a moment (LAYER_COMMIT_MS): waited
  // for, so that the margins are one of their own on a slow machine too.
  await call("selectLayers", ["frame/model"]);
  await expect.poll(async () => (await state()).selectedIds).toEqual(["frame/model"]);
  const size = window().locator('[data-editor-section="Font"] input[type="number"]').first();
  const smaller = leafOf(await state(), "frame/model").fontSize;
  const { historyIndex: unsized } = await rendered();
  await size.fill(String(Math.round(Number(await size.inputValue()) * 1.6)));
  await size.press("Enter");
  await expect.poll(async () => leafOf(await state(), "frame/model").fontSize).toBeGreaterThan(smaller * 1.4);
  await expect.poll(async () => (await state()).historyIndex).toBe(unsized + 1);
  const grown = await step(() => call("setPad", { bottom: 0.2 }));
  expect(frameIn(grown).overrides.logo).toEqual(kept.overrides.logo);
  Object.assign(kept, { overrides: frameIn(grown).overrides, pad: boardIn(grown).size.pad });
  await expectKept("larger, in other margins");
  await mark();
  await cropped(() => step(() => call("setAspect", "3:2")));
  await expectKept("larger, in other margins, cropped");
  await mark();

  // Another template, with a camera: the user's own stay. Then another camera, which
  // keeps what was changed of this one.
  const onCamera = await step(() => call("applyFramePreset", "camera-screen"));
  expect([frameIn(onCamera).overrides, frameIn(onCamera).hidden]).toEqual([{}, []]);
  expect(ownIn(onCamera)).toEqual(kept.own);
  await expect.poll(async () => mockupOf(await state())?.id ?? null).not.toBeNull();
  await mark();
  await writeInPanel("frame/model", "Mine", { stepped: true });
  const changed = await documentNow();
  expect(frameIn(changed).overrides).toEqual({ model: expect.objectContaining({ text: "Mine" }) });
  const other = mockupOf(await state()).id === "canon-eos-r1" ? "sony-a7-iv" : "canon-eos-r1";
  await toFrame();
  const anotherCamera = await step(() => window().locator("[data-frame-mockup-camera]").selectOption(other));
  expect(mockupOf(await state()).id).toBe(other);
  expect(frameIn(anotherCamera).overrides).toEqual(frameIn(changed).overrides);
  expect(ownIn(anotherCamera)).toEqual(kept.own);
  expectInTheMargins(await rendered(), "another camera", { offPhoto: (kind) => kind === "element" });
  await mark();

  // Each step undone gives back the document it followed.
  for (let i = marks.length - 1; i >= 0; i--) {
    while ((await state()).historyIndex > marks[i].historyIndex) await call("undo");
    await rendered();
    expect(await documentNow(), `undone to step ${marks[i].historyIndex}`).toEqual(marks[i].doc);
  }
});

// ── 2. Another template, and None ────────────────────────────────────────────

test("another template keeps the user's own, not what was changed of the one before; one undo brings that back; None keeps the user's own", async () => {
  test.setTimeout(120_000);
  await open(photos.framed);
  await step(() => call("applyFramePreset", "bar-full"));
  // The words, then the lens's line deleted.
  await writeInPanel("frame/model", "Mine", { stepped: true });
  await step(() => call("deleteLayer", "frame/lens"));
  await toFrame();
  await step(() => frameText().click());
  await step(placeMine);
  const before = await documentNow();
  expect(frameIn(before)).toMatchObject({ overrides: { model: { text: "Mine" } }, hidden: ["lens"] });
  expect(ownIn(before)).toHaveLength(2);

  // The frame's panel stays open as one is put on, and as it is undone.
  const other = await step(() => template("bar-id").click());
  expect([frameIn(other).overrides, frameIn(other).hidden]).toEqual([{}, []]);
  expect(frameIn(other).component).not.toBe(frameIn(before).component);
  expect(Object.keys(other.components)).toEqual([frameIn(other).component]);
  expect(ownIn(other)).toEqual(ownIn(before));
  expect(await state()).toMatchObject({ panel: "frame", selectedIds: ["frame"] });
  await call("undo");
  await rendered();
  expect(await documentNow()).toEqual(before);
  expect(await state()).toMatchObject({ panel: "frame", selectedIds: ["frame"] });

  // None: no frame, no margins, and the user's own as they were.
  const cleared = await step(() => none().click());
  await expect(none()).toHaveAttribute("aria-pressed", "true");
  expect(frameIn(cleared)).toBeUndefined();
  expect(cleared.components).toEqual({});
  expect(Object.values(boardIn(cleared).size.pad)).toEqual([0, 0, 0, 0]);
  expect(ownIn(cleared)).toEqual(ownIn(before));
  await call("undo");
  await rendered();
  expect(await documentNow()).toEqual(before);

  // A template's ratio is no default for the next photo (N14).
  const palette = await step(() => call("applyFramePreset", "palette-45"));
  expect(boardIn(palette).size.aspect).toBe("4:5");
  await open(photos.next);
  const next = await step(() => template("bar-id").click());
  expect(boardIn(next).size.aspect).toBeNull();
});

// ── 2, continued: what a template put on does besides ─────────────────────────

test("a template put on fits the view, the same one too; an undo or redo across another lets go of its elements; words still waiting are a step before it", async () => {
  test.setTimeout(90_000);
  await open(photos.framed);
  await step(() => call("applyFramePreset", "bar-full"));

  // Zoomed in, and the same template again: the artboard is the same shape, and the view
  // is fitted all the same.
  const { outputRect: fitted } = await rendered();
  const at = await viewport().boundingBox();
  await window().mouse.move(at.x + fitted.x + fitted.width / 2, at.y + fitted.y + fitted.height / 2);
  for (let i = 0; i < 3; i++) await window().mouse.wheel(0, -120);
  await expect.poll(async () => (await state()).outputRect.width / fitted.width).toBeGreaterThan(1.2);
  await template("bar-full").click();
  await expect.poll(async () => {
    const { outputRect: r } = await state();
    return Math.max(...["x", "y", "width", "height"].map((key) => Math.abs(r[key] - fitted[key])));
  }, { message: "fitted" }).toBeLessThan(1);

  // Another template, its camera's name selected, and the step undone: the same id is
  // the other template's line, so nothing stays selected. Redone, the same.
  const before = await documentNow();
  await step(() => template("bar-id").click());
  const other = await documentNow();
  for (const [move, doc] of [["undo", before], ["redo", other]]) {
    await call("selectLayers", ["frame/model"]);
    await expect.poll(async () => (await state()).selectedIds).toEqual(["frame/model"]);
    await call(move);
    await rendered();
    expect(frameIn(await documentNow()).component, move).toBe(frameIn(doc).component);
    expect((await state()).selectedIds, move).toEqual([]);
  }

  // Words typed, and another template at once: the words are a step of their own first,
  // and one undo takes the template away and leaves them.
  await call("selectLayers", ["frame/model"]);
  await expect.poll(async () => (await state()).selectedIds).toEqual(["frame/model"]);
  const { historyIndex } = await rendered();
  await window().locator('[data-editor-section="Content"] textarea').fill("Typed");
  await window().getByTestId("tool-frame").click();
  await template("bar-full").click();
  await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 2);
  await rendered();
  await call("undo");
  await rendered();
  const typed = frameIn(await documentNow());
  expect([typed.component, typed.overrides]).toEqual([frameIn(other).component, { model: { text: "Typed" } }]);
  expect(leafOf(await state(), "frame/model").text).toBe("Typed");
});

// ── 3. A line emptied and written again ─────────────────────────────────────

test("a line of the template emptied and written again is that line, the one under it as it was", async () => {
  test.setTimeout(90_000);
  await open(photos.framed);
  const framed = await step(() => call("applyFramePreset", "bar-full"));
  await expect.poll(async () => boxOf(await state(), "lens")).not.toBeNull();
  const lens = leafOf(await state(), "frame/lens").text;
  expect(lens).toContain("RF24-70mm");

  await textBox("frame/model").dblclick();
  await expect(editable()).toBeFocused();
  await window().keyboard.press("Backspace");
  const emptied = await step(() => window().keyboard.press("ControlOrMeta+Enter"));
  expect(frameIn(emptied).overrides).toEqual({ model: { text: "" } });
  let s = await state();
  expect(s.selectedIds).toEqual(["frame/model"]);
  expect(leafOf(s, "frame/model").text).toBe("");

  // The empty line is there still, and what is typed in it is its words.
  await textBox("frame/model").dblclick();
  await expect(editable()).toBeFocused();
  await window().keyboard.type("Leica");
  const written = await step(() => window().keyboard.press("ControlOrMeta+Enter"));
  expect(frameIn(written).overrides).toEqual({ model: { text: "Leica" } });
  s = await state();
  expect(s.selectedIds).toEqual(["frame/model"]);
  expect([leafOf(s, "frame/model").text, leafOf(s, "frame/lens").text]).toEqual(["Leica", lens]);

  await call("undo");
  await call("undo");
  await rendered();
  expect(await documentNow()).toEqual(framed);
});

// ── 4. A template over the photo, with a margin ─────────────────────────────

test("a template's text over the photo goes by where it is laid out: in a white margin it is dark", async () => {
  await open(photos.next);
  await step(() => call("applyFramePreset", "overlay-exif"));
  await expect.poll(async () => boxOf(await state(), "exif")).not.toBeNull();
  expect(await inkOf("frame/exif"), "light on the photo").toBeGreaterThan(0.7);

  // The template's places are of the whole artboard, which takes the margin in.
  const margin = await step(() => call("setPad", { bottom: 0.4 }));
  expect(boardIn(margin).size.pad.bottom).toBe(0.4);
  const s = await rendered();
  const below = photoBox(s).y + photoBox(s).h;
  const exif = middle(boxOf(s, "exif"));
  expect(exif.y).toBeCloseTo(0.94, 1);
  expect(boxOf(s, "exif").y).toBeGreaterThan(below);
  const logo = boxOf(s, "logo");
  if (logo) expect(middle(logo).y).toBeCloseTo(0.86, 1);
  // On the template's black.
  expect(await inkOf("frame/exif"), "light on black").toBeGreaterThan(0.7);
  // What is saved has the margins the preview has.
  const saved = path.join(tmp, "with-a-margin.jpg");
  await call("saveAs", saved);
  const { width, height } = await sharp(fs.readFileSync(saved)).metadata();
  expect(Math.abs(height - (width * s.outputRect.height) / s.outputRect.width), `${width}×${height}`).toBeLessThanOrEqual(1);
  await dismissToasts();

  await window().locator('[data-bg-color="#ffffff"]').click();
  await expect.poll(async () => (await state()).board.fill?.color).toBe("#ffffff");
  await expect.poll(async () => {
    await call("waitForRender");
    return inkOf("frame/exif");
  }, { message: "dark on white" }).toBeLessThan(0.3);
  expect(middle(boxOf(await rendered(), "exif")).y).toBeCloseTo(exif.y, 3);
});

// ── 4, continued: what the panel adds, beside a ratio ─────────────────────────

test("photo info and logos added from the panel go in the margins the artboard has: a ratio's band below the photo, not on it", async () => {
  await open(photos.next);
  const plain = await documentNow();
  expect(frameIn(plain)).toBeUndefined();
  expect(Object.values(boardIn(plain).size.pad)).toEqual([0, 0, 0, 0]);
  // A square artboard of the 3:2 photo and no margins of the user's: a band above it and
  // one below.
  await step(() => window().locator("[data-frame-aspect]").getByRole("button", { name: "1:1", exact: true }).click());
  const added = await step(() => window().locator('[data-token="camera_model"]').click());
  expect(ownIn(added).map(({ type }) => type)).toEqual(["text"]);
  const [{ id }] = ownIn(added);
  const s = await rendered();
  expect(s.outputRect.width / s.outputRect.height).toBeCloseTo(1, 2);
  const p = photoBox(s);
  const { box } = s.artboardLayers.find((layer) => layer.id === id);
  const said = `at ${JSON.stringify(box)}, the photo at ${JSON.stringify(p)}`;
  expect(box.y, `below the photo: ${said}`).toBeGreaterThanOrEqual(p.y + p.h - EPS);
  expect(within(box), `on the artboard: ${said}`).toBe(true);
  // Coloured for the white band, not the grey photo, and with no shadow: that is for a
  // text on the photo.
  expect(leafOf(s, id).shadow).toBe(false);
  expect(await inkOf(id), "dark on the white band").toBeLessThan(0.3);

  // A logo of mine goes in the band too, not in the photo's corner.
  const withLogo = await step(placeMine);
  const logo = ownIn(withLogo).find((node) => node.id !== id);
  expect(logo?.type).toBe("image");
  const shown = await rendered();
  const under = photoBox(shown);
  const at = shown.artboardLayers.find((layer) => layer.id === logo.id).box;
  const where = `at ${JSON.stringify(at)}, the photo at ${JSON.stringify(under)}`;
  expect(at.y, `my logo below the photo: ${where}`).toBeGreaterThanOrEqual(under.y + under.h - EPS);
  expect(within(at), `my logo on the artboard: ${where}`).toBe(true);
});

// ── 5. What a save waits for ─────────────────────────────────────────────────

test.describe("a save right after an edit", () => {
  test("of a LUT on a photo framed with itself writes the text in the colour it settles on", async () => {
    test.skip(lacks("lut"), "no LUTs in this build");
    test.setTimeout(90_000);
    await open(photos.dark);
    await step(() => call("applyFramePreset", "blur-card"));
    await expect.poll(() => inkOf("frame/exif"), { message: "light on the dark photo" }).toBeGreaterThan(0.7);
    await pickTool(window(), "lut");
    await call("refreshLuts");
    await expect(invert()).toHaveCount(1, { timeout: 10_000 });
    const { historyIndex } = await state();
    await invert().click();
    await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex + 1);
    await overwriteAtOnce();
    await expectDarkExif(photos.dark);
  });

  test("of a crop of a photo framed with itself writes the text in the colour it settles on", async () => {
    test.setTimeout(90_000);
    await open(photos.split);
    await step(() => call("applyFramePreset", "blur-card"));
    await expect.poll(() => inkOf("frame/exif"), { message: "light on the dark bottom" }).toBeGreaterThan(0.7);
    await pickTool(window(), "crop");
    await call("setAspect", "free");
    await rendered();
    const handle = window().locator('[data-crop-handle="s"]');
    const at = await handle.boundingBox();
    const from = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
    // The dark third and a little more off the bottom. The box keeps its middle on the
    // stage and its edge goes to where the pointer is, not by as much as it moved: the
    // handle's middle is 12 px inside the edge. 0.3 of the box below its middle leaves
    // 0.6 of it, in any window.
    const box = await handle.locator("..").boundingBox();
    await step(() => drag(from, { x: from.x, y: box.y + box.height * 0.8 }));
    const { photo: { geometry: { crop } } } = await state();
    expect(crop.cy + crop.h / 2).toBeGreaterThan(0.55);
    expect(crop.cy + crop.h / 2).toBeLessThan(0.64);
    await window().getByTestId("crop-done").click();
    await expect.poll(async () => (await state()).mode).toBe("properties");
    await overwriteAtOnce();
    await expectDarkExif(photos.split);
  });
});

// ── 6. The edit box ──────────────────────────────────────────────────────────

test("a text pinned at its right is edited from there: it grows to the left and stays where it is when it is done", async () => {
  await open(photos.framed);
  await step(() => call("applyFramePreset", "bar-full"));
  await expect.poll(async () => boxOf(await state(), "exif")).not.toBeNull();
  const box = textBox("frame/exif");
  const right = (b) => b.x + b.width;
  const shown = await box.boundingBox();

  await box.dblclick();
  await expect(editable()).toBeFocused();
  const entered = await box.boundingBox();
  expect(Math.abs(right(entered) - right(shown)), "its right edge as it is entered").toBeLessThanOrEqual(1);
  await window().keyboard.press("End");
  await window().keyboard.type(" · Lake Tahoe");
  const typed = await box.boundingBox();
  expect(Math.abs(right(typed) - right(shown)), "its right edge as it is typed in").toBeLessThanOrEqual(1);
  expect(typed.x).toBeLessThan(entered.x - 20);

  const done = await step(() => window().keyboard.press("ControlOrMeta+Enter"));
  expect(frameIn(done).overrides.exif.text).toMatch(/ · Lake Tahoe$/);
  const laidOut = await box.boundingBox();
  expect(Math.abs(right(laidOut) - right(typed)), "its right edge once it is done").toBeLessThanOrEqual(2);
  expect(Math.abs(laidOut.x - typed.x), "its left edge once it is done").toBeLessThanOrEqual(2);
});

// ── 7. Reset ─────────────────────────────────────────────────────────────────

test("what is on the photo, deleted, leaves the frame and the depth; the frame panel's Reset takes the frame and leaves the user's own", async () => {
  const hasDepth = process.platform === "darwin" && !lacks("depth");
  await open(photos.next);
  await step(() => call("applyFramePreset", "bar-id"));
  await step(() => frameText().click());
  await step(() => call("addTextLayer", "On the photo"));
  if (hasDepth) {
    await call("loadTestDepth", ramp);
    // A text on the artboard around the photo goes behind nothing: it has no place in
    // the depth. The photo's has, in its inspector, where the depth's section is.
    const { artboardLayers, attachedLayers } = await state();
    for (const [id, count] of [[artboardLayers.find(({ kind }) => kind === "own").id, 0], [attachedLayers[0], 1]]) {
      await call("selectLayers", [id]);
      await expect.poll(async () => (await state()).selectedIds).toEqual([id]);
      await expect(window().locator(`[data-layer-inspector="${id}"]`)).toBeVisible();
      await expect(position()).toHaveCount(count);
      await expect(soft()).toHaveCount(count);
    }
  }
  const before = await documentNow();
  expect(photoIn(before).children).toHaveLength(1);
  expect(ownIn(before)).toHaveLength(1);

  await call("selectLayers", [photoIn(before).children[0].id]);
  await rendered();
  // The keys went into the frame's new text as it was put in, and on with the panel.
  await window().evaluate(() => document.activeElement?.blur());
  const deleted = await step(() => window().keyboard.press("Delete"));
  expect(photoIn(deleted).children).toEqual([]);
  expect(frameIn(deleted)).toEqual(frameIn(before));
  expect(deleted.components).toEqual(before.components);
  expect(boardIn(deleted).size).toEqual(boardIn(before).size);
  expect(ownIn(deleted)).toEqual(ownIn(before));
  if (hasDepth) {
    // As the next text on the photo has it, which an undo takes away.
    await step(() => call("addTextLayer", "Next"));
    await expect(soft()).toBeVisible();
    await expect(position()).toBeVisible();
    await call("undo");
    await rendered();
    expect(await documentNow()).toEqual(deleted);
  }

  await toFrame();
  const frameReset = await step(() => reset().click());
  expect(frameIn(frameReset)).toBeUndefined();
  expect(frameReset.components).toEqual({});
  expect(ownIn(frameReset)).toEqual(ownIn(before));
  await call("undo");
  await rendered();
  expect(frameIn(await documentNow())).toEqual(frameIn(before));
});

// ── 5, continued: a camera logo on its way ─────────────────────────────────────

// Last, as they choose Canon's logo for the app.
test.describe("a save and a camera logo on its way", () => {
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    if (!(await call("getEditorOpen"))) return;
    await expectSoundDocument(window());
    await closeEditor(window());
  });

  test("an overwrite pressed while the camera logo is on its way writes it once it comes", async () => {
    test.setTimeout(90_000);
    const row = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), photo);
    await openEditorOn(window(), row, "frame");
    await call("applyFramePreset", "bar-id");
    await expect.poll(cameraLogo).not.toBeNull(); // Canon's own
    await call("waitForRender");

    await call("holdResource", "logos", 2000);
    try {
      await chooseBrandLogo(logos.round.id);
      // Canon's is drawn until the round one is there, not no logo.
      const shown = await cameraLogo();
      expect(shown, "the logo before, while the round one is on its way").not.toBeNull();
      expect(Math.abs(shown.aspect - 1)).toBeGreaterThan(0.2);
      // The frame is not written yet.
      await expect(overwriteButton()).toBeEnabled();
      const pressed = Date.now();
      await overwriteButton().click();
      await question().getByRole("button", { name: "Overwrite" }).click({ timeout: 15_000 });
      await expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });
      expect(Date.now() - pressed).toBeGreaterThanOrEqual(1000);
    } finally {
      await call("holdResource", "logos", null);
    }

    const round = await cameraLogo();
    expect(round.aspect).toBeCloseTo(1, 1);
    // The round logo, dark on the white bar. Its transparent margin is trimmed when it is
    // added, so the circle fills its box: π/4, about 0.785 of it, less its soft edge.
    const { dark } = await shadesIn(photo, round.box);
    expect(dark, "the round logo, dark on the white bar").toBeGreaterThan(0.68);
    expect(dark, "the round logo, dark on the white bar").toBeLessThan(0.82);
    await expect(notReady()).toHaveCount(0);
  });

  test("one still not there after 10 seconds is not written without it: nothing is, and the editor says so", async () => {
    test.setTimeout(90_000);
    const before = fs.readFileSync(photo);
    let pad;
    await call("holdResource", "logos", TOO_LATE_MS);
    try {
      await chooseBrandLogo(logos.wide.id);
      // The round one, as written, is drawn while the wide one is on its way: nothing new.
      expect((await cameraLogo())?.aspect).toBeCloseTo(1, 1);
      await expect(overwriteButton()).toBeDisabled();
      // A margin is.
      pad = (await state()).board.size.pad;
      await call("setPad", { bottom: pad.bottom * 0.8 });
      await expect(overwriteButton()).toBeEnabled();
      const pressed = Date.now();
      await overwriteButton().click();
      await expect(notReady()).toBeVisible({ timeout: SETTLE_LIMIT_MS + 5_000 });
      expect(Date.now() - pressed).toBeGreaterThanOrEqual(SETTLE_LIMIT_MS - 1000);
      await expect(question()).toHaveCount(0);
      expect(fs.readFileSync(photo).equals(before), "the file as it was").toBe(true);
      await expect(overwriteButton()).toBeEnabled();
    } finally {
      await call("holdResource", "logos", null);
    }
    // It comes after all, and is drawn.
    await expect.poll(async () => (await cameraLogo())?.aspect ?? 0, { timeout: 20_000 }).toBeCloseTo(4, 0);
    await call("undo"); // the margin: the round logo is where it was written, for what follows
    await expect.poll(async () => (await state()).board.size.pad).toEqual(pad);
    // The wide one drawn, the round one written: something new to overwrite with.
    await expect(overwriteButton()).toBeEnabled();
    await dismissToasts();
  });

  test("one that fails does not hold a save up: it is written without it", async () => {
    test.setTimeout(90_000);
    const roundBox = await (async () => {
      // Where the round logo was written: the file has it there until this save.
      await chooseBrandLogo(logos.round.id);
      await expect.poll(async () => (await cameraLogo())?.aspect ?? 0).toBeCloseTo(1, 1);
      return (await cameraLogo()).box;
    })();
    // Drawn as it was written: nothing new.
    await expect(overwriteButton()).toBeDisabled();
    await call("waitForRender");
    expect(await darkAt(photo, roundBox)).toBe(true);
    const before = fs.readFileSync(photo);

    await call("holdResource", "logos", "fail");
    try {
      await chooseBrandLogo(logos.tall.id);
      await expect(overwriteButton()).toBeEnabled();
      const pressed = Date.now();
      await overwriteButton().click();
      await expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });
      expect(Date.now() - pressed).toBeLessThan(SETTLE_LIMIT_MS);
    } finally {
      await call("holdResource", "logos", null);
    }
    await expect(notReady()).toHaveCount(0);
    expect(await cameraLogo(), "no camera logo is drawn").toBeNull();
    expect(fs.readFileSync(photo).equals(before), "written").toBe(false);
    expect(await darkAt(photo, roundBox), "and without the round logo").toBe(false);
  });
});
