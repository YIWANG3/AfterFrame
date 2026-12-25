// Shared helpers for measuring the editor in the built app (apps/desktop/dist).
// Uses the e2e launch helper: a throwaway user-data dir and the seeded catalog
// copy, never the user's catalog.
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const REPO = path.resolve(__dirname, "../..");
// Where make-photos.js writes the test photos and the other scripts read them.
const PHOTOS = process.env.BENCH_EDITOR_PHOTOS || path.join(os.tmpdir(), "afterframe-bench-editor-photos");
// The app that is measured: this checkout's, or another's (its apps/desktop, built), for
// a "before" measured by the same script.
const DESKTOP = process.env.BENCH_EDITOR_APP ? path.resolve(process.env.BENCH_EDITOR_APP) : path.join(REPO, "apps/desktop");
// The bench's renderer, and only the bench's, is launched with --js-flags=--expose-gc
// (R5's C4b), so that what canvases hold can be read after a forced GC (canvasMemory):
// Playwright's Electron launch, which the e2e helper calls, is wrapped before the helper
// is loaded. Neither the app nor the e2e specs get the flag. The app launched last is kept
// for cost(), which asks it for its processes.
const playwright = require(path.join(DESKTOP, "node_modules/@playwright/test"));
const launchElectron = playwright._electron.launch.bind(playwright._electron);
let launched = null;
playwright._electron.launch = async (options = {}) => {
  launched = await launchElectron({ ...options, args: ["--js-flags=--expose-gc", ...(options.args ?? [])] });
  return launched;
};
const helpers = require(path.join(DESKTOP, "e2e/helpers/app.js"));

