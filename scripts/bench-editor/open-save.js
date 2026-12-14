// Open and save timings for big photos, in a throwaway catalog.
// STEMS=p24,p45,p12,p100 REPS=5 node open-save.js (STEMS: the photos, p24, p45 and p12
// if not given). TOOL=frame: the editor goes to that tool as it opens (it opens in Crop),
// and the photo's picture is first drawn there. A photo's first opening in a launch is
// cold (it is decoded); the ones after it find it decoded: for cold ones, launch again.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PHOTOS, helpers, installSampler, metrics, fmt } = require("./lib");
const { launchApp, closeApp, callTool } = helpers;

const REPS = Number(process.env.REPS || 3);
const STEMS = (process.env.STEMS || "p24,p45,p12").split(",").filter(Boolean);
const TOOL = process.env.TOOL || null;

(async () => {
  const importDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-perfphotos-"));
  for (const f of fs.readdirSync(PHOTOS)) fs.copyFileSync(path.join(PHOTOS, f), path.join(importDir, f));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-perfout-"));
  const ctx = await launchApp({ testName: "perf-editor" });
  const { app, window } = ctx;
  try {
    const t = Date.now();
    const imported = await callTool(ctx.mcpPort, "import_directory", { image_dirs: [importDir] });
    console.log("import", imported.status, Date.now() - t, "ms");
    await installSampler(window);
    const rows = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
    const pick = (stem) => rows.find((r) => r.stem === stem);
    console.log("metrics idle", fmt(await metrics(app)));
    for (const stem of STEMS) {
      const row = pick(stem);
      if (!row) { console.log("no row", stem); continue; }
      for (let i = 0; i < REPS; i++) {
        const r = await window.evaluate(async ([item, tool]) => {
          const perf = window.__perf;
          perf.start();
          const t0 = performance.now();
          // The stage's draws until the photo can be edited: the count is the editor's and
          // carries over, and the stage draws as the editor mounts, before the photo's own
          // picture is in (getPreviewReady can still be the last photo's then).
          let drawsBefore = window.__afterframeTest.getPlanCanvas?.()?.draws ?? 0;
          window.__afterframeTest.openEditor(item);
          const marks = {};
          await new Promise((resolve, reject) => {
            const deadline = t0 + 60000;
            const tick = () => {
              const api = window.__afterframeTest;
              const now = performance.now();
              if (!marks.mounted && typeof api.getPreviewReady === "function") {
                marks.mounted = now - t0;
                if (tool) api.setTool(tool);
              }
              if (!marks.preview && api.getPreviewReady?.()) marks.preview = now - t0;
              if (!marks.edit && api.getEditReady?.()) marks.edit = now - t0;
              // The stage's picture of the photo first drawn: getPlanCanvas().draws up from
              // what it was while the photo could not be edited yet (the same frame as
              // edit, where they come in one render).
              const draws = api.getPlanCanvas?.()?.draws ?? 0;
              if (!marks.edit) drawsBefore = draws;
              else if (!marks.basePainted && draws > drawsBefore) marks.basePainted = now - t0;
              if (marks.edit && marks.basePainted) return resolve();
              if (now > deadline) return reject(new Error("open timeout"));
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });
          // keep sampling 3 s after edit-ready: HD / full-res swaps land here
          await new Promise((r) => setTimeout(r, 3000));
          const s = perf.stop();
          const res = performance.getEntriesByType("resource")
            .filter((e) => e.startTime >= t0 - 1)
            .map((e) => `${decodeURIComponent(e.name).split("/").slice(-2).join("/").slice(-50)} ${Math.round(e.startTime - t0)}→${Math.round(e.responseEnd - t0)}ms ${Math.round((e.encodedBodySize || e.transferSize || 0) / 1024)}KB`);
          return { ...marks, ...s, res };
        }, [row, TOOL]);
        const m = await metrics(app);
        const renderer = m.filter((x) => x.type === "Tab").map((x) => x.mb);
        const gpu = m.filter((x) => x.type === "GPU").map((x) => x.mb);
        // save
        const out = path.join(outDir, `${stem}-${i}.jpg`);
        const ts = await window.evaluate(async (p) => {
          window.__perf.start();
          const t0 = performance.now();
          await window.__afterframeTest.saveAs(p);
          const ms = performance.now() - t0;
          return { saveMs: Math.round(ms), ...window.__perf.stop() };
        }, out);
        const size = fs.existsSync(out) ? fs.statSync(out).size : 0;
        console.log(stem, i, fmt({ open: r, rendererMB: renderer, gpuMB: gpu, save: ts, outKB: Math.round(size / 1024) }));
        await window.evaluate(() => window.__afterframeTest.closeEditor());
        await window.waitForFunction(() => !window.__afterframeTest.getEditorOpen(), null, { timeout: 10000 });
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    console.log("metrics after", fmt(await metrics(app)));
  } finally {
    await closeApp(app, ctx.userDataDir);
    fs.rmSync(importDir, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
