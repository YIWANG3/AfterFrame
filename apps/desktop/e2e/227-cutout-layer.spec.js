// A subject cut out of the photo and put on it as a layer (the photo's Cut Out, Place on
// photo): exactly over itself, so that a text that was on the photo already is behind it,
// without scene depth. Held to the photo as it is with nothing on it, inside the subject, and
// to the text, around it, on the stage and in the saved file. Then the rest of what it is: a
// layer like any other, one step, stored with the edit, and nothing of the sticker library's;
// and when what was found is let go of.
//
// What is found is this spec's to say: the main process asks it instead of the macOS tool,
// and it answers with the pixels of the subject's colour, as the tool answers. The last test
// alone has the tool look. So the file is known to the pixel, the subject's soft edge too.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const {
  launchApp, closeApp, closeEditor, dismissToasts, expectSoundDocument, lacks, onMacOS14, openEditorOn, openTool, waitForEditor,
  wideStage, layersPanelAsLaunched,
} = require("./helpers/app");
const { standInForDetect } = require("./helpers/detection");
const { crop, readRaw } = require("./helpers/pixels");
const { captureElement } = require("./helpers/screenshot");
const { registerPhoto } = require("./helpers/slices");
const { stageBox } = require("./helpers/stage");
const { addSwapLut } = require("./helpers/swapLut");

// libvips keeps a file it has read open: on Windows the app then cannot write that name
// again (e2e/28-mcp-render.spec.js).
sharp.cache(false);

let ctx;
let dir;
let detection;
const inDir = (name) => path.join(dir, name);
const page = () => ctx.window;
const call = (name, ...args) => page().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const viewport = () => page().locator("[data-editor-viewport='true']");
const press = (keys) => page().keyboard.press(keys);
async function rendered() {
  await call("waitForRender");
  return state();
}

// ── The photos ───────────────────────────────────────────────────────────────

// Two subjects, each a disc with a smaller one at its shoulder, so that turned or mirrored it
// is another shape: a red one left of the middle, a blue one right of it. All over the photo
// are waves, of which a picture a pixel off is 6 levels off somewhere in the subject.
const SUBJECTS = { red: { channel: 0, at: [0.36, 0.5] }, blue: { channel: 2, at: [0.7, 0.5] } };
const RADIUS = 0.24; // of the photo's shorter side, as the waves' lengths are
const isIn = (dx, dy, r) => Math.hypot(dx, dy) < r || Math.hypot(dx - 0.75 * r, dy + 0.85 * r) < 0.4 * r;

// `grain`: squares of 3 px a little lighter and darker than the waves, lost where a picture of
// it was made smaller. `lone`: the red one alone, on a ground of one colour.
async function writePhoto(name, { width, height, orientation = null, grain = 0, lone = false }) {
  const side = Math.min(width, height);
  const wave = (v, length) => 30 * Math.sin((2 * Math.PI * v) / (length * side));
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const own = grain && (Math.floor(x / 3) + Math.floor(y / 3)) % 2 ? grain : -grain;
      pixels[i] = 80 + wave(x, 0.04) + own;
      pixels[i + 1] = 128 + 1.6 * wave(x + 2 * y, 0.08) + own;
      pixels[i + 2] = 80 + wave(y, 0.045) + own;
      const { channel } = Object.values(SUBJECTS)
        .find(({ at: [u, v] }) => isIn(x + 0.5 - u * width, y + 0.5 - v * height, RADIUS * side)) ?? {};
      if (lone && channel !== 0) pixels.set([40, 90, 120], i);
      else if (channel !== undefined) pixels[i + channel] += 110;
    }
  }
  const image = sharp(pixels, { raw: { width, height, channels: 3 } });
  await (orientation
    ? image.withMetadata({ orientation }).jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
    : image.png()).toFile(inDir(name));
  await registerPhoto(page(), inDir(name));
}

