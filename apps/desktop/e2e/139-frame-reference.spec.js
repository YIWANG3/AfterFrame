// What a template puts on the photo, in the saved file: its wash is over the photo and
// neither over the margins nor over the text the user has there, and its own text is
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
const { putLayers } = require("./helpers/document");

const GREY = 128;
// Both ways up: the short edge, which a frame is measured by, is the height of one and the
// width of the other, so a measure taken from the wrong edge is right on one of them only.
const PLAIN = { landscape: { width: 1200, height: 800 }, portrait: { width: 800, height: 1200 } };
const CAMERA = { landscape: { width: 2100, height: 1400 }, portrait: { width: 1500, height: 2000 } };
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
  for (const [shape, size] of Object.entries(PLAIN)) await writePhoto(`plain-${shape}`, size);
  for (const [shape, size] of Object.entries(CAMERA)) await writePhoto(`camera-${shape}`, size, CAMERA_EXIF);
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
const WASH_HEIGHT = 0.32;
const WASH_FOOT = 0.5;
// How far a row may be off, in levels of 255. Its opacity is rounded to a level, up to a
// quarter of one on this grey, and its grey to another half; the rest is for another
// rasteriser.
const LEVELS = 1;
// Of the short edge, each its own, and whole pixels of these photos.
const MARGINS = { top: 0.1, right: 0.05, bottom: 0.25, left: 0.15 };
const WHITE = [255, 255, 255];

// A text of the user's in the wash, in a box of one colour. The padding above and below
// the line is as high as the text's size, so that much of the box is where it is whatever
// its glyphs are.
const BOX_COLOUR = [208, 32, 144];
const BOX_SIZE = 40; // px, the line's 1.2 of it
const BOX_LINE = 48;
const BOX_DOWN = 0.86; // of the photo's height
const boxOn = ({ width }) => ({
  id: "mine", type: "text", text: "Mine", anchor: { u: 0.5, v: BOX_DOWN }, rotation: 0, opacity: 100,
  fontFamily: "Plus Jakarta Sans", fontSize: (BOX_SIZE * 1920) / width, fontWeight: 400, lineHeight: BOX_LINE / BOX_SIZE,
  align: "center", fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100,
  bgMode: "solid", bgColor: "#d02090", bgOpacity: 100, bgPadTop: 100, bgPadRight: 100, bgPadBottom: 100, bgPadLeft: 100,
  strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false,
});

for (const [shape, { width, height }] of Object.entries(PLAIN)) {
  test(`a template's wash is over the photo, and neither over the margins nor over the user's text: ${shape}`, async () => {
    await openEditorOn(window, photos[`plain-${shape}`], "inspect");
    // There before the template, whose wash has to come under it all the same.
    const mine = boxOn({ width });
    await putLayers(window, [mine]);
    await expect.poll(async () => (await state()).leaves.map((l) => l.id)).toEqual([mine.id]);
    await hook("applyFramePreset", "overlay-exif");
    await expect.poll(async () => (await state()).leaves.map((l) => l.element ?? l.id).sort()).toEqual([mine.id, "scrim"]);
    await expect.poll(async () => (await state()).panel).toBe("artboard");

    // The template would take margins of before away. It makes the background black, on
    // which a wash in the margins would not be seen.
    await hook("setPad", MARGINS);
    await expect.poll(async () => (await state()).board.size.pad).toMatchObject(MARGINS);
    await window.locator('[data-bg-color="#ffffff"]').click();
    await expect.poll(async () => (await state()).board.fill?.color).toBe("#ffffff");

    const saved = await save(`wash-${shape}`);
    const short = Math.min(width, height);
    const px = Object.fromEntries(Object.entries(MARGINS).map(([side, margin]) => [side, Math.round(margin * short)]));
    expect([saved.width, saved.height]).toEqual([px.left + width + px.right, px.top + height + px.bottom]);
    const photo = { left: px.left, top: px.top, right: px.left + width, bottom: px.top + height };

    // Each row's mean, over the outer eighths, which the text does not reach.
    const off = [];
    const washTop = Math.round((1 - WASH_HEIGHT) * height);
    for (let y = 0; y < height; y++) {
      const down = Math.max(0, (y + 0.5 - washTop) / (height - washTop));
      const grey = GREY * (1 - WASH_FOOT * down);
      const sums = [0, 0, 0];
      for (let x = 0; x < width / 8; x++) {
        for (const column of [photo.left + x, photo.right - 1 - x]) {
          saved.at(column, photo.top + y).forEach((v, i) => { sums[i] += v; });
        }
      }
      const means = sums.map((sum) => sum / (width / 4));
      if (means.some((mean) => Math.abs(mean - grey) > LEVELS)) {
        off.push(`${y}: ${means.map((mean) => mean.toFixed(1))}, not ${grey.toFixed(1)}`);
      }
    }
    expect(off).toEqual([]);

    const margins = {
      above: { left: 0, top: 0, right: saved.width, bottom: photo.top },
      below: { left: 0, top: photo.bottom, right: saved.width, bottom: saved.height },
      left: { left: 0, top: photo.top, right: photo.left, bottom: photo.bottom },
      right: { left: photo.right, top: photo.top, right: saved.width, bottom: photo.bottom },
    };
    for (const [side, strip] of Object.entries(margins)) {
      expect(otherThan(WHITE, saved, strip), `the margin, ${side}`).toEqual([]);
    }

    // Two px in from the edges of the box and of the line. The box is wider than its padding.
    const middle = { x: photo.left + width / 2, y: photo.top + Math.round(BOX_DOWN * height) };
    const across = { left: middle.x - BOX_SIZE + 2, right: middle.x + BOX_SIZE - 2 };
    const half = BOX_LINE / 2;
    const above = { ...across, top: middle.y - half - BOX_SIZE + 2, bottom: middle.y - half - 2 };
    const below = { ...across, top: middle.y + half + 2, bottom: middle.y + half + BOX_SIZE - 2 };
    expect(otherThan(BOX_COLOUR, saved, above), "the text's box, above the line").toEqual([]);
    expect(otherThan(BOX_COLOUR, saved, below), "the text's box, below the line").toEqual([]);
  });
}

