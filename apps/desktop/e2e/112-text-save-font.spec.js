// A text layer is saved in its own font even when nothing on screen has loaded
// that font yet. The canvas draws text in a font that has not loaded with a
// system fallback and only starts the load, it doesn't wait for it: a save
// straight after adding text on the Crop tool (where layers aren't shown) came
// out in the fallback font, the next save half fixed (Plus Jakarta Sans is two
// faces, loaded one save at a time), and only the third right. An agent's
// edit_asset render drew its text the same way. 2026-11-29.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, waitForMcp, callToolOk } = require("./helpers/app");

const W = 1600;
const H = 1000;
let ctx;
let tmp;
let fixturePath;

async function writeFixture(file) {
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

// Pixels that differ between two saves, and the widest difference.
async function pixelDiff(a, b) {
  const [ra, rb] = await Promise.all([a, b].map((f) => sharp(f).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  expect([ra.info.width, ra.info.height]).toEqual([rb.info.width, rb.info.height]);
  let n = 0;
  let max = 0;
  for (let i = 0; i < ra.data.length; i++) {
    const d = Math.abs(ra.data[i] - rb.data[i]);
    if (d) { n++; if (d > max) max = d; }
  }
  return { n, max };
}

// Whether every face `font` needs for `text` has loaded, and the faces of the
// family: the specs below only mean something while the font is not loaded yet.
const fontState = (font, text) => ctx.window.evaluate(({ font, text }) => {
  const family = font.match(/"([^"]+)"/)[1];
  return {
    ready: document.fonts.check(font, text),
    faces: [...document.fonts].filter((f) => f.family.replace(/"/g, "") === family).map((f) => f.status),
  };
}, { font, text });

const loadFont = (font, text) => ctx.window.evaluate(({ font, text }) => document.fonts.load(font, text).then(() => document.fonts.check(font, text)), { font, text });

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-text-font-"));
  fixturePath = path.join(tmp, "gradient.jpg");
  await writeFixture(fixturePath);
  ctx = await launchApp({ testName: "text-save-font" });
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), fixturePath);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), fixturePath),
    { timeout: 10_000 },
  ).toBeTruthy();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test("a save right after adding text on the Crop tool draws the text in its own font", async () => {
  await ctx.window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
  await expect(ctx.window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(ctx.window, { preview: true });
  // Crop shows no layers, so nothing on screen loads the new layer's font.
  expect(await ctx.window.evaluate(() => window.__afterframeTest.getTool())).toBe("crop");
  // The default font, as a new text layer has it (textState.createDefaultLayer).
  const font = 'normal 400 120px "Plus Jakarta Sans"';
  expect((await fontState(font, "AfterFrame")).ready, "the font should not have loaded yet").toBe(false);

  const first = path.join(tmp, "first.png");
  await ctx.window.evaluate(async (p) => {
    window.__afterframeTest.addTextLayer("AfterFrame");
    await window.__afterframeTest.saveAs(p);
  }, first);
  const second = path.join(tmp, "second.png");
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), second);
  // The font loaded for certain, then the same edit saved once more.
  expect(await loadFont(font, "AfterFrame")).toBe(true);
  const settled = path.join(tmp, "settled.png");
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), settled);

  // Before the fix the first save differed in about 15,000 pixels inside the
  // text, by up to 230: another typeface.
  expect(await pixelDiff(first, settled)).toEqual({ n: 0, max: 0 });
  expect(await pixelDiff(second, settled)).toEqual({ n: 0, max: 0 });
  // And the text is there at all.
  const { data, info } = await sharp(settled).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let white = 0;
  for (let i = 0; i < data.length; i += info.channels) if (data[i] > 230 && data[i + 1] > 230 && data[i + 2] > 230) white++;
  expect(white).toBeGreaterThan(1000);

  await ctx.window.evaluate(() => window.__afterframeTest.closeEditor?.());
});

test("an agent's edit_asset text render waits for the font too", async () => {
  await waitForMcp(ctx.mcpPort);
  const assetId = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d.asset_id), fixturePath);
  // A bundled font the app's own chrome never shows.
  const font = 'normal 400 120px "Space Mono"';
  const text = "AfterFrame";
  expect((await fontState(font, text)).ready, "Space Mono should not have loaded yet").toBe(false);

  const recipe = { asset_id: assetId, format: "png", layers: [{ type: "text", text, font: "Space Mono", size: 0.08, color: "#ffffff" }] };
  const first = await callToolOk(ctx.mcpPort, "edit_asset", recipe);
  expect(await loadFont(font, text)).toBe(true);
  const settled = await callToolOk(ctx.mcpPort, "edit_asset", recipe);
  expect(first.path).not.toBe(settled.path);
  expect(await pixelDiff(first.path, settled.path)).toEqual({ n: 0, max: 0 });
});