// Which pixels of a picture are the subject's, 1 or 0 each: those of its colour.
function maskOf({ data, width, height }, { channel }) {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + channel] > 135 ? 1 : 0;
  return { mask, width, height };
}
// The mask with every pixel within `by` px, across and down, of one it has.
function grown({ mask, width, height }, by) {
  const along = (from, count, length, step, next) => {
    const out = new Uint8Array(from.length);
    for (let line = 0; line < count; line++) {
      let last = -Infinity;
      for (let i = 0; i < length; i++) {
        const p = line * next + i * step;
        if (from[p]) last = i;
        if (i - last <= by) out[p] = 1;
      }
      last = Infinity;
      for (let i = length - 1; i >= 0; i--) {
        const p = line * next + i * step;
        if (from[p]) last = i;
        if (last - i <= by) out[p] = 1;
      }
    }
    return out;
  };
  return { mask: along(along(mask, height, width, 1, width), width, height, width, 1), width, height };
}
// How much of each pixel is the subject's, 0 to 255: its edge is a few px soft, as the tool's.
async function softOf({ mask, width, height }) {
  const hard = Buffer.from(mask.map((v) => v * 255));
  return sharp(hard, { raw: { width, height, channels: 1 } }).blur(1).extractChannel(0).raw().toBuffer();
}
const without = (one, other) => ({ ...one, mask: one.mask.map((v, i) => (v && !other.mask[i] ? 1 : 0)) });
const all = ({ width, height }) => ({ mask: new Uint8Array(width * height).fill(1), width, height });

// How far apart two pictures are where the mask is: the largest channel's difference of each
// pixel, the most, the least and the mean of them, and how many there are.
function apart(a, b, { mask }) {
  let [most, least, sum, count] = [0, Infinity, 0, 0];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    let off = 0;
    for (let c = 0; c < 3; c++) off = Math.max(off, Math.abs(a.data[i * 4 + c] - b.data[i * 4 + c]));
    if (off > most) most = off;
    if (off < least) least = off;
    sum += off;
    count += 1;
  }
  return { most, least, mean: sum / count, count };
}
// `photo` over `over`, as much of it in each pixel as `soft` (softOf's) says.
function blended(photo, over, soft) {
  const data = Buffer.from(over.data);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(over.data[i] + ((photo.data[i] - over.data[i]) * soft[i >> 2]) / 255);
  return { ...over, data };
}

// ── What is found ────────────────────────────────────────────────────────────

const detectButton = () => page().getByRole("button", { name: "Detect subjects", exact: true });
const placeButton = () => page().getByTestId("place-cutout");
const nameField = () => page().getByPlaceholder("Sticker name");
const foundNow = () => page().getByTestId("detected-sticker-grid").getByRole("button");
const scratchFolders = () => fs.readdirSync(dir).filter((name) => name.startsWith("afterframe-sticker-"));

// The answer to the app's question about a picture: these subjects, each in a PNG of its own as
// native/extract-sticker.swift writes them, with a pixel of room around it where the picture
// goes on.
async function answer(png, subjects) {
  const picture = await readRaw(png);
  const { width, height } = picture;
  const scratchDir = fs.mkdtempSync(inDir("afterframe-sticker-"));
  const instances = [];
  for (const [index, subject] of subjects.entries()) {
    const alpha = await softOf(maskOf(picture, SUBJECTS[subject]));
    let [x0, y0, x1, y1] = [width, height, -1, -1];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!alpha[y * width + x]) continue;
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
    }
    expect(x1, `the ${subject} subject is in what is looked at`).toBeGreaterThan(x0);
    const cut = Buffer.from(picture.data);
    for (let i = 0; i < alpha.length; i++) cut[i * 4 + 3] = alpha[i];
    const box = { left: Math.max(0, x0 - 1), top: Math.max(0, y0 - 1) };
    box.width = Math.min(width - box.left, x1 - x0 + 3);
    box.height = Math.min(height - box.top, y1 - y0 + 3);
    const absolutePath = path.join(scratchDir, `instance_${index}.png`);
    await sharp(cut, { raw: { width, height, channels: 4 } }).extract(box).png().toFile(absolutePath);
    instances.push({
      index, absolutePath, filename: path.basename(absolutePath),
      bbox: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, width: box.width, height: box.height,
    });
  }
  await detection.answer({ scratchDir, sourceWidth: width, sourceHeight: height, instances });
  return picture;
}
// Looked for on the Cut Out page, as the user does, and found. → the picture looked at
async function detect(...subjects) {
  await detectButton().click();
  const picture = await answer(await detection.asked(), subjects);
  await expect(foundNow()).toHaveCount(subjects.length);
  // Read whole, all of them: on Windows a folder does not go while one of its files is open.
  await expect.poll(() => foundNow().locator("img").evaluateAll((images) => images.every((image) => image.complete && image.naturalWidth > 0))).toBe(true);
  return picture;
}
// The subject chosen put on the photo: one step. → its layer
async function place(how = () => placeButton().click()) {
  const before = await rendered();
  await dismissToasts(page()); // a save's lies over the button
  await how();
  await expect.poll(async () => (await state()).historyIndex, { timeout: 30_000 }).toBe(before.historyIndex + 1);
  const after = await rendered();
  expect(after.leaves).toHaveLength(before.leaves.length + 1);
  const layer = after.leaves.at(-1);
  expect(after.attachedLayers.at(-1)).toBe(layer.id);
  return layer;
}

