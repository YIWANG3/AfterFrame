// The stage's layers (R5: the layers drawn on a canvas, docs/edit-document.md): typing,
// dragging, panning and zooming with many layers, resizing and turning, opening, switching
// tools, and the memory they hold. Each segment REPS times (5), then its median.
//   ONLY=type-stage,layers-drag-10 node scripts/bench-editor/layers.js   only those
// Segments (R5's plan, section 5; the gates of its 12.2 in brackets):
//   type-stage, type-panel (G7, G8); layers-drag-10, -30, -10-plain (G3); layers-pan (G4);
//   layers-zoom-5x, -20x, layers-zoom-50, window-wheel, -framed (G5); layers-zoom-1.5x (reported: in a
//   frame the zoom that stays on the export's lattice, R5's C5b); layers-100 (G6); text-resize, text-rotate,
//   sticker-rotate (G15); type-stage-fx (G16); tool-switch crop-text, crop-frame with 10
//   layers (G17); layers-open (G9); layers-mem (G13).
// "Drawn" is read from the stage: until R5 the layers are the DOM's and getLayerCanvas() is
// null (its numbers are then null too); from R5's C4 on, its draws, rasters and
// occlusionBuilds.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  DESKTOP, PHOTOS, helpers, installSampler, sample, counted, medianOf, fmt, pause, wiggle, cost, openRow, closeEd, memory,
  installCanvasRegistry, canvasMemory,
} = require("./lib");
const { launchApp, closeApp, callTool } = helpers;
const sharp = require(path.join(DESKTOP, "node_modules/sharp"));

const ALL = [
  "type-stage", "type-panel", "layers-drag-10", "layers-drag-30", "layers-drag-10-plain", "layers-pan", "layers-zoom-1.5x", "layers-zoom-5x",
  "layers-zoom-20x", "layers-zoom-50", "window-wheel", "window-wheel-framed", "layers-100", "text-resize", "text-rotate",
  "sticker-rotate", "type-stage-fx", "tool-switch", "layers-open", "layers-mem",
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
// (width × height × 4).
const layerCounts = (window) => window.evaluate(() => {
  const c = window.__afterframeTest.getLayerCanvas?.() ?? null;
  const widths = (c?.nodes ?? []).map((node) => node.density).filter((w) => w != null);
  const most = widths.length ? Math.max(...widths) : null;
  return {
    rasters: c?.rasters ?? null, layerDraws: c?.draws ?? null, occlusionBuilds: c?.occlusionBuilds ?? null, bytes: c?.bytes ?? null,
    overBudget: c ? !!c.overBudget : null, belowFull: c ? widths.filter((w) => w < most * 0.75).length : null,
    backingBytes: c ? c.width * c.height * 4 : null,
  };
});
const minus = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] == null || b[k] == null ? null : a[k] - b[k]]));

// One segment REPS times: its cost (main-thread ms per event, frames, long tasks), the
// stage's draws of the photo, the layer canvas's counters; the median after. `before`
// runs before each, untimed (what the segment starts from), `after` after each.
async function segment(label, { cdp, window }, fn, events, { before = null, after = null } = {}) {
  const runs = [];
  for (let rep = 0; rep < REPS; rep++) {
    if (before) await before(rep);
    const l0 = await layerCounts(window);
    const { out, draws, readbacks } = await counted(window, () => cost(cdp, window, fn, events));
    const extra = after ? await after(rep) : null;
    runs.push({ ...out, draws, readbacks: readbacks.total, ...minus(await layerCounts(window), l0), ...extra });
    console.log("layers", label, `rep ${rep + 1}/${REPS}`, fmt(runs.at(-1)));
    await pause(400);
  }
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

// Until the stage is settled: the photo's picture (getPlanCanvas) and, from R5's C4 on, the
// layer canvas (getLayerCanvas), from now; ms from the last wheel event (noteWheels) to the
// first frame it is settled in, or null after 10 s.
async function untilSettled(window) {
  return window.evaluate(() => new Promise((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      const plan = window.__afterframeTest.getPlanCanvas?.();
      const layers = window.__afterframeTest.getLayerCanvas?.();
      if (plan?.settled !== false && (layers == null || layers.settled)) return resolve(Math.round(performance.now() - window.__lastWheel));
      if (performance.now() - t0 > 10000) return resolve(null);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
}

// The `ms` after a wheeled gesture stops (G4 to G6), from now (a few tens of ms after its
// last event): `afterLongestTask`, the longest task the Long Tasks API reports, which reports
// none under 50 ms (the gates' limit); `afterTaskMs`, the longest task of the page's main
// thread in a trace of the same time, of any length (R5's C5b draws a settle's new plan, the
// framed canvas and the layer canvas's compose in one task, 150 ms after the last change);
// `settledMs`, from the last wheel event to settled (untilSettled), read alongside; and
// `tracedFromMs`, from the last wheel event to when the trace began: a settle before it is
// not in `afterTaskMs` (settledMs below it says so).
async function afterStop({ cdp, window }, ms = 500) {
  const events = [];
  const collect = ({ value }) => { events.push(...value); };
  cdp.on("Tracing.dataCollected", collect);
  await cdp.send("Tracing.start", { categories: "toplevel", transferMode: "ReportEvents" });
  const tracedFromMs = await window.evaluate(() => Math.round(performance.now() - window.__lastWheel));
  const [sampled, settledMs] = await Promise.all([sample(window, () => pause(ms)), untilSettled(window)]);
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
    // just opened (loadDocument: an edit is not kept between opens), to the layers seen:
    // until R5, its fonts loaded, every layer's DOM there and each <img> in the hit boxes
    // complete and decoded, then the next frame; from R5's C4 on, the layer canvas settled.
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
        await openRow(window, row(STEM));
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
        runs.push({ openMs: await window.evaluate(() => window.__opened), longestTask: r.longestTask, p95: r.p95 && +r.p95.toFixed(1) });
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
  } finally {
    await closeApp(app, ctx.userDataDir);
    fs.rmSync(importDir, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
