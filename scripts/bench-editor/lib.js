// Shared helpers for measuring the editor in the built app (apps/desktop/dist).
// Uses the e2e launch helper: a throwaway user-data dir and the seeded catalog
// copy, never the user's catalog.
const os = require("node:os");
const path = require("node:path");
const REPO = path.resolve(__dirname, "../..");
// Where make-photos.js writes the test photos and the other scripts read them.
const PHOTOS = process.env.BENCH_EDITOR_PHOTOS || path.join(os.tmpdir(), "afterframe-bench-editor-photos");
const DESKTOP = path.join(REPO, "apps/desktop");
const helpers = require(path.join(DESKTOP, "e2e/helpers/app.js"));

// Frame sampler + long tasks, installed in the page.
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

const fmt = (o) => JSON.stringify(o);

module.exports = { REPO, DESKTOP, PHOTOS, helpers, installSampler, sample, metrics, fmt };
