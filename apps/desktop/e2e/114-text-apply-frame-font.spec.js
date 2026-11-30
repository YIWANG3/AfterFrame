// The Text tool's Apply and an agent's apply_frame draw text in its own font
// even when nothing has loaded that font yet. A canvas draws text whose face
// has not loaded in a system fallback and only starts the load, and the frame
// renders measure the text to place it as well: the editor's save waits for
// the fonts (112-text-save-font), these two did not. apply_frame waited for
// document.fonts.ready, which only waits for loads already going, so a user
// template's text in a font the app's chrome never shows, and the Magazine
// cover preset's camera name in Outfit Light, came out in the fallback the
// first time. 2026-11-29.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, waitForMcp, callToolOk } = require("./helpers/app");

const W = 1600;
const H = 1000;
const CANON = "0Y1A6707-9"; // Canon EOS R6m2: frame text "Canon EOS R6 Mark II"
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

// Pixels that differ between two pictures, and the widest difference.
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

// Whether every face `font` needs for `text` has loaded: the specs below only
// mean something while it has not.
const fontReady = (font, text) => ctx.window.evaluate(({ font, text }) => document.fonts.check(font, text), { font, text });
const loadFont = (font, text) => ctx.window.evaluate(({ font, text }) => document.fonts.load(font, text).then(() => document.fonts.check(font, text)), { font, text });

const assetIdOf = (stem) => ctx.window.evaluate(
  (s) => window.mediaWorkspace.browseImages({ status: "all", limit: 200, sort: "name-asc" }).then((rows) => rows.find((r) => r.stem === s)?.asset_id),
  stem,
);

// apply_frame on one photo; the picture is copied out at once.
async function applyFrame(assetId, template, name) {
  const out = await callToolOk(ctx.mcpPort, "apply_frame", { asset_ids: [assetId], template });
  const [result] = out.results;
  expect(result.error, JSON.stringify(out)).toBeUndefined();
  const copy = path.join(tmp, name);
  fs.copyFileSync(result.path, copy);
  return copy;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-apply-frame-font-"));
  fixturePath = path.join(tmp, "gradient.jpg");
  await writeFixture(fixturePath);
  ctx = await launchApp({ testName: "text-apply-frame-font" });
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), fixturePath);
  await expect.poll(
    () => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.asset_id || null), fixturePath),
    { timeout: 10_000 },
  ).toBeTruthy();
  await waitForMcp(ctx.mcpPort);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// The editor on the fixture: a new text layer, baked in by Apply, then saved.
async function bakeAndSave(file) {
  await ctx.window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
  await expect(ctx.window.getByRole("button", { name: /^Save$/i })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(ctx.window, { preview: true });
  // Crop shows no layers, so nothing on screen loads the new layer's font.
  expect(await ctx.window.evaluate(() => window.__afterframeTest.getTool())).toBe("crop");
  await ctx.window.evaluate(() => window.__afterframeTest.addTextLayer("AfterFrame"));
  await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getLayerCount())).toBe(1);
  await ctx.window.evaluate(() => window.__afterframeTest.applyText());
  // Baked: the layer is gone, the text is in the picture.
  await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getLayerCount())).toBe(0);
  await ctx.window.evaluate((p) => window.__afterframeTest.saveAs(p), file);
  await ctx.window.evaluate(() => window.__afterframeTest.closeEditor());
  await expect.poll(() => ctx.window.evaluate(() => window.__afterframeTest.getEditorOpen?.() ?? false)).toBe(false);
}

test("Apply bakes text in its own font when nothing has loaded it yet", async () => {
  // The default font, as a new text layer has it (textState.createDefaultLayer).
  const font = 'normal 400 120px "Plus Jakarta Sans"';
  expect(await fontReady(font, "AfterFrame"), "the font should not have loaded yet").toBe(false);
  const first = path.join(tmp, "apply-first.png");
  await bakeAndSave(first);
  // The font loaded for certain, then the same bake once more.
  expect(await loadFont(font, "AfterFrame")).toBe(true);
  const settled = path.join(tmp, "apply-settled.png");
  await bakeAndSave(settled);

  expect(await pixelDiff(first, settled)).toEqual({ n: 0, max: 0 });
  // And the text is there at all.
  const { data, info } = await sharp(settled).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let white = 0;
  for (let i = 0; i < data.length; i += info.channels) if (data[i] > 230 && data[i + 1] > 230 && data[i + 2] > 230) white++;
  expect(white).toBeGreaterThan(1000);
});

