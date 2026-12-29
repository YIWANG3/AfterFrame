// Typing into a text on the stage (docs/edit-document.md, R5: the layers on a canvas).
// What holds whichever draws the words while they are typed, the DOM (today) or the layer
// canvas's draft (R5's C5): what is typed is the edit box's own until it loses the focus,
// so ⌘Z there takes back the typing and no step of the edit, words typed and taken back
// make no step as it loses the focus, words typed make one, and Escape leaves the text as
// it was. From R5's C1, the save's drawing lays a line out as wide as the page does. From
// R5's C5 (4 to 10) the layer canvas draws the words as they are typed, the editor over it
// holding them for the caret, a selection and an IME, its own words not drawn: what is
// seen while typing is what is seen once it is done, the caret is between the glyphs the
// canvas draws, an IME's words are drawn as they are composed, the case is the canvas's,
// no frame shows the words as they were once it is done, a text pinned at its right grows
// to its left, and a text ending in a line break has a box as tall as the canvas draws it.
// ⌘Z takes back the typing whole also where the page measures the words at each key (13).
// From R5's C5c (14 to 18) a text typed in is drawn without its shadow, glow and stroke until
// it is done, as Sketch does (a clear fill keeps its stroke), in a frame too, and one changed
// meanwhile (an agent, a panel number scrubbed) is drawn once it is done. A fill whose colour
// is "transparent" (the Ghost preset's) is a clear one: it keeps its stroke too (20).
// From R5's C7d the editor's colour is clear, as its fill: a misspelt word typed in, which
// Chromium's spellchecker paints in that colour, is not drawn over the canvas's words; the
// spellchecker's marker stays (22). And the words an IME composes are underlined by Chromium,
// as on `main`, in the text's fill at the layer's opacity where the IME gives the line no colour
// (CDP's composition, no underline spans; the accent where the fill is clear), on a new last
// line too, replacing the words all selected too, letter by letter, zoomed while it composes
// too, no glyph of the editor's drawn, and none of it left once a composition is cancelled (23).
// From R5's C7f the canvas draws the editor's words whatever an agent does to the text typed in:
// taken out while words are typed or composed in it and put back as it was, the document's,
// which its editor is up again with (24); its words changed, the editor's own, which it keeps,
// as on `main` (25).
// Chromium ends the typing its ⌘Z takes back whole when any node is taken out of the page, the
// editor's or not: 1 and 13 type once the jobs registering a photo starts are over and the
// window is done with them (jobsTakenIn).
// R5's plan numbered this spec 181 (180 to 183 were taken on main since).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const { launchApp, closeApp, closeEditor, openEditorOn, openTool, expectSoundDocument } = require("./helpers/app");
const { command, leafOf, putLayers: putNodes } = require("./helpers/document");
const { registerPhoto } = require("./helpers/slices");
const { previewRaw } = require("./helpers/parity");
const { captureElement } = require("./helpers/screenshot");
const { withIme } = require("./helpers/ime");
const { readRaw, difference, nearOnTheRight } = require("./helpers/pixels");

sharp.cache(false);

let ctx;
let tmp;
let photo;
let framedPhoto; // a JPEG with a camera's EXIF: a frame's EXIF line has words (case 10)
const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => backdoor("getState");
const editBox = () => ctx.window.locator("[data-editor-layer-wrapper] [contenteditable]");
const note = (type, value) => {
  const description = typeof value === "string" ? value : JSON.stringify(value);
  test.info().annotations.push({ type, description });
  console.log(`[185] ${type}: ${description}`);
};
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const GREY = 90;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-text-typing-"));
  ctx = await launchApp({ testName: "text-typing" });
  photo = path.join(tmp, "grey.png");
  await sharp({ create: { width: 1600, height: 1000, channels: 3, background: { r: GREY, g: GREY, b: GREY } } }).png().toFile(photo);
  await registerPhoto(ctx.window, photo);
  framedPhoto = path.join(tmp, "framed.jpg");
  await sharp({ create: { width: 1800, height: 1200, channels: 3, background: { r: GREY, g: GREY, b: GREY } } })
    .withExif({
      IFD0: { Make: "Canon", Model: "Canon EOS R6m2" },
      IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400", FocalLength: "35/1", LensModel: "RF24-70mm F2.8 L IS USM" },
    })
    .jpeg({ quality: 95 }).toFile(framedPhoto);
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), framedPhoto);
  await expect.poll(async () => {
    const meta = (await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), framedPhoto))?.image_metadata;
    return !!meta?.camera_model && !!meta.lens_model;
  }, { timeout: 20_000 }).toBe(true);
  await jobsTakenIn();
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  if (await backdoor("getEditorOpen")) {
    await expectSoundDocument(ctx.window);
    await closeEditor(ctx.window);
  }
});

// The photo open in Properties with one text on it, its words `words`, not selected:
// the edit's step count as it is then.
async function withText(words) {
  await openPhoto();
  return putText(words);
}
async function openPhoto() {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
}
async function putText(words) {
  await putNodes(ctx.window, [{
    id: "words", type: "text", text: words, fontFamily: "Inter", fontSize: 120, fontWeight: 400, bold: false, italic: false,
    underline: false, strikethrough: false, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
    fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, anchor: { u: 0.5, v: 0.5 },
    strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0, bgMode: "none", shadow: false, glow: false,
  }]);
  await backdoor("selectLayers", []);
  await expect(ctx.window.locator('[data-editor-layer-wrapper="words"]')).toBeAttached();
  await backdoor("waitForRender");
  return steps();
}
const steps = async () => {
  const { historyIndex, historyLength } = await state();
  return { historyIndex, historyLength };
};
const wordsOf = async () => leafOf(await state(), "words").text;

// The jobs registering a photo starts (its colours, its look-alikes) over, and the window done
// with them: nothing taken out of the page for QUIET_MS. The window's poll of the jobs (every
// 1.2 s) takes the gallery toolbar's count of them and the job dock's card out of the page once
// they are over, and Chromium ends the typing its ⌘Z takes back whole when any node is taken
// out of the page, the editor's or not (FrameSelection::NodeWillBeRemoved, as 52b80d4e found
// for the text measurer): landing while 1 typed (GitHub's macos-15 at 16beb98b, 87 ms a key),
// ⌘Z took back the "d" alone, "Hello worl". The gallery's and Chromium's, as on main, not what
// 1 and 13 hold: they type once it is over. QUIET_MS is past the poll's period, its IPC slow on
// a VM.
const QUIET_MS = 2500;
async function jobsTakenIn() {
  await expect.poll(() => ctx.window.evaluate(async () => (await window.mediaWorkspace.getActiveJobs()).length), {
    timeout: 60_000, message: "the jobs registering the photos started, over",
  }).toBe(0);
  const quiet = await ctx.window.evaluate((ms) => new Promise((resolve) => {
    const start = performance.now();
    const done = (ok) => { observer.disconnect(); clearTimeout(timer); clearTimeout(cap); resolve(ok ? Math.round(performance.now() - start) : null); };
    const observer = new MutationObserver((records) => {
      if (!records.some((record) => record.removedNodes.length)) return;
      clearTimeout(timer);
      timer = setTimeout(() => done(true), ms);
    });
    let timer = setTimeout(() => done(true), ms);
    const cap = setTimeout(() => done(false), 30_000);
    observer.observe(document, { childList: true, subtree: true });
  }), QUIET_MS);
  expect(quiet, `nothing taken out of the page for ${QUIET_MS} ms within 30 s`).not.toBeNull();
}

// Double-clicked to type into: its words are all selected (TextEditor), the caret then
// put after them.
async function startTyping() {
  await ctx.window.locator('[data-editor-layer-wrapper="words"] > div').first().dblclick();
  await expect(editBox()).toBeFocused();
  await ctx.window.keyboard.press("End");
}

// 1 (typing, undo, then committing a new edit) lives in 212-typing-undo-runs.
test("2: Escape while typing leaves the text as it was, and no step", async () => {
  const before = await withText("Keep me");
  const doc = await backdoor("getDocument");
  await startTyping();
  await ctx.window.keyboard.type(" not");
  await ctx.window.keyboard.press("Enter");
  await ctx.window.keyboard.type("this");
  await expect(editBox()).toContainText("not");
  await backdoor("traceLayerCanvas", true);
  await ctx.window.keyboard.press("Escape");
  await expect(editBox()).toHaveCount(0);
  await backdoor("waitForRender");
  expect(await wordsOf()).toBe("Keep me");
  // The draft let go of: the canvas draws the document's words again.
  await expect.poll(async () => (await backdoor("getLayerCanvas")).settled).toBe(true);
  const composes = await backdoor("traceLayerCanvas", false);
  expect((await backdoor("getLayerCanvas")).drafts).toEqual({});
  expect(composes.at(-1)?.texts.words, "drawn as it was").toBe("Keep me");
  expect(await steps()).toEqual(before);
  expect(await backdoor("getDocument"), "the document as it was").toEqual(doc);
  // The editor is still open.
  expect(await backdoor("getEditorOpen")).toBe(true);
  await expect(ctx.window.locator('[data-editor-layer-wrapper="words"]')).toContainText("Keep me");
});

// ── 3: the words as wide in the file's drawing as on the page ─────────────────

const text = (id, { x = 0.5, y = 0.5, ...rest }) => ({
  id, type: "text", text: "Words", fontFamily: "Inter", fontSize: 120, fontWeight: 400, bold: false, italic: false,
  underline: false, strikethrough: false, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
  fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, anchor: { u: x, v: y },
  strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0, bgMode: "none", bgColor: "#ff00ff", bgOpacity: 100,
  bgPadTop: 0, bgPadRight: 0, bgPadBottom: 0, bgPadLeft: 0, bgRadius: 0, shadow: false, glow: false, ...rest,
});
async function putLayers(layers) {
  await putNodes(ctx.window, layers);
  await backdoor("selectLayers", []);
  for (const { id } of layers) await expect(ctx.window.locator(`[data-editor-layer-wrapper="${id}"]`)).toBeAttached();
  await ctx.window.mouse.move(2, 2);
  await ctx.window.evaluate(() => document.fonts.ready.then(() => undefined));
  await backdoor("waitForRender");
}
const hitBox = (id) => ctx.window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().boundingBox();

// The width the save's drawing (DL) measures a line at is its solid background's (no pads):
// read off renderPreviewAt with the layers, to a hundredth of a px (each column's share of
// the background), in css px of the stage; the page's is the hit box's. The words are
// drawn clear (fillOpacity 0): Caveat's ink reaches past the line's advance (its last
// stroke, 184's SCRIPT_HANG), up to 4 file px of "The quick brown fox" at the row read,
// which is not the width the line is laid out at (R5's C1, c1-notes). Before C1 the drawing
// laid Playfair Display and Caveat out up to 2 % narrower or wider than the page (its
// textRendering "auto"; C0's W1); from C1 it is "geometricPrecision", as the page's.
// What is read is the width measured on the canvas the file is drawn on (the target's
// measureText). The glyphs are drawn on an offscreen, whose own textRendering this case
// does not see: drawLayers.test.js holds it (in force when each line is drawn there).
const WIDTHS = [
  ["Playfair Display", "Hamburgefonstiv"], ["Playfair Display", "The quick brown fox"],
  ["Caveat", "Hamburgefonstiv"], ["Caveat", "The quick brown fox"],
  ["Outfit", "Hamburgefonstiv"], ["Outfit", "Canon EOS R5 · 1/250 s"],
];

test("3: Playfair, Caveat and Outfit: the drawing's width of a line is the page's within 0.1 css px", async () => {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const problems = [];
  for (const [family, words] of WIDTHS) {
    await putLayers([text("w", { text: words, fontFamily: family, fillColor: "#ff00ff", fillOpacity: 0, bgMode: "solid" })]);
    const page = (await hitBox("w")).width;
    const scale = 1;
    const raw = await previewRaw(ctx.window, scale, { layers: true });
    const y = Math.round(raw.height / 2);
    let covered = 0;
    for (let x = 0; x < raw.width; x++) {
      const g = raw.data[(y * raw.width + x) * 4 + 1];
      covered += Math.max(0, Math.min(1, (GREY - g) / GREY));
    }
    const css = covered * ((await state()).stageRect.width / raw.width);
    note(`3 ${family} "${words}": the drawing's width, the page's (css px)`, { drawing: round(css), page: round(page), apart: round(css - page) });
    if (Math.abs(css - page) > 0.1) problems.push(`${family} "${words}": ${round(css - page)} css px`);
  }
  expect(problems).toEqual([]);
});

// ── 4 to 10: the words typed drawn by the layer canvas (R5's C5, its plan 4.3) ──

