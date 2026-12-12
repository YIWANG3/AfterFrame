// An agent's apply_frame draws text in its own font even when nothing has
// loaded that font yet. A canvas draws text whose face has not loaded in a
// system fallback and only starts the load, and the frame renders measure the
// text to place it as well: the editor's save waits for the fonts
// (112-text-save-font), this did not. apply_frame waited for
// document.fonts.ready, which only waits for loads already going, so a user
// template's text in a font the app's chrome never shows, and the Magazine
// cover preset's camera name in Outfit Light, came out in the fallback the
// first time. 2026-11-29.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForMcp, callToolOk } = require("./helpers/app");

const CANON = "0Y1A6707-9"; // Canon EOS R6m2: frame text "Canon EOS R6 Mark II"
let ctx;
let tmp;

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
  ctx = await launchApp({ testName: "text-apply-frame-font" });
  await waitForMcp(ctx.mcpPort);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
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