// Frame sampler + long tasks, and the marks of an opening, installed in the page.
async function installSampler(window) {
  await window.evaluate(() => {
    if (window.__perf) return;
    const perf = { frames: [], longtasks: [], running: false };
    window.__perf = perf;
    new PerformanceObserver((list) => {
      if (!perf.running) return;
      for (const e of list.getEntries()) perf.longtasks.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: "longtask" });
    perf.loaf = [];
    new PerformanceObserver((list) => {
      if (!perf.running) return;
      for (const e of list.getEntries()) {
        if (e.duration < 33) continue;
        perf.loaf.push({
          start: Math.round(e.startTime), dur: Math.round(e.duration), block: Math.round(e.blockingDuration || 0),
          render: Math.round(e.renderStart ? e.startTime + e.duration - e.renderStart : 0),
          style: Math.round(e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0),
          scripts: (e.scripts || []).slice(0, 3).map((s) => `${Math.round(s.duration)}ms ${s.invoker || ""} ${String(s.sourceFunctionName || "")}@${String(s.sourceURL || "").split("/").pop()}:${s.sourceCharPosition ?? ""}`),
        });
      }
    }).observe({ type: "long-animation-frame" });
    perf.start = () => {
      perf.frames = []; perf.longtasks = []; perf.loaf = []; perf.running = true;
      let last = performance.now();
      const tick = (t) => {
        if (!perf.running) return;
        perf.frames.push(t - last); last = t;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    perf.stop = () => {
      perf.running = false;
      const f = perf.frames.slice(1).sort((a, b) => a - b);
      const q = (p) => (f.length ? f[Math.min(f.length - 1, Math.floor(p * f.length))] : null);
      const lt = perf.longtasks;
      return {
        frames: f.length,
        p50: q(0.5), p95: q(0.95), max: f[f.length - 1] ?? null,
        over33: f.filter((x) => x > 33.4).length,
        longtasks: lt.length,
        longtaskMs: Math.round(lt.reduce((s, e) => s + e.dur, 0)),
        longestTask: Math.round(lt.reduce((m, e) => Math.max(m, e.dur), 0)),
        loaf: perf.loaf.slice(0, 6),
      };
    };
    // The editor that `open` opens, until the photo can be edited and is drawn: { mounted,
    // preview, edit, basePainted }, ms after it. `place` (places.js): gone to as it mounts,
    // and again while the card is not there: the opening puts its own first place once there
    // is a picture, and until then a build can refuse another.
    perf.untilOpen = (open, place = null) => new Promise((resolve, reject) => {
      const marks = {};
      let refused = "";
      const t0 = performance.now();
      // The stage's draws until the photo can be edited: the count is the editor's and
      // carries over, and the stage draws as the editor mounts, before the photo's own
      // picture is in (getPreviewReady can still be the last photo's then).
      let drawsBefore = window.__afterframeTest.getPlanCanvas?.()?.draws ?? 0;
      open();
      const tick = () => {
        const api = window.__afterframeTest;
        const now = performance.now();
        if (!marks.mounted && typeof api.getPreviewReady === "function") marks.mounted = now - t0;
        let isThere = !place;
        if (place && marks.mounted) {
          try {
            isThere = window.__place.there(place);
            if (!isThere) window.__place.go(place);
          } catch (error) {
            refused = `: ${error.message}`;
          }
        }
        if (!marks.preview && api.getPreviewReady?.()) marks.preview = now - t0;
        if (!marks.edit && api.getEditReady?.()) marks.edit = now - t0;
        // The stage's picture of the photo first drawn: getPlanCanvas().draws up from
        // what it was while the photo could not be edited yet (the same frame as
        // edit, where they come in one render).
        const draws = api.getPlanCanvas?.()?.draws ?? 0;
        if (!marks.edit) drawsBefore = draws;
        else if (!marks.basePainted && draws > drawsBefore) marks.basePainted = now - t0;
        if (marks.edit && marks.basePainted && isThere) resolve(marks);
        else if (now - t0 > 60000) reject(new Error(`open timeout${refused}`));
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  });
}

async function sample(window, fn) {
  await window.evaluate(() => window.__perf.start());
  const t0 = Date.now();
  await fn();
  // let the last frames land
  await window.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const res = await window.evaluate(() => window.__perf.stop());
  return { ...res, wallMs: Date.now() - t0 };
}

async function metrics(app) {
  return app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => ({
    type: m.type, name: m.name || "", mb: Math.round((m.memory.workingSetSize || 0) / 1024), cpu: m.cpu.percentCPUUsage,
  })));
}

// Main-thread GPU readbacks, counted from the first call on (installed once per page), as
// e2e/125-frame-thumbs-main-thread.spec.js wraps them: getImageData and toDataURL on a
// canvas that is not willReadFrequently (one on the GPU), and a canvas on the GPU drawn
// onto one in memory. readbacks(page) is the count so far: { getImageData, toDataURL,
// copies, total }; a segment reports the difference.
async function readbacks(page) {
  return page.evaluate(() => {
    if (!window.__readbacks) {
      const count = { getImageData: 0, toDataURL: 0, copies: 0 };
      window.__readbacks = count;
      const inMemory = (canvas) => !!canvas.getContext("2d")?.getContextAttributes().willReadFrequently;
      const toDataURL = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function (...args) {
        if (!inMemory(this)) count.toDataURL += 1;
        return toDataURL.apply(this, args);
      };
      const getImageData = CanvasRenderingContext2D.prototype.getImageData;
      CanvasRenderingContext2D.prototype.getImageData = function (...args) {
        if (!inMemory(this.canvas)) count.getImageData += 1;
        return getImageData.apply(this, args);
      };
      const drawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (source, ...rest) {
        if (source instanceof HTMLCanvasElement && inMemory(this.canvas) && !inMemory(source)) count.copies += 1;
        return drawImage.call(this, source, ...rest);
      };
    }
    const { getImageData, toDataURL, copies } = window.__readbacks;
    return { getImageData, toDataURL, copies, total: getImageData + toDataURL + copies };
  });
}

// How many times the stage's picture of the photo was drawn (the test api's
// getPlanCanvas().draws: the photo's canvas, or the artboard's in a frame), 0 with none.
const planDraws = (page) => page.evaluate(() => window.__afterframeTest.getPlanCanvas?.()?.draws ?? 0);

// What fn costs in readbacks and stage draws: { readbacks, draws }, each the difference.
async function counted(page, fn) {
  const [r0, d0] = [await readbacks(page), await planDraws(page)];
  const out = await fn();
  const [r1, d1] = [await readbacks(page), await planDraws(page)];
  const readback = Object.fromEntries(Object.keys(r1).map((k) => [k, r1[k] - r0[k]]));
  return { out, readbacks: readback, draws: d1 - d0 };
}

// The median of each number over runs (REPS): of every key whose values are numbers.
function medianOf(runs) {
  const keys = Object.keys(runs[0] ?? {});
  const mid = (xs) => {
    const s = xs.slice().sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  return Object.fromEntries(keys.filter((k) => runs.every((r) => typeof r[k] === "number")).map((k) => [k, mid(runs.map((r) => r[k]))]));
}

const fmt = (o) => JSON.stringify(o);

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// The pointer pressed at `at` and moved to `at` + (dx, dy) and back, `rounds` times, a step
// of `steps` every 8 ms, then let go.
async function wiggle(window, at, dx, dy, rounds = 2, steps = 60) {
  await window.mouse.move(at.x, at.y);
  await window.mouse.down();
  for (let r = 0; r < rounds; r++) for (const sign of [1, -1]) for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const f = sign > 0 ? k : 1 - k;
    await window.mouse.move(at.x + dx * f, at.y + dy * f);
    await pause(8);
  }
  await window.mouse.up();
}

// cpu-counters.c, built once for its source into the temporary folder; null where there is
// none (not macOS, no clang), said once.
let countersTool;
function cpuCountersTool() {
  if (countersTool !== undefined) return countersTool;
  countersTool = null;
  if (process.platform !== "darwin") return countersTool;
  const source = path.join(__dirname, "cpu-counters.c");
  const hash = crypto.createHash("sha256").update(fs.readFileSync(source)).digest("hex").slice(0, 12);
  const tool = path.join(os.tmpdir(), `afterframe-bench-cpu-counters-${hash}`);
  try {
    if (!fs.existsSync(tool)) {
      const building = `${tool}.${process.pid}`;
      execFileSync("xcrun", ["clang", "-O2", "-o", building, source], { stdio: "pipe" });
      fs.renameSync(building, tool);
    }
    countersTool = tool;
  } catch (error) {
    console.log("no instruction counts:", String(error.stderr || error.message).trim().split("\n")[0]);
  }
  return countersTool;
}

// The window's renderer and the GPU process, and what each has executed so far:
// { tab, gpu }, each { ms, instructions, cycles }; null where it can't be read.
async function cpuPids(window) {
  if (!launched || !cpuCountersTool()) return null;
  const tab = await (await launched.browserWindow(window)).evaluate((w) => w.webContents.getOSProcessId());
  const gpu = await launched.evaluate(({ app }) => app.getAppMetrics().find((m) => m.type === "GPU")?.pid ?? null);
  return gpu ? [tab, gpu] : null;
}
function cpuCounters(pids) {
  if (!pids) return null;
  try {
    const [tab, gpu] = execFileSync(cpuCountersTool(), pids.map(String), { encoding: "utf8", stdio: "pipe" }).trim().split("\n")
      .map((line) => line.split(" ").map(Number)).map(([, ms, instructions, cycles]) => ({ ms, instructions, cycles }));
    // A virtual machine may keep no such counters: they are 0 then.
    return tab.instructions && gpu.instructions ? { tab, gpu } : null;
  } catch { return null; } // one of the two is gone
}

// Main-thread time spent during fn, from CDP's cumulative counters, and what the renderer
// (all its threads) and the GPU process executed in it, in millions of instructions
// (`instrM`, `gpuInstrM`; `perEventMInstr` is the renderer's), with the renderer's average
// clock (`ghz`): null each where they can't be read. The times grow when the clock falls,
// and macOS lowers it for a lighter app, so a build that draws less can take more ms for
// the same work; the instructions don't change with it.
// `events`: how many fn sends, or a function that says it once fn is done.
async function cost(cdp, window, fn, events) {
  const read = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const pids = await cpuPids(window);
  const c0 = cpuCounters(pids);
  const a = await read();
  const s = await sample(window, fn);
  const b = await read();
  const c1 = c0 && cpuCounters(pids);
  const ms = (k) => Math.round((b[k] - a[k]) * 1000);
  const task = ms("TaskDuration");
  const n = typeof events === "function" ? events() : events;
  const ran = (who, what) => (c1 ? c1[who][what] - c0[who][what] : null);
  const instr = ran("tab", "instructions");
  const cpu = {
    instrM: c1 && Math.round(instr / 1e6), gpuInstrM: c1 && Math.round(ran("gpu", "instructions") / 1e6),
    perEventMInstr: c1 && n ? +(instr / 1e6 / n).toFixed(2) : null, ghz: c1 && +(ran("tab", "cycles") / ran("tab", "ms") / 1e6).toFixed(2),
  };
  return { wallMs: s.wallMs, frames: s.frames, taskMs: task, scriptMs: ms("ScriptDuration"), layoutMs: ms("LayoutDuration"), styleMs: ms("RecalcStyleDuration"), events: n, perEventMs: n ? +(task / n).toFixed(2) : null, ...cpu, p95: s.p95 && +s.p95.toFixed(1), max: s.max && +s.max.toFixed(1), over33: s.over33, longtasks: s.longtasks, longestTask: s.longestTask, loaf: s.loaf.map((l) => `${l.dur}ms(block ${l.block}) ${l.scripts.join(" ; ")}`).slice(0, 3) };
}

// The editor opened on a gallery row, once it can be edited, and closed.
async function openRow(window, row) {
  await window.evaluate((item) => window.__afterframeTest.openEditor(item), row);
  await window.waitForFunction(() => window.__afterframeTest.getEditReady?.() === true, null, { timeout: 30000 });
  await pause(1500);
}
async function closeEd(window) {
  await window.evaluate(() => window.__afterframeTest.closeEditor());
  await window.waitForFunction(() => !window.__afterframeTest.getEditorOpen(), null, { timeout: 10000 });
  await pause(800);
}

// The renderer's and the GPU process's memory now (workingSetSize, MB): information only
// from R5's C4b, as canvas pixels are not in them (canvasMemory is what G2 and G13 read).
async function memory(app) {
  const m = await metrics(app);
  return { tabMB: m.filter((x) => x.type === "Tab").map((x) => x.mb), gpuMB: m.filter((x) => x.type === "GPU").map((x) => x.mb) };
}

// What the page's canvases hold (R5's C4b, the owner's reading for G2 and G13), counted by
// the bench and not by the app: installed in the page before the editor is opened, it
// wraps document.createElement and the OffscreenCanvas constructor, keeps a WeakRef to
// each canvas made from then on, and marks one once it has a context (getContext; a canvas
// never drawn on has no backing). A reading sweeps the refs: each canvas still alive, with
// a context and a size, counts width × height × 4 bytes (a 2D backing's, wherever the GPU
// keeps it). Not counted: canvases made before it was installed (none of the editor's),
// in workers, or a picture's decoded pixels (an <img>, an ImageBitmap).
async function installCanvasRegistry(window) {
  await window.evaluate(() => {
    if (window.__canvasMemory) return;
    const made = [];
    const drawn = new WeakSet();
    const track = (canvas) => { made.push(new WeakRef(canvas)); return canvas; };
    const create = Document.prototype.createElement;
    Document.prototype.createElement = function createElement(tag, ...rest) {
      const el = create.call(this, tag, ...rest);
      return String(tag).toLowerCase() === "canvas" ? track(el) : el;
    };
    for (const Kind of [HTMLCanvasElement, window.OffscreenCanvas].filter(Boolean)) {
      const getContext = Kind.prototype.getContext;
      Kind.prototype.getContext = function getContextCounted(...args) {
        const ctx = getContext.apply(this, args);
        if (ctx) drawn.add(this);
        return ctx;
      };
    }
    if (window.OffscreenCanvas) {
      const Offscreen = window.OffscreenCanvas;
      window.OffscreenCanvas = new Proxy(Offscreen, { construct: (Target, args) => track(new Target(...args)) });
    }
    window.__canvasMemory = () => {
      let bytes = 0, at = 0;
      const sizes = [];
      for (const ref of made) {
        const canvas = ref.deref();
        if (!canvas) continue;
        made[at++] = ref;
        if (!drawn.has(canvas) || !canvas.width || !canvas.height) continue;
        sizes.push(`${canvas.width}x${canvas.height}`);
        bytes += canvas.width * canvas.height * 4;
      }
      made.length = at;
      return { count: sizes.length, MB: Math.round((bytes / 2 ** 20) * 10) / 10, sizes };
    };
  });
}

// canvasMemory before and after a forced GC (window.gc, the bench's --expose-gc, three
// times a quarter of a second apart, and two frames): `canvasMB` is what live canvases
// hold now, `canvasGcMB` what is left once nothing unreachable is (G2's and G13's), with
// how many canvases each.
async function canvasMemory(window) {
  const before = await window.evaluate(() => window.__canvasMemory?.() ?? null);
  const after = await window.evaluate(async () => {
    if (typeof window.gc !== "function" || !window.__canvasMemory) return null;
    for (let i = 0; i < 3; i += 1) {
      window.gc();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return window.__canvasMemory();
  });
  return { canvasMB: before?.MB ?? null, canvases: before?.count ?? null, canvasGcMB: after?.MB ?? null, canvasesGc: after?.count ?? null };
}

// The sizes of the canvases canvasMemory counts, as it left them: ["1200x800", …].
const canvasSizes = (window) => window.evaluate(() => window.__canvasMemory?.().sizes ?? []);

// What `Performance.enable` is sent with. CLOCK=cpu: cost()'s times are what the main thread ran
// for, not what went by meanwhile, so that what else the machine is doing is not in them.
const CLOCK = process.env.CLOCK === "cpu" ? { timeDomain: "threadTicks" } : {};

// BUSY=1: one core kept busy for as long as the script runs. macOS gives the app's light work
// a clock that follows how busy the machine is, so a build that asks less of the GPU can
// take more milliseconds for the same work; with a core busy two builds get the same clock.
// The loop ends with the script, killed or not (it looks whether its parent is still there).
if (process.env.BUSY === "1") {
  const loop = `for (;;) { for (let i = 0; i < 1e8; i++); if (process.ppid !== ${process.pid}) break; }`;
  const busy = require("node:child_process").spawn(process.execPath, ["-e", loop], { stdio: "ignore" });
  busy.unref();
  process.on("exit", () => busy.kill());
}

module.exports = {
  REPO, DESKTOP, PHOTOS, helpers, installSampler, sample, metrics, readbacks, planDraws, counted, medianOf, fmt,
  pause, wiggle, CLOCK, cost, openRow, closeEd, memory, installCanvasRegistry, canvasMemory, canvasSizes,
};