const layerCanvas = () => backdoor("getLayerCanvas");
const wrapper = (id) => ctx.window.locator(`[data-editor-layer-wrapper="${id}"]`);
const hitBoxOf = (id) => ctx.window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first();
const editorOf = (id) => wrapper(id).locator("[data-text-editor]");
const dprOf = () => ctx.window.evaluate(() => window.devicePixelRatio);

// Drawn as the stage has it now: rendered, nothing held, nothing left to make, and two
// frames put on the screen after.
async function settled() {
  await backdoor("waitForRender");
  await expect.poll(async () => (await layerCanvas())?.settled ?? null, { timeout: 10_000 }).toBe(true);
  await ctx.window.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
// Text `id` double-clicked to type into, the caret put after its words.
async function typeIn(id) {
  await hitBoxOf(id).dblclick();
  await expect(editorOf(id)).toBeFocused();
  await ctx.window.keyboard.press("End");
}
async function doneWith(id) {
  await ctx.window.keyboard.press("ControlOrMeta+Enter");
  await expect(editorOf(id)).toHaveCount(0);
}
// The caret drawn clear (a hook of this spec's, not the app's): nothing of the editor is
// then seen but what the canvas draws.
async function caretHidden(hide) {
  await ctx.window.evaluate((on) => {
    document.querySelector("style[data-e2e-caret]")?.remove();
    if (!on) return;
    const style = document.createElement("style");
    style.dataset.e2eCaret = "";
    style.textContent = "[data-text-editor] { caret-color: transparent !important; }";
    document.head.append(style);
  }, hide);
}

// What the window shows of `area` (css px of the page), its own px: captureElement's of a
// box put over it for the reading (clear, and no pointer's), the stage's own box being a
// part of a px past the window's bottom at some densities (1.5: 889.33 of 889).
async function shot(area) {
  await ctx.window.evaluate((a) => {
    const el = document.createElement("div");
    el.dataset.e2eArea = "";
    Object.assign(el.style, { position: "fixed", left: `${a.x}px`, top: `${a.y}px`, width: `${a.width}px`, height: `${a.height}px`, pointerEvents: "none" });
    document.body.append(el);
  }, area);
  try {
    return await readRaw(await captureElement(ctx.app, ctx.window, ctx.window.locator("[data-e2e-area]")));
  } finally {
    await ctx.window.evaluate(() => document.querySelector("[data-e2e-area]")?.remove());
  }
}
const around = (a, b, pad) => {
  const [x0, y0] = [Math.min(a.x, b.x) - pad, Math.min(a.y, b.y) - pad];
  return { x: x0, y: y0, width: Math.max(a.x + a.width, b.x + b.width) + pad - x0, height: Math.max(a.y + a.height, b.y + b.height) + pad - y0 };
};

// 4.3's looks: Inter in the middle, the Typewriter preset (textState's PRESETS), all caps, two
// lines to the right, turned, Playfair Display, Caveat. Each: [what, its fields, typed]. None
// has a shadow, a glow or a stroke: from R5's C5c those are not drawn while it is typed in
// (14 to 18).
const LOOKS = [
  ["Inter, centred", { text: "Hello", fontFamily: "Inter" }, " world"],
  ["Typewriter", {
    text: "Typed On A Machine", fontFamily: "Space Mono", fontSize: 48, textCase: "lower", tracking: 0.02, lineHeight: 1.7,
    fillColor: "#f5efe4", opacity: 88, align: "left",
  }, " Again"],
  ["all caps", { text: "Shout", textCase: "upper" }, " louder"],
  ["two lines to the right", { text: "First line\nSecond", align: "right" }, " two"],
  ["turned 30°", { text: "Turned", rotation: 30 }, " round"],
  // Dictionary words with Playfair's hanging f, g and y: a misspelt word typed in gets the spellchecker's marker (22).
  ["Playfair Display", { text: "Foggy flight", fontFamily: "Playfair Display" }, " quick"],
  ["Caveat", { text: "The quick brown", fontFamily: "Caveat" }, " fox"],
];

test("4: what is seen of the words while they are typed is what is seen once it is done, in seven looks", async () => {
  test.setTimeout(120_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const problems = [];
  try {
    for (const [what, fields, typed] of LOOKS) {
      await putLayers([text("t", fields)]);
      await typeIn("t");
      await ctx.window.keyboard.type(typed);
      await ctx.window.mouse.move(2, 2);
      await caretHidden(true);
      await settled();
      expect((await layerCanvas()).drafts, what).toEqual({ t: fields.text + typed });
      // The text's box (the hit box, about the words as the page lays them out), and 6 css
      // px round it: a glyph's ink past its advance (Caveat's, Playfair's italic-like hang).
      const typing = await hitBoxOf("t").boundingBox();
      const area = around(typing, typing, 6);
      const seenTyping = await shot(area);
      await doneWith("t");
      await backdoor("selectLayers", []);
      await ctx.window.mouse.move(2, 2);
      await settled();
      const done = await hitBoxOf("t").boundingBox();
      const seenDone = await shot(area);
      const apart = difference(seenTyping, seenDone);
      note(`4 ${what}: the box typed in and done (css px)`, { typing: [round(typing.x), round(typing.width)], done: [round(done.x), round(done.width)] });
      note(`4 ${what}: seen typed in against done (RGB, 0 to 255)`, { mean: round(apart.mean), max: apart.max, px: apart.pixels });
      if (!(apart.mean <= 1 && apart.max <= 8)) problems.push(`${what}: mean ${round(apart.mean)}, max ${apart.max}`);
    }
  } finally {
    await caretHidden(false);
  }
  expect(problems).toEqual([]);
});

// Where the caret is put before each letter of the words typed in text `id`, against where
// the canvas draws that letter, both in css px of the page: the caret's, a collapsed range's
// (the editor's words one text node of the page's, or more); the canvas's, the node's box
// (its lines' block, where the compositor put it) and, along a line, the width the canvas
// measures the line at less its suffix's (a letter's place with the kerning before it), the
// canvas set as the compositor's is (layerRaster's setTextHead and textFont, the output's
// width on the canvas `W`). Up and down: the line's baseline as the canvas has it
// (layerRaster's lineBaselines) and the font's box about it, against the caret's top and
// bottom. A letter's second half (a pair of surrogates) has no place of its own. `layer`:
// the text's fields, as they were put (getState has not all of them); in upper or lower
// case the canvas measures the line and its suffix in that case (title case: not read).
async function caretsOf(id, layer) {
  const s = await state();
  const lc = await layerCanvas();
  const node = lc.nodes.find((n) => n.id === id);
  // The output's width in the canvas's px: in a frame on the export's lattice (R5's C5b), its
  // plan's, W; else where the stage has it, the photo's edges on the screen's px (234).
  const W = s.stageLattice?.exact ? s.stageLattice.W : s.stageRect.width * lc.density;
  return ctx.window.evaluate(({ id, layer, words, box, d, W }) => {
    const el = document.querySelector(`[data-editor-layer-wrapper="${id}"] [data-text-editor]`);
    const texts = [];
    const walk = (n) => (n.nodeType === 3 ? texts.push(n) : n.childNodes.forEach(walk));
    walk(el);
    const placeOf = (index) => {
      let i = index;
      for (const t of texts) {
        if (i <= t.data.length) return [t, i];
        i -= t.data.length;
      }
      return null;
    };
    const size = layer.fontSize * (W / 1920);
    const c = document.createElement("canvas").getContext("2d");
    c.font = `${layer.italic ? "italic" : "normal"} ${layer.fontWeight} ${size}px "${layer.fontFamily}", sans-serif`;
    c.textRendering = "geometricPrecision";
    c.letterSpacing = `${(layer.tracking ?? 0) * size}px`;
    const cased = layer.textCase === "upper" ? (t) => t.toUpperCase() : layer.textCase === "lower" ? (t) => t.toLowerCase() : (t) => t;
    const measure = (t) => (t ? c.measureText(cased(t)).width : 0);
    const lines = words.split("\n");
    const widths = lines.map(measure);
    const tw = Math.max(...widths);
    const font = c.measureText(lines.find(Boolean) ?? " ");
    const [ascent, descent] = [font.fontBoundingBoxAscent, font.fontBoundingBoxDescent];
    const lineH = size * layer.lineHeight;
    const half = Math.floor((lineH - (ascent + descent)) / 2);
    const out = [];
    let index = 0;
    lines.forEach((line, i) => {
      const start = layer.align === "left" ? 0 : layer.align === "right" ? tw - widths[i] : (tw - widths[i]) / 2;
      const baseline = box.y + Math.round(i * lineH + half + ascent) / d;
      // Before a line's first letter the caret is the line before's end too: from its second.
      for (let k = i ? 1 : 0; k <= line.length; k += 1) {
        const code = line.charCodeAt(k - 1);
        if (code >= 0xd800 && code <= 0xdbff) continue;
        const [t, off] = placeOf(index + k);
        const range = document.createRange();
        range.setStart(t, off);
        range.collapse(true);
        const r = range.getClientRects()[0] ?? range.getBoundingClientRect();
        const x = box.x + (start + widths[i] - measure(line.slice(k))) / d;
        out.push({
          line: i, k, end: k === 0 || k === line.length, between: line.slice(Math.max(0, k - 1), k + 1), dx: r.left - x, top: r.top - (baseline - ascent / d), bottom: r.bottom - (baseline + descent / d),
          // The two letters measured together less each alone: a kern, or a glyph one of them
          // is given by the other (a font's contextual alternates).
          joint: k > 0 && k < line.length ? (measure(line.slice(k - 1, k + 1)) - measure(line[k - 1]) - measure(line[k])) / d : 0,
        });
      }
      index += line.length + 1;
    });
    return out;
  }, { id, layer, words: lc.drafts[id] ?? layer.text, box: node.box, d: lc.density, W });
}
// The largest of each, over the readings, and the letters the caret was furthest between.
const worstOf = (carets) => ({
  dx: round(Math.max(...carets.map(({ dx }) => Math.abs(dx))), 4),
  at: (({ between, joint }) => [between, round(joint, 3)])(carets.reduce((a, b) => (Math.abs(b.dx) > Math.abs(a.dx) ? b : a))),
  top: round(Math.max(...carets.map(({ top }) => Math.abs(top))), 3),
  bottom: round(Math.max(...carets.map(({ bottom }) => Math.abs(bottom))), 3),
});
// How far a caret may be from its letter along the line, css px: at 2 screen px a css px
// 0.05, at 1 0.1 (R5's plan 4.1: the editor put on the canvas's rounded place; the page and
// the canvas measure a line within about 0.015 px). Another density: read and not held.
// Read at the default window: up to 0.012 css px; without the editor moved to the canvas's
// place (LayerCanvas's typedBox), up to 0.24. Up and down the plan's 1 screen px: the
// canvas puts a line's baseline on a whole px of its own and the page on a whole css px of
// the font's ascent, 0.5 css px apart at the default window in 7's size 160.
const caretLimit = (dpr) => (dpr === 2 ? 0.05 : dpr === 1 ? 0.1 : null);

const CARET_FONTS = [
  ["Plus Jakarta Sans", ["Hamburgefonstiv quick", "Hamburgefonstiv\nThe quick brown\nfox jumps 1/250"]],
  ["Inter", ["Hamburgefonstiv quick", "Hamburgefonstiv\nThe quick brown\nfox jumps 1/250"]],
  ["Noto Sans SC", ["图层画布 Layers", "图层画布\n你好，世界 Hello\n快门 1/250 秒"]],
  ["Playfair Display", ["Hamburgefonstiv quick", "Hamburgefonstiv\nThe quick brown\nfox jumps 1/250"]],
  ["Space Mono", ["Hamburgefonstiv quick", "Hamburgefonstiv\nThe quick brown\nfox jumps 1/250"]],
  ["Caveat", ["Hamburgefonstiv quick", "Hamburgefonstiv\nThe quick brown\nfox jumps 1/250"]],
  ["Outfit", ["Hamburgefonstiv quick", "Hamburgefonstiv\nThe quick brown\nfox jumps 1/250"]],
];

// The suffix method holds where a letter's glyph is its own, whatever the letters about it.
// Caveat's are not, without tracking: its contextual alternates (calt) choose a letter's
// glyph by the letters before it along the line, so a suffix measured alone is drawn in other
// glyphs than in its line (read at the default window: up to 1.97 css px off, on one line
// and on three). There the caret is held only at each line's two ends (the whole line
// measured, as drawn), and read in between; where it is in between is held against the same
// words put in whole (below: the page then lays the line out as the canvas draws it).
// With tracking a page and a canvas leave out a font's optional ligatures and contextual
// alternates (CSS Text's letter-spacing), and every place is held. The letter typed is an
// "e": Plus Jakarta Sans draws an "x" after a figure as its "×" (calt), 5.59 css px wider
// here than the "x" the suffix measures alone.
const CONTEXTUAL = new Set(["Caveat"]);

test("5: the caret is between the glyphs the canvas draws: seven fonts, tracking 0 and 0.55 em, one line and three", async () => {
  test.setTimeout(240_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const dpr = await dprOf();
  const limit = caretLimit(dpr);
  const problems = [];
  // `held`: "all" the readings, the line's "ends", or "none" (read only).
  const one = async (what, fields, held) => {
    const layer = text("t", { align: "left", fontSize: 96, ...fields });
    await putLayers([layer]);
    await typeIn("t");
    await ctx.window.keyboard.type("e");
    await ctx.window.mouse.move(2, 2);
    await settled();
    const carets = await caretsOf("t", layer);
    const worst = worstOf(held === "ends" ? carets.filter(({ end }) => end) : carets);
    note(`5 ${what} (dpr ${dpr}, held: ${held})`, held === "ends" ? { held: worst, all: worstOf(carets) } : worst);
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
    if (held === "none") return;
    if (limit !== null && worst.dx > limit) problems.push(`${what}: along the line ${worst.dx} css px`);
    if (worst.top > 1 / dpr || worst.bottom > 1 / dpr) problems.push(`${what}: up and down ${worst.top}, ${worst.bottom} css px`);
  };
  for (const [family, words] of CARET_FONTS) {
    for (const tracking of [0, 0.55]) {
      for (const [i, w] of words.entries()) {
        const held = tracking === 0 && CONTEXTUAL.has(family) ? "ends" : "all";
        await one(`${family}, tracking ${tracking}, ${i ? 3 : 1} line${i ? "s" : ""}`, { fontFamily: family, tracking, text: w }, held);
      }
    }
  }
  // Caveat with Chinese and an emoji in it: other faces in its line, read and not held.
  await one("Caveat with 中文 and an emoji", { fontFamily: "Caveat", text: "Caveat 你好 😀 mix" }, "none");

  // Typed key by key into an empty text, against the same words put in whole: the page shapes
  // again only what an edit changed (Chromium), and Caveat's typed line came out otherwise
  // than put in whole and drawn, up to 1.98 css px at its end (C5's skeptic; the editor has
  // it shaped whole at each input: TextCanvas's shapeWhole). Each caret against the one put in
  // whole, and the line's ends against the canvas.
  const caretXs = async (id) => {
    const { box } = (await layerCanvas()).nodes.find((n) => n.id === id);
    return editorOf(id).evaluate((el, x0) => [...Array(el.firstChild.data.length + 1).keys()].map((k) => {
      const range = document.createRange();
      range.setStart(el.firstChild, k);
      range.collapse(true);
      return (range.getClientRects()[0] ?? range.getBoundingClientRect()).left - x0;
    }), box.x);
  };
  for (const [family, tracking] of [["Caveat", 0], ["Caveat", 0.05], ["Inter", 0]]) {
    const words = "Lake Tahoe at dusk";
    const put = { align: "left", fontSize: 96, fontFamily: family, tracking };
    await putLayers([text("t", { ...put, text: words })]);
    await typeIn("t");
    await settled();
    const whole = await caretXs("t");
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
    const layer = text("t", { ...put, text: "" });
    await putLayers([layer]);
    await typeIn("t");
    await ctx.window.keyboard.type(words);
    await ctx.window.mouse.move(2, 2);
    await settled();
    const typed = await caretXs("t");
    const apart = round(Math.max(...typed.map((x, i) => Math.abs(x - whole[i]))), 4);
    const ends = worstOf((await caretsOf("t", layer)).filter(({ end }) => end));
    note(`5 ${family}, tracking ${tracking}, typed key by key (dpr ${dpr})`, { apart, ends });
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
    if (limit !== null && apart > limit) problems.push(`${family} typed: ${apart} css px from where it is put in whole`);
    if (limit !== null && ends.dx > limit) problems.push(`${family} typed: its ends ${ends.dx} css px off the canvas's`);
  }

  // Behind the subject (C5's skeptics: the editor was not moved to where the canvas put it).
  await backdoor("loadTestDepth", await nearOnTheRight(64));
  const behind = text("t", { align: "left", fontSize: 96, text: "Hamburgefonstiv quick", x: 0.2537, y: 0.4313, occlusion: 0.5 });
  await putLayers([behind]);
  await expect.poll(async () => !!(await backdoor("getLayerMask", "t")), { timeout: 15_000 }).toBe(true);
  await typeIn("t");
  await ctx.window.keyboard.type("e");
  await ctx.window.mouse.move(2, 2);
  await settled();
  expect((await layerCanvas()).nodes.find(({ id }) => id === "t").occluded, "composed behind the subject").toBe(true);
  const worst = worstOf(await caretsOf("t", behind));
  note(`5 behind the subject (dpr ${dpr})`, worst);
  await ctx.window.keyboard.press("Escape");
  await expect(editorOf("t")).toHaveCount(0);
  if (limit !== null && worst.dx > limit) problems.push(`behind the subject: along the line ${worst.dx} css px`);
  if (worst.top > 1 / dpr || worst.bottom > 1 / dpr) problems.push(`behind the subject: up and down ${worst.top}, ${worst.bottom} css px`);
  expect(problems).toEqual([]);
});

test("6: an IME's words are drawn as they are composed; once it is done the document has what was put in, one step", async () => {
  await openPhoto();
  await withIme(ctx, async (ime) => {
    const before = await putText("Hello");
    await startTyping();
    // The editor's colour, clear while an IME composes too: Chromium's spellchecker paints a
    // misspelt word in it (TextCanvas's EDITOR_LOOK; 22). Its fill is the line's then (23).
    const colour = () => editBox().evaluate((el) => getComputedStyle(el).color);
    await settled();
    expect(await colour(), "typed in, not composing").toBe("rgba(0, 0, 0, 0)");
    const { rasters } = await layerCanvas();
    await ime.compose("nihao");
    await expect.poll(async () => (await layerCanvas()).drafts.words ?? "").toContain("nihao");
    expect((await layerCanvas()).rasters, "the words composed made into a picture").toBeGreaterThan(rasters);
    expect(await wordsOf(), "not in the document while composed").toBe("Hello");
    expect(await colour(), "composing: clear still").toBe("rgba(0, 0, 0, 0)");
    await ime.put("你好");
    await expect(editBox()).toHaveText("Hello你好");
    await expect.poll(async () => (await layerCanvas()).drafts.words).toBe("Hello你好");
    expect(await colour(), "put in: clear").toBe("rgba(0, 0, 0, 0)");
    await ctx.window.keyboard.press("ControlOrMeta+Enter");
    await expect(editBox()).toHaveCount(0);
    await expect.poll(wordsOf).toBe("Hello你好");
    expect((await steps()).historyIndex, "one step").toBe(before.historyIndex + 1);
    expect((await layerCanvas()).drafts).toEqual({});
  });
});

// ── 26: Escape while an IME composes over words selected ─────────────────────

// The key goes to the IME, which takes what it composes back; Chromium leaves the words the
// composition took the place of out (as NSTextView does), and a text is entered with all its
// words selected: they were gone as the box was left. `main`'s editor closed on any Escape.
test("26: Escape while an IME composes over words selected gives them back, selected, in the box and on the canvas, and is no step; Backspace out of it leaves them deleted", async () => {
  await openPhoto();
  const inBox = () => editBox().evaluate((el) => {
    const selection = getSelection();
    const at = (node, offset) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.setEnd(node, offset);
      return range.toString().length;
    };
    return { text: el.textContent, sel: [at(selection.anchorNode, selection.anchorOffset), at(selection.focusNode, selection.focusOffset)] };
  });
  // `key` as the IME takes it (a key of code 229, no command and no text), what it composes gone.
  const composedAway = async (ime, key) => {
    for (const text of ["n", "ni", "ni h", "ni hao"]) await ime.compose(text);
    await expect.poll(async () => (await layerCanvas()).drafts.words ?? "").toContain("ni hao");
    await ime.cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: key, windowsVirtualKeyCode: 229 });
    await ime.cancel();
    await ime.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: key === "Escape" ? 27 : 8 });
  };
  await withIme(ctx, async (ime) => {
    const before = await putText("BASE");
    for (const { what, key, over, left, sel } of [
      { what: "Escape, over all of it", key: "Escape", over: [0, 4], left: "BASE", sel: [0, 4] },
      { what: "Escape, over a part", key: "Escape", over: [1, 3], left: "BASE", sel: [1, 3] },
      { what: "Escape, at its end", key: "Escape", over: [4, 4], left: "BASE", sel: [4, 4] },
      { what: "Backspace, over a part", key: "Backspace", over: [1, 3], left: "BE", sel: [1, 1] },
    ]) {
      await startTyping();
      await editBox().evaluate((el, [from, to]) => getSelection().setBaseAndExtent(el.firstChild, from, el.firstChild, to), over);
      await composedAway(ime, key);
      await expect.poll(inBox, what).toEqual({ text: left, sel });
      await expect.poll(async () => (await layerCanvas()).drafts.words ?? "BASE", `${what}: drawn`).toBe(left);
      if (key === "Backspace") {
        await ctx.window.keyboard.press("ControlOrMeta+z");
        await expect.poll(async () => (await inBox()).text, `${what}: taken back`).toBe("BASE");
      } else {
        await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
        expect((await inBox()).text, `${what}: nothing to redo`).toBe("BASE");
      }
      // Left by losing the focus, as by a click elsewhere: not an edit.
      await editBox().evaluate((el) => el.blur());
      await expect(editBox()).toHaveCount(0);
      expect(await wordsOf(), what).toBe("BASE");
      expect(await steps(), `${what}: no step`).toEqual(before);
    }
  });
});

