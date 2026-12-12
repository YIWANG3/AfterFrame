// Targeted measurements for the review's findings. SECTIONS=a,b,... node deep.js
//  cost   : main-thread time per input event (CDP Performance metrics), 1x and 4x CPU throttle
//  save   : save phases and peak memory, native vs canvas path, 45 MP (FORMAT=webp|png, default jpg)
//  angle  : native save of a straightened photo vs the canvas path (correctness)
//  heic   : first HEIC view stalls main?; HEIC split export
//  reentry: Frame and LUT tool re-entry hitches; LUT grid with 400 LUTs; strength scrub
//  close  : memory held after closing the editor
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DESKTOP, PHOTOS, helpers, installSampler, sample, metrics, fmt } = require("./lib");
const { launchApp, closeApp, callTool } = helpers;
const sharp = require(path.join(DESKTOP, "node_modules/sharp"));

const SECTIONS = (process.env.SECTIONS || "cost,save,angle,heic,reentry,close").split(",");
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
async function cost(cdp, window, fn, events) {
  const read = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const a = await read();
  const s = await sample(window, fn);
  const b = await read();
  const ms = (k) => Math.round((b[k] - a[k]) * 1000);
  const task = ms("TaskDuration");
  return { wallMs: s.wallMs, frames: s.frames, taskMs: task, scriptMs: ms("ScriptDuration"), layoutMs: ms("LayoutDuration"), styleMs: ms("RecalcStyleDuration"), perEventMs: events ? +(task / events).toFixed(2) : null, p95: s.p95 && +s.p95.toFixed(1), max: s.max && +s.max.toFixed(1), over33: s.over33, longtasks: s.longtasks, longestTask: s.longestTask, loaf: s.loaf.map((l) => `${l.dur}ms(block ${l.block}) ${l.scripts.join(" ; ")}`).slice(0, 3) };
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
      await openRow(window, row("p45"));
      for (const rate of [1, 4]) {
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
        for (const [k, v] of Object.entries(out)) console.log(`cost x${rate}`, k, fmt(v));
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
      // 400 LUTs in the library: 380 x 17^3, 15 x 33^3, 5 x 65^3
      const lib = path.join(ctx.userDataDir, "afterframe", "luts", "Perf Pack");
      fs.mkdirSync(lib, { recursive: true });
      const NL = Number(process.env.NLUT || 400); const sizes = [...Array(NL - 20).fill(17), ...Array(15).fill(33), ...Array(5).fill(65)];
      sizes.forEach((n, i) => {
        const k = (i % 20) / 20;
        fs.writeFileSync(path.join(lib, `L${String(i).padStart(3, "0")}-${n}.cube`), cubeText(n, (r, g, b) => [Math.min(1, r * (1 - k) + g * k), g, Math.min(1, b * (0.8 + k * 0.2))]));
      });
      await openRow(window, row("p24"));
      await window.evaluate(() => window.__afterframeTest.refreshLuts?.());
      const enter = async (tool) => cost(cdp, window, async () => { await window.evaluate((t) => window.__afterframeTest.setTool(t), tool); await pause(2500); });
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
      out.strengthScrub = await cost(cdp, window, () => wiggle(window, { x: sb.x + sb.width * 0.3, y: sb.y + sb.height / 2 }, sb.width * 0.5, 0, 1), 120);
      // arrow browsing: 15 keydowns quickly
      out.arrowKeys = await cost(cdp, window, async () => { for (let i = 0; i < 15; i++) { await window.keyboard.press("ArrowRight"); await pause(30); } await pause(2000); }, 15);
      for (const [k, v] of Object.entries(out)) console.log("reentry", k, fmt(v));
      await closeEd(window);
    }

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

main().catch((e) => { console.error(e); process.exit(1); });