// ── The editor ───────────────────────────────────────────────────────────────

async function open(name) {
  await openEditorOn(page(), inDir(name), "inspect");
  return rendered();
}
// A box dragged around a part of the photo ({ x, y, w, h }, fractions of it as it is held) on
// the Cut Out page, which shows all of it.
async function select({ x, y, w, h }) {
  const { outputRect: o } = await rendered();
  const at = await viewport().boundingBox();
  const on = (u, v) => [at.x + o.x + u * o.width, at.y + o.y + v * o.height];
  await page().mouse.move(...on(x, y));
  await page().mouse.down();
  await page().mouse.move(...on(x + w, y + h), { steps: 8 });
  await page().mouse.up();
  await expect.poll(() => call("getStickerSelection")).toMatchObject({ w: expect.closeTo(w, 1), h: expect.closeTo(h, 1) });
}
// The photo's geometry patched ({ orient, angle, crop }), as one step; then through Crop and
// back to Properties, which fits the view to it.
async function setGeometry(patch) {
  const doc = await call("getDocument");
  Object.assign(photoIn(doc).geometry, patch);
  await call("loadDocument", doc);
  await openTool(page(), "crop");
  await openTool(page(), "inspect");
  await rendered();
}
const photoIn = ({ artboards: [board] }) => board.children.find(({ id }) => id === board.driver);

// A text on the photo from one side of the subjects to the other, on a ground of its own that
// nothing is seen through. Yellow on white, so that no letter's edge has a colour the photo
// has too. It is as wide on every photo here: its size goes by the width of what is on screen,
// which on a photo turned to its side is the height of the photo its sizes are against.
async function writeOver({ lines = 5 } = {}) {
  const doc = await call("getDocument");
  const { geometry: { orient }, source: { sid } } = photoIn(doc);
  const k = orient.q % 2 ? 1 / doc.sources[sid].s1Aspect : 1;
  await call("putLayers", [{
    id: "over", type: "text", text: Array(lines).fill("WRITTEN BEHIND IT").join("\n"), fontFamily: "Inter", fontSize: 150 * k, fontWeight: 800, tracking: 0, lineHeight: 1.2,
    textCase: "none", align: "center", fillMode: "solid", fillColor: "#ffff00", fillOpacity: 100, opacity: 100, rotation: 0, anchor: { u: 0.5, v: 0.5 },
    bgMode: "solid", bgColor: "#ffffff", bgOpacity: 100, bgPadTop: 20, bgPadRight: 60, bgPadBottom: 20, bgPadLeft: 60,
    strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0, shadow: false, shadowX: 0, shadowY: 4 * k, shadowBlur: 12 * k, glow: false, glowBlur: 24 * k,
  }]);
  await rendered();
}

// The photo with what is on it, as it is on the stage, left of the panel, and as it is saved;
// `scale`: px of it for one of the file.
let saves = 0;
async function pictures() {
  await openTool(page(), "inspect");
  await call("selectLayers", []);
  await dismissToasts(page());
  await page().mouse.move(1, 1);
  await rendered();
  await expect.poll(async () => (await call("getPlanCanvas")).settled && (await call("getLayerCanvas")).settled, { timeout: 10_000 }).toBe(true);
  // What the page has now is on the screen: the outline of what was selected can still be.
  await page().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))));
  const shot = await readRaw(await captureElement(ctx.app, page(), viewport()));
  const at = await viewport().boundingBox();
  const { clear } = await stageBox(page());
  const panel = await page().locator("[data-editor-wheel-scope='panel']").boundingBox();
  const { outputRect: o } = await state();
  const k = shot.width / at.width;
  const [left, top] = [Math.max(clear.x - at.x, o.x) * k, Math.max(0, o.y) * k].map(Math.ceil);
  const [right, bottom] = [Math.min(panel.x - at.x, o.x + o.width) * k, Math.min(at.height, o.y + o.height) * k].map(Math.floor);
  const stage = crop(shot, { x: left + 1, y: top + 1, w: right - left - 2, h: bottom - top - 2 });
  const file = inDir(`saved-${++saves}.png`);
  await call("saveAs", file);
  const saved = await readRaw(file);
  return { file, stage: { ...stage, scale: (o.width * k) / saved.width }, saved: { ...saved, scale: 1 } };
}