// A text layer of a user template, as the editor saves one (frameUserTemplates
// templateFromLayers): sizes in short edges, pinned to the nearest edges.
function savedText(overrides) {
  return {
    type: "text", text: "", fontFamily: "Plus Jakarta Sans", fontWeight: 400, bold: false, italic: false,
    underline: false, strikethrough: false, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
    fillMode: "solid", fillColor: "#141414", fillOpacity: 100, opacity: 100, strokeEnabled: false, strokeColor: "#000000",
    bgMode: "none", shadow: false, glow: false, rotation: 0, zPosition: 1,
    sizeS: { fontSize: 0.06, shadowBlur: 0, shadowX: 0, shadowY: 0, strokeWidth: 0 },
    ...overrides,
  };
}

test("apply_frame draws a user template's text in its own font", async () => {
  const assetId = await assetIdOf(CANON);
  expect(assetId).toBeTruthy();
  // Fonts the app's chrome never shows. Pinned left and right, so a width
  // measured in the fallback moves the text as well.
  const words = { font: 'normal 400 60px "Space Mono"', text: "AfterFrame" };
  const camera = { font: 'normal 700 60px "Caveat"', text: "Canon EOS R6 Mark II" };
  const template = {
    id: "user:font-wait", kind: "layers", version: 1, name: "Font wait",
    canvas: { pad: { top: 0, right: 0, bottom: 0.22, left: 0 }, bg: { mode: "solid", color: "#ffffff" }, aspect: null, photo: null },
    layers: [
      savedText({ text: words.text, fontFamily: "Space Mono", pin: { h: { edge: "left", d: 0.05 }, v: { edge: "bottom", d: 0.06 } } }),
      savedText({
        text: "Canon EOS R6m2", tokenSource: { content: "{camera_model}" }, fontFamily: "Caveat", fontWeight: 700,
        pin: { h: { edge: "right", d: 0.05 }, v: { edge: "bottom", d: 0.06 } },
      }),
    ],
  };
  await ctx.window.evaluate((t) => window.mediaWorkspace.saveFrameTemplates([t]), template);
  for (const f of [words, camera]) expect(await fontReady(f.font, f.text), `${f.font} should not have loaded yet`).toBe(false);

  const first = await applyFrame(assetId, template.id, "user-first.jpg");
  for (const f of [words, camera]) expect(await loadFont(f.font, f.text)).toBe(true);
  const settled = await applyFrame(assetId, template.id, "user-settled.jpg");
  expect(await pixelDiff(first, settled)).toEqual({ n: 0, max: 0 });
});

test("apply_frame draws a preset's text in its own font", async () => {
  const assetId = await assetIdOf(CANON);
  // Magazine cover sets the camera name in Outfit Light, a weight the app's
  // chrome never uses. Asked of the app's own face: document.fonts.check
  // answers true on a Mac with Outfit installed, though the canvas still
  // draws the fallback until that face has loaded.
  const font = 'normal 300 60px "Outfit"';
  const text = "Canon EOS R6 Mark II";
  const faceStatus = () => ctx.window.evaluate(() => [...document.fonts]
    .filter((f) => f.family.replace(/"/g, "") === "Outfit" && String(f.weight) === "300" && f.style === "normal")
    .map((f) => f.status));
  expect(await faceStatus(), "Outfit Light should not have loaded yet").toEqual(["unloaded"]);

  const first = await applyFrame(assetId, "mag-cover", "preset-first.jpg");
  expect(await loadFont(font, text)).toBe(true);
  expect(await faceStatus()).toEqual(["loaded"]);
  const settled = await applyFrame(assetId, "mag-cover", "preset-settled.jpg");
  expect(await pixelDiff(first, settled)).toEqual({ n: 0, max: 0 });
});
