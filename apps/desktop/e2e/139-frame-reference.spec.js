// What a template puts on the photo, in the saved file: its wash is over the photo and
// neither over the margin nor over the text the user has there, and its own text is
// where the template has it. Taken before frames are laid out by the document (D4 in
// docs/edit-document.md), and to hold through that.
//
// In numbers: a picture to compare with would be another on every system, by its glyphs.
// Where things have to be is worked out here, from what the template states
// (frameTemplates.js) and the photo's size. The photos are grey, and no larger than the
// preview, where a frame is laid out: a fraction of one is the same pixels in the file.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { launchApp, closeApp, closeEditor, openEditorOn, expectSoundDocument } = require("./helpers/app");

const GREY = 128;
const PLAIN = { width: 1200, height: 800 };
const CAMERA = { width: 2100, height: 1400 };
const CAMERA_EXIF = {
  IFD0: { Make: "Canon", Model: "Canon EOS R6m2" },
  IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" },
};

let app, window, userDataDir, tmp;
const photos = {}; // as the catalog has them
const hook = (name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => hook("getState");

async function writePhoto(name, { width, height }, exif = null) {
  const file = path.join(tmp, `${name}.jpg`);
  let image = sharp({ create: { width, height, channels: 3, background: { r: GREY, g: GREY, b: GREY } } });
  if (exif) image = image.withExif(exif);
  await image.jpeg({ quality: 95 }).toFile(file);
  // In the catalog, so the editor may read it, and has its camera.
  await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  await expect.poll(async () => {
    photos[name] = await window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
    return !!photos[name]?.asset_id && (!exif || !!photos[name].image_metadata?.camera_model);
  }, { timeout: 20_000 }).toBe(true);
}

// The saved file, a PNG, which loses nothing: at(x, y) => [r, g, b], in its pixels.
async function save(name) {
  await hook("waitForRender");
  const file = path.join(tmp, `${name}.png`);
  await hook("saveAs", file); // the save waits for the texts' fonts itself
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  const { data, info } = await sharp(file).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => {
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { width: info.width, height: info.height, at };
}

// The first few pixels of `box` that are not exactly `colour`.
function otherThan(colour, { at }, { left, top, right, bottom }) {
  const other = [];
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right && other.length < 5; x++) {
      const pixel = at(x, y);
      if (pixel.some((v, i) => v !== colour[i])) other.push(`${x}, ${y}: ${pixel}`);
    }
  }
  return other;
}

test.beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-frame-reference-")));
  ({ app, window, userDataDir } = await launchApp({ testName: "frame-reference" }));
  await writePhoto("plain", PLAIN);
  await writePhoto("camera", CAMERA, CAMERA_EXIF);
});

test.afterEach(async () => {
  await expectSoundDocument(window);
  await closeEditor(window);
});

