// The stage's layers (R5: the layers drawn on a canvas, docs/edit-document.md): typing,
// dragging, panning and zooming with many layers, resizing and turning, opening, switching
// tools, and the memory they hold. Each segment REPS times (5), then its median.
//   ONLY=type-stage,layers-drag-10 node scripts/bench-editor/layers.js   only those
// Segments (R5's plan, section 5; the gates of its 12.2 in brackets):
//   type-stage, type-panel (G7, G8); layers-drag-10, -30, -10-plain (G3); layers-pan (G4);
//   layers-zoom-5x, -20x, layers-zoom-50, window-wheel, -framed (G5); layers-zoom-1.5x (reported: in a
//   frame the zoom that stays on the export's lattice, R5's C5b); layers-100 (G6); text-resize, text-rotate,
//   sticker-rotate (G15); type-stage-fx (G16); tool-switch crop-text, crop-frame with 10
//   layers (G17); layers-open (G9); layers-mem (G13); past the cap (R5's C6, its plan's
//   section 5): layers-pan-20x, framed-pan-10x (G4), layers-drag-20x (G3); several layers and
//   groups, each beside one layer in the same run (TOGETHER; their limits are the README's).
// "Drawn" is read from the stage: until R5 the layers are the DOM's and getLayerCanvas() is
// null (its numbers are then null too); from R5's C4 on, its draws, rasters and
// occlusionBuilds.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  DESKTOP, PHOTOS, helpers, installSampler, sample, counted, medianOf, fmt, pause, wiggle, cost, openRow, closeEd, memory,
  installCanvasRegistry, canvasMemory, canvasSizes,
} = require("./lib");
const { launchApp, closeApp, callTool } = helpers;
const sharp = require(path.join(DESKTOP, "node_modules/sharp"));

const TOGETHER = [
  "layers-multi-drag-10", "layers-multi-drag-30", "layers-multi-drag-margin", "layers-multi-drag-behind-3", "layers-multi-rotate-10",
  "layers-multi-scale-10", "group-drag-10", "group-opacity-drag", "group-opacity-drag-behind-3", "group-opacity-child",
  "group-opacity-slider",
];
const ALL = [
  "type-stage", "type-panel", "layers-drag-10", "layers-drag-30", "layers-drag-10-plain", "layers-pan", "layers-zoom-1.5x", "layers-zoom-5x",
  "layers-zoom-20x", "layers-zoom-50", "window-wheel", "window-wheel-framed", "layers-100", "text-resize", "text-rotate",
  "sticker-rotate", "type-stage-fx", "tool-switch", "layers-open", "layers-mem", "layers-pan-20x", "layers-drag-20x",
  "framed-pan-10x", ...TOGETHER, "layers-open-groups",
];
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : ALL;
const REPS = Number(process.env.REPS || 5);
const STEM = process.env.STEM || "p45";
// The frame the layered segments are on (a margin of the photo blurred); -plain has none.
const FRAME = process.env.FRAME || "blur-card";
// The bench photos' widths (make-photos.js), for 100 %.
const WIDTHS = { p24: 6000, p45: 8192, p100: 12288 };
// A segment by its name, or all of one name with what follows it ("text-resize" is
// "text-resize fit" and "text-resize 100%").
const wants = (name) => ONLY.some((o) => name === o || name.startsWith(`${o} `));

const api = (window, name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = (window) => api(window, "getState");
// The layer canvas's counters, null each until there is one (R5's C4); from C4b (audit
// R5H-12) whether the last compose was over the cache's cap (overBudget, when the nodes
// furthest from the middle are made at half the density), how many nodes are drawn below
// the densest one's density by more than a quarter (belowFull: at half for the cache's cap,
// or at what fits a picture's size cap, 4096 px or 16 MP), and the backing's bytes
// (width × height × 4). Each a segment's difference, as they were before R5's C6.
// From C6 (its plan's section 5; null each on a build without them): the pieces and
// stand-ins made (pieceRasters, standInRasters: in `rasters` too) and the framed stage's
// window drawn (windowDraws, getPlanCanvas's; the photo's picture under it is `draws`), each
// a difference too, and so are the canvases of see-through groups composed (groupComposes; null
// on a build without groups); and, as they are at the segment's end, not differences (END): how many
// nodes drawn are drawn below 0.75 × the stage's W, the output's width on the layer canvas
// (view.width × density; `drawnBelowFull`: from C6 a node past its cap is drawn at W once
// settled, before C6 at the density it fits at, stretched), the pieces and stand-ins kept,
// the smallest margin about a piece drawn (device px), and whether the last compose was over
// the cache's cap (`overBudgetEnd`, 1 or 0).
const END = ["drawnBelowFull", "pieces", "standIns", "margin", "overBudgetEnd"];
const layerCounts = (window) => window.evaluate(() => {
  const c = window.__afterframeTest.getLayerCanvas?.() ?? null;
  const plan = window.__afterframeTest.getPlanCanvas?.() ?? null;
  const widths = (c?.nodes ?? []).map((node) => node.density).filter((w) => w != null);
  const most = widths.length ? Math.max(...widths) : null;
  const W = c?.view ? c.view.width * c.density : null;
  const drawn = (c?.nodes ?? []).filter((node) => node.drawn && node.density != null);
  return {
    rasters: c?.rasters ?? null, layerDraws: c?.draws ?? null, occlusionBuilds: c?.occlusionBuilds ?? null, bytes: c?.bytes ?? null,
    overBudget: c ? !!c.overBudget : null, belowFull: c ? widths.filter((w) => w < most * 0.75).length : null,
    backingBytes: c ? c.width * c.height * 4 : null,
    pieceRasters: c?.pieceRasters ?? null, standInRasters: c?.standInRasters ?? null, windowDraws: plan?.windowDraws ?? null,
    groupComposes: c?.groupComposes ?? null,
    drawnBelowFull: W ? drawn.filter((node) => node.density < 0.75 * W).length : null,
    pieces: c?.pieces ?? null, standIns: c?.standIns ?? null, margin: c?.margin ?? null, overBudgetEnd: c ? Number(!!c.overBudget) : null,
  };
});
const minus = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, END.includes(k) ? a[k] : a[k] == null || b[k] == null ? null : a[k] - b[k]]));

// The counters while a gesture went on (R5's C6 rows and TOGETHER, `during`), read as it ends (the
// frames sample() waits for, then the counters cost() and counted() read: a few tens of ms):
// what was made, drawn and built in it, each `during…`; `duringAtMs`, ms from its last wheel
// or pointer event (noteInput) to this read. A piece is made once the view has been still
// 150 ms (C6's still rule), so under 150 none of the settle's is in them.
const DURING = ["rasters", "layerDraws", "occlusionBuilds", "pieceRasters", "standInRasters", "windowDraws", "groupComposes"];
async function duringCounts(window, l0) {
  const now = await layerCounts(window);
  const atMs = await window.evaluate(() => (window.__lastInput == null ? null : Math.round(performance.now() - window.__lastInput)));
  const counts = DURING.map((k) => [`during${k[0].toUpperCase()}${k.slice(1)}`, now[k] == null || l0[k] == null ? null : now[k] - l0[k]]);
  return { ...Object.fromEntries(counts), duringAtMs: atMs };
}

// One run of a segment: its cost (main-thread ms per event, frames, long tasks), the
// stage's draws of the photo, the layer canvas's counters. `before` runs before it, untimed
// (what the segment starts from), `after` after it; `during`, the layer canvas's counters as
// the gesture ends too (duringCounts).
async function runOnce(label, rep, { cdp, window }, fn, events, { before = null, after = null, during = false } = {}) {
  if (before) await before(rep);
  const l0 = await layerCounts(window);
  const { out, draws, readbacks } = await counted(window, () => cost(cdp, window, fn, events));
  const mid = during ? await duringCounts(window, l0) : null;
  const extra = after ? await after(rep) : null;
  const run = { ...out, draws, readbacks: readbacks.total, ...minus(await layerCounts(window), l0), ...mid, ...extra };
  console.log("layers", label, `rep ${rep + 1}/${REPS}`, fmt(run));
  await pause(400);
  return run;
}
// One segment REPS times, and the median after.
async function segment(label, env, fn, events, options) {
  const runs = [];
  for (let rep = 0; rep < REPS; rep++) runs.push(await runOnce(label, rep, env, fn, events, options));
  if (runs.length > 1) console.log("layers", label, "median", fmt(medianOf(runs)));
  return runs;
}

// ── The layers ───────────────────────────────────────────────────────────────

const TEXT = {
  type: "text", fontFamily: "Plus Jakarta Sans", fontSize: 140, fontWeight: 700, bold: false, italic: false, underline: false,
  strikethrough: false, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center", fillMode: "solid",
  fillColor: "#ffffff", fillOpacity: 100, gradientFrom: "#ffffff", gradientFromOpacity: 100, gradientTo: "#d2a05a",
  gradientToOpacity: 100, gradientAngle: 90, opacity: 100, rotation: 0, zPosition: 1, strokeEnabled: false,
  strokeColor: "#000000", strokeWidth: 0, bgMode: "none", bgColor: "#000000", bgOpacity: 80, bgPadTop: 15, bgPadRight: 25,
  bgPadBottom: 15, bgPadLeft: 25, shadow: false, shadowColor: "#000000", shadowOpacity: 90, shadowX: 0, shadowY: 4,
  shadowBlur: 8, glow: false, glowColor: "#ffd76a", glowOpacity: 80, glowBlur: 24, glowIntensity: 2,
};
const SHADOW = { shadow: true, shadowColor: "#000000", shadowOpacity: 90, shadowX: 6, shadowY: 10, shadowBlur: 14 };
const GLOW = { glow: true, glowColor: "#ffd76a", glowOpacity: 80, glowBlur: 24, glowIntensity: 2 };
const STROKE = { strokeEnabled: true, strokeColor: "#000000", strokeWidth: 6 };