// The line above an empty last one: composed over, Chromium takes the last line break in, and
// what Escape leaves is one short of the words around the selection.
test("27: Escape while an IME composes over the line above an empty last one gives that line back", async () => {
  await openPhoto();
  await withIme(ctx, async (ime) => {
    await putText("BASE");
    await startTyping();
    await ctx.window.keyboard.press("Enter");
    // Let the draft with its new line finish rendering before changing the
    // selection and starting the IME's own edit.
    await settled();
    // The first line and its break, up to the caret on the empty one.
    await editBox().evaluate((el) => {
      const selection = getSelection();
      selection.setBaseAndExtent(el, 0, selection.focusNode, selection.focusOffset);
    });
    const read = () => editBox().evaluate((el) => ({ text: el.textContent, picked: getSelection().toString() }));
    const before = await read();
    expect(before.text).toMatch(/^BASE\n+$/);
    expect(before.picked).toMatch(/^BASE\n/);
    for (const text of ["n", "ni", "ni h", "ni hao"]) await ime.compose(text);
    await expect.poll(async () => (await layerCanvas()).drafts.words ?? "").toContain("ni hao");
    await ime.cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 229 });
    await ime.cancel();
    await ime.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await expect.poll(read).toEqual(before);
    await editBox().evaluate((el) => el.blur());
    await expect(editBox()).toHaveCount(0);
    await expect.poll(wordsOf).toMatch(/^BASE\n*$/);
  });
});

// ── 23: an IME's words underlined ────────────────────────────────────────────