test.afterAll(async () => {
  if (app) await closeApp(app, userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ── The wash ─────────────────────────────────────────────────────────────────

// On a photo without a camera overlay-exif is its wash alone: black on the bottom 32% of
// the photo, from clear at the top of that to half at the photo's foot.
const WASH_TOP = Math.round((1 - 0.32) * PLAIN.height);
const WASH_FOOT = 0.5;
// How far a row may be off, in levels of 255. Its opacity and its grey are each rounded to
// a level, and half is not a whole one: one level together, and a half more for another
// rasteriser.
const LEVELS = 1.5;
const MARGIN = 0.25; // of the short edge

// A text of the user's in the wash, in a box of one colour. The padding above and below
// the line is as high as the text's size, so that much of the box is where it is whatever
// its glyphs are.
const BOX_COLOUR = [208, 32, 144];
const BOX_SIZE = 40; // px, the line's 1.2 of it
const BOX_LINE = 48;
const BOX_Y = 688;
const BOX = {
  id: "mine", type: "text", text: "Mine", x: 0.5, y: BOX_Y / PLAIN.height, rotation: 0, opacity: 100, zPosition: 1,
  fontFamily: "Plus Jakarta Sans", fontSize: (BOX_SIZE * 1920) / PLAIN.width, fontWeight: 400, lineHeight: BOX_LINE / BOX_SIZE,
  align: "center", fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100,
  bgMode: "solid", bgColor: "#d02090", bgOpacity: 100, bgPadTop: 100, bgPadRight: 100, bgPadBottom: 100, bgPadLeft: 100,
  strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false,
};

test("a template's wash is over the photo, and neither over the margin nor over the user's text", async () => {
  await openEditorOn(window, photos.plain, "text");
  // There before the template, whose wash has to come under it all the same.
  await hook("setTestLayers", [BOX]);
  await expect.poll(async () => (await state()).layers.map((l) => l.id)).toEqual([BOX.id]);
  await hook("applyFramePreset", "overlay-exif");
  await expect.poll(async () => (await state()).layers.map((l) => l.presetKey ?? l.id).sort()).toEqual([BOX.id, "scrim"]);
  await expect.poll(async () => (await state()).tool).toBe("frame");

  // The template would take a margin of before away. It makes the background black, on
  // which a wash in the margin would not be seen.
  await hook("setPad", { bottom: MARGIN });
  await expect.poll(async () => (await state()).canvasPad?.bottom).toBe(MARGIN);
  await window.locator('[data-bg-color="#ffffff"]').click();
  await expect.poll(async () => (await state()).canvasBg?.color).toBe("#ffffff");

  const { width, height } = PLAIN;
  const saved = await save("wash");
  expect([saved.width, saved.height]).toEqual([width, height * (1 + MARGIN)]);

  // Each row's mean, over the outer eighths, which the text does not reach.
  const off = [];
  for (let y = 0; y < height; y++) {
    const down = Math.max(0, (y + 0.5 - WASH_TOP) / (height - WASH_TOP));
    const grey = GREY * (1 - WASH_FOOT * down);
    const sums = [0, 0, 0];
    for (let x = 0; x < width / 8; x++) {
      for (const column of [x, width - 1 - x]) saved.at(column, y).forEach((v, i) => { sums[i] += v; });
    }
    const means = sums.map((sum) => sum / (width / 4));
    if (means.some((mean) => Math.abs(mean - grey) > LEVELS)) {
      off.push(`${y}: ${means.map((mean) => mean.toFixed(1))}, not ${grey.toFixed(1)}`);
    }
  }
  expect(off).toEqual([]);

  const margin = { left: 0, top: height, right: width, bottom: saved.height };
  expect(otherThan([255, 255, 255], saved, margin), "the margin").toEqual([]);

  // Two px in from the edges of the box and of the line. The box is wider than its padding.
  const across = { left: width / 2 - BOX_SIZE + 2, right: width / 2 + BOX_SIZE - 2 };
  const half = BOX_LINE / 2;
  const above = { ...across, top: BOX_Y - half - BOX_SIZE + 2, bottom: BOX_Y - half - 2 };
  const below = { ...across, top: BOX_Y + half + 2, bottom: BOX_Y + half + BOX_SIZE - 2 };
  expect(otherThan(BOX_COLOUR, saved, above), "the text's box, above the line").toEqual([]);
  expect(otherThan(BOX_COLOUR, saved, below), "the text's box, below the line").toEqual([]);
});

// ── The template's text ──────────────────────────────────────────────────────

// What sizes and insets of a template are fractions of: 1.5 short edges, this photo's width.
const UNIT = 1.5 * CAMERA.height;

// What two templates without margins state of their texts at the photo's foot: what is
// pinned across, and how far in; how far down the photo the middle line is; the size.
// `from` and `to`: the part of the photo's width each has to itself. `tall`: from the
// lowest to the highest of its letters, of the size, as the font has them; it comes with
// the app, so on every system.
const TEXTS = {
  "overlay-exif": [
    { key: "exif", h: "center", v: 0.94, size: 0.016, tall: 0.96, from: 0, to: 1 },
  ],
  "overlay-corners": [
    { key: "model", h: "left", inset: 0.05, v: 0.93, size: 0.02, tall: 0.72, from: 0, to: 0.5 },
    { key: "exif", h: "right", inset: 0.05, v: 0.93, size: 0.014, tall: 0.89, from: 0.5, to: 1 },
  ],
};
// Both of the text's size, which is 29 px or more. How far the ink may be off its place:
// up to a tenth is the font's, the room beside a line's first and last letter and what its
// letters reach further on one side of the middle line; a tenth, 3 px, is for what the
// layout and a rasteriser round.
const PLACE = 0.2;
// And off its height: a rasteriser rounds both ends.
const TALL = 0.1;

// The box of the text's ink, in the photo's foot. Only the text is near white there: the
// grey is dark under the wash, the text's shadow is black, the logo is further up.
function inkBox({ at }, { from, to }) {
  const { width, height } = CAMERA;
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (let y = 0.9 * height; y < height; y++) {
    for (let x = from * width; x < to * width; x++) {
      if (Math.min(...at(x, y)) < 150) continue;
      box.left = Math.min(box.left, x);
      box.top = Math.min(box.top, y);
      box.right = Math.max(box.right, x + 1);
      box.bottom = Math.max(box.bottom, y + 1);
    }
  }
  return box;
}

for (const [template, texts] of Object.entries(TEXTS)) {
  test(`a template's text is where the template has it: ${template}`, async () => {
    const { width, height } = CAMERA;
    await openEditorOn(window, photos.camera, "frame");
    await hook("applyFramePreset", template);
    await expect.poll(async () => (
      (await state()).layers.filter((l) => l.fromPreset && l.type === "text").map((l) => l.presetKey)
    ), { timeout: 15_000 }).toEqual(expect.arrayContaining(texts.map(({ key }) => key)));

    const saved = await save(template);
    expect([saved.width, saved.height]).toEqual([width, height]);
    for (const { key, h, inset, v, size, tall, from, to } of texts) {
      const { left, top, right, bottom } = inkBox(saved, { from, to });
      const ink = `the ink of ${key}, ${left}..${right} across and ${top}..${bottom} down`;
      const em = size * UNIT;
      const [at, pinned] = {
        left: [left, inset * UNIT],
        center: [(left + right) / 2, width / 2],
        right: [right, width - inset * UNIT],
      }[h];
      expect(Math.abs(at - pinned), `${ink}: ${h} at ${pinned}`).toBeLessThan(PLACE * em);
      expect(Math.abs((top + bottom) / 2 - v * height), `${ink}: the middle at ${v * height}`).toBeLessThan(PLACE * em);
      expect(Math.abs((bottom - top) / em - tall), `${ink}: ${tall} of ${em} px tall`).toBeLessThan(TALL);
    }
  });
}
