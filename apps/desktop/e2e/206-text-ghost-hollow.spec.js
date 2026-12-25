// The text preset "Ghost" (textState.js: its fill off, a white 2 px stroke) is
// hollow letters: the photo shows through them, on the stage and in the saved file, as its
// chip in the text's panel has always shown it. Its fill was the colour "transparent" until
// 2026-12-21, which hexToRgba read as black at the fill's opacity, so until 2026-12-18
// Ghost's letters were filled black on the stage and in the file. What the fill's switch
// does, and a text saved with that colour: 214.
//
// The stage is read off its pixels (R5): R5 draws a text on the layer canvas, through the
// save's own drawing (layerRaster), and its DOM keeps only a hit box whose words are
// transparent, so main's reading of the letters' -webkit-text-stroke under
// [data-editor-layer-wrapper] found no element there (null). What it held (no fill, a white
// stroke) is held on what the stage shows: a white outline and no letter filled black, where
// the photo had neither; and hollow letters: the text's area the same, px for px, as with a
// fill drawn clear by its opacity (white at 0), on the stage and in the save's drawing. A fill
// of any other colour shows in Ghost's letters and fails that, white too (which the outline's
// count would take for more outline: 57955 white px in the default window, not 14742).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, insertText } = require("./helpers/app");
const { captureElement } = require("./helpers/screenshot");
const { readRaw, crop, difference } = require("./helpers/pixels");
const { previewRaw } = require("./helpers/parity");

const W = 1600;
const H = 1000;
// The least white px (the outline) of the text's area on the stage. Read 2026-12-18 (R5 at
// 0d7c0966 with its Ghost fix), each with no px near black and none of either in the area
// before the text: 14742 in the default window (1440 x 891, dpr 2), 573 with the layers panel
// open (1024 x 684, dpr 2, a smaller stage), 218 in 1024 x 681 and 1024 x 684 at dpr 1 (the
// stroke's 2 px of 1920 about half a screen px there: only where it crosses a px whole is it
// over 225). With hexToRgba before #662 (the letters filled black, over the stroke's inner
// half): white 4642, 4, 1 and 1, near black 49820, 4655, 3923 and 3923 in those windows.
const STAGE_WHITE = 100;
let ctx;
let tmp;
let photo;

// A photo with no near-black and no near-white pixel (each channel 40 to 140, or 110), so
// both are the text's own: black its letters filled, white its stroke.
async function writePhoto(file) {
  const buf = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      buf[i] = Math.round(40 + (y / H) * 100);
      buf[i + 1] = Math.round(60 + (x / W) * 80);
      buf[i + 2] = 110;
    }
  }
  await sharp(buf, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 92 }).toFile(file);
}

const raw = (file) => sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });

// The stage as it is now, nothing selected, no pointer over it: rendered, the layer canvas
// settled (nothing held, nothing left to make), and two frames put on the screen after.
async function still(page) {
  await page.evaluate(() => window.__afterframeTest.selectLayers([]));
  await page.mouse.move(2, 2);
  await page.evaluate(() => window.__afterframeTest.waitForRender());
  await expect.poll(() => page.evaluate(() => window.__afterframeTest.getLayerCanvas()?.settled ?? null), { timeout: 10_000 }).toBe(true);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

// What the window shows, its own px: captureElement's of a clear box over all of it (no
// pointer's), `k` its px a css px.
async function windowShot(app, page) {
  await page.evaluate(() => {
    const el = document.createElement("div");
    el.dataset.e2eWhole = "";
    Object.assign(el.style, { position: "fixed", left: "0px", top: "0px", width: `${innerWidth}px`, height: `${innerHeight}px`, pointerEvents: "none" });
    document.body.append(el);
  });
  try {
    const shot = await readRaw(await captureElement(app, page, page.locator("[data-e2e-whole]")));
    return { ...shot, k: shot.width / (await page.evaluate(() => innerWidth)) };
  } finally {
    await page.evaluate(() => document.querySelector("[data-e2e-whole]")?.remove());
  }
}

// Of `shot`, the px of `area` (css px of the page), whole px about it.
function pxOf(shot, area) {
  const [x, y] = [Math.floor(area.x * shot.k), Math.floor(area.y * shot.k)];
  return crop(shot, { x, y, w: Math.ceil((area.x + area.width) * shot.k) - x, h: Math.ceil((area.y + area.height) * shot.k) - y });
}

// Of `shot`, how many px of `area` are white (each channel over 225: the stroke) and near black
// (each under 30: a fill).
function whiteAndBlack(shot, area) {
  const px = pxOf(shot, area);
  let [white, black] = [0, 0];
  for (let i = 0; i < px.data.length; i += 4) {
    const [r, g, b] = [px.data[i], px.data[i + 1], px.data[i + 2]];
    if (Math.min(r, g, b) > 225) white++;
    if (Math.max(r, g, b) < 30) black++;
  }
  return { white, black, px: px.width * px.height };
}

// Every toast on the window (a save's) dismissed by its own button, tried again until none is
// left (one may go by itself meanwhile); failing after 10 s with what was last wrong.
async function dismissToasts(page) {
  const toasts = page.getByTestId("toast-card");
  await expect(async () => {
    if (await toasts.count()) await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 1_000 });
    await expect(toasts).toHaveCount(0, { timeout: 500 });
  }, "every toast dismissed").toPass({ timeout: 10_000 });
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-ghost-"));
  photo = path.join(tmp, "photo.jpg");
  await writePhoto(photo);
  // The letters large enough on the stage to count the px of their outline.
  ctx = await launchApp({ testName: "text-ghost-hollow", layersPanel: "collapsed" });
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), photo);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), photo),
    { timeout: 10_000 },
  ).toBeTruthy();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("Ghost's letters are hollow: the photo through them, a white outline, on the stage and in the saved file", async () => {
  const { window } = ctx;
  await openEditorOn(window, photo, "inspect");
  // The stage before the text, to read the same area of it after.
  await still(window);
  const stageBefore = await windowShot(ctx.app, window);
  const plain = path.join(tmp, "plain.png");
  await window.evaluate((p) => window.__afterframeTest.saveAs(p), plain);

  // Its chip in the panel of a text just put on: the text in the preset.
  await insertText(window, "New Title");
  await window.locator('[data-text-preset="Ghost"]').click();
  await expect.poll(async () => (await window.evaluate(() => window.__afterframeTest.getState())).leaves.filter((l) => l.type === "text").map((l) => l.preset)).toEqual(["Ghost"]);
  const [ghost] = (await window.evaluate(() => window.__afterframeTest.getState())).layers.filter((l) => l.type === "text");
  expect([ghost.fillEnabled, ghost.strokeEnabled], "the preset's fill and stroke").toEqual([false, true]);

  // On the stage: the text's area, its hit box and its stroke about it (2 of 1920 px, on the
  // output's css width) and a css px more, with nothing selected, hovered or held: a white
  // outline and no letter filled black, where the photo had neither before the text.
  await dismissToasts(window);
  await still(window);
  const box = await window.locator(`[data-editor-layer-wrapper="${ghost.id}"] > div`).first().boundingBox();
  const stroke = (ghost.strokeWidth * (await window.evaluate(() => window.__afterframeTest.getState().outputRect.width))) / 1920;
  const pad = stroke + 1;
  const area = { x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad };
  const stageGhost = await windowShot(ctx.app, window);
  const [was, now] = [whiteAndBlack(stageBefore, area), whiteAndBlack(stageGhost, area)];
  const seen = await window.evaluate(() => ({ window: [innerWidth, innerHeight], dpr: devicePixelRatio }));
  console.log(`[206] Ghost on the stage: ${JSON.stringify({ ...seen, area, before: was, now })}`);
  expect([was.white, was.black], "the photo there before the text: no white, no near black").toEqual([0, 0]);
  expect(now.white, "its white outline on the stage").toBeGreaterThan(STAGE_WHITE);
  expect(now.black, "no letter filled black on the stage").toBe(0);

  // Hollow: in Ghost's place the same text with its fill drawn clear by its opacity (white at
  // 0; nothing in it reads "transparent"), the rest of the document Ghost's, as one step. The
  // text's area on the stage, and the save's drawing (renderPreviewAt), are then Ghost's, px
  // for px: the photo through its letters, whatever colour a fill of them would be. Ghost's
  // picture on the stage is the first that is made of these letters outlined, and on this
  // Mac's GPU that one can have a few px of their edges a level off all the later ones, which
  // are alike whatever their fill (2026-12-24: 5 or 6 px of the first, none among the 60 made
  // after it). So it is held to that level, and px for px it is another of Ghost's: with red
  // kept for its fill, which is off, a picture of its own. Then those steps undone, Ghost's
  // document as it was, for the file's check.
  const docOf = () => window.evaluate(() => window.__afterframeTest.getDocument());
  const ghostDoc = await docOf();
  const nodeOf = (nodes) => nodes.map((node) => (node.id === ghost.id ? node : nodeOf(node.children ?? []))).find(Boolean);
  // The document with the text's fill so, on the stage and as the save draws it.
  const withFill = async (fill) => {
    const doc = structuredClone(ghostDoc);
    Object.assign(nodeOf(doc.artboards[0].children), fill);
    await window.evaluate((d) => window.__afterframeTest.loadDocument(d), doc);
    await expect.poll(docOf).toEqual(doc);
    await still(window);
    return { stage: await windowShot(ctx.app, window), drawn: await previewRaw(window, 1, { layers: true }) };
  };
  const drawnGhost = await previewRaw(window, 1, { layers: true });
  const clear = await withFill({ fillEnabled: true, fillColor: "#ffffff", fillOpacity: 0 });
  const red = await withFill({ fillColor: "#ff0000" });
  const onStage = Object.fromEntries(Object.entries({ first: stageGhost, red: red.stage }).map(([name, shot]) => [name, difference(pxOf(shot, area), pxOf(clear.stage, area))]));
  const drawn = Object.fromEntries(Object.entries({ first: drawnGhost, red: red.drawn }).map(([name, shot]) => [name, difference(shot, clear.drawn)]));
  console.log(`[206] Ghost against a clear fill: ${JSON.stringify({ stage: onStage, drawn, size: [drawnGhost.width, drawnGhost.height] })}`);
  expect(onStage.red.max, "hollow on the stage, red kept for its fill: as a fill drawn clear").toBe(0);
  expect(onStage.first.max, "hollow on the stage: as a fill drawn clear").toBeLessThanOrEqual(1);
  expect([drawn.first.max, drawn.red.max], "hollow in the save's drawing: as a fill drawn clear").toEqual([0, 0]);
  for (let i = 0; i < 2; i++) await window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(docOf).toEqual(ghostDoc);

  // In the saved file: what the text changed, black (its letters filled) and white (its outline).
  const saved = path.join(tmp, "ghost.png");
  await window.evaluate((p) => window.__afterframeTest.saveAs(p), saved);
  const [a, b] = await Promise.all([raw(plain), raw(saved)]);
  expect([b.info.width, b.info.height]).toEqual([a.info.width, a.info.height]);
  let changed = 0;
  let black = 0;
  let white = 0;
  for (let i = 0; i < a.data.length; i += a.info.channels) {
    const [r, g, bl] = [b.data[i], b.data[i + 1], b.data[i + 2]];
    if (Math.max(Math.abs(r - a.data[i]), Math.abs(g - a.data[i + 1]), Math.abs(bl - a.data[i + 2])) > 24) changed++;
    if (Math.max(r, g, bl) < 30) black++;
    if (Math.min(r, g, bl) > 225) white++;
  }
  console.log(`[206] Ghost saved: ${JSON.stringify({ changed, black, white })}`);
  // Read 2026-12-18, the default window and 1024 x 681 alike: changed 17043, black 0, white
  // 10136. With the letters filled black (main's hexToRgba before): black 36470, white 2262
  // (the fill drawn over the stroke's inner half). On R5 (its C1 draws a text's file a little
  // otherwise), the same day: changed 17398, black 0, white 10244 in the default, 1024 x 681,
  // 1024 x 684 and layers-panel windows; filled black, black 35231, white 3455. Filled with the
  // colour it keeps with its fill off, white: 41406 white on main (2026-12-21).
  expect(white, "its white outline is in the file").toBeGreaterThan(1000);
  expect(white, "and no letter filled white").toBeLessThan(20_000);
  expect(black, "no letter filled black").toBe(0);
});