// Two pictures of one thing: what the GPU does not draw the same twice is this little.
function expectSame(one, other, label) {
  for (const where of ["stage", "saved"]) {
    const { most } = apart(one[where], other[where], all(one[where]));
    expect(most, `${label}, ${where}`).toBeLessThanOrEqual(2);
  }
}

// Of a picture with nothing on the photo: the pixels the red subject may have changed, and
// those well inside it. `rim`: how far from its edge it is soft, in px.
function partsOf(picture, rim) {
  const seen = maskOf(picture, SUBJECTS.red);
  return { reached: grown(seen, rim), inside: without(all(picture), grown(without(all(picture), seen), rim)) };
}
// The saved file, held to all it is: the photo where the subject is, the text around it, and
// at its edge as much of each as what was found is soft there (`soft`, for each pixel of the
// file). The subject half a pixel aside is 3 to 12 levels off, and 47 at its edge; its shape
// alone a pixel aside, 120 there.
function expectInFile({ photo, over, placed }, soft) {
  const [p, t, c] = [photo, over, placed].map(({ saved }) => saved);
  expect(apart(p, t, { mask: soft }).least, "the text is all over the subject").toBeGreaterThan(50);
  expect(soft.filter((v) => v === 255).length, "the subject is in sight").toBeGreaterThan(2000);
  expect(apart(blended(p, t, soft), c, all(p)).most, "saved: the subject over itself, and the text around it").toBeLessThanOrEqual(2);
}
// The same of the file and of the stage, of the red subject. `shape`: the photo in its own
// colours, by which it is known.
//
// `resampled`: what was looked at is not on the file's pixels (the photo is straightened, or
// was made smaller to be looked at), so the subject's edge there is up to a pixel from where
// the file's own colours have it, here and there: 12 and 16 levels in the mean were measured,
// and 47 and 54 with all of it a pixel aside.
//
// The stage shows the subject and the photo made smaller or larger, each by its own filter: up
// to 4 levels were measured, 6 in the smallest window, where a pixel of the stage is two of the
// file, and 18 for the long photo there, where it is nine. The limit is 5, under what a pixel
// makes (6), of the larger of the two. `aside`: how far the stage has the photo from where the
// file has it, in px of the file; null: the stage is not looked at.
async function expectOverItself({ photo, over, placed }, { shape = photo, resampled = false, aside = 0 } = {}) {
  const soft = await softOf(maskOf(shape.saved, SUBJECTS.red));
  if (!resampled) expectInFile({ photo, over, placed }, soft);
  for (const where of [...(resampled ? ["saved"] : []), ...(aside === null ? [] : ["stage"])]) {
    const [p, t, c] = [photo, over, placed].map((of) => of[where]);
    const { reached, inside } = partsOf(shape[where], Math.ceil(4 * p.scale) + (where === "stage" ? 1 : 0));
    const most = where === "saved" ? 2 : 5 * Math.max(1, 1 / p.scale) + 6 * aside;

    expect(apart(p, t, reached).least, `${where}: the text is all over the subject`).toBeGreaterThan(50);
    const own = apart(p, c, inside);
    expect(own.count, `${where}: the subject is in sight`).toBeGreaterThan(2000);
    expect(own.most, `${where}: the subject over itself`).toBeLessThanOrEqual(most);
    expect(apart(t, c, without(all(p), reached)).most, `${where}: around it`).toBeLessThanOrEqual(2);
    if (where === "saved") {
      const edge = without(reached, inside);
      expect(beyond(c, p, t, edge), "its edge is of these two").toBeLessThanOrEqual(3);
      expect(apart(blended(p, t, soft), c, { mask: edge.mask.map((v, i) => v && soft[i] % 255) }).mean, "its edge is where it was found").toBeLessThan(30);
    }
  }
}
// How far `one` is from what lies between two pictures where the mask is, at the most.
function beyond(one, a, b, { mask }) {
  let most = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    for (let c = i * 4; c < i * 4 + 3; c++) {
      most = Math.max(most, Math.min(a.data[c], b.data[c]) - one.data[c], one.data[c] - Math.max(a.data[c], b.data[c]));
    }
  }
  return most;
}

