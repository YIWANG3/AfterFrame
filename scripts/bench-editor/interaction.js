// Frame timings while dragging, zooming and scrubbing in the editor, on a big
// photo imported into a throwaway catalog. node interaction.js [stem]
// REPS: each segment that many times, with the median printed after (1 if not given).
// WINDOW=2560x1440: the app's window that size first; where the screen is smaller than
// that, the page's viewport is (CDP's device metrics, at the screen's pixel density).
// Each segment also says how many times the stage's picture of the photo was drawn
// (getPlanCanvas().draws) and the main-thread GPU readbacks (lib.js readbacks) in it.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DESKTOP, PHOTOS, helpers, installSampler, sample, metrics, readbacks, counted, planDraws, medianOf, fmt } = require("./lib");
const { launchApp, closeApp, callTool } = helpers;
const { captureElement } = require(path.join(DESKTOP, "e2e/helpers/screenshot.js"));
const sharp = require(path.join(DESKTOP, "node_modules/sharp"));

const STEM = process.argv[2] || "p45";
const REPS = Number(process.env.REPS || 1);
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean);
const want = (k) => !ONLY.length || ONLY.includes(k);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// A paced drag: one move every ~8 ms, like a 120 Hz pointer.
async function drag(window, from, to, steps = 90) {
  await window.mouse.move(from.x, from.y);
  await window.mouse.down();
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    await window.mouse.move(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k);
    await pause(8);
  }
  await window.mouse.up();
}
// Back and forth, for sliders and pans.
async function wiggle(window, at, dx, dy, rounds = 2, steps = 60) {
  await window.mouse.move(at.x, at.y);
  await window.mouse.down();
  for (let r = 0; r < rounds; r++) {
    for (const sign of [1, -1]) {
      for (let i = 1; i <= steps; i++) {
        const k = (i / steps) * sign;
        await window.mouse.move(at.x + dx * (sign > 0 ? k : 1 + k), at.y + dy * (sign > 0 ? k : 1 + k));
        await pause(8);
      }
    }
  }
  await window.mouse.up();
}

const state = (w) => w.evaluate(() => window.__afterframeTest.getState());
const api = (w, name, ...args) => w.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);

// The app's window resized to [w, h], laid out at it: what it came to, in px of the page.
// A window is no taller than the screen's work area (macOS): short of the size, the
// page's viewport is made that size instead, at the screen's pixel density, as a window
// that large would lay it out (`emulated`).
async function sizeWindow(app, window, [w, h]) {
  const win = await app.browserWindow(window);
  await win.evaluate((bw, size) => { bw.setMinimumSize(400, 300); bw.setSize(...size); }, [w, h]);
  const settle = () => window.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await settle();
  const page = () => window.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio }));
  const got = await page();
  if (got.width >= w && got.height >= h) return got;
  const cdp = await window.context().newCDPSession(window);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: got.dpr, mobile: false });
  await settle();
  return { ...(await page()), emulated: true, window: got };
}

// The photo's crop set to the middle `share` of it, and straightened by `angle` degrees,
// as one step (the test api's document).
async function cropTo(window, share, angle = 0, { cx = 0.5, cy = 0.5 } = {}) {
  const doc = await api(window, "getDocument");
  const { geometry } = doc.artboards[0].children.find(({ id }) => id === "photo");
  geometry.crop = { cx, cy, w: share, h: share };
  geometry.angle = angle;
  await api(window, "loadDocument", doc);
}

// How sharp a picture is: the RMS of its Laplacian, on its luma.
function laplacianRms({ data, width, height, channels }) {
  const luma = (x, y) => {
    const i = (y * width + x) * channels;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };
  let sum = 0, n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const l = 4 * luma(x, y) - luma(x - 1, y) - luma(x + 1, y) - luma(x, y - 1) - luma(x, y + 1);
      sum += l * l;
      n += 1;
    }
  }
  return n ? Math.sqrt(sum / n) : 0;
}