// `main`'s editor drew its words in the DOM, and Chromium the underline of CDP's composition
// (it has no underline spans, so no colour of its own) under the words composed in their fill:
// a line 1 css px thick at the bottom of their font's box (read on `main`, R5's C7d: the bottom
// 2 device px of the box at dpr 2, white for a white text, the fill's blue for a blue one, none
// for a clear fill). Faded with the layer's opacity is reasoned, not read (no look at 30 % was
// read on `main`): `main`'s editor had that opacity in its own style (TextLayerEl's textStyle,
// opacity layer.opacity / 100), which fades all it paints. From C5 the editor's fill is clear, and
// that line with it; from C7d the fill is the line's colour while an IME composes, a highlight
// drawing all the editor's words clear (TextCanvas's composingIn): Chromium's own line again,
// laid out by Chromium as the view is zoomed. (An IME whose marks give the line a colour of its
// own: Chromium draws it in that one, read with AppKit's marked text in C7d's loop 2, not here.)
// CDP's composition also has Chromium's default composition background (an opaque yellow), over
// the canvas's glyphs of the words composed, on `main` and here: no glyph of the canvas is read
// under it.
// The box of the characters `from` to `from + length` of the editor's words (css px of the
// page), begun in the node the character `from` is in (a new last line's, not the line break's
// end): the font's box, the words being one line and not turned.
const composedBox = (id, from, length) => editorOf(id).evaluate((el, [start, n]) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let at = 0;
  let begun = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!begun && start < at + node.data.length) { range.setStart(node, start - at); begun = true; }
    if (begun && start + n <= at + node.data.length) { range.setEnd(node, start + n - at); break; }
    at += node.data.length;
  }
  const { x, y, width, height } = range.getBoundingClientRect();
  return { x, y, width, height };
}, [from, length]);
const near = (data, i, [r, g, b], tolerance) => Math.abs(data[i] - r) <= tolerance && Math.abs(data[i + 1] - g) <= tolerance && Math.abs(data[i + 2] - b) <= tolerance;
// In `raw` (a shot of `area`): of the columns under `box` (2 device px in from either end),
// the share with a px of `colour` in the band about its bottom (2 css px above to 1 below),
// and of those from `from` (css px of the page) to the box; and the px of the accent in it
// above the band (2 device px in from its top), where the words composed are. `fade`: the
// line's colour drawn at that alpha, over what the box has under its words (its middle px 4
// css px above its bottom, under the baseline: CDP's composition background, read as `under`).
function lineUnder({ data, width }, area, box, line, dpr, from, fade = 1) {
  const col = (x) => Math.round((x - area.x) * dpr);
  const bottom = (box.y + box.height - area.y) * dpr;
  const [y0, y1] = [Math.floor(bottom - 2 * dpr), Math.ceil(bottom + dpr)];
  const at = (Math.round(bottom - 4 * dpr) * width + Math.round((col(box.x) + col(box.x + box.width)) / 2)) * 4;
  const below = [data[at], data[at + 1], data[at + 2]];
  const colour = line.map((c, i) => Math.round(c * fade + below[i] * (1 - fade)));
  const px = (x, y) => [0, 1, 2].map((i) => data[(y * width + x) * 4 + i]);
  const alike = (a, b, by) => a.every((v, i) => Math.abs(v - b[i]) <= by);
  // The browser draws its line in one row, or, where it has the words on a part of a px (on `main`
  // too, with the text 0.4 px lower: 2026-12-25), a part of it in one and the rest in the next.
  // How much is in the row over the box's bottom, all of it on `below`:
  const way = colour.map((c, i) => c - below[i]);
  const upper = (x, y) => {
    const p = px(x, y);
    const t = Math.max(0, Math.min(1, p.reduce((sum, v, i) => sum + (v - below[i]) * way[i], 0) / way.reduce((sum, v) => sum + v * v, 0)));
    return alike(p, below.map((v, i) => v + t * way[i]), 40) ? t : 0;
  };
  // and in the one the bottom is in, which `below` covers as much of as the line, over what is under the box.
  const under = px(Math.round((col(box.x) + col(box.x + box.width)) / 2), Math.round(bottom + 4 * dpr));
  const LOWER = Array.from({ length: 21 }, (_, k) => k / 20).map((t) => [t, under.map((v, i) => {
    const ground = v + t * (below[i] - v);
    return ground + fade * t * (line[i] - ground);
  })]).reverse();
  const lower = (x, y) => (LOWER.find(([, c]) => alike(px(x, y), c, 8)) ?? [0])[0];
  const lined = (x0, x1) => {
    let n = 0;
    for (let x = x0; x < x1; x++) {
      for (let y = y0; y < y1; y++) {
        if (upper(x, y) + lower(x, y + 1) >= 0.9) { n += 1; break; }
      }
    }
    return x1 > x0 ? n / (x1 - x0) : 0;
  };
  let accent = 0;
  for (let y = Math.round((box.y - area.y) * dpr) + 2; y < y0; y++) {
    for (let x = col(box.x) + 2; x < col(box.x + box.width) - 2; x++) if (near(data, (y * width + x) * 4, [210, 160, 90], 30)) accent += 1;
  }
  return { under: round(lined(col(box.x) + 2, col(box.x + box.width) - 2)), before: round(lined(col(from) + 2, col(box.x) - 2)), accent, colour, below };
}

test("23: an IME's words are underlined as they are composed, letter by letter, where main's editor had the line and in the text's fill at the layer's opacity (the accent where it is clear), on a new last line too, replacing the words all selected too, zoomed while composing too, no glyph of the editor's drawn; once put in or cancelled, none", async () => {
  test.setTimeout(90_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const dpr = await dprOf();
  // While it composes: the editor's fill (computed) and whether the highlight covers all its words.
  const editorState = () => editorOf("t").evaluate((el) => {
    const ranges = [...(CSS.highlights.get("af-composing") ?? [])];
    return { fill: getComputedStyle(el).webkitTextFillColor, all: ranges.length === 1 && ranges[0].toString() === el.textContent, ranges: ranges.length };
  });
  // The colour as computed: rgb() where it is opaque.
  const css = ([r, g, b], a) => (a === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`);
  const COMPOSED = "nihao";
  try {
    await caretHidden(true);
    // Each: [what, its fields, the line's colour, { fade: the layer's opacity, enter: Enter at the end
    // first, all: its words left all selected as the editor is put up, cancel: the composition
    // cancelled, not put in, zoom: the view zoomed by it about the words after the second letter }].
    for (const [look, fields, colour, { fade = 1, enter = false, all = false, cancel = false, zoom = 0 } = {}] of [
      ["white", {}, [255, 255, 255]],
      ["blue", { fillColor: "#1e3cb4" }, [30, 60, 180]],
      ["clear (Ghost)", { fillColor: "transparent", strokeEnabled: true, strokeColor: "#ffffff", strokeWidth: 2 }, [210, 160, 90]],
      // Faded with the layer, as `main`'s editor would fade it (the layer's opacity in its style:
      // reasoned, not read on `main`).
      ["white at 30 %", { opacity: 30 }, [255, 255, 255], { fade: 0.3 }],
      // A new last line: the words composed replace the editor's last line break (the caret's),
      // and are underlined whole from their first letter.
      ["white, after Enter at the end", {}, [255, 255, 255], { enter: true }],
      // The words all selected, as the editor is put up: the words composed replace them, and are
      // underlined alone from their first letter.
      ["white, replacing the words all selected", {}, [255, 255, 255], { all: true }],
      // Cancelled: CDP's empty composition, which ends it with nothing put in (taken to stand for
      // an IME's Escape; what an IME sends then was not read). The words as they were, the fill
      // clear and no highlight left.
      ["white, cancelled", {}, [255, 255, 255], { cancel: true }],
      // Zoomed while it composes: the line where Chromium lays the words out at the new size, read
      // before the next letter. Last: the view stays zoomed.
      ["white, zoomed ×2 after the second letter", {}, [255, 255, 255], { zoom: 2 }],
    ]) {
      await withIme(ctx, async (ime) => {
        await putLayers([text("t", { text: "Hello", ...fields })]);
        if (zoom) { // at the fit, also where a go before this one left it zoomed
          const at = await hitBoxOf("t").boundingBox();
          await zoomAt({ x: at.x + at.width / 2, y: at.y + at.height / 2 }, 1);
        }
        if (all) {
          await hitBoxOf("t").dblclick();
          await expect(editorOf("t")).toBeFocused();
          expect(await editorOf("t").evaluate(() => getSelection().toString()), `${look}: put up, its words all selected`).toBe("Hello");
        } else await typeIn("t");
        if (enter) await ctx.window.keyboard.press("Enter");
        await settled();
        const before = all ? "" : enter ? "Hello\n" : "Hello";
        let typed = await hitBoxOf("t").boundingBox();
        const read = async (n) => {
          const box = await composedBox("t", before.length, n);
          const area = around(typed, box, 8);
          return { box, area, ...lineUnder(await shot(area), area, box, colour, dpr, typed.x, fade) };
        };
        const fill = css(colour, fade);
        const steps = [];
        let first = null;
        let zoomed = null;
        let composing = null;
        for (let n = 1; n <= COMPOSED.length; n++) {
          const words = COMPOSED.slice(0, n);
          await ime.compose(words);
          await expect.poll(async () => (await layerCanvas()).drafts.t ?? "").toBe(before + words);
          steps.push(await editorState());
          if (n === 2 && zoom) {
            const at = await hitBoxOf("t").boundingBox();
            const was = (await state()).viewTransform?.scale ?? 1;
            await zoomAt({ x: at.x + at.width / 2, y: at.y + at.height / 2 }, zoom);
            await settled();
            expect((await state()).viewTransform?.scale ?? 1, `${look}: zoomed`).toBeGreaterThan(was * 1.8);
            typed = await hitBoxOf("t").boundingBox();
            zoomed = { ...(await editorState()), ...(await read(n)) };
          }
          if (n === 1 || n === COMPOSED.length) {
            await settled();
            const seen = { ...(await editorState()), ...(await read(n)) };
            if (n === 1) first = seen;
            else composing = seen;
          }
        }
        if (cancel) {
          await ime.cancel();
          await expect(editorOf("t")).toHaveText(before);
          // Its draft the words as they were, or let go of (the document has them).
          await expect.poll(async () => (await layerCanvas()).drafts.t ?? before).toBe(before);
        } else {
          await ime.put(COMPOSED);
          if (!enter) await expect(editorOf("t")).toHaveText(before + COMPOSED);
          await expect.poll(async () => (await layerCanvas()).drafts.t ?? "").toBe(before + COMPOSED);
        }
        await settled();
        const done = cancel ? "cancelled" : "put in";
        const put = { ...(await editorState()), ...lineUnder(await shot(composing.area), composing.area, composing.box, colour, dpr, typed.x, fade) };
        note(`23 ${look}: the editor's fill and the highlight at each update; the line's columns under the words composed and before them, the accent px over it, at the first letter, zoomed and all; ${done} (dpr ${dpr})`, {
          steps, first: { ...first, area: undefined }, zoomed: zoomed && { ...zoomed, area: undefined }, composing: { ...composing, area: undefined }, put: { ...put, area: undefined, box: undefined },
        });
        expect(steps, `${look}: at each update, the editor's fill the line's colour and all its words drawn clear`).toEqual([...COMPOSED].map(() => ({ fill, all: true, ranges: 1 })));
        const reads = [["the first letter", first], ...(zoom ? [[`zoomed ×${zoom}, before the next letter`, zoomed]] : []), ["all", composing]];
        for (const [when, seen] of reads) {
          expect([seen.fill, seen.all], `${look}, ${when}: the fill the line's colour, the words drawn clear`).toEqual([fill, true]);
          expect(seen.under, `${look}, ${when}: composing, a line under the words composed`).toBeGreaterThanOrEqual(0.9);
          expect(seen.before, `${look}, ${when}: composing, none under the words before them`).toBeLessThanOrEqual(0.05);
          expect(seen.accent, `${look}, ${when}: composing, no glyph in the accent`).toBe(0);
        }
        expect([put.fill, put.ranges], `${look}: ${done}, the fill clear, no highlight`).toEqual(["rgba(0, 0, 0, 0)", 0]);
        expect(put.under, `${look}: ${done}, no line`).toBeLessThanOrEqual(0.05);
        await ctx.window.keyboard.press("Escape");
        await expect(editorOf("t")).toHaveCount(0);
      });
    }
  } finally {
    await caretHidden(false);
  }
});

