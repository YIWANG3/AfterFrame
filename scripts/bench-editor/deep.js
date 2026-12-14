// Targeted measurements for the review's findings. SECTIONS=a,b,... node deep.js
//  cost   : main-thread time per input event (CDP Performance metrics), 1x and 4x CPU throttle;
//           STEM (p45), REPS (1)
//  save   : save phases and peak memory, native vs canvas path, 45 MP (FORMAT=webp|png, default jpg)
//  angle  : native save of a straightened photo vs the canvas path (correctness)
//  heic   : first HEIC view stalls main?; HEIC split export
//  reentry: Frame and LUT tool re-entry hitches; LUT grid with 400 LUTs; strength scrub
//  close  : memory held after closing the editor
//  drags  : main-thread time per event of the frame's and the layers' pointer drags (R4's I1,
//           I4 to I6, ST), with the stage's draws and the readbacks; STEM (p45), REPS (1)
//  thumbs : the Frame tool's template thumbnails with the depth on and a text behind (V6);
//           a rep after the first is of thumbnails made already: one rep a launch
// Not in the default SECTIONS: drags, thumbs.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DESKTOP, PHOTOS, helpers, installSampler, sample, metrics, counted, medianOf, fmt } = require("./lib");
const { launchApp, closeApp, callTool } = helpers;
const sharp = require(path.join(DESKTOP, "node_modules/sharp"));

const SECTIONS = (process.env.SECTIONS || "cost,save,angle,heic,reentry,close").split(",");
const STEM = process.env.STEM || "p45";
const REPS = Number(process.env.REPS || 1);
// What the save section writes: jpg, or webp, png (the extension picks the encoding).
const FORMAT = process.env.FORMAT || "jpg";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (w) => w.evaluate(() => window.__afterframeTest.getState());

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

// Main-thread time spent during fn, from CDP's cumulative counters.
// `events`: how many fn sends, or a function that says it once fn is done.
async function cost(cdp, window, fn, events) {
  const read = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const a = await read();
  const s = await sample(window, fn);
  const b = await read();
  const ms = (k) => Math.round((b[k] - a[k]) * 1000);
  const task = ms("TaskDuration");
  const n = typeof events === "function" ? events() : events;
  return { wallMs: s.wallMs, frames: s.frames, taskMs: task, scriptMs: ms("ScriptDuration"), layoutMs: ms("LayoutDuration"), styleMs: ms("RecalcStyleDuration"), events: n, perEventMs: n ? +(task / n).toFixed(2) : null, p95: s.p95 && +s.p95.toFixed(1), max: s.max && +s.max.toFixed(1), over33: s.over33, longtasks: s.longtasks, longestTask: s.longestTask, loaf: s.loaf.map((l) => `${l.dur}ms(block ${l.block}) ${l.scripts.join(" ; ")}`).slice(0, 3) };
}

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

function cubeText(n, f) {
  const rows = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) rows.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(6)).join(" "));
  return `TITLE "perf"\nLUT_3D_SIZE ${n}\n${rows.join("\n")}\n`;
}

// 400 LUTs in the library (NLUT): 380 x 17^3, 15 x 33^3, 5 x 65^3. Once per run.
function writeLuts(userDataDir) {
  const lib = path.join(userDataDir, "afterframe", "luts", "Perf Pack");
  if (fs.existsSync(lib)) return;
  fs.mkdirSync(lib, { recursive: true });
  const NL = Number(process.env.NLUT || 400); const sizes = [...Array(NL - 20).fill(17), ...Array(15).fill(33), ...Array(5).fill(65)];
  sizes.forEach((n, i) => {
    const k = (i % 20) / 20;
    fs.writeFileSync(path.join(lib, `L${String(i).padStart(3, "0")}-${n}.cube`), cubeText(n, (r, g, b) => [Math.min(1, r * (1 - k) + g * k), g, Math.min(1, b * (0.8 + k * 0.2))]));
  });
}