// ── The template's text ──────────────────────────────────────────────────────

// What sizes and insets of a template are fractions of, in short edges: the landscape's
// width too, but neither edge of the portrait.
const UNIT = 1.5;

// What two templates without margins put on the photo, all of it, and what they state of
// their texts at its foot: what is pinned across, and how far in; how far down the photo
// the middle line is; the size. `from` and `to`: the part of the photo's width each has to
// itself. `ink`: where the line's letters are by the font's outlines, of the size: how far
// right of where it is pinned, how far below the middle line, and how tall from the lowest
// to the highest. The font comes with the app, so on every system. `lightest`: 92 in 100 of
// white over the washed grey is 241 at most; twice, or at 100, it would be 254 or more.
// `down` is where the page puts the line (R5's C1: the file's text is laid out as the
// stage's): 0.076 lower than a canvas's "middle" baseline put it before, the font's (Outfit,
// hhea ascent 1.0, descent 0.26) half its ascent less its descent, 0.37, against the two
// scaled to add up to the size, 0.294. Measured below the middle line, before C1 and from
// it (landscape, portrait): overlay-exif's exif 0.015, 0.014 and 0.074, 0.069; the model
// -0.071, -0.067 and 0, 0.011; overlay-corners' exif -0.017, -0.048 and 0.017, 0.032.
const TEMPLATES = {
  "overlay-exif": {
    layers: ["exif", "logo", "scrim"],
    texts: [
      { key: "exif", h: "center", v: 0.94, size: 0.016, ink: { right: -0.02, down: 0.01 + 0.076, tall: 0.96 }, from: 0, to: 1, lightest: 247 },
    ],
  },
  // Without its date, which this photo has none of.
  "overlay-corners": {
    layers: ["exif", "logo", "model", "scrim"],
    texts: [
      { key: "model", h: "left", inset: 0.05, v: 0.93, size: 0.02, ink: { right: 0.05, down: -0.06 + 0.076, tall: 0.72 }, from: 0, to: 0.5 },
      { key: "exif", h: "right", inset: 0.05, v: 0.93, size: 0.014, ink: { right: -0.05, down: -0.02 + 0.076, tall: 0.89 }, from: 0.5, to: 1 },
    ],
  },
};
// How far the ink may be off its place and its height, of the text's size, which is 29 px
// or more: 3 px, for what the layout and a rasteriser round, and no more than 5. The same
// from R5's C1: the line moved, not how exactly its ink is found.
const OFF = 0.1;

// The box of the text's ink, in the photo's foot, and its lightest value. Only the text is
// near white there: the grey is dark under the wash, the text's shadow is black, the logo
// is further up.
function inkBox({ width, height, at }, { from, to }) {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity, light: 0 };
  for (let y = 0.9 * height; y < height; y++) {
    for (let x = from * width; x < to * width; x++) {
      const pixel = at(x, y);
      if (Math.min(...pixel) < 150) continue;
      box.left = Math.min(box.left, x);
      box.top = Math.min(box.top, y);
      box.right = Math.max(box.right, x + 1);
      box.bottom = Math.max(box.bottom, y + 1);
      box.light = Math.max(box.light, ...pixel);
    }
  }
  return box;
}

for (const [template, { layers, texts }] of Object.entries(TEMPLATES)) {
  for (const [shape, { width, height }] of Object.entries(CAMERA)) {
    test(`a template's text is where the template has it: ${template}, ${shape}`, async () => {
      await openEditorOn(window, photos[`camera-${shape}`], "artboard");
      await hook("applyFramePreset", template);
      await expect.poll(async () => (
        (await state()).leaves.filter((l) => l.kind !== "attached").map((l) => l.element).sort()
      ), { timeout: 15_000 }).toEqual(layers);

      const saved = await save(`${template}-${shape}`);
      expect([saved.width, saved.height]).toEqual([width, height]);
      const unit = UNIT * Math.min(width, height);
      for (const { key, h, inset, v, size, ink, from, to, lightest } of texts) {
        const { left, top, right, bottom, light } = inkBox(saved, { from, to });
        const its = `the ink of ${key}, ${left}..${right} across and ${top}..${bottom} down`;
        const em = size * unit;
        const [at, pinned] = {
          left: [left, inset * unit],
          center: [(left + right) / 2, width / 2],
          right: [right, width - inset * unit],
        }[h];
        const across = pinned + ink.right * em;
        const down = v * height + ink.down * em;
        expect(Math.abs(at - across), `${its}: ${h} at ${across}`).toBeLessThan(OFF * em);
        expect(Math.abs((top + bottom) / 2 - down), `${its}: the middle at ${down}`).toBeLessThan(OFF * em);
        expect(Math.abs(bottom - top - ink.tall * em), `${its}: ${ink.tall * em} px tall`).toBeLessThan(OFF * em);
        if (lightest) expect(light, `${its}: its lightest`).toBeLessThan(lightest);
      }
    });
  }
}