// The view zoomed by the wheel about `at` (page px) until it is `factor` of the fit, as 184's
// zoomAt (173's wheelZoom): ×e^(0.003 px) a wheel event.
async function zoomAt(at, factor) {
  for (let i = 0; i < 80; i++) {
    const now = (await state()).viewTransform?.scale ?? 1;
    if (Math.abs(Math.log(now / factor)) < 0.02) break;
    const deltaY = Math.max(-80, Math.min(80, -Math.log(factor / now) / 0.003));
    await ctx.window.evaluate(({ p, d }) => {
      document.elementFromPoint(p.x, p.y).dispatchEvent(new WheelEvent("wheel", {
        deltaY: d, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true, composed: true,
      }));
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, { p: at, d: deltaY });
  }
}

// The size by a drag on the panel's number field (which leaves the focus where it is, as 41
// has it), the font as an agent (MCP) changes it, the text not losing the focus (the panel's
// font menu is not tried here; ⌘Z and ⇧⌘Z are the editor's own while typing), and a zoom by
// the wheel.
test("7: a size, a font and a zoom while typing move the canvas's words and the editor together", async () => {
  test.setTimeout(90_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  let layer = text("t", { text: "Hamburgefonstiv", align: "left", fontSize: 96 });
  await putLayers([layer]);
  await typeIn("t");
  await ctx.window.keyboard.type(" typed");
  await ctx.window.mouse.move(2, 2);
  const dpr = await dprOf();
  const limit = caretLimit(dpr) ?? Infinity;
  const problems = [];
  const check = async (what) => {
    await settled();
    await expect(editorOf("t"), what).toBeFocused();
    expect((await layerCanvas()).drafts, what).toEqual({ t: "Hamburgefonstiv typed" });
    const { box } = (await layerCanvas()).nodes.find(({ id }) => id === "t");
    const worst = worstOf(await caretsOf("t", layer));
    note(`7 ${what} (dpr ${dpr})`, { ...worst, box: [round(box.x), round(box.width)] });
    if (worst.dx > limit || worst.top > 1 / dpr || worst.bottom > 1 / dpr) problems.push(`${what}: ${JSON.stringify(worst)}`);
    return box;
  };
  const first = await check("as typed");
  const size = ctx.window.locator('[data-editor-section="Font"] input[type="number"]').first();
  await size.hover(); // clear of the panel's foot in a low window (41's)
  const field = await size.boundingBox();
  const from = { x: field.x + field.width / 2, y: field.y + field.height / 2 };
  await ctx.window.mouse.move(from.x, from.y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(from.x + 40, from.y, { steps: 12 });
  await ctx.window.mouse.up();
  await ctx.window.mouse.move(2, 2);
  layer = { ...layer, fontSize: leafOf(await state(), "t").fontSize };
  expect(layer.fontSize, "scrubbed larger").toBeGreaterThan(110);
  const larger = await check(`its size scrubbed to ${layer.fontSize}`);
  expect(larger.width / first.width).toBeCloseTo(layer.fontSize / 96, 1);
  layer = { ...layer, fontFamily: "Playfair Display" };
  await command(ctx.window, "setNodeFields", "t", { fontFamily: layer.fontFamily });
  await check("in Playfair Display");
  const was = await hitBoxOf("t").boundingBox();
  await zoomAt({ x: was.x + was.width / 2, y: was.y + was.height / 2 }, 1.6);
  const zoomed = await check("zoomed in");
  expect(zoomed.width).toBeGreaterThan(larger.width * 1.2);
  await expect(editorOf("t")).toHaveText("Hamburgefonstiv typed");
  await ctx.window.keyboard.press("Escape");
  await expect(editorOf("t")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("8: the case the editor shows the words in is the canvas's: upper and title", async () => {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const upper = text("t", { text: "straße mixed Case", textCase: "upper", align: "left", fontSize: 96 });
  await putLayers([upper]);
  await typeIn("t");
  await ctx.window.keyboard.type(" ǆemal ﬁsh");
  await ctx.window.mouse.move(2, 2);
  await settled();
  const draft = (await layerCanvas()).drafts.t;
  expect(draft).toBe("straße mixed Case ǆemal ﬁsh");
  // The caret between the glyphs the canvas draws in upper case (ß two letters there, ﬁ two).
  const dpr = await dprOf();
  const worst = worstOf(await caretsOf("t", upper));
  note(`8 the caret in upper case (dpr ${dpr})`, worst);
  if (caretLimit(dpr) !== null) expect(worst.dx, "along the line").toBeLessThanOrEqual(caretLimit(dpr));
  expect(Math.max(worst.top, worst.bottom), "up and down").toBeLessThanOrEqual(1 / dpr);
  expect(await editorOf("t").evaluate((el) => el.innerText), "upper").toBe(draft.toUpperCase());
  await ctx.window.keyboard.press("Escape");
  await expect(editorOf("t")).toHaveCount(0);

  // Title case: CSS's capitalize, which the canvas's string follows (textState's
  // applyTextCase), the hit box's words once it is done.
  await putLayers([text("t", { text: "well-known e-mail (hello) a.b x_y", textCase: "title" })]);
  await typeIn("t");
  await ctx.window.keyboard.type(" ǆemal ßa 😀ok ᾳ iPhone 1/250 s");
  await settled();
  const shown = await editorOf("t").evaluate((el) => el.innerText);
  await doneWith("t");
  await backdoor("selectLayers", []);
  await settled();
  const drawn = await hitBoxOf("t").evaluate((el) => el.innerText);
  note("8 title case: the editor's, the canvas's", { shown, drawn });
  expect(shown).toBe(drawn);
});

test("9: no frame shows the words as they were once it is done: each compose from the blur on draws what was typed", async () => {
  await withText("Hello");
  await startTyping();
  await backdoor("traceLayerCanvas", true);
  await ctx.window.keyboard.type(" world");
  await settled();
  const typing = await backdoor("traceLayerCanvas", false);
  expect(typing.length).toBeGreaterThan(0);
  expect(typing.at(-1).texts.words).toBe("Hello world");
  await backdoor("traceLayerCanvas", true);
  await ctx.window.keyboard.press("ControlOrMeta+Enter");
  await expect(editBox()).toHaveCount(0);
  await expect.poll(wordsOf).toBe("Hello world");
  await settled();
  const blurred = await backdoor("traceLayerCanvas", false);
  note("9 the words of each compose from the blur on", blurred.map(({ texts, rasters }) => [texts.words, rasters]));
  expect(blurred.length, "drawn as it is done").toBeGreaterThan(0);
  expect(blurred.map(({ texts }) => texts.words)).toEqual(blurred.map(() => "Hello world"));
  expect((await layerCanvas()).drafts).toEqual({});
});

test("10: a frame's EXIF line, pinned at its right, grows to its left on the canvas as it is typed in: its right edge where it was, and where it is once done", async () => {
  const row = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), framedPhoto);
  await openEditorOn(ctx.window, row, "none");
  await backdoor("applyFramePreset", "bar-full");
  const id = "frame/exif";
  await expect(wrapper(id)).toBeAttached();
  const right = (box) => box.x + box.width;
  const blockOf = async () => (await layerCanvas()).nodes.find((n) => n.id === id).box;
  // Typed in twice, each time from what the last made: " · Tahoe" was the one C5's skeptic
  // saw move a screen px as it was done, at 1 a css px (the draft then placed by the
  // canvas's measure and the edge of the hit box; now by the layout's, EditorOverlay's).
  for (const words of [" · Tahoe", " · Lake Tahoe"]) {
    await backdoor("selectLayers", []);
    await ctx.window.mouse.move(2, 2);
    await settled();
    const shown = await blockOf();
    await typeIn(id);
    await ctx.window.keyboard.type(words);
    await ctx.window.mouse.move(2, 2);
    await settled();
    const lc = await layerCanvas();
    expect(lc.drafts[id]).toMatch(new RegExp(`${words}$`));
    const typed = await blockOf();
    // Within a screen px: the draft is pinned where the layout has the right edge, the node
    // drawn on the canvas's whole px. Read (R5's C5b, css px): 0.19 (default, dpr 2), 0.05
    // (the Mac mini's 1440 × 920), 0.46 (CI's and 684's, dpr 1), 0.10 (layers panel), 0.45
    // (dpr 1.5); C5 read 0.07 to 0.38. Was 1 css px at any density.
    const dpr = await ctx.window.evaluate(() => window.devicePixelRatio);
    expect(Math.abs(right(typed) - right(shown)), `${words}: its right edge as it is typed in`).toBeLessThanOrEqual(1 / dpr);
    expect(typed.x, words).toBeLessThan(shown.x - 10);
    // Done: where the layout puts it with those words, which is where it was drawn as they
    // were typed.
    await doneWith(id);
    await backdoor("selectLayers", []);
    await ctx.window.mouse.move(2, 2);
    await settled();
    const done = await blockOf();
    note(`10 ${JSON.stringify(words)}: its block before, typed and done (css px)`, {
      shown: [round(shown.x, 4), round(right(shown), 4)], typed: [round(typed.x, 4), round(right(typed), 4)], done: [round(done.x, 4), round(right(done), 4)],
    });
    expect(Math.abs(done.x - typed.x), `${words}: not moved as it is done`).toBeLessThan(0.01);
    expect(Math.abs(done.width - typed.width), words).toBeLessThan(0.01);
  }
});

// ── 11: a last line break ─────────────────────────────────────────────────────

// The canvas draws a line for each \n, a last one too; the page none for a last one in a
// `pre` box: the text's box and its editor have one more (C5's skeptic: done, the box was a
// line short of the block drawn, its middle half a line off).
test("11: a text ending in a line break: its box as tall as the canvas's block, typed in and done", async () => {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const against = async (what) => {
    await settled();
    const hit = await hitBoxOf("t").boundingBox();
    const { box } = (await layerCanvas()).nodes.find(({ id }) => id === "t");
    note(`11 ${what}: the box's top and height, the block's`, { hit: [round(hit.y), round(hit.height)], block: [round(box.y), round(box.height)] });
    expect(Math.abs(hit.height - box.height), `${what}: as tall`).toBeLessThanOrEqual(1);
    expect(Math.abs(hit.y - box.y), `${what}: as high`).toBeLessThanOrEqual(1);
  };
  for (const words of ["Hello\n", "Two\nlines\n\n"]) {
    await putLayers([text("t", { text: words })]);
    await against(JSON.stringify(words));
    await typeIn("t");
    await ctx.window.mouse.move(2, 2);
    await against(`${JSON.stringify(words)} typed in`);
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
  }
  // A line break typed at the end, then done: the document's words end in it.
  await putLayers([text("t", { text: "Hello" })]);
  await typeIn("t");
  await ctx.window.keyboard.press("Enter");
  await doneWith("t");
  await backdoor("selectLayers", []);
  await ctx.window.mouse.move(2, 2);
  expect(leafOf(await state(), "t").text).toBe("Hello\n");
  await against("an Enter typed at its end, done");
});

// ── 12: in a frame, the caret ─────────────────────────────────────────────────

// In a frame the stage is the export's lattice at its width (R5's C5b): the canvas draws the
// words on the file's W, and the editor is put where it draws them (LayerCanvas's
// placeTyped), the output's box then whole screen px wide with no part of a px left at its
// far edge. Bar-id's model line on a camera's photo larger than the stage, and a text on
// solid margins, each typed into: the caret between the glyphs as near as 5's (caretLimit),
// up and down a screen px.
test("12: in a frame the caret is between the glyphs the canvas draws: bar-id's model line, and a text on solid margins", async () => {
  test.setTimeout(120_000);
  const camera = path.join(tmp, "camera-large.jpg");
  await sharp({ create: { width: 3600, height: 2400, channels: 3, background: { r: GREY, g: GREY, b: GREY } } })
    .withExif({ IFD0: { Make: "Canon", Model: "Canon EOS R6m2" }, IFD2: { FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400" } })
    .jpeg({ quality: 95 }).toFile(camera);
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), camera);
  await expect.poll(async () => !!(await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), camera))?.image_metadata?.camera_model, { timeout: 20_000 }).toBe(true);
  const dpr = await dprOf();
  const limit = caretLimit(dpr);
  const problems = [];
  // The text's size as the canvas has it on the output (traceLayerCanvas's sizes: the plan's
  // node, its size against the photo's width put on the artboard's), which caretsOf measures
  // the line at; the rest of its fields as put, a template's weight and line height its
  // drawing's (layerRaster's) own where it leaves them.
  const asDrawn = async (id, layer) => {
    const { sizes } = await backdoor("traceLayerCanvas", true);
    await backdoor("traceLayerCanvas", false);
    return { fontWeight: 400, lineHeight: 1.2, ...layer, fontSize: sizes[id] };
  };
  const read = async (what, id, put) => {
    const layer = await asDrawn(id, put);
    await typeIn(id);
    await ctx.window.keyboard.type("e");
    await ctx.window.mouse.move(2, 2);
    await settled();
    const { stageLattice } = await state();
    if (!stageLattice?.exact) problems.push(`${what}: not on the export's lattice`);
    const worst = worstOf(await caretsOf(id, layer));
    note(`12 ${what} (dpr ${dpr}, W ${stageLattice?.W})`, worst);
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf(id)).toHaveCount(0);
    if (limit !== null && worst.dx > limit) problems.push(`${what}: along the line ${worst.dx} css px`);
    if (worst.top > 1 / dpr || worst.bottom > 1 / dpr) problems.push(`${what}: up and down ${worst.top}, ${worst.bottom} css px`);
  };

  const row = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), camera);
  await openEditorOn(ctx.window, row, "none");
  await backdoor("applyFramePreset", "bar-id");
  const model = "frame/model";
  await expect(wrapper(model)).toBeAttached();
  await backdoor("selectLayers", []);
  await ctx.window.mouse.move(2, 2);
  await settled();
  const layer = leafOf(await state(), model);
  await read("bar-id's model line", model, layer);
  await closeEditor(ctx.window);

  await openEditorOn(ctx.window, camera, "artboard");
  await backdoor("setPad", { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 });
  await ctx.window.locator('[data-bg-color="#000000"]').click();
  await expect(ctx.window.locator('canvas[data-frame-background="solid"]')).toHaveCount(1);
  await openTool(ctx.window, "none");
  const words = text("t", { align: "left", fontSize: 96, text: "Hamburgefonstiv quick", x: 0.4, y: 0.4 });
  await putLayers([words]);
  await settled();
  await read("a text on solid margins", "t", words);
  expect(problems).toEqual([]);
});

// ── 13: ⌘Z while typing, the words measured at each key ───────────────────────