async function main() {
  const importDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-perfphotos-"));
  for (const f of fs.readdirSync(PHOTOS)) fs.copyFileSync(path.join(PHOTOS, f), path.join(importDir, f));
  const ctx = await launchApp({ testName: "perf-interaction" });
  const { app, window } = ctx;
  const results = {};
  // A segment `key`, REPS times: its frames and long tasks (sample), the stage's draws and
  // the readbacks in it; `reset` after each run puts back what it changed, where it does.
  const record = async (key, fn, extra = false, { reset = null } = {}) => {
    if (!extra && (process.env.SKIPBASE || !want(key))) return;
    const runs = [];
    for (let rep = 0; rep < REPS; rep++) {
      try {
        const { out, readbacks, draws } = await counted(window, () => sample(window, fn));
        runs.push({ ...out, draws, readbacks: readbacks.total, readbackKinds: readbacks });
        const s = await state(window).catch(() => null);
        const brief = s && { tool: s.tool, crop: s.cropRect && [s.cropRect.width, s.cropRect.height].map(Math.round), angle: s.freeAngle, zoom: s.imageZoom && +s.imageZoom.toFixed(3), turns: s.quarterTurns, hist: s.historyLength, layers: s.layers.length, pad: s.canvasPad, tier: s.planTier };
        console.log(key, REPS > 1 ? `rep ${rep + 1}/${REPS}` : "", fmt(runs.at(-1)), "| state", fmt(brief));
        if (reset) await reset();
      } catch (e) {
        console.log(key, "FAILED", e.message.split("\n")[0]);
      }
    }
    if (runs.length > 1) console.log(key, "median", fmt(medianOf(runs)));
    results[key] = runs;
  };
  // A segment timed by itself: fn() returns its numbers, REPS times, then their median.
  const timed = async (key, fn) => {
    if (process.env.SKIPBASE || !want(key)) return;
    const runs = [];
    for (let rep = 0; rep < REPS; rep++) {
      try {
        runs.push(await fn(rep));
        console.log(key, REPS > 1 ? `rep ${rep + 1}/${REPS}` : "", fmt(runs.at(-1)));
      } catch (e) {
        console.log(key, "FAILED", e.message.split("\n")[0]);
      }
    }
    if (runs.length > 1) console.log(key, "median", fmt(medianOf(runs)));
    results[key] = runs;
  };
  try {
    if (process.env.WINDOW) console.log("window", fmt(await sizeWindow(app, window, process.env.WINDOW.split("x").map(Number))));
    await callTool(ctx.mcpPort, "import_directory", { image_dirs: [importDir] });
    await installSampler(window);
    const rows = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
    const row = rows.find((r) => r.stem === STEM);
    const openPhoto = async () => {
      if (await api(window, "getEditorOpen")) {
        await api(window, "closeEditor");
        await window.waitForFunction(() => !window.__afterframeTest.getEditorOpen(), null, { timeout: 10000 });
        await pause(800);
      }
      await window.evaluate((item) => window.__afterframeTest.openEditor(item), row);
      await window.waitForFunction(() => window.__afterframeTest.getEditReady?.() === true, null, { timeout: 30000 });
    };
    await openPhoto();
    await pause(3000);
    await window.evaluate(() => window.__afterframeTest.setTool("crop"));
    await pause(500);
    const vp = window.locator("[data-editor-viewport='true']");
    const box = await vp.boundingBox();
    const s0 = await state(window);
    const r = s0.cropRect;
    const page = (x, y) => ({ x: box.x + x, y: box.y + y });
    const centre = page(r.x + r.width / 2, r.y + r.height / 2);

    await record("idle-1s", () => pause(1000));
    await record("crop-corner-drag", () => drag(window, page(r.x + r.width - 12, r.y + r.height - 12), page(r.x + r.width - 160, r.y + r.height - 120)), false, {
      reset: async () => { await api(window, "undo"); await pause(400); },
    });
    await pause(400);
    await record("photo-pan", () => wiggle(window, centre, -60, -40));
    await pause(400);
    await record("wheel-zoom", async () => {
      await window.mouse.move(centre.x, centre.y);
      for (let i = 0; i < 40; i++) { await window.mouse.wheel(0, i < 20 ? -30 : 30); await pause(8); }
    });
    await pause(400);
    await record("angle-ruler", async () => {
      const rb = await window.getByTestId("angle-ruler").boundingBox();
      await wiggle(window, { x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 }, 80, 0);
    });
    await pause(400);
    await record("zoom-slider", async () => {
      const sb = await window.getByRole("slider", { name: /image scale/i }).boundingBox();
      await wiggle(window, { x: sb.x + sb.width * 0.2, y: sb.y + sb.height / 2 }, sb.width * 0.5, 0);
    });
    await pause(400);
    // With a mirror (I2): four quarter turns and Flip H.
    await record("rotate-90-x4", async () => {
      for (let i = 0; i < 4; i++) { await window.getByRole("button", { name: /90° L/ }).click(); await pause(250); }
      await window.getByRole("button", { name: /Flip H/ }).click(); await pause(250);
    });
    await pause(400);
    // A mirror (I2), then what is undone and done again is it.
    await record("undo-redo-x6", async () => {
      await window.getByRole("button", { name: /Flip H/ }).click(); await pause(250);
      for (let i = 0; i < 3; i++) {
        await window.evaluate(() => window.__afterframeTest.undo()); await pause(150);
        await window.evaluate(() => window.__afterframeTest.redo()); await pause(150);
      }
    });
    await splitLutSegment({ app, window, timed, openPhoto, userDataDir: ctx.userDataDir });
    // ONLY=split-lut alone skips what the window view's segments set up.
    if (!ONLY.length || ONLY.some((k) => k !== "split-lut")) await windowSegments({ app, window, record, timed, api, openPhoto, wiggle, pause });
    if (process.env.EXTRA) await require(path.resolve(process.env.EXTRA))({ window, app, record: (k, fn) => record(k, fn, true), drag, wiggle, pause, state, page, box });
    console.log("metrics", fmt(await metrics(app)));
  } finally {
    await closeApp(app, ctx.userDataDir);
    fs.rmSync(importDir, { recursive: true, force: true });
  }
  return results;
}

