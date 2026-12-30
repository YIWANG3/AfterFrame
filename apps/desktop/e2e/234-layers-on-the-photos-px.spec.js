// What is on the photo lies where the photo is painted, whatever size the window has. Without a
// frame the photo is an element of the page, and the browser paints an element's edges on whole
// px of the screen, up to half a px from where the layout has them; the layers are drawn on a
// canvas over it. A subject cut out of the photo and put back on it (227) was up to half a px
// from itself, by the size of the window: in 1440 × 920 on a screen at 100 %, not in 1024 × 684.
//
// Here a picture of a part of the photo lies on that part as a sticker, in windows where the
// layout has the photo about half a px off the screen's: how far the one is from the other is
// read from what is on screen with the sticker and without.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { launchApp, closeApp, closeEditor, dismissToasts, expectSoundDocument, openEditorOn, openTool, sizeWindow } = require("./helpers/app");
const { crop: part, difference, readRaw } = require("./helpers/pixels");
const { captureElement } = require("./helpers/screenshot");
const { registerPhoto } = require("./helpers/slices");

sharp.cache(false); // on Windows the app cannot write a file libvips keeps open

const [W, H] = [1200, 790];
let ctx, dir;
const page = () => ctx.window;
const call = (name, ...args) => page().evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => call("getState");
const viewport = () => page().locator("[data-editor-viewport='true']");

// Waves both ways and aslant: a picture of them moved by a part of a px is another everywhere.
// The part of the photo it is of, { x, y, width, height } in its px, seen with the photo turned
// by `angle` about that part's middle.
//
// They are nearly as steep as they can be, for that is how finely shiftOf reads a place. Colours
// are whole levels: what is drawn a part of a px along, by less than half a level of the steepest
// step from one px to the next, comes out as if it were not. So a place is read to 0.5 / that
// step. The shortest wave, with the crop drawn 1.75 times as large (a screen at 200 %), steps
// 11.6 levels: 0.043 px, what the limit of 0.05 is for, and less at 100 %. Half as steep, as they
// were at first, that was 0.086 px, and a layer that lay where it belongs read up to 0.066 from
// the photo, by the window. With these it is 0.034 at most (2026-12-30, a Mac at 200 %, all 40
// windows of sizeToHalfPx, the development build and the packaged app the same).
function pictureOf({ x: left, y: top, width, height }, angle = 0) {
  const wave = (v, length) => 128 + 120 * Math.sin((2 * Math.PI * v) / length);
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const [dx, dy] = [(i % width) + 0.5 - width / 2, Math.floor(i / width) + 0.5 - height / 2];
    const x = left + width / 2 + cos * dx + sin * dy - 0.5;
    const y = top + height / 2 - sin * dx + cos * dy - 0.5;
    pixels.set([wave(x, 37), wave(x + 2 * y, 83), wave(y, 41)], i * 3);
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

// Two frames on, and what they started done.
const framesShown = () => page().evaluate(() => new Promise((done) => {
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)));
}));

// How far the browser paints the edges of the photo from where the layout has them, px of the
// screen: [left, top]. Of one that is turned, the corner of what is seen.
async function offThePx({ x, y, width, height }, angle) {
  const { outputRect: o } = await state();
  const at = await viewport().boundingBox();
  const dpr = await page().evaluate(() => devicePixelRatio);
  return [at.x + o.x - (angle ? 0 : (x * o.width) / width), at.y + o.y - (angle ? 0 : (y * o.height) / height)]
    .map((v) => Math.round(v * dpr) - v * dpr);
}

// Whether the picture of the part, `width` px of the photo and as many of its own, comes out a part
// of a px smaller than it is, or than its half or its quarter. Without a graphics chip Chromium
// draws it as that, not made smaller, so that it is up to half a px aside at its far edge: 300 px
// drawn 149.5 wide are 0.26 px aside in the mean on an empty page too (2026-12-25, Electron 43, and
// so on CI's Windows machines). That says nothing of where the layers are put.
async function justUnderAHalving(kept, width) {
  const { outputRect: o } = await state();
  const drawn = width * (o.width / kept.width) * (await page().evaluate(() => devicePixelRatio));
  return [1, 2, 4].some((by) => width / by > drawn && width / by - drawn < 1);
}

// The window made smaller a px at a time, both ways, until that is nearly half a px. The photo is as
// wide as the stage lets it be, or as high, by the machine; with the other one alone only its place
// goes, by half a css px, and on a screen at 200 % that is a whole one.
async function sizeToHalfPx(kept, angle, width) {
  for (let by = 40; by > 0; by--) {
    await sizeWindow(ctx.app, page(), [1024 + by, 600 + by]);
    // sizeWindow lets a px by, and these are one apart: the page may have the last one's still.
    await framesShown();
    await call("waitForRender");
    const off = await offThePx(kept, angle);
    if (Math.max(...off.map(Math.abs)) > 0.4 && !(await justUnderAHalving(kept, width))) return off;
  }
  throw new Error("no window has the photo off the screen's px");
}