// A frame's EXIF line is pinned at its right: the words typed in it are drawn where the
// layout's measure of them puts it (EditorOverlay's draftTyped), which asks the page's DOM
// measure at each key (textState's measureTextWidthDOM). The browser ends the typing its ⌘Z
// takes back whole when a node is taken out of the page, as a measure did, putting the words
// in a new text node of its own: ⌘Z took back the last letter only (R5's C5 refix), and
// in any text, now and then, when a font loaded while it was typed in (1's flake, from
// before C5). Words no other case types: the layout keeps a width once measured.
test("13: ⌘Z while typing in a frame's EXIF line, measured at each key, takes back the typing, not a letter", async () => {
  const row = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), framedPhoto);
  await openEditorOn(ctx.window, row, "none");
  await backdoor("applyFramePreset", "bar-full");
  const id = "frame/exif";
  await expect(wrapper(id)).toBeAttached();
  await backdoor("selectLayers", []);
  await ctx.window.mouse.move(2, 2);
  await settled();
  await jobsTakenIn(); // those 12's photo started
  const before = await steps();
  await typeIn(id);
  const words = () => editorOf(id).evaluate((el) => el.textContent);
  const entered = await words();
  await ctx.window.keyboard.type(" Yreka");
  expect(await words()).toBe(`${entered} Yreka`);
  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(words, { message: "the typing taken back whole" }).toBe(entered);
  await expect(editorOf(id)).toBeFocused();
  expect(await steps(), "no step of the edit taken back").toEqual(before);
  await ctx.window.keyboard.press("Escape");
  await expect(editorOf(id)).toHaveCount(0);
  expect(await steps()).toEqual(before);
});

// ── 14 to 18: a text typed in drawn without its effects (R5's C5c) ───────────────

// The owner's decision of 2026-12-16 (「打字的时候可以完全不用显示效果，确认了再显示？」, its
// details as Sketch and Figma have them): from the moment a text is typed in until it is done,
// the stage draws it without its shadow, glow and stroke, as Sketch does; its fill and the rest
// as they are; a text whose fill is (near) transparent keeps its stroke (Figma's). With them
// again once it is done or left. The document, and so the file, has them all along.
// Each effect in a colour of its own, which neither the fill (white), the photo (grey), the
// caret, a selection nor a handle (the accent) has: a shadow far off in green, a glow in blue, a
// thick stroke in magenta.
const FX = {
  shadow: true, shadowX: 60, shadowY: 60, shadowBlur: 0, shadowColor: "#00ff00", shadowOpacity: 100,
  glow: true, glowColor: "#0000ff", glowOpacity: 100, glowBlur: 10, glowIntensity: 2,
  strokeEnabled: true, strokeWidth: 6, strokeColor: "#ff00ff", strokeMode: "solid",
};
const fxText = (id, rest = {}) => text(id, { text: "Hello", fontWeight: 700, bold: true, fontSize: 160, ...FX, ...rest });
// The px of each effect's colour in a picture: one channel 80 over the others (the shadow's
// green, the glow's blue), or two over the third (the stroke's magenta).
function inksOf({ data }) {
  const out = { shadow: 0, glow: 0, stroke: 0 };
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (g - Math.max(r, b) > 80) out.shadow += 1;
    else if (b - Math.max(r, g) > 80) out.glow += 1;
    else if (Math.min(r, b) - g > 80) out.stroke += 1;
  }
  return out;
}
const NONE = { shadow: 0, glow: 0, stroke: 0 };
// What is seen about text `id` as it is now: its hit box and as far about it as the shadow is
// off and the glow reaches (60 and 4 × 10 of 1920 a side; 0.6 of the hit box's height a side is
// past both at any size), css px of the page; and that area's pixels, read by `shot`.
async function fxArea(id) {
  const box = await hitBoxOf(id).boundingBox();
  return around(box, box, box.height * 0.6 + 4);
}
// Everything drawn, nothing selected, no pointer over it.
async function still() {
  await backdoor("selectLayers", []);
  await ctx.window.mouse.move(2, 2);
  await settled();
}
const inkAt = async (what, area) => {
  const ink = inksOf(await shot(area));
  note(what, ink);
  return ink;
};
const allThere = (ink, what) => {
  for (const effect of ["shadow", "glow", "stroke"]) expect(ink[effect], `${what}: its ${effect}`).toBeGreaterThan(0);
};
const layerOf = async (id) => leafOf(await state(), id);

test("14: a text typed in is drawn without its shadow, glow and stroke from the moment it is, typed or not; with them once it is done (a click out) or left (Escape)", async () => {
  test.setTimeout(90_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  await putLayers([fxText("t")]);
  await still();
  const area = await fxArea("t");
  allThere(await inkAt("14 before", area), "before");
  try {
    await caretHidden(true);
    // Entered, no key yet (its words all selected).
    await hitBoxOf("t").dblclick();
    await expect(editorOf("t")).toBeFocused();
    await ctx.window.mouse.move(2, 2);
    await settled();
    expect(await inkAt("14 entered", area), "entered, before any key").toEqual(NONE);
    await ctx.window.keyboard.press("End");
    await ctx.window.keyboard.type(" world");
    await settled();
    expect((await layerCanvas()).drafts).toEqual({ t: "Hello world" });
    expect(await inkAt("14 typed", area), "typed").toEqual(NONE);
    // Done by a click on the photo clear of it: drawn with them, the words in.
    const box = await hitBoxOf("t").boundingBox();
    await ctx.window.mouse.click(box.x + box.width / 2, box.y - box.height * 1.2);
    await expect(editorOf("t")).toHaveCount(0);
    await expect.poll(async () => (await layerOf("t")).text).toBe("Hello world");
    await still();
    allThere(await inkAt("14 done", await fxArea("t")), "done");

    // Typed in again and left with Escape: drawn as before it was typed in, from the picture
    // kept (none made), pixel for pixel.
    const doneArea = await fxArea("t");
    const done = await shot(doneArea);
    await typeIn("t");
    await ctx.window.keyboard.type("!!");
    await ctx.window.mouse.move(2, 2);
    await settled();
    expect(await inkAt("14 typed again", doneArea), "typed again").toEqual(NONE);
    const { rasters } = await layerCanvas();
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
    await still();
    const left = await shot(doneArea);
    const apart = difference(done, left);
    note("14 left with Escape against done before (RGB)", { mean: round(apart.mean, 4), max: apart.max, rasters: [rasters, (await layerCanvas()).rasters] });
    expect(apart.max, "as it was").toBe(0);
    expect((await layerCanvas()).rasters, "from the picture kept: none made").toBe(rasters);
    expect((await layerOf("t")).text).toBe("Hello world");
  } finally {
    await caretHidden(false);
  }
});

test("15: a text whose fill is clear keeps its stroke while it is typed in; its shadow not", async () => {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  await putLayers([fxText("t", { fillOpacity: 0, glow: false })]);
  await still();
  const area = await fxArea("t");
  const seen = await shot(area);
  const before = inksOf(seen);
  note("15 before", before);
  expect(before.stroke, "its stroke").toBeGreaterThan(0);
  expect(before.shadow, "its shadow").toBeGreaterThan(0);
  try {
    await caretHidden(true);
    await typeIn("t");
    await ctx.window.keyboard.type(" world");
    await ctx.window.mouse.move(2, 2);
    await settled();
    const typing = await inkAt("15 typed", area);
    expect(typing.stroke, "its stroke while typed in").toBeGreaterThan(0);
    expect(typing.shadow, "no shadow while typed in").toBe(0);
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
  } finally {
    await caretHidden(false);
  }
  await still();
  const apart = difference(seen, await shot(area));
  note("15 left against before (RGB)", { mean: round(apart.mean, 4), max: apart.max });
  expect(apart.max, "left as it was").toBe(0);
});

test("16: effects turned on while a text is typed in are in the document at once and drawn once it is done; the file has them", async () => {
  test.setTimeout(90_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const plain = fxText("t", { shadow: false, glow: false, strokeEnabled: false });
  await putLayers([plain]);
  await still();
  const area = await fxArea("t");
  expect(await inkAt("16 before", area)).toEqual(NONE);
  try {
    await caretHidden(true);
    await typeIn("t");
    await ctx.window.keyboard.type(" world");
    // As an agent (MCP) would: the text keeps the focus. A click on the panel's switch takes
    // it, which ends the typing; a panel number scrubbed does not (18). ⌘Z and ⇧⌘Z are the
    // editor's own while it is typed in (they take back its words, 1).
    await command(ctx.window, "setNodeFields", "t", FX);
    await ctx.window.mouse.move(2, 2);
    await settled();
    await expect(editorOf("t"), "still typed in").toBeFocused();
    expect(await layerOf("t"), "the document has them").toMatchObject({ shadow: true, glow: true, strokeEnabled: true });
    expect(await inkAt("16 turned on while typed in", area), "not drawn while typed in").toEqual(NONE);
    await doneWith("t");
  } finally {
    await caretHidden(false);
  }
  await expect.poll(async () => (await layerOf("t")).text).toBe("Hello world");
  await still();
  allThere(await inkAt("16 done", await fxArea("t")), "done");
  const file = path.join(tmp, "typed-effects.png");
  await backdoor("saveAs", file);
  await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
  const toasts = ctx.window.getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  const saved = inksOf(await readRaw(file));
  note("16 the saved file", saved);
  allThere(saved, "the saved file");
});

test("17: in a frame (bar-id, on the export's lattice) too: without them while typed in, as before once left", async () => {
  test.setTimeout(90_000);
  const row = await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), framedPhoto);
  await openEditorOn(ctx.window, row, "none");
  await backdoor("applyFramePreset", "bar-id");
  await expect(wrapper("frame/model")).toBeAttached();
  await putLayers([fxText("t", { fontSize: 120 })]);
  await still();
  expect((await state()).stageLattice?.exact, "on the export's lattice").toBe(true);
  const area = await fxArea("t");
  const seen = await shot(area);
  allThere(inksOf(seen), "before");
  note("17 before", inksOf(seen));
  try {
    await caretHidden(true);
    await typeIn("t");
    await ctx.window.mouse.move(2, 2);
    await settled();
    expect(await inkAt("17 entered", area), "entered").toEqual(NONE);
    await ctx.window.keyboard.type("!");
    await settled();
    expect(await inkAt("17 typed", area), "typed").toEqual(NONE);
    const { rasters } = await layerCanvas();
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
    await still();
    const apart = difference(seen, await shot(area));
    note("17 left against before (RGB)", { mean: round(apart.mean, 4), max: apart.max });
    expect(apart.max, "as it was").toBe(0);
    expect((await layerCanvas()).rasters, "from the picture kept: none made").toBe(rasters);
  } finally {
    await caretHidden(false);
  }
});