// Off macOS there is nothing to look for the subject with, and the photo's Cut Out is locked.
// What is found is ours to say here, and what becomes of it is the same code everywhere, and
// is looked at everywhere: the page is told of no such lack, and read again.
async function unlockCutOut() {
  await ctx.app.evaluate(({ ipcMain }) => {
    const [answer] = ipcMain.listeners("app:capabilities");
    ipcMain.removeAllListeners("app:capabilities");
    ipcMain.on("app:capabilities", (event) => {
      const told = {};
      answer(told);
      event.returnValue = { ...told.returnValue, stickerExtract: true };
    });
  });
  await page().reload();
  await expect.poll(() => page().evaluate(() => !!window.__afterframeTest?.openEditor)).toBe(true);
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "cutout-layer", catalogFixture: "empty" });
  if (lacks("stickerExtract")) await unlockCutOut();
  dir = path.join(fs.realpathSync.native(ctx.userDataDir), "photos");
  fs.mkdirSync(dir);
  await writePhoto("plain.png", { width: 1200, height: 800 });
  // 800 × 1200 as it is shown.
  await writePhoto("tagged.jpg", { width: 1200, height: 800, orientation: 6 });
  await writePhoto("long.png", { width: 5200, height: 1300, grain: 6 });
  detection = await standInForDetect(ctx.app);
});

test.afterEach(async () => {
  if (await call("getEditorOpen")) {
    await expectSoundDocument(page());
    await closeEditor(page());
  }
  await layersPanelAsLaunched(page());
});

test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

// The photo that is open; a text over the red subject; and that, found, over the text.
async function placedOverText({ box = null } = {}) {
  const photo = await pictures();
  await writeOver();
  const over = await pictures();
  await openTool(page(), "cutout");
  if (box) await select(box);
  const lookedAt = await detect("red");
  const layer = await place();
  return { photo, over, placed: await pictures(), layer, lookedAt };
}
const hide = (id, hidden = true) => call("setLayerFields", [id], { visible: !hidden });
const library = () => page().evaluate(() => window.mediaWorkspace.stickerList());
const childrenOf = async () => photoIn(await call("getDocument")).children;

test("a subject on the photo is over itself, and over the text that was there: one step, that undo takes away and redo gives back; hidden, the text is over it; it goes with the photo's crop", async () => {
  test.setTimeout(120_000);
  await open("plain.png");
  const photo = await pictures();
  await writeOver();
  const over = await pictures();

  await openTool(page(), "cutout");
  await expect(detectButton()).toBeEnabled();
  await expect(placeButton()).toHaveCount(0);
  const lookedAt = await detect("red");
  expect([lookedAt.width, lookedAt.height]).toEqual([1200, 800]);
  const { count } = await call("getLastEncode", "cutout");
  // What the button says from here on: it is there while it works, and says so.
  await expect(placeButton()).toHaveText("Place on photo");
  await placeButton().evaluate((button) => {
    window.__placeSaid = [];
    new MutationObserver(() => window.__placeSaid.push([button.textContent, button.getAttribute("aria-disabled")]))
      .observe(button, { attributes: true, childList: true, characterData: true, subtree: true });
  });
  // From the keys: the focus goes on into the panel of what was placed.
  const layer = await place(async () => {
    await placeButton().focus();
    await press("Enter");
  });
  expect(await page().evaluate(() => window.__placeSaid)).toContainEqual(["Placing…", "true"]);
  await expect(page().locator("[data-editor-panel='layer'] :focus")).toHaveCount(1);
  expect(await state()).toMatchObject({ mode: "properties", page: null, panel: "layer", selectedIds: [layer.id] });
  // First of what is on the photo, called what it is.
  const rows = (await call("getLayerTree")).filter(({ parentId }) => parentId === "photo");
  expect(rows.map(({ id, label }) => [id, label])).toEqual([[layer.id, "Cut-out"], ["over", expect.any(String)]]);
  expect(await call("getLastEncode", "cutout")).toMatchObject({ count: count + 1, format: "png" });
  // Not the library's, and nothing is left of the looking.
  expect(await library()).toEqual([]);
  await expect.poll(scratchFolders).toEqual([]);

  const placed = await pictures();
  await expectOverItself({ photo, over, placed });
  await press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).leaves.map(({ id }) => id)).toEqual(["over"]);
  expectSame(await pictures(), over, "undone");
  await press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await state()).leaves.map(({ id }) => id)).toEqual(["over", layer.id]);
  expectSame(await pictures(), placed, "redone");
  // Taken away, and that undone: its pixels are kept for it.
  await call("selectLayers", [layer.id]);
  expect((await rendered()).selectedIds).toEqual([layer.id]); // the keys go by what is on screen
  await press("Backspace");
  await expect.poll(async () => (await state()).leaves.map(({ id }) => id)).toEqual(["over"]);
  await press("ControlOrMeta+z");
  await expect.poll(async () => (await state()).leaves.map(({ id }) => id)).toEqual(["over", layer.id]);
  expectSame(await pictures(), placed, "taken away and back");
  await hide(layer.id);
  expectSame(await pictures(), over, "hidden");
  await hide(layer.id, false);

  await setGeometry({ crop: { cx: 0.42, cy: 0.5, w: 0.65, h: 0.7 } });
  const cropped = { placed: await pictures() };
  await hide(layer.id);
  cropped.over = await pictures();
  await hide("over");
  cropped.photo = await pictures();
  expect([cropped.photo.saved.width, cropped.photo.saved.height]).toEqual([780, 560]);
  await expectOverItself(cropped);
});