// The page as it is on screen where the sticker is or was (`box`, css px of the page), but for
// its edges.
async function seen(box) {
  await call("selectLayers", []);
  await dismissToasts(page());
  await call("waitForRender");
  await expect.poll(async () => (await call("getPlanCanvas")).settled && (await call("getLayerCanvas")).settled).toBe(true);
  await framesShown();
  const shot = await readRaw(await captureElement(ctx.app, page(), viewport()));
  const at = await viewport().boundingBox();
  const k = shot.width / at.width;
  const [x, y] = [box.x - at.x, box.y - at.y].map((v) => Math.ceil(v * k) + 3);
  return part(shot, { x, y, w: Math.floor(box.width * k) - 7, h: Math.floor(box.height * k) - 7 });
}

// How far `b` is from `a`, px across and down: what moves `a` nearest to it, by its slopes.
function shiftOf(a, b) {
  const { width: w, height: h } = a;
  let [xx, xy, yy, xt, yt] = [0, 0, 0, 0, 0];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      for (let c = 0; c < 3; c++) {
        const at = (dx, dy) => { const i = ((y + dy) * w + x + dx) * 4 + c; return a.data[i] + b.data[i]; };
        const [gx, gy] = [(at(1, 0) - at(-1, 0)) / 4, (at(0, 1) - at(0, -1)) / 4];
        const i = (y * w + x) * 4 + c;
        const t = a.data[i] - b.data[i];
        xx += gx * gx; xy += gx * gy; yy += gy * gy; xt += gx * t; yt += gy * t;
      }
    }
  }
  const d = xx * yy - xy * xy;
  return [(yy * xt - xy * yt) / d, (xx * yt - xy * xt) / d];
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "layers-on-px", catalogFixture: "empty" });
  dir = path.join(fs.realpathSync.native(ctx.userDataDir), "photos");
  fs.mkdirSync(dir);
  await fs.promises.writeFile(path.join(dir, "waves.png"), await pictureOf({ x: 0, y: 0, width: W, height: H }));
  await registerPhoto(page(), path.join(dir, "waves.png"));
});
test.afterEach(async () => {
  if (!(await call("getEditorOpen"))) return;
  await expectSoundDocument(page());
  await closeEditor(page());
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

// Near a corner of the photo: about its middle one put on the px on both sides goes nowhere.
for (const [what, kept, angle, at] of [
  ["photo", { x: 0, y: 0, width: W, height: H }, 0, { x: 40, y: 30 }],
  ["cropped photo", { x: 251, y: 133, width: 702, height: 461 }, 0, { x: 280, y: 160 }],
  // Of a crop the save turns about its very middle (227's `aside`): the layers go by that.
  ["straightened photo", { x: 221, y: 145, width: 719, height: 473 }, -5, { x: 300, y: 200 }],
]) {
  const PART = { ...at, width: 300, height: 200 };
  test(`a picture of a part of a ${what} is over that part where the window has the photo off the screen's px`, async () => {
    await openEditorOn(page(), path.join(dir, "waves.png"), "none");
    await call("putLayers", [{
      id: "same", type: "image", src: `data:image/png;base64,${(await pictureOf(PART, angle)).toString("base64")}`,
      natural: { w: PART.width, h: PART.height }, scale: PART.width / W,
      anchor: { u: (PART.x + PART.width / 2) / W, v: (PART.y + PART.height / 2) / H }, rotation: 0, opacity: 100,
    }]);
    await call("waitForRender");
    // It goes with the photo.
    const doc = await call("getDocument");
    const [board] = doc.artboards;
    Object.assign(board.children.find(({ id }) => id === board.driver).geometry, {
      angle, crop: { cx: (kept.x + kept.width / 2) / W, cy: (kept.y + kept.height / 2) / H, w: kept.width / W, h: kept.height / H },
    });
    await call("loadDocument", doc);
    // Through Crop and back, which fits the view to it.
    await openTool(page(), "crop");
    await openTool(page(), "none");
    const off = await sizeToHalfPx(kept, angle, PART.width);

    await expect.poll(async () => (await call("getLayerCanvas")).nodes.map(({ drawn }) => drawn)).toEqual([true]);
    const [{ box }] = (await call("getLayerCanvas")).nodes;
    const over = await seen(box);
    await call("setLayerFields", ["same"], { visible: false });
    const alone = await seen(box);
    expect(difference(over, alone).max, "both are of the same").toBeLessThan(60);
    const shift = shiftOf(alone, over);
    console.log(`${what}: ${off.map((v) => v.toFixed(2)).join(", ")} px off the screen's; the picture ${shift.map((v) => v.toFixed(3)).join(", ")} px from it`);
    for (const by of shift) expect(Math.abs(by), "px of the screen from the photo").toBeLessThan(0.05);
  });
}