test("18: a panel number scrubbed while a text is typed in (its stroke's width) keeps it typed in: in the document at once, drawn once it is left", async () => {
  test.setTimeout(90_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  await putLayers([fxText("t")]);
  await still();
  const area = await fxArea("t");
  const before = await inkAt("18 before", area);
  allThere(before, "before");
  // The Stroke section's width: a field scrubbed by a drag (ui/NumberInput's), whose press
  // leaves the focus where it is.
  const width = ctx.window.locator('[data-editor-section="Stroke"] input[type="number"]').first();
  try {
    await caretHidden(true);
    await typeIn("t");
    await ctx.window.keyboard.type(" world");
    await width.scrollIntoViewIfNeeded();
    await expect(width).toHaveValue(String(FX.strokeWidth));
    const box = await width.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await ctx.window.mouse.move(x, y);
    await ctx.window.mouse.down();
    await ctx.window.mouse.move(x + 12, y, { steps: 12 });
    await ctx.window.mouse.up();
    await expect(editorOf("t"), "still typed in").toBeFocused();
    expect((await layerOf("t")).strokeWidth, "the document has it at once").toBe(FX.strokeWidth + 12);
    // The keys still go to the editor.
    await ctx.window.keyboard.type("!");
    await ctx.window.mouse.move(2, 2);
    await settled();
    expect((await layerCanvas()).drafts).toEqual({ t: "Hello world!" });
    expect(await inkAt("18 scrubbed while typed in", area), "not drawn while typed in").toEqual(NONE);
    // Left with Escape: its words as they were, its stroke as scrubbed.
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
  } finally {
    await caretHidden(false);
  }
  expect(await layerOf("t")).toMatchObject({ text: "Hello", strokeWidth: FX.strokeWidth + 12 });
  await still();
  const left = await inkAt("18 left", area);
  allThere(left, "left");
  expect(left.stroke, "drawn with its stroke as scrubbed: wider than before").toBeGreaterThan(before.stroke);
});

// ── 19: a text past the cap typed in (R5's C6) ───────────────────────────────

// From R5's C6 a text past the stage's cap (4096 px a side or 16 MP at the stage's density) is
// drawn as a piece of the view at that density. Typed in, zoomed in 10×, its words are a
// draft: at each key a piece made at once at the stage's density whatever the budget,
// covering what is seen; no stand-in made for them (a draft drawn without a shadow or a glow,
// as C5c draws a text typed in, has none) and settled without one; the caret between the
// glyphs the canvas draws, by 12's measure.
test("19: a text past the cap typed in at 10× is a piece at the stage's density at each key, the caret between its glyphs", async () => {
  test.setTimeout(120_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const dpr = await dprOf();
  const limit = caretLimit(dpr);
  // 1000 px of the stage's at 10× of the fit: its line about 8000 px long, past 4096.
  const fit = (await state()).outputRect.width * dpr;
  const layer = text("t", { text: "Hamburgefonstiv", align: "left", fontSize: (1000 * 1920) / (10 * fit), x: 0.25 });
  await putLayers([layer]);
  await settled();
  await typeIn("t");
  const was = await hitBox("t");
  await zoomAt({ x: was.x + was.width * 0.8, y: was.y + was.height / 2 }, 10);
  await ctx.window.mouse.move(2, 2);
  await settled();
  await expect(editorOf("t"), "still typed in after the zoom").toBeFocused();
  const start = await layerCanvas();
  const [first] = start.nodes.filter(({ id }) => id === "t");
  expect(first, "zoomed in, a piece at the stage's density").toEqual(expect.objectContaining({ drawn: true, cut: true, covered: true, density: start.target.width }));
  const readings = [];
  let words = layer.text;
  for (const key of [" ", "t", "y", "p", "e", "d"]) {
    await ctx.window.keyboard.type(key);
    words += key;
    await settled();
    const lc = await layerCanvas();
    const [node] = lc.nodes.filter(({ id }) => id === "t");
    readings.push({ key, cut: node.cut, covered: node.covered, density: node.density, W: lc.target.width, standIn: node.standIn, standIns: lc.standInRasters - start.standInRasters });
    expect(lc.drafts, `"${key}": the words typed`).toEqual({ t: words });
    expect(node, `"${key}": a piece of what is seen at the stage's density, no stand-in for the draft`).toEqual(expect.objectContaining({
      drawn: true, cut: true, covered: true, density: lc.target.width, standIn: null, fits: false,
    }));
    expect(lc.standInRasters, `"${key}": no stand-in made`).toBe(start.standInRasters);
  }
  note(`19 (dpr ${dpr}): per key, drawn from a piece, covered, its density and the stage's W, its stand-in, stand-ins made`, readings);
  const worst = worstOf(await caretsOf("t", layer));
  note(`19 the caret (dpr ${dpr}, W ${start.target.width})`, worst);
  if (limit !== null) expect(worst.dx, "the caret along the line from the glyphs drawn (css px)").toBeLessThanOrEqual(limit);
  expect(worst.top, "and up").toBeLessThanOrEqual(1 / dpr);
  expect(worst.bottom, "and down").toBeLessThanOrEqual(1 / dpr);
  await ctx.window.keyboard.press("Escape");
  await expect(editorOf("t")).toHaveCount(0);
});

// ── 20: a typed text whose fill is "transparent" (the Ghost preset's) ──────────

// The Ghost preset (textState.js) is a fill of the colour "transparent" at an opacity of 100,
// and a stroke. Since main's #662 hexToRgba paints that colour clear at any opacity, so its
// letters are hollow; typed in, it keeps its stroke as 15's clear fill does (editedLook reads
// how clear the fill is drawn off layerRaster's textFill). Until that read the colour (R5's
// "a typed text whose fill is transparent keeps its stroke"), its stroke was taken off while it
// was typed in and nothing of its words was seen: the stroke read 0. Its letters are never
// black (hexToRgba before #662 filled them black): no px near black (each channel under 30) on
// the stage before, typed in and left, where the photo (grey 90) and the effects' colours have
// none. FX's colours (#15's shape), not the preset's white stroke, so inksOf tells them apart.
const nearBlack = ({ data }) => {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) < 30) n += 1;
  return n;
};

test("20: a text whose fill is \"transparent\" (the Ghost preset's) keeps its stroke while it is typed in, its shadow not; its letters never black", async () => {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  await putLayers([fxText("t", { fillColor: "transparent", fillOpacity: 100, glow: false })]);
  await still();
  const area = await fxArea("t");
  const seen = await shot(area);
  const before = { ...inksOf(seen), black: nearBlack(seen) };
  note("20 before", { ...before, window: await ctx.window.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]) });
  expect(before.stroke, "its stroke").toBeGreaterThan(0);
  expect(before.shadow, "its shadow").toBeGreaterThan(0);
  expect(before.black, "its letters not black").toBe(0);
  try {
    await caretHidden(true);
    await typeIn("t");
    await ctx.window.keyboard.type(" world");
    await ctx.window.mouse.move(2, 2);
    await settled();
    expect((await layerCanvas()).drafts).toEqual({ t: "Hello world" });
    const shown = await shot(area);
    const typing = { ...inksOf(shown), black: nearBlack(shown) };
    note("20 typed", typing);
    expect(typing.stroke, "its stroke while typed in").toBeGreaterThan(0);
    expect(typing.shadow, "no shadow while typed in").toBe(0);
    expect(typing.black, "its letters not black while typed in").toBe(0);
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
  } finally {
    await caretHidden(false);
  }
  await still();
  const left = await shot(area);
  const apart = difference(seen, left);
  note("20 left against before (RGB)", { mean: round(apart.mean, 4), max: apart.max, black: nearBlack(left) });
  expect(nearBlack(left), "its letters not black once left").toBe(0);
  expect(apart.max, "left as it was").toBe(0);
});

// ── 21: a caret taken past the view's edge scrolls nothing ───────────────────