test("on a photo with a LUT it has the photo's look, once and as strong; the crop goes through it", async () => {
  test.skip(lacks("lut"), "this build has no LUTs");
  test.setTimeout(120_000);
  await addSwapLut(page(), ctx.userDataDir);

  await open("plain.png");
  // What is found is then against the picture's left and upper edge, where its PNG has no room.
  await setGeometry({ crop: { cx: 0.68, cy: 0.66, w: 0.6, h: 0.6 } });
  const shape = await pictures();
  await openTool(page(), "lut");
  await call("refreshLuts");
  await page().locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Swap']").click();
  // Not at half: the two would be the same then, and so if it were done twice.
  await page().getByTestId("lut-strength").fill("75");
  await expect.poll(async () => {
    const { lut, gradedReady } = await call("getLutState");
    return gradedReady && lut.strength;
  }, { timeout: 15_000 }).toBe(0.75);
  const seen = await placedOverText();
  expect(apart(shape.saved, seen.photo.saved, maskOf(shape.saved, SUBJECTS.red)).least, "the LUT is seen").toBeGreaterThan(20);
  await expectOverItself(seen, { shape });
});

test("on a photo turned by its tag, turned and mirrored by the user, one found in a box is over itself", async () => {
  test.setTimeout(120_000);
  await open("tagged.jpg");
  await setGeometry({ orient: { q: 1, flop: true } });
  const seen = await placedOverText({ box: { x: 0.35, y: 0.1, w: 0.55, h: 0.75 } });
  expect(seen.lookedAt.width).toBeLessThan(0.6 * 1200);
  await expectOverItself(seen);
});

test("on a straightened, cropped photo too, and it is there again, in its place, when the saved file is opened with its edit", async () => {
  test.setTimeout(120_000);
  await open("plain.png");
  await setGeometry({ angle: 7, crop: { cx: 0.45, cy: 0.5, w: 0.75, h: 0.75 } });
  const { layer, ...seen } = await placedOverText();
  // A save turns a straightened photo about a point up to a pixel of it away from the crop's
  // middle, which the stage turns it about (renderPlan.js, cutOf): on the stage the subject,
  // cut on the save's pixels, is that much aside.
  await expectOverItself(seen, { resampled: true, aside: 1 });
  const node = (await childrenOf()).at(-1);
  expect(node.source.kind).toBe("blob");
  await closeEditor(page());

  const row = (await page().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 })))
    .find(({ image_path: file }) => path.basename(file) === path.basename(seen.placed.file));
  const { doc } = await page().evaluate((id) => window.mediaWorkspace.getEditRecipe(id), row.asset_id);
  expect(JSON.stringify(doc)).not.toContain("data:");
  expect(await call("openEditor", row, { from: "original" })).toEqual({ opened: true, editing: "original", reason: null, via: null });
  await waitForEditor(page(), { preview: true });
  const again = (await childrenOf()).at(-1);
  expect({ ...again, source: null }).toEqual({ ...node, source: null });
  expect(again.id).toBe(layer.id);
  expectSame(await pictures(), seen.placed, "opened again");
});

