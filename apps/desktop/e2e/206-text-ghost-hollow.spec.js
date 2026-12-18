// The text preset "Ghost" (textState.js: fillColor "transparent", a white 2 px stroke) is
// hollow letters: the photo shows through them, on the stage and in the saved file, as its
// chip in the Text panel has always shown it. hexToRgba read "transparent" as black at the
// fill's opacity, so until 2026-12-18 Ghost's letters were filled black on the stage and in
// the file.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn } = require("./helpers/app");

const W = 1600;
const H = 1000;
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

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-ghost-"));
  photo = path.join(tmp, "photo.jpg");
  await writePhoto(photo);
  ctx = await launchApp({ testName: "text-ghost-hollow" });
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
  await openEditorOn(window, photo, "text");
  const plain = path.join(tmp, "plain.png");
  await window.evaluate((p) => window.__afterframeTest.saveAs(p), plain);

  // Its chip in the Text panel, nothing selected: a new text in the preset.
  await window.locator("button").filter({ has: window.locator("span", { hasText: /^Ghost$/ }) }).click();
  await expect.poll(async () => (await window.evaluate(() => window.__afterframeTest.getState())).layers.filter((l) => l.type === "text")).toHaveLength(1);
  const [ghost] = (await window.evaluate(() => window.__afterframeTest.getState())).layers.filter((l) => l.type === "text");
  expect([ghost.fillColor, ghost.strokeEnabled], "the preset's fill and stroke").toEqual(["transparent", true]);

  // On the stage: the letters' colour is none, their stroke white.
  const paint = await window.locator(`[data-editor-layer-wrapper="${ghost.id}"]`).evaluate((wrapper) => {
    const el = [...wrapper.querySelectorAll("*")].find((e) => getComputedStyle(e).webkitTextStrokeWidth !== "0px");
    if (!el) return null;
    const style = getComputedStyle(el);
    return { color: style.color, fill: style.webkitTextFillColor, stroke: style.webkitTextStrokeColor };
  });
  expect(paint, "the stage's letters: no fill, a white stroke").toEqual({ color: "rgba(0, 0, 0, 0)", fill: "rgba(0, 0, 0, 0)", stroke: "rgb(255, 255, 255)" });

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
  // (the fill drawn over the stroke's inner half).
  expect(white, "its white outline is in the file").toBeGreaterThan(1000);
  expect(black, "no letter filled black").toBe(0);
});