// The editor's view (data-editor-viewport) was overflow: hidden, which the browser still
// scrolls to bring a caret into view: zoomed in, the caret taken past the view's right edge
// (End, then a key) scrolled it, the cards on the right went off the screen with the
// stage, and the layer canvas (drawn for the view where it is) with them: none of the words
// was seen, typed in, left or panned, until the editor was closed (R5's review, 2026-12-18:
// the view scrolled 2586 css px in the default window, its white px 550972 before, 0 typed
// in; `main` scrolled it too, its words in the DOM going along). It is overflow: clip from
// then on, as body is: nothing scrolls, where the view is is the pan's alone. Read before,
// typed in and left: what is scrolled anywhere on the page, and the page itself; the panel's,
// the rail's and the insert bar's corners; the view's canvases' boxes. The panel is the text's:
// there while the text is selected, before and once it is left, and away with it, nothing else
// moved. And the stage's px (the view but the floating panel and the rail): typed in, a key
// added and taken back with the caret past the edge, as before; left, as before.
async function placesOf() {
  return ctx.window.evaluate(() => {
    const scrolled = [...document.querySelectorAll("*")].filter((el) => el.scrollLeft || el.scrollTop).map((el) => {
      const data = [...el.attributes].filter(({ name }) => name.startsWith("data-")).map(({ name }) => name).join(" ");
      return `${el.tagName.toLowerCase()} [${data}] ${el.scrollLeft},${el.scrollTop}`;
    });
    const box = (el) => { const r = el?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100) : null; };
    // The panel's, the rail's and the insert bar's corners: null for a panel that is not shown.
    // One that is not on the page stays nowhere: it throws.
    const corner = (scope) => {
      const el = document.querySelector(`[data-editor-wheel-scope="${scope}"]`);
      if (!el) throw new Error(`placesOf: no ${scope} on the page`);
      return el.hidden ? null : box(el).slice(0, 2);
    };
    return {
      scrolled, page: [scrollX, scrollY],
      panel: corner("panel"), rail: corner("rail"), insertBar: corner("insert"),
      canvases: [...document.querySelectorAll("[data-editor-viewport] canvas")].map(box),
    };
  });
}
// The view's middle (page px), and a sideways wheel over the view moving what it shows `dx`
// css px to the right.
const viewMiddle = async () => {
  const view = await ctx.window.locator("[data-editor-viewport]").first().boundingBox();
  return { x: view.x + view.width / 2, y: view.y + view.height / 2 };
};
async function panBy(dx) {
  await ctx.window.evaluate((d) => {
    document.querySelector("[data-editor-viewport]").dispatchEvent(new WheelEvent("wheel", { deltaX: -d, deltaY: 0, bubbles: true, cancelable: true, composed: true }));
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, dx);
}
const whiteOf = ({ data }) => {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (Math.min(data[i], data[i + 1], data[i + 2]) > 225) n += 1;
  return n;
};

test("21: zoomed in, a caret taken past the view's edge (End, a key) scrolls nothing: the panel, the rail, the insert bar and the words stay where they are, typed in and left", async () => {
  test.setTimeout(120_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const dpr = await dprOf();
  // Its line about 0.6 of the photo's width (0.2 to 0.8), so at 10× of the fit about six times
  // the photo's width at the fit: from where a pan can bring its start into the view to well
  // past the view's right edge, in any window.
  await putLayers([text("t", { text: "Hamburgefonstiv", fontSize: 144, x: 0.5 })]);
  await settled();
  // Zoomed in 10× (the wheel's zoom keeps the view's middle where it is), then panned (a
  // sideways wheel) until its first letters are in the view, past the layers panel where it is
  // open: the rest of the line past the view's right edge.
  await zoomAt(await viewMiddle(), 10);
  const view = await ctx.window.locator("[data-editor-viewport]").first().boundingBox();
  const panel = ctx.window.locator('[data-editor-wheel-scope="layers"]');
  const layers = (await panel.count()) ? await panel.first().boundingBox() : null;
  const from = Math.max(view.x, layers && layers.x < view.x + view.width / 2 ? layers.x + layers.width : view.x) + 100;
  for (let i = 0; i < 40; i++) {
    const { x } = await hitBox("t");
    if (Math.abs(x - from) < 40) break;
    await panBy(Math.max(-400, Math.min(400, from - x)));
  }
  await still();
  const zoomed = await hitBox("t");
  note("21 zoomed", { zoomed, view, layers, transform: (await state()).viewTransform });
  expect(Math.abs(zoomed.x - from), "its first letters in the view").toBeLessThan(40);
  expect(zoomed.x + zoomed.width, "its end past the view's right edge").toBeGreaterThan(view.x + view.width);
  const at = { x: zoomed.x + 0.02 * zoomed.width, y: zoomed.y + zoomed.height / 2 };
  const bare = await placesOf();
  expect(bare.panel, "nothing selected: no panel").toBeNull();
  await backdoor("selectLayers", ["t"]);
  await settled();
  const places = await placesOf();
  expect(places.panel, "the text selected: its panel").not.toBeNull();
  expect({ ...places, panel: null }, "nothing else moved as it came").toEqual(bare);
  await still();
  // What is read of the stage: the view from the layers panel (where it is open) to the
  // floating panel, which shows the text's sections while it is typed in, short of that one's
  // shadow (some 26 px): it is there while the text is selected, not before nor after.
  const stage = { x: from - 100, y: view.y, width: places.panel[0] - 32 - (from - 100), height: view.height };
  const seen = await shot(stage);
  note(`21 before (dpr ${dpr})`, { ...places, white: whiteOf(seen), view, stage, line: zoomed });
  expect(whiteOf(seen), "its words seen").toBeGreaterThan(0);
  try {
    await caretHidden(true);
    // Typed into where it is seen (a locator's click would bring its middle into view).
    await ctx.window.mouse.dblclick(at.x, at.y);
    await expect(editorOf("t")).toBeFocused();
    await ctx.window.keyboard.press("End");
    await ctx.window.keyboard.type("Y");
    await ctx.window.mouse.move(2, 2);
    await settled();
    expect((await layerCanvas()).drafts).toEqual({ t: "HamburgefonstivY" });
    const typing = await placesOf();
    note("21 typed in", typing);
    expect(typing, "typed in, the caret past the view's edge: nothing scrolled, nothing moved").toEqual(places);
    // Taken back (the box's middle is its place: a key added moves the line by half of it),
    // the caret still past the edge: the words drawn while typed in as they were before.
    await ctx.window.keyboard.press("Backspace");
    await settled();
    const typed = await shot(stage);
    const drawn = difference(seen, typed);
    note("21 typed and taken back, against before (RGB)", { ...(await placesOf()), white: whiteOf(typed), mean: round(drawn.mean, 4), max: drawn.max, within: drawn.within, drafts: (await layerCanvas()).drafts });
    expect(await placesOf(), "taken back: nothing scrolled, nothing moved").toEqual(places);
    expect([drawn.max, drawn.within], "its words drawn while typed in, as before").toEqual([0, null]);
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
    await settled();
    expect(await placesOf(), "left, selected still: nothing scrolled, nothing moved").toEqual(places);
  } finally {
    await caretHidden(false);
  }
  await still();
  const left = await shot(stage);
  const apart = difference(seen, left);
  note("21 left against before (RGB)", { ...(await placesOf()), mean: round(apart.mean, 4), max: apart.max, white: whiteOf(left) });
  expect(await placesOf(), "left and let go of: nothing scrolled, nothing moved").toEqual(bare);
  expect(apart.max, "left as it was").toBe(0);
});

// ── 22: a misspelt word typed in is not drawn over the canvas's words ────────

// Chromium's spellchecker paints a word it marks misspelt in the editor's `color`, not in its
// fill: with the colour the accent (C5 to C7c) a misspelt word typed in was drawn in the accent,
// at the line's size, over the canvas's words (C7c's review: a typed "Hamburgefonstiv", about
// 17,300 accent px), and at large sizes it cost the canvas its own glyphs at each key (G16). Its
// red marker is its own colour, and stays. The px of each in a picture: the marker's (r over
// 150, g and b under 120) and the accent's (each channel within 30 of 210, 160, 90), which
// neither the words (white), the photo (grey) nor their edges have. The marker is held on
// macOS (the system's spellchecker); elsewhere noted (one may have no dictionary).
function marksOf({ data }) {
  const out = { marker: 0, accent: 0 };
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (r > 150 && g < 120 && b < 120) out.marker += 1;
    else if (Math.abs(r - 210) <= 30 && Math.abs(g - 160) <= 30 && Math.abs(b - 90) <= 30) out.accent += 1;
  }
  return out;
}
const MARKER_WAIT_MS = 10_000;

test("22: a misspelt word typed in is not drawn in the accent over the canvas's words; the spellchecker's marker under it stays", async () => {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const dpr = await dprOf();
  await putLayers([text("t", { text: "Hello" })]);
  try {
    await caretHidden(true);
    await typeIn("t");
    // A word no dictionary has, and a space: the spellchecker checks a word once it is ended.
    await ctx.window.keyboard.type(" Hamburgefonstiv ");
    await ctx.window.mouse.move(2, 2);
    await settled();
    expect((await layerCanvas()).drafts).toEqual({ t: "Hello Hamburgefonstiv " });
    // The colour the spellchecker paints a word it marks in, clear: held whether a marker comes or not.
    expect(await editorOf("t").evaluate((el) => getComputedStyle(el).color), "the editor's colour clear").toBe("rgba(0, 0, 0, 0)");
    const box = await hitBoxOf("t").boundingBox();
    const area = around(box, box, 6);
    // The marker waited for: the spellchecker answers in its own time (macOS's, read: under 0.2 s).
    const start = Date.now();
    let marks = marksOf(await shot(area));
    while (!marks.marker && Date.now() - start < MARKER_WAIT_MS) {
      await ctx.window.waitForTimeout(200);
      marks = marksOf(await shot(area));
    }
    const waited = Date.now() - start;
    await settled();
    const after = marksOf(await shot(area));
    // The spellchecker as the window's session has it, and the system's release: what to go by where no marker comes.
    const spellchecker = await ctx.app.evaluate(({ BrowserWindow }) => {
      const session = (BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.webContents.session;
      return session ? { enabled: session.isSpellCheckerEnabled(), languages: session.getSpellCheckerLanguages() } : null;
    });
    note(`22 typed in, the misspelt word's marks (${process.platform} ${os.release()}, dpr ${dpr})`, { seen: marks, waited, after, area, spellchecker });
    if (process.platform === "darwin") {
      expect(marks.marker, `the spellchecker's marker under the misspelt word, within ${MARKER_WAIT_MS} ms`).toBeGreaterThan(0);
      expect(after.marker, "and still there").toBeGreaterThan(0);
    } else {
      note("22 the spellchecker's marker seen", marks.marker > 0);
    }
    expect(marks.accent, "no accent glyph px as the marker is put").toBe(0);
    expect(after.accent, "nor after").toBe(0);
    await ctx.window.keyboard.press("Escape");
    await expect(editorOf("t")).toHaveCount(0);
  } finally {
    await caretHidden(false);
  }
});

// ── 24: a text taken out while it is typed in, and put back ──────────────────

// The text typed in taken out of the document (an agent's: putLayers) while words are
// typed or composed in it, and put back as it was (an undo's look): its editor is taken down
// with it and, put back, up again with the document's words, as on `main` (the text is still
// the one typed in). The canvas draws those words, as it drew them before any key, in every
// compose from then on, and the editor is where the canvas draws them, as it was before any
// key (moved by the part of a px they are put on a whole px by: its box's translate): the
// draft of the editor taken down goes with its text, and the layer canvas is told of the one
// put up again (R5's C7f; from C5 it was told only of another text, or none, typed in, and the
// canvas drew "HelloXYZ" while the document and the editor had "Hello", the editor where the
// layout has the words, until the next key or a blur). Placed a part of a px off a whole one.
test("24: a text taken out while it is typed in (an agent's) and put back as it was: its editor up again with the document's words, and the canvas drawing them, typed or composed in", async () => {
  test.setTimeout(90_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const t = text("t", { text: "Hello", x: 0.5013, y: 0.4007 });
  const u = text("u", { text: "Other", x: 0.5, y: 0.8 });
  // Where the editor is moved to (its box's), as the canvas has it.
  const translate = () => hitBoxOf("t").evaluate((el) => el.style.translate);
  try {
    await caretHidden(true);
    for (const [how, words] of [["typed", "XYZ"], ["composed", "nihao"]]) {
      await withIme(ctx, async (ime) => {
        await putLayers([t, u]);
        await typeIn("t");
        await ctx.window.mouse.move(2, 2);
        await settled();
        // Room for the words typed either side of the words (the text is in the middle).
        const box = await hitBoxOf("t").boundingBox();
        const area = { x: box.x - box.width, y: box.y - 6, width: box.width * 3, height: box.height + 12 };
        const entered = await shot(area);
        const placed = await translate();
        if (how === "typed") await ctx.window.keyboard.type(words);
        else await ime.compose(words);
        await expect.poll(async () => (await layerCanvas()).drafts.t ?? "", { message: `${how}: the words drawn` }).toBe(`Hello${words}`);
        // Taken out: its editor with it.
        await putNodes(ctx.window, [u]);
        await expect(wrapper("t")).toHaveCount(0);
        await settled();
        const out = (await layerCanvas()).drafts;
        // Put back as it was.
        await backdoor("traceLayerCanvas", true);
        await putNodes(ctx.window, [t, u]);
        await expect(editorOf("t"), `${how}: its editor up again`).toBeFocused();
        await expect(editorOf("t")).toHaveText("Hello");
        await ctx.window.keyboard.press("End");
        await ctx.window.mouse.move(2, 2);
        await settled();
        const composes = await backdoor("traceLayerCanvas", false);
        const back = await shot(area);
        const apart = difference(entered, back);
        const drafts = (await layerCanvas()).drafts;
        const drew = composes.map(({ texts }) => texts.t ?? null);
        const again = await translate();
        note(`24 ${how}: the drafts once it is taken out and once it is back, the words each compose from its putting back on drew t with, the canvas against before any key (RGB), the editor's translate before any key and back`, {
          out, drafts, drew, mean: round(apart.mean, 4), max: apart.max, placed, again,
        });
        expect(drew.length, `${how}: drawn as it is put back`).toBeGreaterThan(0);
        expect(drew, `${how}: the document's words, in each compose`).toEqual(drew.map(() => "Hello"));
        expect(apart.max, `${how}: drawn as before any key`).toBe(0);
        expect(drafts, `${how}: no words typed drawn`).toEqual({});
        expect(placed, "entered: the editor moved to where the canvas draws the words").toMatch(/px/);
        expect(again, `${how}: back, the editor where it was before any key`).toBe(placed);
        // Typed in again: the words typed after the document's; left, the document's.
        await ctx.window.keyboard.type("!");
        await expect.poll(async () => (await layerCanvas()).drafts.t ?? "").toBe("Hello!");
        await ctx.window.keyboard.press("Escape");
        await expect(editorOf("t")).toHaveCount(0);
        expect((await layerOf("t")).text).toBe("Hello");
        expect((await layerCanvas()).drafts).toEqual({});
      });
    }
  } finally {
    await caretHidden(false);
  }
});

// ── 25: the words of the text typed in changed by an agent ───────────────────

// The words of the text typed in changed by an agent (setNodeFields) while it is typed in: its
// editor keeps its own words, as `main`'s did (written in once, as it is put up), and the
// canvas draws those, a key typed or none, as it drew them just before, in every frame (the
// compose of the agent's words before the editor tells its own is in the same task: no frame
// begins between). From C5 to C7f it drew the agent's where no key was typed (or the words
// typed were taken back to the document's), the editor over them holding others for the
// caret, until the next key. Left with Escape, the document's (the agent's); done with words
// typed, those.
test("25: the words of the text typed in changed by an agent: its editor keeps its own, and the canvas draws them, typed in or not; once it is left, the document's", async () => {
  test.setTimeout(90_000);
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "none");
  const t = text("t", { text: "Hello", x: 0.5, y: 0.4 });
  const u = text("u", { text: "Other", x: 0.5, y: 0.8 });
  try {
    await caretHidden(true);
    for (const [how, typed] of [["no key", ""], ["typed", "XYZ"]]) {
      await putLayers([t, u]);
      await typeIn("t");
      await ctx.window.mouse.move(2, 2);
      if (typed) await ctx.window.keyboard.type(typed);
      const words = `Hello${typed}`;
      await settled();
      const box = await hitBoxOf("t").boundingBox();
      const area = { x: box.x - box.width, y: box.y - 6, width: box.width * 3, height: box.height + 12 };
      const before = await shot(area);
      // The frames from the agent's change on (when each began: a requestAnimationFrame's).
      await ctx.window.evaluate(() => {
        const frames = [];
        window.__e2eFrames = frames;
        const each = () => {
          frames.push(performance.now());
          if (window.__e2eFrames === frames) requestAnimationFrame(each);
        };
        requestAnimationFrame(each);
      });
      await backdoor("traceLayerCanvas", true);
      await command(ctx.window, "setNodeFields", "t", { text: "Agent" });
      await expect.poll(async () => (await layerOf("t")).text).toBe("Agent");
      await settled();
      const composes = await backdoor("traceLayerCanvas", false);
      const frames = await ctx.window.evaluate(() => {
        const out = window.__e2eFrames;
        window.__e2eFrames = null;
        return out;
      });
      const after = await shot(area);
      const apart = difference(before, after);
      const drew = composes.map(({ texts }) => texts.t ?? null);
      // A compose of other words than the editor's with a frame begun after it before the next
      // compose: what the screen may have shown.
      const shown = composes.flatMap(({ time, texts }, i) => {
        if (texts.t === words) return [];
        const next = composes[i + 1]?.time ?? Infinity;
        return frames.some((at) => at > time && at < next) ? [texts.t] : [];
      });
      note(`25 ${how}: the words each compose from the agent's change on drew t with, any a frame may have shown, the drafts, the canvas against just before (RGB)`, {
        drew, shown, frames: frames.length, drafts: (await layerCanvas()).drafts, mean: round(apart.mean, 4), max: apart.max,
      });
      await expect(editorOf("t"), `${how}: the editor's own words`).toHaveText(words);
      await expect(editorOf("t")).toBeFocused();
      expect(drew.length, `${how}: drawn as the words change`).toBeGreaterThan(0);
      expect(drew.at(-1), `${how}: the editor's words drawn`).toBe(words);
      expect(frames.length, `${how}: frames seen`).toBeGreaterThan(0);
      expect(shown, `${how}: no frame shows other words than the editor's`).toEqual([]);
      expect(apart.max, `${how}: drawn as just before`).toBe(0);
      // Left: with Escape where no key was typed (the agent's words stay), done where some were
      // (written over the agent's, as on `main`). Drawn with the document's from then on.
      await backdoor("traceLayerCanvas", true);
      if (!typed) {
        await ctx.window.keyboard.press("Escape");
        await expect(editorOf("t")).toHaveCount(0);
      } else await doneWith("t");
      const doc = typed ? words : "Agent";
      await expect.poll(async () => (await layerOf("t")).text, `${how}: left, the document's words`).toBe(doc);
      await settled();
      const left = (await backdoor("traceLayerCanvas", false)).map(({ texts }) => texts.t ?? null);
      expect(left.length, `${how}: drawn as it is left`).toBeGreaterThan(0);
      expect(left.at(-1), `${how}: once it is left, the document's words drawn`).toBe(doc);
      expect((await layerCanvas()).drafts, `${how}: no words typed drawn once it is left`).toEqual({});
    }
  } finally {
    await caretHidden(false);
  }
});