test("on a photo longer than the picture that is looked at it is as sharp as the photo", async () => {
  test.setTimeout(120_000);
  await wideStage(page());
  await open("long.png");
  const { layer, lookedAt, ...seen } = await placedOverText();
  expect(lookedAt.width).toBe(4096);
  // In the photo's own pixels: the subject is 671 of them wide, 529 in what was looked at.
  expect(layer.natural.w).toBeGreaterThan(660);
  await expectOverItself(seen, { resampled: true });
});

test("a turn, a mirror, another angle and another photo take away what was found, and the box; another crop leaves both, and it is over itself all the same", async () => {
  test.setTimeout(120_000);
  // All of the red subject is in it as the photo is held first, and some of it later.
  const BOX = { x: 0.14, y: 0.36, w: 0.74, h: 0.56 };
  await open("plain.png");
  for (const patch of [
    { orient: { q: 1, flop: false } }, { orient: { q: 1, flop: true } },
    { angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.8, h: 0.8 } },
  ]) await setGeometry(patch);
  await writeOver({ lines: 11 }); // the photo is upright now
  await setGeometry({ crop: { cx: 0.5, cy: 0.45, w: 0.7, h: 0.6 } });
  await openTool(page(), "cutout");
  await select(BOX);
  const box = await call("getStickerSelection");
  await detect("red");
  const undo = async () => {
    const { historyIndex } = await rendered();
    await press("ControlOrMeta+z");
    await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex - 1);
    await rendered();
  };
  const nothing = async () => {
    await expect(foundNow()).toHaveCount(0);
    await expect(detectButton()).toBeEnabled();
    expect(await call("getStickerSelection")).toBeNull();
    await expect.poll(scratchFolders).toEqual([]);
  };

  await undo(); // the crop
  await expect(foundNow()).toHaveCount(1);
  expect(await call("getStickerSelection")).toEqual(box);
  // Where it is was said by what was looked at, not by what would be now: the crop.
  await page().locator("[data-editor-wheel-scope='panel']").getByRole("button", { name: "Clear", exact: true }).click();
  expect(await call("getStickerSelection")).toBeNull();
  await expect(foundNow()).toHaveCount(1);
  const layer = await place();
  const placed = await pictures();
  await hide(layer.id);
  const over = await pictures();
  await hide("over");
  await expectOverItself({ photo: await pictures(), over, placed }, { resampled: true, aside: null });
  for (let step = 0; step < 4; step++) await undo(); // the two hidden, the subject, the text

  await openTool(page(), "cutout");
  await detect("red");
  await undo(); // the angle
  await nothing();
  await select(BOX);
  await detect("red");
  await undo(); // the mirror
  await nothing();
  // One still looked for: its answer is nobody's.
  await detectButton().click();
  const png = await detection.asked();
  await undo(); // the turn
  await answer(png, ["red"]);
  await nothing();
  await select(BOX);
  await detect("red");
  await call("openEditor", inDir("tagged.jpg"));
  await expect(page().locator(".editor-header-title")).toContainText("tagged.jpg");
  await waitForEditor(page(), { preview: true });
  await openTool(page(), "cutout");
  await nothing();
});

test("one still being cut out when the photo is turned is not put on it, whether the turn is on screen by then or not", async () => {
  test.setTimeout(120_000);
  await open("plain.png");
  const turned = await call("getDocument");
  photoIn(turned).geometry.orient = { q: 1, flop: false };
  for (const onScreen of [true, false]) {
    await openTool(page(), "cutout");
    await detect("red");
    const { historyIndex } = await rendered();
    // Its pixels are there, and before the panel has them the photo is turned: with that on
    // screen first, or not yet, as where a repaint that comes back changes it.
    await page().evaluate(([doc, waits]) => {
      const { readAsDataURL } = FileReader.prototype;
      window.__handedOn = new Promise((done) => {
        FileReader.prototype.readAsDataURL = function (blob) {
          FileReader.prototype.readAsDataURL = readAsDataURL;
          const { onload } = this;
          this.onload = async (event) => {
            const shown = window.__afterframeTest.loadDocument(doc);
            if (waits) await shown;
            onload.call(this, event);
            setTimeout(done);
          };
          readAsDataURL.call(this, blob);
        };
      });
    }, [turned, onScreen]);
    await placeButton().click();
    await page().evaluate(() => window.__handedOn);
    expect(await rendered()).toMatchObject({ historyIndex: historyIndex + 1, leaves: [], page: "cutout" });
    expect(await childrenOf()).toEqual([]);
    await expect(foundNow()).toHaveCount(0);
    await press("ControlOrMeta+z");
    await expect.poll(async () => (await state()).historyIndex).toBe(historyIndex);
  }
});