async function main() {
  const importDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-perfphotos-"));
  for (const f of fs.readdirSync(PHOTOS)) fs.copyFileSync(path.join(PHOTOS, f), path.join(importDir, f));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-perfout-"));
  const ctx = await launchApp({ testName: "perf-deep" });
  const { app, window } = ctx;
  const cdp = await window.context().newCDPSession(window);
  await cdp.send("Performance.enable");
  try {
    // A main-process event-loop lag monitor, installed before anything views the HEIC.
    await app.evaluate(() => {
      globalThis.__lag = { max: 0, over50: 0, samples: [] };
      let last = Date.now();
      setInterval(() => {
        const now = Date.now(); const lag = now - last - 10; last = now;
        if (lag > globalThis.__lag.max) globalThis.__lag.max = lag;
        if (lag > 50) { globalThis.__lag.over50++; globalThis.__lag.samples.push(lag); }
      }, 10);
    });
    const lag = async (reset) => app.evaluate((_, r) => { const v = { ...globalThis.__lag, samples: globalThis.__lag.samples.slice(-5) }; if (r) globalThis.__lag = { max: 0, over50: 0, samples: [] }; return v; }, reset);
    await callTool(ctx.mcpPort, "import_directory", { image_dirs: [importDir] });
    console.log("main lag during import", fmt(await lag(true)));
    await installSampler(window);
    const rows = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
    const row = (stem) => rows.find((r) => r.stem === stem);

    if (SECTIONS.includes("heic")) {
      await lag(true);
      const t0 = Date.now();
      await openRow(window, row("p12"));
      console.log("heic first open ms", Date.now() - t0, "main lag", fmt(await lag(true)));
      await window.evaluate(() => window.__afterframeTest.setTool("split"));
      await pause(800);
      const dir = path.join(outDir, "heic-split");
      fs.mkdirSync(dir);
      const res = await window.evaluate((d) => window.__afterframeTest.exportSplit(d), dir).catch((e) => ({ error: e.message }));
      await pause(1500);
      console.log("heic split result", fmt(res), "files", fs.readdirSync(dir, { recursive: true }));
      await closeEd(window);
      // the same with a JPEG, for comparison
      await openRow(window, row("p24"));
      await window.evaluate(() => window.__afterframeTest.setTool("split"));
      await pause(800);
      const dir2 = path.join(outDir, "jpg-split");
      fs.mkdirSync(dir2);
      const t1 = Date.now();
      const res2 = await window.evaluate((d) => window.__afterframeTest.exportSplit(d), dir2).catch((e) => ({ error: e.message }));
      console.log("jpg split ms", Date.now() - t1, fmt(res2 && (Array.isArray(res2) ? res2.length : res2)), "files", fs.readdirSync(dir2, { recursive: true }).length);
      await closeEd(window);
    }

    if (SECTIONS.includes("cost")) {
      await openRow(window, row(STEM));
      // Each rate's numbers REPS times, then their median (of the keys that are numbers).
      const costRuns = { 1: [], 4: [] };
      for (let rep = 0; rep < REPS; rep++) for (const rate of [1, 4]) {
        await cdp.send("Emulation.setCPUThrottlingRate", { rate });
        await window.evaluate(() => window.__afterframeTest.setTool("crop"));
        await pause(600);
        const vp = await window.locator("[data-editor-viewport='true']").boundingBox();
        const s = await state(window);
        const r = s.cropRect;
        const P = (x, y) => ({ x: vp.x + x, y: vp.y + y });
        const out = {};
        out.idle = await cost(cdp, window, () => pause(1000));
        out.cornerDrag = await cost(cdp, window, () => wiggle(window, P(r.x + r.width - 12, r.y + r.height - 12), -150, -110, 1), 120);
        out.wheel = await cost(cdp, window, async () => {
          const c = P(r.x + r.width / 2, r.y + r.height / 2);
          await window.mouse.move(c.x, c.y);
          for (let i = 0; i < 60; i++) { await window.mouse.wheel(0, i < 30 ? -25 : 25); await pause(8); }
        }, 60);
        const sb = await window.getByRole("slider", { name: /image scale/i }).boundingBox();
        const h0 = (await state(window)).historyLength;
        out.zoomSlider = await cost(cdp, window, () => wiggle(window, { x: sb.x + sb.width * 0.2, y: sb.y + sb.height / 2 }, sb.width * 0.4, 0, 1), 120);
        out.zoomSliderHistory = `${h0} -> ${(await state(window)).historyLength}`;
        const rb = await window.getByTestId("angle-ruler").boundingBox();
        out.ruler = await cost(cdp, window, () => wiggle(window, { x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 }, 90, 0, 1), 120);
        // text layer drag
        await window.evaluate(() => window.__afterframeTest.setTool("text"));
        await pause(400);
        if (!(await state(window)).layers.length) { await window.evaluate(() => window.__afterframeTest.addTextLayer("AfterFrame 2026")); await pause(800); }
        const layer = (await state(window)).layers.at(-1);
        const wb = await window.locator(`[data-editor-layer-wrapper='${layer.id}']`).boundingBox();
        await window.mouse.click(wb.x + wb.width / 2, wb.y + wb.height / 2);
        await pause(300);
        const lb = await window.locator(`[data-editor-layer-wrapper='${layer.id}']`).boundingBox();
        const x0 = (await state(window)).layers.at(-1).x;
        out.textDrag = await cost(cdp, window, () => wiggle(window, { x: lb.x + lb.width / 2, y: lb.y + lb.height / 2 }, 140, 70, 1), 120);
        out.textDragMoved = x0 !== (await state(window)).layers.at(-1).x || "returned";
        // frame: blurred card, zoomed in
        await window.evaluate(() => window.__afterframeTest.setTool("frame"));
        await pause(1200);
        await window.evaluate(() => window.__afterframeTest.applyFramePreset("blur-card"));
        await pause(1500);
        const fvp = await window.locator("[data-editor-viewport='true']").boundingBox();
        const fc = { x: fvp.x + fvp.width / 2, y: fvp.y + fvp.height / 2 };
        await window.mouse.move(fc.x, fc.y);
        out.frameWheelZoomIn = await cost(cdp, window, async () => { for (let i = 0; i < 60; i++) { await window.mouse.wheel(0, -40); await pause(8); } }, 60);
        const zoomNow = (await state(window)).viewTransform;
        out.frameZoom = zoomNow && (zoomNow.scale ?? zoomNow.zoom ?? JSON.stringify(zoomNow).slice(0, 80));
        const mz = await metrics(app);
        out.frameZoomedGpuMB = mz.filter((m) => m.type === "GPU").map((m) => m.mb);
        out.frameZoomedTabMB = mz.filter((m) => m.type === "Tab").map((m) => m.mb);
        out.frameWheelZoomOut = await cost(cdp, window, async () => { for (let i = 0; i < 60; i++) { await window.mouse.wheel(0, 40); await pause(8); } }, 60);
        await window.evaluate(() => window.__afterframeTest.clearFramePreset());
        await pause(600);
        for (const [k, v] of Object.entries(out)) console.log(`cost x${rate}`, REPS > 1 ? `rep ${rep + 1}/${REPS}` : "", k, fmt(v));
        costRuns[rate].push(out);
      }
      if (REPS > 1) {
        for (const rate of [1, 4]) {
          for (const k of Object.keys(costRuns[rate][0])) {
            if (costRuns[rate].every((o) => o[k] && typeof o[k] === "object" && !Array.isArray(o[k]))) console.log(`cost x${rate}`, "median", k, fmt(medianOf(costRuns[rate].map((o) => o[k]))));
          }
        }
      }
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await closeEd(window);
    }

    if (SECTIONS.includes("save")) {
      for (const stem of ["p45", "p24"]) {
        await openRow(window, row(stem));
        const runSave = async (label) => {
          const peaks = { Tab: 0, GPU: 0, Browser: 0 };
          let polling = true;
          const poll = (async () => { while (polling) { for (const m of await metrics(app)) if (m.type in peaks) peaks[m.type] = Math.max(peaks[m.type], m.mb); await pause(40); } })();
          const before = Object.fromEntries((await metrics(app)).filter((m) => m.type in peaks).map((m) => [m.type, m.mb]));
          const p = path.join(outDir, `${stem}-${label}.${FORMAT}`);
          const c = await cost(cdp, window, () => window.evaluate((x) => window.__afterframeTest.saveAs(x), p));
          polling = false; await poll;
          console.log(`save ${stem} ${label}`, fmt({ wallMsMain: c.taskMs, longestTask: c.longestTask, longtasks: c.longtasks, before, peaks, outKB: fs.existsSync(p) ? Math.round(fs.statSync(p).size / 1024) : 0 }));
        };
        await runSave("native");
        await window.evaluate(() => window.__afterframeTest.setTool("text"));
        await window.evaluate(() => window.__afterframeTest.addTextLayer("AfterFrame"));
        await pause(800);
        await runSave("canvas-text");
        const t = Date.now();
        await window.evaluate((p) => window.__afterframeTest.saveAs(p), path.join(outDir, `${stem}-again.${FORMAT}`));
        console.log(`save ${stem} canvas-text again wall`, Date.now() - t);
        await closeEd(window);
      }
    }

    if (SECTIONS.includes("angle")) {
      await openRow(window, row("p24"));
      await window.evaluate(() => window.__afterframeTest.setTool("crop"));
      await pause(500);
      const rb = await window.getByTestId("angle-ruler").boundingBox();
      const c = { x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 };
      await window.mouse.move(c.x, c.y); await window.mouse.down();
      for (let i = 1; i <= 20; i++) { await window.mouse.move(c.x + 2 * i, c.y); await pause(10); }
      await window.mouse.up();
      await pause(500);
      const angle = (await state(window)).freeAngle;
      const a = path.join(outDir, "angle-native.jpg");
      const b = path.join(outDir, "angle-canvas.jpg");
      await window.evaluate((p) => window.__afterframeTest.saveAs(p), a);
      await window.evaluate(() => window.__afterframeTest.setTestLayers([{ id: "perf-clear", type: "overlay", mode: "solid", color: "#000000", opacity: 0, coverage: 1 }]));
      await pause(600);
      await window.evaluate((p) => window.__afterframeTest.saveAs(p), b);
      const [ma, mb] = [await sharp(a).metadata(), await sharp(b).metadata()];
      let diff = null;
      if (ma.width === mb.width && ma.height === mb.height) {
        const w = 600; const h = Math.round(600 * ma.height / ma.width);
        const [ra, rb2] = await Promise.all([sharp(a).resize(w, h).raw().toBuffer(), sharp(b).resize(w, h).raw().toBuffer()]);
        let sum = 0; for (let i = 0; i < ra.length; i++) sum += Math.abs(ra[i] - rb2[i]);
        diff = +(sum / ra.length).toFixed(2);
      }
      // where does the photo sit? compare each with an unrotated reference shifted to find the offset is overkill: report diff + corner pixels
      const corner = async (p) => [...(await sharp(p).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer())];
      console.log("angle", angle, fmt({ native: [ma.width, ma.height], canvas: [mb.width, mb.height], meanAbsDiff: diff, nativeCorner: await corner(a), canvasCorner: await corner(b) }));
      // Keep both for a look: the native one shows a black wedge at the top right.
      fs.copyFileSync(a, path.join(PHOTOS, "..", "afterframe-bench-angle-native.jpg"));
      fs.copyFileSync(b, path.join(PHOTOS, "..", "afterframe-bench-angle-canvas.jpg"));
      await closeEd(window);
    }

    if (SECTIONS.includes("reentry")) {
      writeLuts(ctx.userDataDir);
      await openRow(window, row("p24"));
      await window.evaluate(() => window.__afterframeTest.refreshLuts?.());
      // With the readbacks (lib.js) each costs.
      const enter = async (tool) => {
        const { out, readbacks } = await counted(window, () => cost(cdp, window, async () => { await window.evaluate((t) => window.__afterframeTest.setTool(t), tool); await pause(2500); }));
        return { ...out, readbacks: readbacks.total };
      };
      const out = {};
      out.frame1 = await enter("frame");
      out.crop1 = await enter("crop");
      out.frame2 = await enter("frame");
      out.lut1 = await enter("lut");
      out.lutCells = await window.locator("[data-lut-cell]").count();
      out.crop2 = await enter("crop");
      out.lut2 = await enter("lut");
      // choose a LUT, then scrub strength
      const t0 = Date.now();
      await window.locator("[data-lut-cell]").nth(3).click();
      await window.waitForFunction(() => window.__afterframeTest.getLutState().gradedReady, null, { timeout: 15000 }).catch(() => {});
      out.lutFirstGradeMs = Date.now() - t0;
      const sb = await window.getByTestId("lut-strength").boundingBox();
      const scrub = await counted(window, () => cost(cdp, window, () => wiggle(window, { x: sb.x + sb.width * 0.3, y: sb.y + sb.height / 2 }, sb.width * 0.5, 0, 1), 120));
      out.strengthScrub = { ...scrub.out, readbacks: scrub.readbacks.total };
      // arrow browsing: 15 keydowns quickly
      out.arrowKeys = await cost(cdp, window, async () => { for (let i = 0; i < 15; i++) { await window.keyboard.press("ArrowRight"); await pause(30); } await pause(2000); }, 15);
      for (const [k, v] of Object.entries(out)) console.log("reentry", k, fmt(v));
      await closeEd(window);
    }

    if (SECTIONS.includes("drags")) await drags({ app, window, cdp, row: row(STEM), userDataDir: ctx.userDataDir });
    if (SECTIONS.includes("thumbs")) await thumbs({ window, row: row("p24") });

    if (SECTIONS.includes("close")) {
      const tab = async () => (await metrics(app)).filter((m) => m.type === "Tab").map((m) => m.mb)[0];
      const gc = async () => { await cdp.send("HeapProfiler.enable"); await cdp.send("HeapProfiler.collectGarbage"); await pause(1500); };
      await gc();
      const base = await tab();
      await openRow(window, row("p45"));
      const opened = await tab();
      await window.evaluate(() => window.__afterframeTest.setTool("crop"));
      await window.evaluate(() => window.__afterframeTest.setAspect("4:3"));
      await pause(500);
      await window.keyboard.press("Enter"); // Done
      await pause(2500);
      const finished = await tab();
      await closeEd(window);
      await gc();
      const closed = await tab();
      const jsHeap = await window.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1048576));
      console.log("close", fmt({ baseMB: base, openedMB: opened, afterDoneMB: finished, afterCloseGcMB: closed, jsHeapMB: jsHeap }));
    }
  } finally {
    await closeApp(app, ctx.userDataDir);
    fs.rmSync(importDir, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

// ── drags (R4's I1, I4, I5, I6, ST) ─────────────────────────────────────────

// One drag segment REPS times: its cost (main-thread ms per event, frames, long tasks),
// the stage's draws and the main-thread readbacks; the median after. `after` runs after
// each, untimed (what puts back what the next one starts from).
async function segment(label, { cdp, window }, fn, events, after = null) {
  const runs = [];
  for (let rep = 0; rep < REPS; rep++) {
    const { out, draws, readbacks } = await counted(window, () => cost(cdp, window, fn, events));
    runs.push({ ...out, draws, readbacks: readbacks.total });
    console.log("drags", label, REPS > 1 ? `rep ${rep + 1}/${REPS}` : "", fmt(runs.at(-1)));
    if (after) await after(rep);
    await pause(400);
  }
  if (runs.length > 1) console.log("drags", label, "median", fmt(medianOf(runs)));
  return runs;
}

// The renderer's and the GPU process's memory now (workingSetSize, MB).
async function memory(app) {
  const m = await metrics(app);
  return { tabMB: m.filter((x) => x.type === "Tab").map((x) => x.mb), gpuMB: m.filter((x) => x.type === "GPU").map((x) => x.mb) };
}

// A range input dragged back and forth over half its width, from a fifth of the way in.
async function sliderDrag(window, testId) {
  const sb = await window.getByTestId(testId).boundingBox();
  await wiggle(window, { x: sb.x + sb.width * 0.2, y: sb.y + sb.height / 2 }, sb.width * 0.5, 0, 1);
}

async function drags({ app, window, cdp, row, userDataDir }) {
  const api = (name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
  const seg = (label, fn, events = 120, after = null) => segment(label, { cdp, window }, fn, events, after);
  writeLuts(userDataDir);
  await openRow(window, row);
  await api("refreshLuts");
  const frame = async (id) => {
    await api("setTool", "frame");
    await pause(800);
    if (id) await api("applyFramePreset", id);
    else await api("clearFramePreset");
    await pause(1500);
  };

  // The frame's: margins, corners, the blur, by the pointer; and the margins by setPad, a
  // change a frame, as extra-layers-frame.js's pad-scrub-blur-card has it.
  await frame("blur-card");
  await seg("pad-drag", async () => {
    // The linked margins' Top field, a scrubber: one px a step.
    const field = await window.locator("div[title='Top'] input").boundingBox();
    await wiggle(window, { x: field.x + field.width / 2, y: field.y + field.height / 2 }, 40, 0, 1);
  });
  await seg("pad-scrub-blur-card", async () => {
    for (let i = 0; i < 120; i++) {
      const p = 0.02 + 0.08 * Math.abs(Math.sin(i / 20));
      await window.evaluate((v) => window.__afterframeTest.setPad({ top: v, right: v, bottom: v, left: v }), p);
      await pause(8);
    }
  });
  await seg("radius-drag", () => sliderDrag(window, "frame-photo-radius"));
  await seg("bg-blur-drag", () => sliderDrag(window, "frame-bg-blur"));
  await frame("camera-screen-plain");
  await seg("mockup-exposure-drag", () => sliderDrag(window, "frame-mockup-exposure"));

  // The LUT's strength, without a frame and on two cards.
  for (const id of [null, "blur-card", "palette-card"]) {
    await frame(id);
    await api("setTool", "lut");
    await pause(1200);
    if (!(await api("getLutState")).lut) {
      await window.locator("[data-lut-cell]").nth(3).click();
      await window.waitForFunction(() => window.__afterframeTest.getLutState().gradedReady, null, { timeout: 15000 }).catch(() => {});
    }
    await pause(600);
    await seg(`lut-strength-drag${id ? `-${id}` : ""}`, () => sliderDrag(window, "lut-strength"));
    // At rest, with the LUT on (R4's MEM, the steady one): the renderer's and the GPU
    // process's memory.
    await pause(1500);
    console.log("drags", `mem-at-rest${id ? `-${id}` : ""}-lut`, fmt(await memory(app)));
  }
  await frame(null);

  // A template's text dragged about on the artboard (bar-id's): the photo's own text is
  // cost's textDrag.
  await frame("bar-id");
  await api("setTool", "text");
  await pause(800);
  const text = (await state(window)).layers.find((l) => l.type === "text" && l.fromPreset && l.text);
  if (!text) throw new Error("bar-id has no words on this photo (make-photos.js gives them a camera)");
  const at0 = text && { x: text.x, y: text.y };
  // Its words: a template's text's wrapper is as large as the artboard, and its middle is
  // on the photo (which a drag there pans).
  const words = () => window.locator(`[data-editor-layer-wrapper='${text.id}']`).getByText(text.text, { exact: true }).boundingBox();
  await seg("text-drag", async () => {
    const b = await words();
    await wiggle(window, { x: b.x + b.width / 2, y: b.y + b.height / 2 }, 140, 20, 1);
  });
  // The drag comes back to where it began: that it is the text that is dragged, by one
  // 40 px to the right, untimed, then undone.
  {
    const b = await words();
    const from = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    await window.mouse.move(from.x, from.y);
    await window.mouse.down();
    for (let i = 1; i <= 10; i++) { await window.mouse.move(from.x + 4 * i, from.y); await pause(16); }
    await window.mouse.up();
    await pause(500);
    const moved = (await state(window)).layers.find((l) => l.id === text.id);
    console.log("drags", "text-drag", "template text", text.id, "40 px right:", JSON.stringify(at0), "->", JSON.stringify(moved && { x: moved.x, y: moved.y }));
    await api("undo");
    await pause(500);
  }
  await frame(null);
  await api("setTool", "text");
  await pause(400);

  // Three stickers of 600 × 600 with an outline of 64: one dragged, made larger by a
  // corner, and the view wheeled in to 5 and to 20 times.
  const png = await sharp({ create: { width: 600, height: 600, channels: 4, background: { r: 40, g: 90, b: 200, alpha: 1 } } })
    .composite([{ input: Buffer.from('<svg width="600" height="600"><circle cx="300" cy="300" r="220" fill="#f0c020"/></svg>') }]).png().toBuffer();
  const sticker = `data:image/png;base64,${png.toString("base64")}`;
  await api("setTestLayers", [0.3, 0.5, 0.7].map((x, i) => ({
    id: `perf-sticker-${i}`, type: "sticker", stickerPath: sticker, naturalWidth: 600, naturalHeight: 600,
    scale: 0.2, x, y: 0.5, rotation: 0, opacity: 100, outlineWidth: 64, outlineColor: "#ffffff", outlineOpacity: 100,
  })));
  await pause(1200);
  const one = () => window.locator("[data-editor-layer-wrapper='perf-sticker-1']").boundingBox();
  await seg("sticker-outline-drag", async () => {
    const b = await one();
    await wiggle(window, { x: b.x + b.width / 2, y: b.y + b.height / 2 }, 120, 60, 1);
  });
  await seg("sticker-outline-resize", async () => {
    const b = await one();
    await window.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await pause(300);
    const handle = await window.locator("[data-selection-handle='resize']").last().boundingBox();
    await wiggle(window, { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, 80, 80, 1);
  });
  const vp = await window.locator("[data-editor-viewport='true']").boundingBox();
  await window.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
  // Each run from the fit (scale 1), in to `times` that; zoomed in, once settled (R4's ST),
  // the renderer's and the GPU process's memory; then back out to the fit, untimed.
  const zoom = async () => (await state(window)).viewTransform?.scale ?? 1;
  for (const times of [5, 20]) {
    let events = 0;
    const runs = await seg(`sticker-outline-wheel-${times}x`, async () => {
      events = 0;
      while ((await zoom()) < times && events < 400) {
        await window.mouse.wheel(0, -40);
        events += 1;
        await pause(8);
      }
    }, () => events, async (rep) => {
      console.log("drags", `sticker-outline-wheel-${times}x`, `rep ${rep + 1}`, "events", events, "zoom", await zoom());
      await pause(1500);
      console.log("drags", `sticker-outline-mem-${times}x`, `rep ${rep + 1}`, fmt(await memory(app)));
      for (let i = 0; i < 400 && (await zoom()) > 1.01; i++) { await window.mouse.wheel(0, 40); await pause(8); }
      await pause(600);
    });
    console.log("drags", `sticker-outline-wheel-${times}x`, "runs", runs.length);
  }
  await closeEd(window);
}

// ── thumbs (R4's V6) ──────────────────────────────────────────────────────────

// Into the Frame tool on p24 with a depth field and a text behind the subject on the
// photo: from the click to the set of template thumbnails made and shown
// (getFrameThumbsMade() one more: it counts sets, not thumbnails), when each template's
// came (its <img>, as e2e/125-frame-thumbs-main-thread counts them), the longest task
// and the long animation frames in between, REPS times.
async function thumbs({ window, row }) {
  const api = (name, ...args) => window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
  // The right half near (as e2e/131-depth-follows-geometry's): a field of 64 × 64.
  const field = Buffer.alloc(64 * 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) field[y * 64 + x] = x >= 32 ? 255 : 0;
  const depth = `data:image/png;base64,${(await sharp(field, { raw: { width: 64, height: 64, channels: 1 } }).toColourspace("srgb").png().toBuffer()).toString("base64")}`;
  const runs = [];
  for (let rep = 0; rep < REPS; rep++) {
    await openRow(window, row);
    await api("setTool", "text");
    await pause(400);
    await api("loadTestDepth", depth);
    // Behind the near half (as 131's text): the depth's occlusion is drawn on every thumbnail.
    await api("setTestLayers", [{
      id: "perf-behind", type: "text", text: "MMMMMMMM", x: 0.5, y: 0.5, fontSize: 1500, fontFamily: "Plus Jakarta Sans", fontWeight: 800,
      align: "center", rotation: 0, fillMode: "solid", fillColor: "#ffcc00", fillOpacity: 100, opacity: 100,
      bgMode: "none", strokeEnabled: false, strokeWidth: 0, shadow: false, glow: false, zPosition: 0.5,
    }]);
    await pause(1500);
    const made0 = await api("getFrameThumbsMade");
    const res = await sample(window, () => window.evaluate(async (from) => {
      const t0 = performance.now();
      window.__afterframeTest.setTool("frame");
      const cells = () => document.querySelectorAll("[data-frame-template]").length;
      const shown = () => document.querySelectorAll("[data-frame-template] img").length;
      const marks = [];
      await new Promise((resolve, reject) => {
        const tick = () => {
          const t = Math.round(performance.now() - t0);
          while (marks.length < shown()) marks.push(t);
          const sets = window.__afterframeTest.getFrameThumbsMade() - from;
          if (sets >= 1 && cells() > 0 && shown() >= cells()) return resolve();
          if (performance.now() - t0 > 60000) return reject(new Error(`${shown()} of ${cells()} thumbnails, ${sets} sets, in 60 s`));
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      window.__thumbs = { ms: performance.now() - t0, templates: cells(), marks };
    }, made0));
    const { ms, templates, marks } = await window.evaluate(() => window.__thumbs);
    runs.push({ ms: Math.round(ms), templates, perTemplateMs: Math.round(ms / templates), longestTask: res.longestTask, longtasks: res.longtasks, p95: res.p95 });
    console.log("thumbs", REPS > 1 ? `rep ${rep + 1}/${REPS}` : "", fmt(runs.at(-1)), "marks", fmt(marks), "loaf", fmt(res.loaf.map((l) => `${l.dur}ms(block ${l.block})`)));
    await closeEd(window);
  }
  if (runs.length > 1) console.log("thumbs median", fmt(medianOf(runs)));
}

main().catch((e) => { console.error(e); process.exit(1); });
