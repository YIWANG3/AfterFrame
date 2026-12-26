// A text on a straightened photo is as sharp in a file saved smaller as on any other. The text
// is upright, but a straightened photo at a scale is turned one way and back the other, which
// left the last digits of a turn: the text's picture was then drawn between two pixels of the
// file, blended, a little soft (affine.turnOf in shared/editGeometry.mjs).
//
// Held by saving the text twice, two fifths of a pixel apart: on whole pixels its letters are
// the same pixels in both files, a whole pixel apart at most; blended, they are not.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, expectSoundDocument } = require("./helpers/app");
const { putLayers } = require("./helpers/document");
const { readRaw, bestOffset, difference } = require("./helpers/pixels");

const W = 1600;
const H = 1000;
const LONG_EDGE = 800;
// The box, of the photo; and the angles it is turned by. Which angles left the digits goes by
// the size of the file: at this one 2°, 4° and 6° did (and 3°, 7° and 10° did not).
const CROP = { cx: 0.5, cy: 0.5, w: 0.6, h: 0.6 };
const ANGLES = [2, 4, 6];
let ctx;
let tmp;

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);

const textAt = (x) => ({
  id: "words", type: "text", text: "Harbour 1/250", fontFamily: "Inter", fontSize: 64, fontWeight: 400, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
  fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, bgMode: "none",
  strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0,
  shadow: false, shadowColor: "#000000", shadowX: 0, shadowY: 2, shadowBlur: 8, shadowOpacity: 60,
  anchor: { u: x, v: 0.5 },
});

// The photo turned by `angle` in the box, saved with a long edge of LONG_EDGE.
async function straighten(angle) {
  const doc = await call("getDocument");
  const [board] = doc.artboards;
  const photo = board.children.find(({ id }) => id === "photo");
  photo.geometry = { ...photo.geometry, angle, crop: CROP };
  board.export = { ...board.export, scale: { mode: "long-edge", px: LONG_EDGE } };
  await call("loadDocument", doc);
  expect((await call("getState")).photo.geometry.angle).toBe(angle);
}

async function saved(name, x) {
  await putLayers(ctx.window, [textAt(x)]);
  const file = path.join(tmp, `${name}.png`);
  await call("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  return readRaw(file);
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-straight-text-"));
  // One colour all over, so that what differs is the text.
  const photo = path.join(tmp, "plain.png");
  await sharp({ create: { width: W, height: H, channels: 3, background: "#303840" } }).png().toFile(photo);
  ctx = await launchApp({ testName: "straight-text-sharp" });
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await openEditorOn(ctx.window, photo, "inspect");
});

test.afterEach(async () => {
  await expectSoundDocument(ctx.window);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

for (const angle of ANGLES) {
  test(`a text on a photo straightened by ${angle}° is saved on whole pixels in a smaller file`, async () => {
    await straighten(angle);
    // Two fifths of a pixel of the file, as a share of the photo's width.
    const apart = 0.4 / (LONG_EDGE / CROP.w);
    const [one, other] = [await saved(`${angle}-one`, 0.5), await saved(`${angle}-other`, 0.5 + apart)];
    expect([one.width, one.height]).toEqual([LONG_EDGE, 500]);
    let white = 0;
    for (let i = 0; i < one.data.length; i += 4) if (one.data[i] > 240) white += 1;
    expect(white).toBeGreaterThan(500);
    const { dx, dy } = bestOffset(one, other, 1);
    expect(difference(one, other, { dx, dy }).max, `${dx}, ${dy} apart`).toBeLessThanOrEqual(1);
  });
}