test("each of several has a name of its own for the library until one is given, and is a cut-out on the photo; one saved to the library as the page is left is in it", async () => {
  test.setTimeout(120_000);
  await open("plain.png");
  await openTool(page(), "cutout");
  await detect("red", "blue");
  await expect(nameField()).toHaveValue("plain 1");
  await foundNow().nth(1).click();
  await expect(nameField()).toHaveValue("plain 2");
  await place();
  const [node] = await childrenOf();
  expect(node.name).toBe("Cut-out");
  expect(node.anchor.u).toBeGreaterThan(0.6); // the blue one
  expect(await library()).toEqual([]);

  await openTool(page(), "cutout");
  await detect("red", "blue");
  await nameField().fill("Mine");
  await foundNow().nth(1).click();
  await expect(nameField()).toHaveValue("Mine");
  // Its PNG is read only once the panel has gone, and is still there then.
  await page().evaluate(() => {
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    const held = [];
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      ...src,
      set(url) {
        if (String(url).includes("afterframe-sticker-")) held.push(() => src.set.call(this, url));
        else src.set.call(this, url);
      },
    });
    window.__readHeld = () => {
      Object.defineProperty(HTMLImageElement.prototype, "src", src);
      held.forEach((read) => read());
      return held.length;
    };
  });
  await page().getByRole("button", { name: "Save sticker", exact: true }).click();
  await openTool(page(), "inspect");
  await expect(foundNow()).toHaveCount(0);
  await rendered();
  expect(await library()).toEqual([]);
  expect(scratchFolders()).toHaveLength(1);
  expect(await page().evaluate(() => window.__readHeld())).toBe(1);
  await expect(page().getByTestId("toast-card").filter({ hasText: "Sticker saved" })).toBeVisible({ timeout: 15_000 });
  expect(await library()).toMatchObject([{ name: "Mine", instanceIndex: 1 }]);
  await expect.poll(scratchFolders).toEqual([]);
  expect((await state()).leaves).toHaveLength(1);
});

// The one that says that what this spec answers with is what the tool does. What it finds is
// its own to say, and another on another macOS: the file is held to that.
test("one the tool itself found is over itself", async () => {
  test.skip(!onMacOS14() || lacks("stickerExtract"), "needs macOS 14+ and a build with extract-sticker");
  test.setTimeout(180_000);
  // How much of each pixel of what was looked at the first one it found has: its PNG put where
  // its pixels are that picture's.
  const softOfFirst = async ({ scratchDir, instances: [{ bbox, absolutePath }] }) => {
    const [picture, cut] = await Promise.all([path.join(scratchDir, "input.png"), absolutePath].map(readRaw));
    const at = { x: Math.max(0, bbox.x - 1), y: Math.max(0, bbox.y - 1), w: cut.width, h: cut.height };
    const whole = Uint8Array.from({ length: cut.width * cut.height }, (_, i) => (cut.data[i * 4 + 3] === 255 ? 1 : 0));
    expect(apart(crop(picture, at), cut, { mask: whole }).most, "its PNG begins a pixel before what is seen of it").toBeLessThanOrEqual(1);
    const soft = Buffer.alloc(picture.width * picture.height);
    for (let y = 0; y < at.h; y++) for (let x = 0; x < at.w; x++) soft[(at.y + y) * picture.width + at.x + x] = cut.data[(y * at.w + x) * 4 + 3];
    return soft;
  };
  await writePhoto("lifted.png", { width: 1200, height: 800, lone: true });
  await open("lifted.png");
  const photo = await pictures();
  await writeOver();
  const over = await pictures();
  await openTool(page(), "cutout");
  await detectButton().click();
  const found = await detection.ask(); // the first time it loads the model
  await expect(foundNow().first()).toBeVisible();
  const soft = await softOfFirst(found);
  await place();
  expectInFile({ photo, over, placed: await pictures() }, soft);
});