// The window view (the text tool) and the tools around it, after the crop tool's: R4's
// I3, T1, W-ROI and S1 (docs/edit-document.md).
async function windowSegments({ app, window, record, timed, api, openPhoto, wiggle, pause }) {
  const viewport = () => window.locator("[data-editor-viewport='true']").boundingBox();
  const middleOf = async () => {
    const vp = await viewport();
    const { outputRect: o } = await state(window);
    return { x: vp.x + o.x + o.width / 2, y: vp.y + o.y + o.height / 2 };
  };
  const wheelAt = async (at, dx, dy, n) => {
    await window.mouse.move(at.x, at.y);
    for (let i = 0; i < n; i++) { await window.mouse.wheel(dx, dy); await pause(8); }
  };
  // Sideways the wheel pans the window view, up and down it zooms (128-done-keeps-history).
  const panAndWheel = async (suffix) => {
    await record(`window-pan${suffix}`, async () => {
      const at = await middleOf();
      await wheelAt(at, -30, 0, 30);
      await wheelAt(at, 30, 0, 30);
    });
    await pause(400);
    await record(`window-wheel${suffix}`, async () => {
      const at = await middleOf();
      await wheelAt(at, 0, -30, 20);
      await wheelAt(at, 0, 30, 20);
    });
    await pause(400);
  };
  await api(window, "setTool", "text");
  await pause(600);
  await panAndWheel("");
  await api(window, "setTool", "frame");
  await pause(800);
  await api(window, "applyFramePreset", "blur-card");
  await pause(1500);
  await api(window, "setTool", "text");
  await pause(800);
  await panAndWheel("-framed");
  await api(window, "setTool", "frame");
  await pause(600);
  await api(window, "clearFramePreset");
  await api(window, "setTool", "text");
  await pause(800);

  // The window made smaller and larger again, 30 steps each way, a frame apart, in a
  // frame (blur-card): the artboard is stretched, and drawn at its new size once still.
  await api(window, "setTool", "frame");
  await pause(600);
  await api(window, "applyFramePreset", "blur-card");
  await pause(1500);
  await api(window, "setTool", "text");
  await pause(800);
  // Smaller, still for half a second, larger again, still: `draws` counts the ones once
  // still too, so the draws while it changed and after it stopped are printed apart, for
  // each way (back at the size it began at, nothing need be drawn again).
  await record("window-resize", async () => {
    const win = await app.browserWindow(window);
    const [w, h] = await win.evaluate((bw) => bw.getSize());
    const ways = [];
    for (const sign of [-1, 1]) {
      const d0 = await planDraws(window);
      for (let i = 1; i <= 30; i++) {
        const k = sign < 0 ? i / 30 : 1 - i / 30;
        await win.evaluate((bw, size) => bw.setSize(...size), [Math.round(w - 300 * k), Math.round(h - 180 * k)]);
        await window.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
      }
      const during = (await planDraws(window)) - d0;
      await pause(500);
      ways.push(`${sign < 0 ? "smaller" : "larger"}: ${during} while, ${(await planDraws(window)) - d0 - during} once still`);
    }
    console.log("window-resize", "draws", ways.join("; "));
  });
  await api(window, "setTool", "frame");
  await pause(600);
  await api(window, "clearFramePreset");
  await api(window, "setTool", "text");
  await pause(600);

  // From a crop of 30 % let go of (the crop tool left for the text tool) to the sharp
  // raster on the stage (planTier "roi"), with the renderer's and the GPU process's memory
  // at their highest, read every 50 ms. The photo is opened again each time: the rasters
  // made are kept while it is open (useRoiRaster's store), and the same crop again would
  // be one of them. ROI_ANGLE=7 straightens it as well (R4's P0 (c)).
  const roiAngle = Number(process.env.ROI_ANGLE || 0);
  await timed(`window-roi${roiAngle ? `-angle${roiAngle}` : ""}`, async () => {
    await openPhoto();
    await pause(1500);
    await api(window, "setTool", "crop");
    await pause(600);
    await cropTo(window, 0.3, roiAngle);
    await api(window, "waitForRender");
    await pause(600);
    const peaks = { Tab: 0, GPU: 0 };
    let polling = true;
    const poll = (async () => { while (polling) { for (const m of await metrics(app)) if (m.type in peaks) peaks[m.type] = Math.max(peaks[m.type], m.mb); await pause(50); } })();
    const { out, draws, readbacks } = await counted(window, () => sample(window, () => window.evaluate(async () => {
      const t0 = performance.now();
      window.__afterframeTest.setTool("text");
      await new Promise((resolve, reject) => {
        const tick = () => {
          if (window.__afterframeTest.getState().planTier === "roi") return resolve();
          if (performance.now() - t0 > 20000) return reject(new Error("no sharp raster in 20 s"));
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      window.__roiMs = performance.now() - t0;
    })));
    polling = false;
    await poll;
    const roiMs = Math.round(await window.evaluate(() => window.__roiMs));
    await pause(600);
    const loaf = out.loaf.map((l) => `${l.dur}ms(block ${l.block}, render ${l.render})`).join(" ; ");
    return { roiMs, longestTask: out.longestTask, longtasks: out.longtasks, p95: out.p95, over33: out.over33, draws, readbacks: readbacks.total, peakTabMB: peaks.Tab, peakGpuMB: peaks.GPU, loaf };
  });
  // The whole photo again for what follows.
  await cropTo(window, 1, 0);
  await api(window, "waitForRender");
  await pause(600);

  // From a tool's button to the first frame with the stage's picture settled again, and
  // how many frames in between had none (getPlanCanvas().settled false).
  for (const [from, to] of [["crop", "text"], ["text", "crop"], ["crop", "frame"], ["frame", "crop"]]) {
    await timed(`tool-switch ${from}-${to}`, async () => {
      await api(window, "setTool", from);
      await pause(800);
      const { out, draws, readbacks } = await counted(window, () => sample(window, () => window.evaluate(async (tool) => {
        const t0 = performance.now();
        window.__afterframeTest.setTool(tool);
        let unsettled = 0;
        await new Promise((resolve) => {
          const tick = () => {
            const plan = window.__afterframeTest.getPlanCanvas?.();
            if (plan?.settled && window.__afterframeTest.getState().tool === tool) return resolve();
            unsettled += 1;
            if (performance.now() - t0 > 10000) return resolve();
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        window.__switch = { ms: performance.now() - t0, unsettled };
      }, to)));
      const { ms, unsettled } = await window.evaluate(() => window.__switch);
      return { ms: Math.round(ms), unsettledFrames: unsettled, longestTask: out.longestTask, draws, readbacks: readbacks.total };
    });
  }

  // The split tool's region moved about: the stage picture is not drawn again for it
  // (its data-split-picture-gen stays; R4's I7).
  await api(window, "setTool", "split");
  await window.waitForSelector("[data-split-picture='ready']", { timeout: 30000 }).catch(() => {});
  await pause(600);
  const splitGen = () => window.evaluate(() => document.querySelector("[data-split-picture-gen]")?.getAttribute("data-split-picture-gen") ?? null);
  await record("split-region-drag", async () => {
    const gen0 = await splitGen();
    const r = await window.getByTestId("split-region").boundingBox();
    await wiggle(window, { x: r.x + r.width / 2, y: r.y + r.height / 2 }, 40, 20);
    await pause(300);
    const gen1 = await splitGen();
    console.log("split-region-drag", "data-split-picture-gen", gen0, "->", gen1);
  });

  // Into the split tool on the photo just opened (the stage's picture is the photo's, kept
  // with it): to its picture "ready", and to the first picture of it (the soft one where
  // there is one: data-split-soft-gen; else data-split-picture-gen), by the generation
  // moving on from what it was, not by its being > 0 (it is not cleared in a session).
  // SPLIT_CROP=0.3 cuts the photo to the middle 30 % first; SPLIT_AFTER_TEXT=1 shows it in
  // the text tool first, to the sharp raster, and reads how sharp the split's picture is.
  const share = Number(process.env.SPLIT_CROP || 1);
  const afterText = process.env.SPLIT_AFTER_TEXT === "1";
  await timed(`split-enter${share < 1 ? `-crop${share}` : ""}${afterText ? "-after-text" : ""}`, async () => {
    await openPhoto();
    await pause(1500);
    if (share < 1) {
      await cropTo(window, share);
      await api(window, "waitForRender");
    }
    await api(window, "setTool", afterText ? "text" : "crop");
    if (afterText) await window.waitForFunction(() => window.__afterframeTest.getState().planTier === "roi", null, { timeout: 30000 });
    await pause(1000);
    const peaks = { Tab: 0, GPU: 0 };
    let polling = true;
    const poll = (async () => { while (polling) { for (const m of await metrics(app)) if (m.type in peaks) peaks[m.type] = Math.max(peaks[m.type], m.mb); await pause(50); } })();
    const { out, draws, readbacks } = await counted(window, () => sample(window, () => window.evaluate(async () => {
      const gens = () => {
        const soft = document.querySelector("[data-split-soft-gen]")?.getAttribute("data-split-soft-gen") ?? null;
        const picture = document.querySelector("[data-split-picture-gen]")?.getAttribute("data-split-picture-gen") ?? null;
        return { soft, picture };
      };
      const was = gens();
      const t0 = performance.now();
      window.__afterframeTest.openTool("split");
      const marks = {};
      await new Promise((resolve, reject) => {
        const tick = () => {
          const now = gens();
          const t = performance.now() - t0;
          if (marks.first == null && ((now.soft !== null && now.soft !== was.soft) || (now.picture !== null && now.picture !== was.picture))) {
            marks.first = t;
            marks.firstWasSoft = now.soft !== null && now.soft !== was.soft;
          }
          if (marks.soft == null && now.soft !== null && now.soft !== was.soft) marks.soft = t;
          if (document.querySelector("[data-split-picture='ready']")) marks.ready = t;
          if (marks.ready != null && marks.first != null) return resolve();
          if (t > 30000) return reject(new Error("the split's picture not ready in 30 s"));
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      window.__split = marks;
    })));
    polling = false;
    await poll;
    const marks = await window.evaluate(() => window.__split);
    // Where a soft picture stood in (R4's C5, S1): when it was on the stage, and how long it
    // took to paint.
    const softMs = marks.soft != null ? await window.evaluate(() => window.__afterframeTest.getSplitState().picture?.softMs ?? null) : null;
    const from = await window.evaluate(() => window.__afterframeTest.getSplitState().picture?.from ?? null);
    const result = {
      readyMs: Math.round(marks.ready), firstMs: Math.round(marks.first), firstWasSoft: marks.firstWasSoft,
      softAtMs: marks.soft == null ? null : Math.round(marks.soft), softMs: softMs == null ? null : +softMs.toFixed(1), from,
      longestTask: out.longestTask, draws, readbacks: readbacks.total, peakTabMB: peaks.Tab, peakGpuMB: peaks.GPU,
    };
    if (afterText) {
      // As it is on the screen: a screenshot of the split's picture, its Laplacian RMS.
      const png = await captureElement(app, window, window.locator("[data-split-picture]"));
      const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      result.laplacianRms = +laplacianRms({ data, width: info.width, height: info.height, channels: info.channels }).toFixed(3);
    }
    return result;
  });
}

// A LUT of n³ points: what `f` makes of each (r, g, b in 0..1).
function cubeText(n, f) {
  const rows = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) rows.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(6)).join(" "));
  return `LUT_3D_SIZE ${n}\n${rows.join("\n")}\n`;
}

// Split under a LUT (#615): a 33³ LUT that squares each channel, at full strength, on a
// crop of the photo's middle 85 % (`preview`: drawn from the preview, which a straightened
// photo whole could not be cropped to), of its middle 30 % (`crop0.3`: from the window's
// raster, made in the LUT tool first) and of its middle 25 % entered from the crop tool,
// which makes no raster of the crop (`whole`: the photo decoded whole, a soft picture of
// the preview first); and the largest straight crop from the preview, 99.37 % about a middle
// a little off (`largest`, never straightened: its edges at fractions of the preview's
// pixels, the whole ones around them graded). For each, into Split
// from that tool on the photo just opened (`first`), then, in Split, the crop made 2 %
// smaller, drawn, and undone (`undo`): from the step to data-split-picture="ready" of a
// new generation (`ms`), to a new soft picture where one comes (`softMs`), the renderer's
// main-thread time meanwhile (CDP's TaskDuration,
// `taskMs`), the LUT's bands graded (the workers' "apply" messages, `bands`; four a grade
// where the save grades) and their megapixels, the main-thread readbacks (lib.js), what
// it was drawn from, and the renderer's and the GPU process's memory at their highest
// meanwhile (`peakTabMB`, `peakGpuMB`: getAppMetrics' working set, polled every 25 ms).
// SPLIT_LUT_ANGLE=7 straightens the photo too; SPLIT_LUT_VARIANTS=whole (a comma list) runs
// only those. Runs on any renderer that
// has the split tool's picture (R3 on): what is not there is reported as null.
async function splitLutSegment({ app, window, timed, openPhoto, userDataDir }) {
  if (process.env.SKIPBASE || !want("split-lut")) return;
  const angle = Number(process.env.SPLIT_LUT_ANGLE || 0);
  const pack = path.join(userDataDir, "afterframe", "luts", "Bench Split");
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, "Bench Square.cube"), cubeText(33, (r, g, b) => [r * r, g * g, b * b]));
  const cdp = await window.context().newCDPSession(window);
  await cdp.send("Performance.enable");
  const taskMs = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value * 1000;
  const waitFor = (fn, arg, timeout = 30000) => window.waitForFunction(fn, arg, { timeout, polling: 100 });
  // The LUT's bands sent to its workers, counted from now on.
  await window.evaluate(() => {
    if (window.__lutApplies) return;
    window.__lutApplies = { n: 0, px: 0 };
    const real = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message?.type === "apply") {
        window.__lutApplies.n += 1;
        window.__lutApplies.px += (message.buffer?.byteLength ?? 0) / 4;
      }
      return real.call(this, message, ...rest);
    };
  });
  // `step` ("split" or a test api method) to a new picture ready: its numbers.
  const measure = async (step) => {
    const [t0, r0] = [await taskMs(), await readbacks(window)];
    const peaks = { Tab: 0, GPU: 0 };
    let polling = true;
    const poll = (async () => {
      while (polling) {
        for (const m of await metrics(app)) if (m.type in peaks) peaks[m.type] = Math.max(peaks[m.type], m.mb);
        await pause(25);
      }
    })();
    let got;
    try {
      got = await window.evaluate(async (what) => {
        const gen = () => document.querySelector("[data-split-picture-gen]")?.getAttribute("data-split-picture-gen") ?? null;
        const softGen = () => document.querySelector("[data-split-soft-gen]")?.getAttribute("data-split-soft-gen") ?? null;
        const ready = () => !!document.querySelector("[data-split-picture='ready']");
        const [was, softWas] = [gen(), softGen()];
        let softAt = null;
        const a0 = { ...window.__lutApplies };
        const start = performance.now();
        if (what === "split") window.__afterframeTest.openTool("split");
        else window.__afterframeTest[what]();
        await new Promise((resolve, reject) => {
          const tick = () => {
            if (softAt === null && softGen() !== null && softGen() !== softWas) softAt = performance.now() - start;
            if (gen() !== null && gen() !== was && ready()) return resolve();
            if (performance.now() - start > 30000) return reject(new Error("the split's picture not ready in 30 s"));
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        return {
          ms: performance.now() - start,
          softMs: softAt,
          bands: window.__lutApplies.n - a0.n,
          mpx: (window.__lutApplies.px - a0.px) / 1e6,
          from: window.__afterframeTest.getSplitState().picture?.from ?? null,
        };
      }, step);
    } finally {
      polling = false;
      await poll;
    }
    const [t1, r1] = [await taskMs(), await readbacks(window)];
    return {
      ms: Math.round(got.ms), softMs: got.softMs == null ? null : Math.round(got.softMs), taskMs: Math.round(t1 - t0), bands: got.bands,
      mpx: +got.mpx.toFixed(2), readbacks: r1.total - r0.total, from: got.from, peakTabMB: peaks.Tab, peakGpuMB: peaks.GPU,
    };
  };
  await timed("split-lut", async () => {
    const out = {};
    const only = (process.env.SPLIT_LUT_VARIANTS || "").split(",").filter(Boolean);
    const variants = [
      ["preview", 0.85, "lut"], ["crop0.3", 0.3, "lut"], ["whole", 0.25, "crop"],
      ["largest", 0.9937, "lut", { at: { cx: 0.5003, cy: 0.4998 }, straight: true }],
    ].filter(([name]) => !only.length || only.includes(name));
    for (const [name, share, tool, { at, straight = false } = {}] of variants) {
      const turn = straight ? 0 : angle;
      await openPhoto();
      await pause(1500);
      await api(window, "setTool", "lut");
      await api(window, "refreshLuts");
      await window.locator("[data-lut-cell][data-lut-name='Bench Square']").first().click();
      await waitFor(() => window.__afterframeTest.getLutState().gradedReady === true);
      await window.getByTestId("lut-strength").fill("100");
      await waitFor(() => window.__afterframeTest.getLutState().lut?.strength === 1);
      if (tool !== "lut") await api(window, "setTool", tool);
      await cropTo(window, share, turn, at);
      await api(window, "waitForRender");
      if (tool === "lut" && share < 1) await waitFor(() => !!window.__afterframeTest.getRoi?.()?.key, null).catch(() => {});
      await pause(1500);
      const first = await measure("split");
      await pause(800);
      await cropTo(window, share * 0.98, turn, at);
      await waitFor(() => document.querySelector("[data-split-picture='ready']") && window.__afterframeTest.getSplitState().picture?.status === "ready");
      await pause(1500);
      const undo = await measure("undo");
      await pause(800);
      Object.assign(out, Object.fromEntries(Object.entries({ first, undo }).flatMap(([when, m]) => Object.entries(m).map(([k, v]) => [`${name}-${when}-${k}`, v]))));
    }
    return out;
  });
}

main().catch((e) => { console.error(e); process.exit(1); });