async function stickerPicture() {
  const png = await sharp({ create: { width: 600, height: 600, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: Buffer.from('<svg width="600" height="600"><circle cx="300" cy="300" r="240" fill="#f0c020"/><rect x="200" y="200" width="200" height="200" fill="#3060d0"/></svg>') }])
    .png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

// `n` layers spread over the photo (R5's plan, section 5): 3 in 5 texts, 2 in 5 stickers;
// half the texts with a shadow, a third with an outline, a fifth with a glow; the stickers
// an outline of 16 px, half with a shadow; with `depth`, two of them behind the subject
// (zPosition 0.5).
function layerSet(n, picture, { depth = true } = {}) {
  const cols = Math.ceil(Math.sqrt(n * 1.5));
  const rows = Math.ceil(n / cols);
  let texts = 0;
  let stickers = 0;
  let behind = 0;
  return Array.from({ length: n }, (_, i) => {
    const x = (0.5 + (i % cols)) / cols;
    const y = (0.5 + Math.floor(i / cols)) / rows;
    const z = depth && behind < 2 && i % 3 === 1 ? (behind++, 0.5) : 1;
    if (i % 5 < 3) {
      const t = texts++;
      return {
        ...TEXT, id: `bench-text-${i}`, text: `Layer ${i}`, x, y, fontSize: Math.round(600 / cols), zPosition: z,
        ...(t % 2 === 0 ? SHADOW : null), ...(t % 3 === 0 ? STROKE : null), ...(t % 5 === 0 ? GLOW : null),
      };
    }
    const s = stickers++;
    return {
      id: `bench-sticker-${i}`, type: "sticker", stickerPath: picture, naturalWidth: 600, naturalHeight: 600, scale: 0.4 / cols,
      x, y, rotation: 0, opacity: 100, zPosition: z, outlineWidth: 16, outlineColor: "#ffffff", outlineOpacity: 100,
      ...(s % 2 === 0 ? SHADOW : { shadow: false }), glow: false,
    };
  });
}

// The right half near (e2e/131's depth field).
async function nearOnTheRight() {
  const field = Buffer.alloc(64 * 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) field[y * 64 + x] = x >= 32 ? 255 : 0;
  return `data:image/png;base64,${(await sharp(field, { raw: { width: 64, height: 64, channels: 1 } }).toColourspace("srgb").png().toBuffer()).toString("base64")}`;
}

// The photo open in the text tool with `layers` on it, on FRAME unless `plain`, with the
// depth field unless `plain`; none selected, drawn and its fonts in.
async function staged(window, row, layers, { plain = false, frame = FRAME, depth } = {}) {
  await openRow(window, row);
  if (!plain && frame) {
    await api(window, "setTool", "frame");
    await pause(800);
    await api(window, "applyFramePreset", frame);
    await pause(1500);
  }
  await api(window, "setTool", "text");
  await pause(600);
  if (!plain && depth) await api(window, "loadTestDepth", depth);
  // The frame's own layers (a template's texts) stay: setTestLayers puts all of them.
  const framed = (await state(window)).layers.filter((l) => l.fromPreset);
  await api(window, "setTestLayers", [...framed, ...layers]);
  await api(window, "selectLayers", []);
  await window.evaluate(() => document.fonts.ready.then(() => undefined));
  await api(window, "waitForRender");
  await pause(1200);
}

// A layer's hit box (the wrapper's first child).
const hitBox = (window, id) => window.locator(`[data-editor-layer-wrapper='${id}'] > div`).first().boundingBox();
const middleOf = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const zoomNow = async (window) => (await state(window)).viewTransform?.scale ?? 1;

// Wheels in (40 a notch, one each 8 ms) until the view is `times` the fit, or it has not grown
// for 6 notches (its ceiling: 20 times the photo fitted, editorView.maxScaleFor, which in a
// frame's margin is less than 20 times the artboard); the notches.
// Not timed: it reads the view after each notch (getState, whose cost grows with the layers).
async function wheelIn(window, times) {
  let events = 0;
  let last = await zoomNow(window);
  let still = 0;
  while (last < times && events < 400 && still < 6) {
    await window.mouse.wheel(0, -40);
    events += 1;
    await pause(8);
    const now = await zoomNow(window);
    still = now > last ? 0 : still + 1;
    last = now;
  }
  return events;
}

// The notches that take the view from the fit to `times` (or as far as it goes: wheelIn's,
// less those past the ceiling that did nothing), found once, untimed, by `wheelIn` from the
// fit, which `fit()` then goes back to. A timed run wheels as many with nothing read in
// between (wheelBy) and reads the zoom it reached after.
async function notchesTo(window, times, fit) {
  await fit();
  const from = await zoomNow(window);
  const events = await wheelIn(window, times);
  const reached = await zoomNow(window);
  // Back off the notches past the ceiling (6 that did not grow the view, if it stopped there).
  const notches = reached >= times ? events : Math.max(1, events - 6);
  console.log("layers", "notches", fmt({ times, from: +from.toFixed(3), reached: +reached.toFixed(3), events, notches }));
  await fit();
  return notches;
}
async function wheelBy(window, notches) {
  for (let i = 0; i < notches; i++) {
    await window.mouse.wheel(0, -40);
    await pause(8);
  }
}

// Pans the view until the middle of `where()` (a box) is in the middle half of the stage the
// panels leave (getState().stageBounds), with the wheel: a wheel no less sideways than up or
// down pans the view both ways (useViewportWheel's wheelAction), so up and down goes as two
// that cancel sideways. A drag would grab a layer under the pointer. At most 100 px a wheel.
async function bringIn(window, where) {
  const wheel = async (dx, dy) => { await window.mouse.wheel(dx, dy); await pause(16); };
  for (let i = 0; i < 40; i++) {
    const b = await where();
    const vp = await window.locator("[data-editor-viewport='true']").boundingBox();
    const { stageBounds: sb } = await state(window);
    const cx = vp.x + (sb.left ?? 0) + sb.width / 2;
    const cy = vp.y + sb.height / 2;
    const dx = cx - (b.x + b.width / 2);
    const dy = cy - (b.y + b.height / 2);
    if (Math.abs(dx) < sb.width / 4 && Math.abs(dy) < sb.height / 4) return;
    await window.mouse.move(cx, cy);
    const mx = Math.max(-100, Math.min(100, dx));
    const my = Math.max(-100, Math.min(100, dy));
    // The view moves by minus the wheel's deltas.
    if (Math.abs(my) >= 1) { await wheel(Math.abs(my), -my / 2); await wheel(-Math.abs(my), -my / 2); }
    if (Math.abs(mx) >= 1) await wheel(-mx, 0);
    await pause(200);
  }
  console.log("layers", "bringIn: not in the stage after 40 steps", JSON.stringify(await where()));
}

// The font sizes a text is shown at during a run, for G15 (from R5's C4 on, a text made
// larger is drawn once at each size it has not been drawn at: `rasters` = `newFontSizes`,
// the sizes other than the one it began at): the inline font-size of the text in its hit
// box (TextCanvas sets it from the layer's fontSize, a whole number each pointer event; the
// view does not change during the run), each time it changes.
async function watchSizes(window, id) {
  await window.evaluate((layerId) => {
    const wrapper = document.querySelector(`[data-editor-layer-wrapper='${layerId}']`);
    // Every inline font size in it (the first may be one that does not change), as one key.
    const sizeNow = () => [...(wrapper?.querySelectorAll("[style*='font-size']") ?? [])].map((el) => el.style.fontSize).join(" ") || null;
    const first = sizeNow();
    const seen = new Set(first ? [first] : []);
    const observer = new MutationObserver(() => { const size = sizeNow(); if (size) seen.add(size); });
    if (wrapper) observer.observe(wrapper, { subtree: true, attributes: true, attributeFilter: ["style"] });
    window.__sizes = { first, seen, stop: () => observer.disconnect() };
  }, id);
}
async function sizesSeen(window) {
  return window.evaluate(() => {
    const { first, seen, stop } = window.__sizes;
    stop();
    return { fontSizes: seen.size, newFontSizes: [...seen].filter((size) => size !== first).length };
  });
}

// Undoes what a segment did: back to the history's index before it (a drag that comes back to
// where it began leaves no step, and an undo then would take the layers' own step away).
async function undoTo(window, index) {
  for (let i = 0; i < 10 && (await state(window)).historyIndex > index; i++) {
    await api(window, "undo");
    await pause(200);
  }
  await pause(200);
}

// When the page's last wheel event came (its timeStamp, performance.now()'s clock): the
// gestures read after (afterStop) are wheeled. Installed once, before the first segment.
async function noteWheels(window) {
  await window.evaluate(() => {
    if (window.__lastWheel != null) return;
    window.__lastWheel = 0;
    addEventListener("wheel", (e) => { window.__lastWheel = e.timeStamp; }, { capture: true, passive: true });
  });
}

// When the page's last wheel or pointer event came (performance.now()'s clock): the C6 rows'
// and TOGETHER's reads as a gesture ends (duringCounts) and a drag's settle. Installed for those
// rows only, which run after every other (a listener on each pointer event is a cost of its own).
async function noteInput(window) {
  await window.evaluate(() => {
    if (window.__lastInput !== undefined) return;
    window.__lastInput = null;
    const note = (e) => { window.__lastInput = e.timeStamp; };
    for (const type of ["wheel", "pointerdown", "pointermove", "pointerup"]) addEventListener(type, note, { capture: true, passive: true });
  });
}

// Until the stage is settled: the photo's picture (getPlanCanvas) and, from R5's C4 on, the
// layer canvas (getLayerCanvas), from now; ms from the last wheel event (noteWheels; or from
// the last of `clock`'s, "__lastInput": noteInput) to the first frame it is settled in, or
// null after 10 s.
async function untilSettled(window, clock = "__lastWheel") {
  return window.evaluate((from) => new Promise((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      const plan = window.__afterframeTest.getPlanCanvas?.();
      const layers = window.__afterframeTest.getLayerCanvas?.();
      if (plan?.settled !== false && (layers == null || layers.settled)) return resolve(Math.round(performance.now() - window[from]));
      if (performance.now() - t0 > 10000) return resolve(null);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), clock);
}

// The `ms` after a gesture stops (wheeled: G4 to G6; `clock` as untilSettled's), from now (a few
// tens of ms after its last event): `afterLongestTask`, the longest task the Long Tasks API reports, which reports
// none under 50 ms (the gates' limit); `afterTaskMs`, the longest task of the page's main
// thread in a trace of the same time, of any length (R5's C5b draws a settle's new plan, the
// framed canvas and the layer canvas's compose in one task, 150 ms after the last change);
// `settledMs`, from the last event to settled (untilSettled), read alongside; and
// `tracedFromMs`, from the last event to when the trace began: a settle before it is
// not in `afterTaskMs` (settledMs below it says so).
async function afterStop({ cdp, window }, ms = 500, clock = "__lastWheel") {
  const events = [];
  const collect = ({ value }) => { events.push(...value); };
  cdp.on("Tracing.dataCollected", collect);
  await cdp.send("Tracing.start", { categories: "toplevel", transferMode: "ReportEvents" });
  const tracedFromMs = await window.evaluate((from) => Math.round(performance.now() - window[from]), clock);
  const [sampled, settledMs] = await Promise.all([sample(window, () => pause(ms)), untilSettled(window, clock)]);
  const complete = new Promise((resolve) => cdp.once("Tracing.tracingComplete", resolve));
  await cdp.send("Tracing.end");
  await complete;
  cdp.off("Tracing.dataCollected", collect);
  const main = new Set(events.filter((e) => e.ph === "M" && e.name === "thread_name" && e.args?.name === "CrRendererMain").map((e) => `${e.pid}:${e.tid}`));
  const tasks = events.filter((e) => e.ph === "X" && /(^|::)RunTask$/.test(e.name) && main.has(`${e.pid}:${e.tid}`));
  const afterTaskMs = +(tasks.reduce((m, e) => Math.max(m, e.dur ?? 0), 0) / 1000).toFixed(2);
  return { afterLongestTask: sampled.longestTask, afterTaskMs, settledMs, tracedFromMs, mainThreads: main.size };
}

// ── Typing ───────────────────────────────────────────────────────────────────

// The keys typed: 58 letters, a space and a backspace among them.
const KEYS = [..."abcdefghijklmnopqrstuvwxyz".repeat(3)].slice(0, 58);
KEYS.splice(20, 0, "Space");
KEYS.splice(40, 0, "Backspace");

// From each key's keydown to the first frame after it reached the screen: until R5, the
// first rAF after the edit box's `input` (`on: "input"`) or after the stage's words for
// `id` changed in the DOM (`on: "words"`); from R5's C4 on, the first rAF after the layer
// canvas drew (its `draws` went up). The two are one measure: a draw in the key's own task
// (R5's plan 4.3: the draft is drawn in the input's task, or a panel edit's commit) is seen
// by an `input` listener on the window, which bubbles there after the app's own handlers
// and their microtasks, and is timed as C0's are, at the next rAF; a draw in that next rAF
// (asked for in the input's task, before this listener's) at that rAF too; a draw later
// than that at the first rAF of a loop that sees `draws` changed, that rAF's own time.
// `frames` are the rAF intervals while it runs (firstFrame: keyClockResult). Installed fresh
// each time; `keyClockResult()` reads it. A rAF's time is when its frame began, which can be
// before the key's task ran (a key drawn in that frame's own task: C5's skeptic): `nowLat`
// is each from keydown to when that rAF ran (performance.now() in it), which never is.
async function installKeyClock(window, { on, id }) {
  await window.evaluate(({ on: what, id: layerId }) => {
    const clock = { pending: [], lat: [], nowLat: [], frames: [], stop: null };
    window.__keyClock = clock;
    const push = (t, ts) => {
      clock.lat.push(t - ts);
      clock.nowLat.push(performance.now() - ts);
    };
    const landed = () => {
      const ts = clock.pending.shift();
      if (ts == null) return;
      requestAnimationFrame((t) => push(t, ts));
    };
    const onKey = (e) => { if (!e.repeat) clock.pending.push(e.timeStamp); };
    document.addEventListener("keydown", onKey, true);
    let framing = true;
    let lastFrame = null;
    const frame = (t) => {
      if (!framing) return;
      if (lastFrame != null) clock.frames.push(t - lastFrame);
      lastFrame = t;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const layerCanvas = () => window.__afterframeTest.getLayerCanvas?.() ?? null;
    let stopWatch = () => {};
    if (layerCanvas()) {
      let draws = layerCanvas().draws;
      // Whether the layer canvas drew since this was last asked.
      const drew = () => {
        const now = layerCanvas()?.draws ?? draws;
        if (now === draws) return false;
        draws = now;
        return true;
      };
      const landAt = (t) => { for (const ts of clock.pending.splice(0)) push(t, ts); };
      const onInput = () => {
        if (drew()) {
          const keys = clock.pending.splice(0);
          requestAnimationFrame((t) => { for (const ts of keys) push(t, ts); });
        } else {
          requestAnimationFrame((t) => { if (drew()) landAt(t); });
        }
      };
      window.addEventListener("input", onInput);
      let running = true;
      const tick = (t) => {
        if (!running) return;
        if (drew()) landAt(t);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      stopWatch = () => { running = false; window.removeEventListener("input", onInput); };
    } else if (what === "input") {
      const onInput = (e) => { if (e.target.isContentEditable) landed(); };
      document.addEventListener("input", onInput, true);
      stopWatch = () => document.removeEventListener("input", onInput, true);
    } else {
      const words = document.querySelector(`[data-editor-layer-wrapper='${layerId}']`);
      let last = words?.textContent;
      const observer = new MutationObserver(() => {
        if (words.textContent === last) return;
        last = words.textContent;
        landed();
      });
      observer.observe(words, { subtree: true, childList: true, characterData: true });
      stopWatch = () => observer.disconnect();
    }
    clock.stop = () => { framing = false; document.removeEventListener("keydown", onKey, true); stopWatch(); };
  }, { on, id });
}
// The key clock's numbers: the latencies' p50, p95 and most (ms), the same to when the rAF ran
// (keyNowP50, keyNowP95), and `firstFrame`, the share
// of keys shown in the first frame after their keydown (a latency of at most one frame
// interval, `frameMs`, the rAFs' median interval while typing, + 0.5 ms). Where in a frame a
// key lands moves p50 by up to a frame between sessions; firstFrame says "the same frame".
async function keyClockResult(window) {
  return window.evaluate(() => {
    const clock = window.__keyClock;
    clock.stop();
    const lat = clock.lat.slice().sort((a, b) => a - b);
    const nowLat = clock.nowLat.slice().sort((a, b) => a - b);
    const at = (list, p) => (list.length ? +list[Math.min(list.length - 1, Math.floor(p * list.length))].toFixed(1) : null);
    const q = (p) => at(lat, p);
    const frames = clock.frames.slice().sort((a, b) => a - b);
    const frameMs = frames.length ? frames[Math.floor(frames.length / 2)] : null;
    const first = frameMs == null ? null : lat.filter((x) => x <= frameMs + 0.5).length;
    return {
      keys: lat.length, keyP50: q(0.5), keyP95: q(0.95), keyMax: lat.length ? +lat.at(-1).toFixed(1) : null,
      keyNowP50: at(nowLat, 0.5), keyNowP95: at(nowLat, 0.95),
      firstFrame: first == null || !lat.length ? null : +(first / lat.length).toFixed(3), frameMs: frameMs && +frameMs.toFixed(2),
      unlanded: clock.pending.length,
    };
  });
}

// The pauses between keys: 30 ms and a jitter of 0 to 17 ms (a frame at 60 Hz, two at 120),
// the same each run (a fixed seed), so that where in a frame the keys land is spread over
// the frame and not the same few places: at a fixed 30 ms, p50 is mostly where that is, and
// moves between sessions by more than the gates' 1 ms.
const KEY_GAPS = (() => {
  let seed = 20261214; // mulberry32
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return KEYS.map(() => 30 + Math.floor(next() * 17));
})();

// 60 keys typed about 26 a second (KEY_GAPS).
async function typeKeys(window) {
  for (const [i, key] of KEYS.entries()) {
    await window.keyboard.press(key);
    await pause(KEY_GAPS[i]);
  }
}

// Typing on the stage into `id`: double-clicked, the caret at the end, 60 keys, timed; then
// Escape (no step), untimed.
async function typeStage(ctx, label, id) {
  const { window } = ctx;
  return segment(label, ctx, () => typeKeys(window), KEYS.length, {
    before: async () => {
      await window.locator(`[data-editor-layer-wrapper='${id}'] > div`).first().dblclick();
      await window.waitForSelector("[data-editor-layer-wrapper] [contenteditable]", { timeout: 5000 });
      await window.keyboard.press("End");
      await pause(300);
      await installKeyClock(window, { on: "input", id });
    },
    after: async () => {
      const r = await keyClockResult(window);
      await window.keyboard.press("Escape");
      await pause(400);
      return r;
    },
  });
}

// ── Past the cap (R5's C6) ───────────────────────────────────────────────────

// The gestures: layers-pan's sideways wheel (12 css px a notch, 8 ms apart), 60 notches one
// way, the next run back (so a run ends past the pieces' 256 device px from where it began,
// and one piece a node is made once still); layers-drag-10's wiggle.
const PAN = { notches: 60, by: 12 };
const DRAG = { dx: 140, dy: 70 };
const CAP = 4096; // a picture's longest side (canvasHelpers.js MAX_CANVAS_EDGE)
const PIECE_MARGIN = 256; // device px about what is seen (stageWindow.js VIEW_MARGINS[0])

// A band of yellow with blue squares, 3200 × 200: a wide sticker, so that one past the cap
// across is a thin band of the view, not all of it.
async function widePicture() {
  const squares = Array.from({ length: 16 }, (_, i) => `<rect x="${i * 200 + 50}" y="50" width="100" height="100" fill="#3060d0"/>`).join("");
  const png = await sharp({ create: { width: 3200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: Buffer.from(`<svg width="3200" height="200"><rect x="0" y="20" width="3200" height="160" rx="40" fill="#f0c020"/>${squares}</svg>`) }])
    .png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

// The three nodes of the C6 rows, each `k` times its size here and its middle at `y` of the
// photo's height (across, the photo's middle): a wide sticker with an outline behind the
// subject (the depth field's edge across it: drawn behind it from its piece), a text with a
// hard shadow (Riso's, textState.js: pressed for each piece) and the bench's text with its
// soft shadow, glow and stroke (`fx`'s: its glow and shadow from its stand-in), on top; each
// a long line, so that the three with their stand-ins keep within the cache's cap (R5's
// plan 2.9: over it the farthest from the middle go to half the density) in a larger window
// too.
function pastCapLayers(picture, k, y) {
  const s = k.fx;
  return [
    {
      id: "c6-sticker", type: "sticker", stickerPath: picture, naturalWidth: 3200, naturalHeight: 200, scale: 0.5 * k.sticker,
      x: 0.5, y: y.sticker, rotation: 0, opacity: 100, zPosition: 0.5, outlineWidth: 16, outlineColor: "#ffffff", outlineOpacity: 100,
      shadow: false, glow: false,
    },
    {
      ...TEXT, id: "c6-hard", text: "A hard shadow, pressed for each piece", x: 0.5, y: y.hard, fontSize: 200 * k.hard, fillColor: "#fffdf5",
      shadow: true, shadowColor: "#e03616", shadowOpacity: 90, shadowX: 5 * k.hard, shadowY: 5 * k.hard, shadowBlur: 0,
    },
    {
      ...TEXT, id: "c6-fx", text: "Past the cap, drawn sharp at any zoom", x: 0.5, y: y.fx, fontSize: 200 * s, ...SHADOW, ...GLOW, ...STROKE,
      shadowX: SHADOW.shadowX * s, shadowY: SHADOW.shadowY * s, shadowBlur: SHADOW.shadowBlur * s, glowBlur: GLOW.glowBlur * s,
      strokeWidth: STROKE.strokeWidth * s,
    },
  ];
}
const PAST_IDS = ["c6-sticker", "c6-hard", "c6-fx"];

// Until the stage is settled (untilSettled), up to 15 s; whether it was.
async function settledSoon(window) {
  for (let i = 0; i < 3; i++) if ((await untilSettled(window)) != null) return true;
  return false;
}
// The layer canvas's nodes by id, and its W (as layerCounts reads it) and density.
const layerNodes = (window) => window.evaluate(() => {
  const c = window.__afterframeTest.getLayerCanvas();
  return { W: c.view.width * c.density, density: c.density, nodes: Object.fromEntries(c.nodes.map((node) => [node.id, node])) };
});
// The ids of the nodes drawn (seen) in the last compose.
const seenIds = async (window) => Object.values((await layerNodes(window)).nodes).filter((node) => node.drawn).map((node) => node.id).sort();

// The photo open in FRAME with the depth field, zoomed in `times` the fit (as far as it goes:
// in blur-card about 16), with the three nodes past the cap laid out on the stage's px (W) so
// the same three are seen through the whole gesture: each as wide as the stage, `reach` (the
// gesture's travel, device px) twice and the margin both sides, and at least 1.25 × CAP;
// across the photo's middle, which the wheel zooms about; one above another, the text with
// effects a quarter down the stage, the sticker in its middle, the hard shadow three
// quarters down. Sized and placed from a first try at the bench's sizes, at the same zoom:
// how wide each is drawn, and how far apart two texts 1 % of the photo's height apart are
// drawn; then the editor is closed (the layer canvas lets go of all it made) and opened
// again, so what it keeps is of the three nodes alone. Returns what it laid out.
async function pastCapStaged(window, photo, picture, { times, reach, depth }) {
  const zoomed = async () => {
    await staged(window, photo, [], { depth });
    const vp = await window.locator("[data-editor-viewport='true']").boundingBox();
    await window.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
    await wheelIn(window, times);
    await pause(800);
    await settledSoon(window);
    return vp;
  };
  const vp = await zoomed();
  const s = await state(window);
  const dpr = await window.evaluate(() => devicePixelRatio);
  const stage = { x: vp.x + (s.stageBounds.left ?? 0), y: vp.y, width: s.stageBounds.width, height: s.stageBounds.height };
  const framed = s.layers.filter((l) => l.fromPreset);
  const put = async (layers) => {
    await api(window, "setTestLayers", [...framed, ...layers]);
    await api(window, "selectLayers", []);
    await window.evaluate(() => document.fonts.ready.then(() => undefined));
    await api(window, "waitForRender");
    await pause(400);
    await settledSoon(window);
  };
  const middle = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  await put(pastCapLayers(picture, { fx: 1, hard: 1, sticker: 1 }, { fx: 0.5, hard: 0.51, sticker: 0.5 }));
  const first = (await layerNodes(window)).nodes;
  const unseen = PAST_IDS.filter((id) => !first[id]?.box);
  if (unseen.length) throw new Error(`past the cap: ${unseen.join(", ")} not drawn at the first try's sizes`);
  const want = Math.max(1.25 * CAP, stage.width * dpr + 2 * reach + 2 * PIECE_MARGIN) * 1.1;
  const k = Object.fromEntries(Object.entries({ fx: "c6-fx", hard: "c6-hard", sticker: "c6-sticker" }).map(([name, id]) => [name, want / (first[id].box.width * dpr)]));
  const [fx0, hard0] = [middle(first["c6-fx"].box), middle(first["c6-hard"].box)];
  const perShare = (hard0.y - fx0.y) / 0.01;
  const yAt = (share) => 0.5 + (stage.y + stage.height * share - fx0.y) / perShare;
  const firstZoom = await zoomNow(window);
  await closeEd(window);
  await zoomed();
  const again = await zoomNow(window);
  if (Math.abs(again / firstZoom - 1) > 1e-3) console.log("layers", "past the cap: zoomed to", again, "not", firstZoom, "the second time");
  await put(pastCapLayers(picture, k, { fx: yAt(0.25), sticker: yAt(0.5), hard: yAt(0.75) }));
  // Across: the sticker's middle to the stage's (the zoom keeps the photo's middle about the
  // output's, which the panels can leave off the stage's), by sideways wheels.
  for (let i = 0; i < 30; i++) {
    const dx = stage.x + stage.width / 2 - middle(await hitBox(window, "c6-sticker")).x;
    if (Math.abs(dx) < 2) break;
    await window.mouse.wheel(-Math.max(-100, Math.min(100, dx)), 0);
    await pause(16);
  }
  await window.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  await pause(400);
  await settledSoon(window);
  const { W, density, nodes } = await layerNodes(window);
  const counts = await layerCounts(window);
  const laid = {
    zoom: +(await zoomNow(window)).toFixed(3), W: Math.round(W), density, want: Math.round(want), reach,
    nodes: PAST_IDS.map((id) => {
      const n = nodes[id];
      return n && {
        id, drawn: n.drawn, fits: n.fits ?? null, cut: n.cut ?? null, covered: n.covered ?? null, density: n.density,
        box: n.box && [n.box.width * dpr, n.box.height * dpr].map(Math.round), middle: n.box && Object.values(middle(n.box)).map(Math.round),
      };
    }),
    stageMiddle: [stage.x + stage.width / 2, stage.y + stage.height / 2].map(Math.round),
    overBudget: counts.overBudgetEnd, bytes: counts.bytes, pieces: counts.pieces, standIns: counts.standIns, drawnBelowFull: counts.drawnBelowFull,
  };
  // On a build with pieces (C6 on), each should be past its cap (fits false) and drawn.
  const off = laid.nodes.filter((n) => !n || !n.drawn || n.fits === true).map((n) => n?.id ?? "missing");
  if (off.length) console.log("layers", "past the cap: not drawn, or not past the cap", JSON.stringify(off));
  return { laid, stage };
}

// A point on the text `id`'s hit box where the pointer takes it, inside the stage: the middle
// of what of its box the stage shows, or along its middle row.
async function grabOn(window, id, stage) {
  const b = await hitBox(window, id);
  const x0 = Math.max(b.x, stage.x);
  const x1 = Math.min(b.x + b.width, stage.x + stage.width);
  const y = (Math.max(b.y, stage.y) + Math.min(b.y + b.height, stage.y + stage.height)) / 2;
  for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
    const x = x0 + (x1 - x0) * f;
    const hit = await window.evaluate(({ px, py, layerId }) => !!document.elementFromPoint(px, py)?.closest(`[data-editor-layer-wrapper='${layerId}']`), { px: x, py: y, layerId: id });
    if (hit) return { x, y };
  }
  throw new Error(`layers-drag-20x: no point of ${id} on the stage takes the pointer`);
}

// ── A document opened ────────────────────────────────────────────────────────

// The photo opened anew in the text tool and `doc`, of `count` layers, put on it (loadDocument),
// to its layers seen: { openMs, longestTask, p95 }. Seen: until R5, its fonts loaded, every
// layer's DOM there and each <img> in the hit boxes complete and decoded, then the next frame;
// from R5's C4 on, the layer canvas settled. The editor is left open.
async function openedWith(window, photo, doc, count) {
  await openRow(window, photo);
  await api(window, "setTool", "text");
  await pause(800);
  const r = await sample(window, () => window.evaluate(async ({ d, n }) => {
    const t0 = performance.now();
    await window.__afterframeTest.loadDocument(d);
    await new Promise((resolve) => {
      const tick = async () => {
        const layers = window.__afterframeTest.getLayerCanvas?.();
        let seen;
        if (layers) seen = layers.settled;
        // C0's (and any build before R5's C4: getLayerCanvas null), which A B B A runs against.
        else {
          const wrappers = document.querySelectorAll("[data-editor-layer-wrapper]");
          const pictures = [...document.querySelectorAll("[data-editor-layer-wrapper] img")];
          seen = document.fonts.status === "loaded" && wrappers.length >= n && pictures.every((img) => img.complete);
          if (seen) await Promise.all(pictures.map((img) => img.decode().catch(() => {})));
        }
        if (seen) return requestAnimationFrame(() => resolve());
        if (performance.now() - t0 > 10000) return resolve();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    window.__opened = Math.round(performance.now() - t0);
  }, { d: doc, n: count }));
  return { openMs: await window.evaluate(() => window.__opened), longestTask: r.longestTask, p95: r.p95 && +r.p95.toFixed(1) };
}

// ── Several layers, and groups, as one ───────────────────────────────────────

// How much more it is to drag (turn, scale, fade) several layers, or a group, than one: each
// row has its parts on the same photo, "one" layer first, and runs them turn about, so that
// what else the machine does is in all of them alike. In a build that moves one layer at a
// time (no getSelectionBox) "one" alone is run: the rest is skipped, and said.

const STEPS = 120;
const GROUP = "bench-group";
const takesSeveral = (window) => window.evaluate(() => typeof window.__afterframeTest.getSelectionBox === "function");

// The pointer pressed at `at`, taken (dx, dy) from there in half of STEPS, back to `rest` of the
// way in the other half, 8 ms apart, and held there: what comes back to where it began is as it
// was, with nothing left to make once it stands still. `atFar` once it is (dx, dy) away.
async function pull(window, at, { dx, dy, rest = 0.5 }, atFar = null) {
  const half = STEPS / 2;
  await window.mouse.move(at.x, at.y);
  await window.mouse.down();
  for (let i = 1; i <= STEPS; i++) {
    const f = i <= half ? i / half : 1 - (1 - rest) * (i / half - 1);
    await window.mouse.move(at.x + dx * f, at.y + dy * f);
    await pause(8);
    if (atFar && i === half) await atFar();
  }
}

// A document's nodes by id, each without what is in it, and the side it is on.
function nodesIn(doc) {
  const [board] = doc.artboards;
  const nodes = {};
  const walk = (list, side) => {
    for (const { children = [], ...node } of list) {
      nodes[node.id] = { side, own: JSON.stringify(node) };
      walk(children, node.id === board.driver ? "photo" : side);
    }
  };
  walk(board.children, "board");
  return nodes;
}
const nodesNow = async (window) => nodesIn(await api(window, "getDocument"));

// `doc` with layers of the photo in groups, as ⌘G makes them: [{ id, ids, opacity }], `ids`
// next to one another.
function withGroups(doc, groups) {
  const out = structuredClone(doc);
  const [board] = out.artboards;
  const photo = board.children.find((node) => node.id === board.driver);
  for (const { id, ids, opacity } of groups) {
    const at = photo.children.findIndex((node) => node.id === ids[0]);
    const children = photo.children.slice(at, at + ids.length);
    if (children.map((node) => node.id).join() !== ids.join()) throw new Error(`withGroups: ${ids} are not next to one another on the photo`);
    photo.children.splice(at, ids.length, { id, type: "group", kind: "group", name: null, visible: true, locked: false, opacity, blend: "normal", children });
  }
  return out;
}

// Layers with their places and sizes given anew: `k` times as large, at `at(layer, i)`.
const laidAs = (layers, k, at) => layers.map((layer, i) => ({
  ...layer, ...(layer.type === "sticker" ? { scale: layer.scale * k } : { fontSize: Math.round(layer.fontSize * k) }), ...at(layer, i),
}));

// Three large ones across the depth field's edge, all behind the subject.
const threeBehind = (picture) => [
  { ...TEXT, id: "bench-text-0", text: "Behind it", x: 0.45, y: 0.25, fontSize: 320, zPosition: 0.5, ...SHADOW },
  {
    id: "bench-sticker-1", type: "sticker", stickerPath: picture, naturalWidth: 600, naturalHeight: 600, scale: 0.28, x: 0.5, y: 0.5, rotation: 0,
    opacity: 100, zPosition: 0.5, outlineWidth: 16, outlineColor: "#ffffff", outlineOpacity: 100, shadow: false, glow: false,
  },
  { ...TEXT, id: "bench-text-2", text: "And this", x: 0.52, y: 0.75, fontSize: 320, zPosition: 0.5, ...STROKE },
];

// The rows: { layers, parts(scene) }, the first of the layers the one that is pressed; a scene
// { doc, ids, held, photoHeight }: its document, its layers' ids, the first of them, and css px.
// A part: { name, doc, selected, at(), way, goes, isLater, far, stopMs }: the document it is on,
// what is selected of it, where the pointer is pressed and its way from there (or a function of
// what `at` gave and of the run), the ids of what changes and nothing else does, whether only a
// build that takes several has it, the side those are on at the far end of the way, and how
// long is read after it.
function rowsTogether(window, picture) {
  // The first above the rest, and no nearer them where it is dragged to: one dragged among
  // others snaps to them, and where it snaps both ways at once nothing is drawn, which would
  // make "one" cheaper than it is.
  const spread = (n) => laidAs(layerSet(n, picture, { depth: false }), 0.7, ({ x, y }, i) => (i ? { x: 0.5 + (x - 0.5) * 0.7, y: 0.42 + y * 0.4 } : { x: 0.35, y: 0.12 }));
  // In a row at the photo's lower edge: the margin under it is 0.15 of its height.
  const atEdge = laidAs(layerSet(10, picture, { depth: false }), 0.4, (_layer, i) => ({ x: 0.05 + i / 10, y: 0.94 }));

  const middleOfLayer = (id) => async () => middleOf(await hitBox(window, id));
  const one = (s, way = DRAG) => ({ name: "one", doc: s.doc, selected: [s.held], at: middleOfLayer(s.held), way, goes: [s.held] });
  const all = (s, way = DRAG) => ({ ...one(s, way), name: "all", selected: s.ids, goes: s.ids, isLater: true });
  const inGroup = (s, opacity) => ({ ...all(s), name: "group", doc: withGroups(s.doc, [{ id: GROUP, ids: s.ids, opacity }]), selected: [GROUP] });
  const byHandle = (part, selector, way, more) => ({ ...part, at: async () => middleOf(await window.locator(selector).last().boundingBox()), way, ...more });
  const handles = (s, own, box, way, more) => [
    byHandle(one(s), `[data-editor-layer-wrapper='${s.held}'] [data-selection-handle='${own}']`, way, more),
    byHandle(all(s), `[data-selection-box-handle='${box}']`, way, more),
  ];
  // By the thumb of the panel's opacity slider, which is in its middle at 50 %.
  const slider = (part, selector) => ({
    ...part,
    at: async () => {
      const range = window.locator(selector).first();
      await range.scrollIntoViewIfNeeded();
      const box = await range.boundingBox();
      return { ...middleOf(box), width: box.width };
    },
    way: ({ width }) => ({ dx: 0.35 * width, dy: 0 }),
  });
  const faded = (doc, id) => {
    const out = structuredClone(doc);
    const [board] = out.artboards;
    board.children.find((node) => node.id === board.driver).children.find((node) => node.id === id).opacity = 50;
    return out;
  };

  const ten = { layers: spread(10), parts: (s) => [one(s), all(s)] };
  const behind = threeBehind(picture);
  return {
    "layers-multi-drag-10": ten,
    "layers-multi-drag-30": { ...ten, layers: spread(30) },
    "layers-multi-drag-margin": {
      layers: atEdge,
      parts: (s) => {
        const over = { dx: 60, dy: 0.13 * s.photoHeight, rest: 0.1 };
        return [{ ...one(s, over), far: "board" }, { ...all(s, { dx: -over.dx, dy: -over.dy, rest: over.rest }), name: "inside" }, { ...all(s, over), far: "board" }];
      },
    },
    "layers-multi-drag-behind-3": { ...ten, layers: behind },
    "layers-multi-rotate-10": { ...ten, parts: (s) => handles(s, "rotate", "rotate", { dx: 80, dy: 40 }) },
    // Left at another size each run: the pictures of a size it has been at are kept.
    "layers-multi-scale-10": { ...ten, parts: (s) => handles(s, "resize", "se", (_at, rep) => ({ dx: 60, dy: 40, rest: 0.4 + 0.03 * rep }), { stopMs: 1000 }) },
    "group-drag-10": { ...ten, parts: (s) => [one(s), inGroup(s, 100)] },
    "group-opacity-drag": { ...ten, parts: (s) => [one(s), inGroup(s, 50)] },
    "group-opacity-drag-behind-3": { layers: behind, parts: (s) => [one(s), inGroup(s, 50)] },
    "group-opacity-child": { ...ten, parts: (s) => [one(s), { ...inGroup(s, 50), name: "child", selected: [s.held], goes: [s.held] }] },
    "group-opacity-slider": {
      ...ten,
      parts: (s) => {
        // A sticker's: a text has the slider with its fill off alone.
        const sticker = s.ids.find((id) => id.startsWith("bench-sticker"));
        return [
          slider({ ...one(s), doc: faded(s.doc, sticker), selected: [sticker], goes: [sticker] }, "[data-editor-panel] input[type='range'][aria-label='Opacity']"),
          slider({ ...inGroup(s, 50), goes: [GROUP] }, "[data-testid='selection-opacity']"),
        ];
      },
    },
  };
}

// A row: its parts once untimed, to see that each does what it says (at the far end of the way
// what goes is on the side it is to be on), then turn about, REPS times. Every run begins at the
// part's document, loaded again, and ends with what it changed read: it throws where that is
// not what `goes` says. After: each part's medians, the most of each counter in any run (a limit
// of none is of every run), and how much more each part takes than those before it, an event
// and a compose (`perComposeMs`: an event that snaps where the last did composes nothing).
async function togetherRow(env, photo, label, { layers, parts }, { depth }) {
  const { window } = env;
  await staged(window, photo, layers, { depth });
  const scene = {
    doc: await api(window, "getDocument"), ids: layers.map(({ id }) => id), held: layers[0].id,
    photoHeight: (await state(window)).outputContentRect.height,
  };
  const several = await takesSeveral(window);
  const all = parts(scene);
  const those = all.filter(({ isLater }) => several || !isLater);
  if (those.length < all.length) console.log("layers", label, "skipped, not in this build:", all.filter((part) => !those.includes(part)).map(({ name }) => name).join(", "));

  let grab = null;
  let begun = null;
  const before = async ({ doc, selected, at }) => {
    await api(window, "loadDocument", doc);
    await api(window, "selectLayers", selected);
    await pause(300);
    await settledSoon(window);
    begun = await nodesNow(window);
    grab = await at();
  };
  const go = ({ way }, rep, atFar) => pull(window, grab, typeof way === "function" ? way(grab, rep) : way, atFar);
  // Let go of: the stop, then what it changed.
  const after = async ({ name, goes, stopMs = 500 }) => {
    await window.mouse.up();
    const stopped = await afterStop(env, stopMs, "__lastInput");
    const now = await nodesNow(window);
    const changed = Object.keys({ ...begun, ...now }).filter((id) => begun[id]?.own !== now[id]?.own || begun[id]?.side !== now[id]?.side);
    if (changed.sort().join() !== [...goes].sort().join()) throw new Error(`${label} ${name}: changed ${changed.join() || "nothing"}, not ${goes}`);
    const nodes = Object.values((await layerNodes(window)).nodes).filter((node) => node.drawn).length;
    return { ...stopped, changed: changed.length, nodes };
  };

  for (const part of those) {
    const { name, goes, far = "photo" } = part;
    await before(part);
    let sides = null;
    await go(part, -1, async () => { sides = await nodesNow(window); });
    const { changed, nodes } = await after(part);
    const elsewhere = goes.filter((id) => sides[id]?.side !== far);
    if (elsewhere.length) throw new Error(`${label} ${name}: ${elsewhere} not on the ${far} at the far end of the way`);
    console.log("layers", label, name, "does", fmt({ changed, nodes, farSide: far }));
  }
  const runs = new Map(those.map((part) => [part, []]));
  for (let rep = 0; rep < REPS; rep++) {
    for (const part of rep % 2 ? [...those].reverse() : those) {
      const run = await runOnce(`${label} ${part.name}`, rep, env, () => go(part, rep), STEPS, { during: true, before: () => before(part), after: () => after(part) });
      const composes = run.duringLayerDraws / run.nodes;
      runs.get(part).push({ ...run, composes: Math.round(composes), perComposeMs: +(run.taskMs / composes).toFixed(2) });
    }
  }
  const medians = those.map((part) => ({ name: part.name, ...medianOf(runs.get(part)) }));
  for (const part of those) {
    if (REPS > 1) console.log("layers", label, part.name, "median", fmt(medianOf(runs.get(part))));
    console.log("layers", label, part.name, "most", fmt(mostOf(runs.get(part))));
  }
  medians.forEach((more, i) => {
    for (const less of medians.slice(0, i)) {
      const over = ["perEventMs", "perEventMInstr", "perComposeMs", "p95"].filter((key) => key in more && key in less).map((key) => [key, [more[key] - less[key], less[key], more[key]].map((v) => +v.toFixed(2))]);
      console.log("layers", label, more.name, `over ${less.name}`, fmt(Object.fromEntries(over)));
    }
  });
  await closeEd(window);
}

// The most of each counter in any of the runs: while the gesture went on (`during…`), and with
// its stop; and of the pictures behind the subject and the groups' canvases, how many a compose.
function mostOf(runs) {
  const most = (of) => Math.max(...runs.map(of));
  const each = (key) => (runs.some((run) => run[key] == null) ? null : most((run) => +(run[key] / run.composes).toFixed(2)));
  const counters = ["draws", "duringRasters", "rasters", "duringOcclusionBuilds", "duringGroupComposes", "groupComposes", "readbacks", "duringAtMs"];
  return {
    ...Object.fromEntries(counters.map((key) => [key, runs.some((run) => run[key] == null) ? null : most((run) => run[key])])),
    occlusionBuildsACompose: each("duringOcclusionBuilds"), groupComposesACompose: each("duringGroupComposes"),
    settledMs: most((run) => run.settledMs ?? Infinity), afterTaskMs: most((run) => run.afterTaskMs),
  };
}

// layers-open-groups: `layers` opened as they are and in three groups at 50 %, turn about, and
// what the page's canvases hold then, after a forced GC. What it holds more in groups is to be
// the groups' canvases alone: their sizes are said.
async function openGroups(window, photo, layers) {
  await staged(window, photo, layers);
  const ids = layers.map(({ id }) => id);
  const third = Math.ceil(ids.length / 3);
  const doc = await api(window, "getDocument");
  const count = (await state(window)).layers.length;
  const parts = [{ name: "none", doc }];
  if (await takesSeveral(window)) parts.push({ name: "groups", doc: withGroups(doc, [0, 1, 2].map((i) => ({ id: `${GROUP}-${i}`, ids: ids.slice(i * third, (i + 1) * third), opacity: 50 }))) });
  else console.log("layers", "layers-open-groups", "skipped, not in this build: groups");
  await closeEd(window);
  const runs = Object.fromEntries(parts.map(({ name }) => [name, []]));
  for (let rep = 0; rep < REPS; rep++) {
    const sizes = {};
    for (const part of rep % 2 ? [...parts].reverse() : parts) {
      const opened = await openedWith(window, photo, part.doc, count);
      await pause(1000);
      runs[part.name].push({ ...opened, ...(await canvasMemory(window)) });
      sizes[part.name] = await canvasSizes(window);
      console.log("layers", "layers-open-groups", part.name, `rep ${rep + 1}/${REPS}`, fmt(runs[part.name].at(-1)));
      await closeEd(window);
    }
    if (parts.length > 1) {
      const more = [...sizes.groups];
      const fewer = sizes.none.filter((size) => { const at = more.indexOf(size); if (at >= 0) more.splice(at, 1); return at < 0; });
      console.log("layers", "layers-open-groups", "canvases of the groups' alone, and of none's", fmt([more, fewer]));
    }
  }
  if (REPS > 1) for (const { name } of parts) console.log("layers", "layers-open-groups", name, "median", fmt(medianOf(runs[name])));
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const importDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-perfphotos-"));
  for (const f of fs.readdirSync(PHOTOS)) fs.copyFileSync(path.join(PHOTOS, f), path.join(importDir, f));
  const ctx = await launchApp({ testName: "perf-layers" });
  const { app, window } = ctx;
  await installCanvasRegistry(window);
  const cdp = await window.context().newCDPSession(window);
  await cdp.send("Performance.enable");
  const env = { cdp, window };
  try {
    await callTool(ctx.mcpPort, "import_directory", { image_dirs: [importDir] });
    await installSampler(window);
    await noteWheels(window);
    console.log("layers", "page", fmt(await window.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio }))));
    const rows = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
    const row = (stem) => rows.find((r) => r.stem === stem);
    const picture = await stickerPicture();
    const depth = await nearOnTheRight();
    const ten = layerSet(10, picture);

    // Typing on the stage, and in the panel, into a plain text on the photo.
    if (wants("type-stage") || wants("type-panel")) {
      await staged(window, row(STEM), [{ ...TEXT, id: "typed", text: "Typing here", x: 0.5, y: 0.5, fontSize: 160 }], { plain: true });
      if (wants("type-stage")) await typeStage(env, "type-stage", "typed");
      if (wants("type-panel")) {
        await api(window, "selectLayers", ["typed"]);
        await pause(500);
        const field = window.locator("[data-editor-section='Content'] textarea");
        await segment("type-panel", env, () => typeKeys(window), KEYS.length, {
          before: async () => {
            await field.click();
            await window.keyboard.press("End");
            await pause(300);
            await installKeyClock(window, { on: "words", id: "typed" });
          },
          after: async () => {
            const r = await keyClockResult(window);
            await window.keyboard.press("Tab");
            await pause(300);
            return r;
          },
        });
      }
      await closeEd(window);
    }

    // A layer of 10 or 30 dragged about; -plain: no frame, no depth.
    for (const [label, n, plain] of [["layers-drag-10", 10, false], ["layers-drag-30", 30, false], ["layers-drag-10-plain", 10, true]]) {
      if (!wants(label)) continue;
      const layers = n === 10 && !plain ? ten : layerSet(n, picture, { depth: !plain });
      await staged(window, row(STEM), layers, { plain, depth });
      const id = layers.find((l) => l.type === "text" && l.zPosition === 1).id;
      await segment(label, env, async () => wiggle(window, middleOf(await hitBox(window, id)), 140, 70, 1), 120);
      await closeEd(window);
    }

    // 10 layers: the view panned by a sideways wheel, and zoomed in to 5 and 20 times, each
    // from the fit; after: the longest task in the 500 ms after, and to settled.
    if (wants("layers-pan") || wants("layers-zoom-1.5x") || wants("layers-zoom-5x") || wants("layers-zoom-20x") || wants("layers-mem")) {
      await staged(window, row(STEM), ten, { depth });
      const vp = await window.locator("[data-editor-viewport='true']").boundingBox();
      await window.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
      const settleAfter = () => afterStop(env);
      const fit = async () => {
        await api(window, "setTool", "crop");
        await pause(300);
        await api(window, "setTool", "text");
        await pause(800);
      };
      if (wants("layers-pan")) {
        await segment("layers-pan", env, async () => {
          for (let i = 0; i < 120; i++) { await window.mouse.wheel(i < 60 ? 12 : -12, 0); await pause(8); }
        }, 120, { after: settleAfter });
      }
      for (const times of [1.5, 5, 20]) {
        const label = `layers-zoom-${times}x`;
        if (!wants(label) && !(times === 20 && wants("layers-mem"))) continue;
        let notches = null;
        await segment(label, env, () => wheelBy(window, notches), () => notches, {
          before: async () => { if (notches == null) notches = await notchesTo(window, times, fit); else await fit(); },
          after: async () => {
            const out = { ...(await settleAfter()), wheelEvents: notches, zoom: await zoomNow(window) };
            if (times === 20) {
              await pause(1000);
              const m = await memory(app);
              console.log("layers", "layers-mem zoom-20x", fmt({ ...m, ...(await layerCounts(window)), ...(await canvasMemory(window)) }));
            }
            return out;
          },
        });
      }
      await closeEd(window);
    }

    // 50 layers zoomed in to 5 times.
    if (wants("layers-zoom-50")) {
      await staged(window, row(STEM), layerSet(50, picture), { depth });
      const vp = await window.locator("[data-editor-viewport='true']").boundingBox();
      await window.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
      const fit = async () => { await api(window, "setTool", "crop"); await pause(300); await api(window, "setTool", "text"); await pause(800); };
      let notches = null;
      await segment("layers-zoom-50", env, () => wheelBy(window, notches), () => notches, {
        before: async () => { if (notches == null) notches = await notchesTo(window, 5, fit); else await fit(); },
        after: async () => ({ ...(await afterStop(env)), wheelEvents: notches, zoom: await zoomNow(window) }),
      });
      await closeEd(window);
    }

    // The window view wheeled in and out with no layers, as interaction.js's window-wheel and
    // -framed (in FRAME) wheel it (20 notches of 30 in, 20 out, 8 ms apart, at the output's
    // middle), here with the cost per event, the longest task after and the ms to settled that
    // G5 asks of them too.
    for (const [label, plain] of [["window-wheel", true], ["window-wheel-framed", false]]) {
      if (!wants(label)) continue;
      await staged(window, row(STEM), [], { plain });
      const vp = await window.locator("[data-editor-viewport='true']").boundingBox();
      const { outputRect: o } = await state(window);
      await window.mouse.move(vp.x + o.x + o.width / 2, vp.y + o.y + o.height / 2);
      await segment(label, env, async () => {
        for (const dy of [-30, 30]) for (let i = 0; i < 20; i++) { await window.mouse.wheel(0, dy); await pause(8); }
      }, 40, {
        after: async () => ({ ...(await afterStop(env)), zoom: await zoomNow(window) }),
      });
      await closeEd(window);
    }

    // 20 layers on p24 (6000 × 3985), wheeled in to 100 %: the photo's px one a device px.
    if (wants("layers-100")) {
      await staged(window, row("p24"), layerSet(20, picture), { depth });
      const s = await state(window);
      const dpr = await window.evaluate(() => devicePixelRatio);
      const target = 6000 / (s.outputContentRect.width * dpr);
      const vp = await window.locator("[data-editor-viewport='true']").boundingBox();
      await window.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
      const fit = async () => { await api(window, "setTool", "crop"); await pause(300); await api(window, "setTool", "text"); await pause(800); };
      let notches = null;
      await segment("layers-100", env, () => wheelBy(window, notches), () => notches, {
        before: async () => { if (notches == null) notches = await notchesTo(window, target, fit); else await fit(); },
        after: async () => ({ ...(await afterStop(env)), target: +target.toFixed(2), wheelEvents: notches, zoom: await zoomNow(window) }),
      });
      await closeEd(window);
    }

    // bar-id's model and a 200 px text with a glow, a shadow and an outline on the photo: made
    // larger by a corner and turned, at the fit and at 100 %; the same typed into (-fx). At
    // 100 % the text is larger than the stage, and the wheel zooms about the middle of the
    // crop (editorView.zoomViewBy), not the pointer: each run wheels in from the fit, then
    // pans the handle it drags (or the words it types into) into the stage (bringIn).
    if (wants("text-resize") || wants("text-rotate") || wants("type-stage-fx")) {
      const fx = { ...TEXT, id: "fx", text: "Effects", x: 0.5, y: 0.35, fontSize: 200, ...SHADOW, ...GLOW, ...STROKE };
      await staged(window, row(STEM), [fx], { frame: "bar-id" });
      const model = (await state(window)).layers.find((l) => l.type === "text" && l.fromPreset && l.text);
      if (!model) console.log("layers", "text-resize", "bar-id has no words on this photo: its model is left out");
      const dpr = await window.evaluate(() => devicePixelRatio);
      const hundred = WIDTHS[STEM] / ((await state(window)).outputContentRect.width * dpr);
      const toFit = async () => {
        await api(window, "setTool", "crop");
        await pause(300);
        await api(window, "setTool", "text");
        await pause(800);
      };
      // The view at `at`, with `where()` (a box) panned into the stage at 100 %.
      const view = async (at, where) => {
        await toFit();
        if (at === "fit") return;
        await window.mouse.move(...Object.values(middleOf(await where())));
        await wheelIn(window, hundred);
        await pause(800);
        await bringIn(window, where);
        await pause(1200);
      };
      for (const at of ["fit", "100"]) {
        for (const id of [model?.id, "fx"].filter(Boolean)) {
          const name = id === "fx" ? "photo-fx" : "bar-id-model";
          const handle = (kind) => window.locator(`[data-editor-layer-wrapper='${id}'] [data-selection-handle='${kind}']`).last().boundingBox();
          // Before each run: the view, the layer selected, and where the history was, which
          // `back` undoes to after it.
          let mark = 0;
          const ready = (kind) => async () => {
            await view(at, async () => {
              await api(window, "selectLayers", [id]);
              await pause(400);
              return handle(kind);
            });
            await api(window, "selectLayers", [id]);
            await pause(400);
            mark = (await state(window)).historyIndex;
          };
          const back = async () => { await undoTo(window, mark); return null; };
          // The middle of a handle of `kind` that is under the pointer there (the last one that
          // is, the corner below right first): at the fit, bar-id's model's lower corner is under
          // the stage's own controls, and a drag there grabs nothing (C0's first numbers for it
          // were of such drags).
          const grabAt = async (kind) => {
            const handles = window.locator(`[data-editor-layer-wrapper='${id}'] [data-selection-handle='${kind}']`);
            for (let i = (await handles.count()) - 1; i >= 0; i--) {
              const box = await handles.nth(i).boundingBox();
              if (!box) continue;
              const mid = middleOf(box);
              const hit = await window.evaluate(({ x, y, layerId, k }) => !!document.elementFromPoint(x, y)?.closest(`[data-editor-layer-wrapper='${layerId}'] [data-selection-handle='${k}']`), { ...mid, layerId: id, k: kind });
              if (hit) return mid;
            }
            throw new Error(`text-${kind} ${name} ${at}: no ${kind} handle of ${id} can be grabbed`);
          };
          let grab = null;
          if (wants("text-resize")) {
            await segment(`text-resize ${name} ${at}`, env, async () => {
              await wiggle(window, grab, 60, 40, 1);
            }, 120, { before: async () => { await ready("resize")(); grab = await grabAt("resize"); }, after: back });
            // The font sizes it went through, on one more drag, untimed: the observer costs
            // main-thread time of its own, so it is kept out of the timed ones (G15).
            await ready("resize")();
            grab = await grabAt("resize");
            await watchSizes(window, id);
            await wiggle(window, grab, 60, 40, 1);
            console.log("layers", `text-resize ${name} ${at} sizes`, JSON.stringify(await sizesSeen(window)));
            await back();
          }
          if (wants("text-rotate")) {
            await segment(`text-rotate ${name} ${at}`, env, async () => {
              await wiggle(window, grab, 80, 40, 1);
            }, 120, { before: async () => { await ready("rotate")(); grab = await grabAt("rotate"); }, after: back });
          }
        }
        if (wants("type-stage-fx")) {
          await api(window, "selectLayers", []);
          await view(at, () => hitBox(window, "fx"));
          await typeStage(env, `type-stage-fx ${at}`, "fx");
        }
      }
      await closeEd(window);
    }

    // ST's three stickers (600 × 600, an outline of 64) turned.
    if (wants("sticker-rotate")) {
      await staged(window, row(STEM), [0.3, 0.5, 0.7].map((x, i) => ({
        id: `perf-sticker-${i}`, type: "sticker", stickerPath: picture, naturalWidth: 600, naturalHeight: 600,
        scale: 0.2, x, y: 0.5, rotation: 0, opacity: 100, outlineWidth: 64, outlineColor: "#ffffff", outlineOpacity: 100,
      })), { plain: true });
      let mark = 0;
      await segment("sticker-rotate", env, async () => {
        const h = await window.locator("[data-editor-layer-wrapper='perf-sticker-1'] [data-selection-handle='rotate']").boundingBox();
        await wiggle(window, middleOf(h), 80, 40, 1);
      }, 120, {
        before: async () => {
          await api(window, "selectLayers", ["perf-sticker-1"]);
          await pause(400);
          mark = (await state(window)).historyIndex;
        },
        after: async () => { await undoTo(window, mark); return null; },
      });
      await closeEd(window);
    }

    // From crop to text and to frame with 10 layers: to the stage settled (getPlanCanvas and,
    // from R5's C4 on, getLayerCanvas).
    if (wants("tool-switch")) {
      await staged(window, row(STEM), ten, { depth });
      for (const to of ["text", "frame"]) {
        await segment(`tool-switch crop-${to}`, env, async () => {
          await window.evaluate(async (tool) => {
            const t0 = performance.now();
            window.__afterframeTest.setTool(tool);
            await new Promise((resolve) => {
              const tick = () => {
                const plan = window.__afterframeTest.getPlanCanvas?.();
                const layers = window.__afterframeTest.getLayerCanvas?.();
                const there = window.__afterframeTest.getState().tool === tool;
                if (there && plan?.settled && (layers == null || layers.settled)) return resolve();
                if (performance.now() - t0 > 10000) return resolve();
                requestAnimationFrame(tick);
              };
              requestAnimationFrame(tick);
            });
            window.__switch = Math.round(performance.now() - t0);
          }, to);
        }, 1, {
          before: async () => { await api(window, "setTool", "crop"); await pause(800); },
          after: async () => ({ switchMs: await window.evaluate(() => window.__switch) }),
        });
      }
      await closeEd(window);
    }

    // A document of 10 layers (bar-id's and the user's texts and stickers) put on the photo
    // just opened (an edit is not kept between opens), to the layers seen (openedWith).
    if (wants("layers-open")) {
      await staged(window, row(STEM), [], { frame: "bar-id" });
      const frameLayers = (await state(window)).layers.filter((l) => l.fromPreset);
      await api(window, "setTestLayers", [...frameLayers, ...layerSet(10 - frameLayers.length, picture, { depth: false })]);
      await pause(1500);
      const doc = await api(window, "getDocument");
      const count = (await state(window)).layers.length;
      await closeEd(window);
      const runs = [];
      for (let rep = 0; rep < REPS; rep++) {
        runs.push(await openedWith(window, row(STEM), doc, count));
        console.log("layers", "layers-open", `rep ${rep + 1}/${REPS}`, fmt(runs.at(-1)));
        await closeEd(window);
      }
      if (runs.length > 1) console.log("layers", "layers-open", "median", fmt(medianOf(runs)));
    }

    // The memory with 30 layers, once dragged (the zoomed one is layers-zoom-20x's).
    if (wants("layers-mem")) {
      const thirty = layerSet(30, picture);
      for (let rep = 0; rep < REPS; rep++) {
        await staged(window, row(STEM), thirty, { depth });
        const id = thirty.find((l) => l.type === "text" && l.zPosition === 1).id;
        await wiggle(window, middleOf(await hitBox(window, id)), 140, 70, 1);
        await pause(1500);
        console.log("layers", "layers-mem drag-30", `rep ${rep + 1}/${REPS}`, fmt({ ...(await memory(app)), ...(await layerCounts(window)), ...(await canvasMemory(window)) }));
        await closeEd(window);
      }
    }

    // Past the cap (R5's C6): three nodes past it seen through the whole gesture
    // (pastCapStaged), in FRAME with the depth field, so that what is read is pieces of the
    // same nodes cut again, not nodes first seen. layers-pan-20x and framed-pan-10x: a
    // sideways wheel at 20 (16 in blur-card) and 10 times, one way and the next run back;
    // framed-pan-10x at the zoom 184 #13b reads the framed window at (both draw one past the
    // caps); layers-drag-20x: the text with effects dragged, layers-drag-10's wiggle. Each run
    // reads its counters as the gesture ends too (duringCounts), whether the same nodes were
    // seen at its start and end (`sameSeen`), and the window's last draw (`windowMs`, where
    // it was drawn in the run). After every other segment: noteInput listens to each pointer
    // event from here on.
    const pastRows = [["layers-pan-20x", 20, "pan"], ["layers-drag-20x", 20, "drag"], ["framed-pan-10x", 10, "pan"]];
    if (pastRows.some(([label]) => wants(label))) {
      await noteInput(window);
      const wide = await widePicture();
      const dpr = await window.evaluate(() => devicePixelRatio);
      for (const [label, times, gesture] of pastRows) {
        if (!wants(label)) continue;
        const reach = gesture === "pan" ? PAN.notches * PAN.by * dpr : Math.hypot(DRAG.dx, DRAG.dy) * dpr;
        const { laid, stage } = await pastCapStaged(window, row(STEM), wide, { times, reach, depth });
        console.log("layers", label, "laid out", fmt(laid));
        let [seen0, windows0, way] = [null, null, 1];
        const before = async (rep) => {
          way = rep % 2 ? -1 : 1;
          seen0 = await seenIds(window);
          windows0 = (await api(window, "getPlanCanvas")).windowDraws ?? null;
        };
        const ended = async () => {
          const seen = await seenIds(window);
          const plan = await api(window, "getPlanCanvas");
          const drew = windows0 != null && plan.windowDraws > windows0;
          return { zoom: +(await zoomNow(window)).toFixed(3), seen: seen.length, sameSeen: seen.join() === seen0.join(), window: !!plan.window, windowMs: drew ? +plan.lastWindowMs.toFixed(2) : null };
        };
        if (gesture === "pan") {
          await segment(label, env, async () => {
            for (let i = 0; i < PAN.notches; i++) { await window.mouse.wheel(way * PAN.by, 0); await pause(8); }
          }, PAN.notches, { during: true, before, after: async () => ({ ...(await afterStop(env)), ...(await ended()) }) });
        } else {
          const grab = await grabOn(window, "c6-fx", stage);
          await segment(label, env, () => wiggle(window, grab, DRAG.dx, DRAG.dy, 1), 120, {
            during: true, before,
            // `grabbed`: the drag took the text (a press on it selects it).
            after: async () => ({ settledMs: await untilSettled(window, "__lastInput"), ...(await ended()), grabbed: (await state(window)).selectedIds.includes("c6-fx") }),
          });
        }
        await closeEd(window);
      }
    }

    // Several layers, or a group, dragged, turned, scaled and made more or less opaque as one,
    // each beside one layer the same way (togetherRow). After every other segment too (noteInput).
    if (TOGETHER.some(wants)) {
      await noteInput(window);
      const together = rowsTogether(window, picture);
      for (const label of TOGETHER) if (wants(label)) await togetherRow(env, row(STEM), label, together[label], { depth });
    }

    // 30 layers put on the photo just opened, as they are and in three groups at 50 % (each
    // drawn on a canvas of its own), turn about: to the layers seen, then what the canvases hold.
    if (wants("layers-open-groups")) await openGroups(window, row(STEM), layerSet(30, picture, { depth: false }));
  } finally {
    await closeApp(app, ctx.userDataDir);
    fs.rmSync(importDir, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
