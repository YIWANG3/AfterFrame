// PROBE: a save that takes more than 6 s gets every Electron process sampled.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const DIR = process.env.PROBE_DIR || path.join(__dirname, "..", ".artifacts", "probe");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probeSave(app, window, out, label) {
  fs.mkdirSync(DIR, { recursive: true });
  const t0 = Date.now();
  const steps = [];
  const server = http.createServer((req, res) => {
    steps.push(`${String(Date.now() - t0).padStart(6)} ${decodeURIComponent(req.url.slice(1))}`);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.end("ok");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const tag = `${label}-run${process.env.PROBE_RUN || 0}`;
  const metrics = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, name: m.name })));
  if (String(process.env.PROBE_RUN || 1) === "1") {
    const gpu = await app.evaluate(async ({ app: a }) => ({ status: a.getGPUFeatureStatus(), info: await Promise.race([a.getGPUInfo("complete").catch((e) => String(e)), new Promise((r) => setTimeout(() => r("no answer"), 5000))]) }));
    fs.writeFileSync(path.join(DIR, `gpu-${label}.json`), JSON.stringify(gpu, null, 1));
    console.log(`PROBE GPU ${JSON.stringify(gpu.status)}`);
  }
  // Which of the page's calls wait, and for how long: every canvas read, with
  // where it came from, and the slow drawImages. The build is not minified.
  await window.evaluate((noAnim) => {
    if (noAnim && !document.getElementById("probe-noanim")) {
      const style = document.createElement("style");
      style.id = "probe-noanim";
      style.textContent = "*,*::before,*::after{animation:none!important;transition:none!important}";
      document.head.append(style);
    }
    globalThis.__probeReads = [];
    globalThis.__probeT0 = performance.now();
    if (globalThis.__probePatched) return;
    globalThis.__probePatched = true;
    const where = () => (new Error().stack || "").split("\n").slice(3, 8).map((l) => l.trim().replace(/^at /, "").replace(/\(?file:.*\/(.*?)\)?$/, "$1")).join(" < ");
    const attrs = (ctx) => (ctx?.getContextAttributes?.()?.willReadFrequently ? "wrf" : "gpu");
    const wrap = (proto, name, describe, always) => {
      const real = proto[name];
      proto[name] = function wrapped(...args) {
        const at = performance.now();
        try { return real.apply(this, args); } finally {
          const ms = performance.now() - at;
          if (always || ms > 30) globalThis.__probeReads.push({ at: Math.round(at - globalThis.__probeT0), ms: Math.round(ms * 10) / 10, what: name, ...describe.call(this, args), from: ms > 30 ? where() : undefined });
        }
      };
    };
    wrap(HTMLCanvasElement.prototype, "toDataURL", function d() { return { size: `${this.width}x${this.height}`, on: attrs(this.getContext("2d")) }; }, true);
    wrap(HTMLCanvasElement.prototype, "toBlob", function d() { return { size: `${this.width}x${this.height}` }; }, true);
    wrap(CanvasRenderingContext2D.prototype, "getImageData", function d(a) { return { size: `${a[2]}x${a[3]} of ${this.canvas.width}x${this.canvas.height}`, on: attrs(this) }; }, true);
    wrap(CanvasRenderingContext2D.prototype, "drawImage", function d(a) { return { src: a[0]?.constructor?.name, from2: a[0] instanceof HTMLCanvasElement ? attrs(a[0].getContext("2d")) : "", on: attrs(this) }; }, false);
  }, process.env.PROBE_MODE === "noanim");
  let done = null;
  const save = window.evaluate(async ({ p, url, main }) => {
    globalThis.__probeUrl = url;
    globalThis.__probeMain = main;
    const beat = setInterval(() => { fetch(`${url}beat`, { mode: "no-cors" }).catch(() => {}); }, 500);
    try { await window.__afterframeTest.saveAs(p); } finally { clearInterval(beat); }
  }, { p: out, url: base, main: process.env.PROBE_MODE === "main" }).then(() => { done = { ok: true, ms: Date.now() - t0 }; }, (error) => { done = { ok: false, ms: Date.now() - t0, error: String(error).slice(0, 300) }; });
  while (!done && Date.now() - t0 < 10_000) await sleep(50);
  if (!done) {
    console.log(`PROBE HANG ${tag}`);
    const order = { Tab: 0, GPU: 1, Browser: 2, Utility: 3 };
    const sampleAll = async (n) => {
      const jobs = [...metrics].sort((x, y) => (order[x.type] ?? 9) - (order[y.type] ?? 9)).map((m) => new Promise((resolve) => {
        const file = path.join(DIR, `${tag}-${n}-${m.type.replace(/\W+/g, "_")}-${m.pid}.txt`);
        execFile("sudo", ["-n", "sample", String(m.pid), "1", "-mayDie", "-file", file], { timeout: 90_000 }, (e) => { if (e) fs.writeFileSync(`${file}.err`, String(e)); resolve(); });
      }));
      jobs.push(new Promise((resolve) => execFile("sh", ["-c", `(ps -axo pid,ppid,stat,%cpu,%mem,time,command | sort -k4 -rn | head -40 | cut -c1-220; vm_stat; sysctl vm.swapusage vm.loadavg) > '${path.join(DIR, `${tag}-${n}-ps.log`)}'`], () => resolve())));
      await Promise.all(jobs);
    };
    // Does the page's main thread answer at all?
    const ask = async (n) => {
      const at = Date.now();
      const answer = await Promise.race([window.evaluate(() => "alive").catch((e) => String(e)), sleep(4000).then(() => "no answer in 4 s")]);
      console.log(`PROBE ${tag} ${n} main thread at ${at - t0} ms: ${answer} (${Date.now() - at} ms); done=${JSON.stringify(done)}`);
    };
    await Promise.all([sampleAll("a"), ask("a")]);
    fs.writeFileSync(path.join(DIR, `${tag}-metrics.json`), JSON.stringify(metrics, null, 1));
    while (!done && Date.now() - t0 < 25_000) await sleep(100);
    if (!done) await Promise.all([sampleAll("b"), ask("b")]);
    while (!done && Date.now() - t0 < 50_000) await sleep(100);
    if (!done) await Promise.all([sampleAll("c"), ask("c")]);
    while (!done && Date.now() - t0 < 160_000) await sleep(100);
    console.log(`PROBE HANG END ${tag} ${JSON.stringify(done)} at ${Date.now() - t0} ms`);
  }
  const reads = await window.evaluate(() => globalThis.__probeReads).catch((e) => String(e));
  fs.writeFileSync(path.join(DIR, `${tag}-reads.json`), JSON.stringify(reads));
  fs.writeFileSync(path.join(DIR, `${tag}-steps.txt`), steps.join("\n"));
  if (String(process.env.PROBE_RUN || 1) === "1") {
    await sleep(3000); // the thumbnails are done
    const bench = await window.evaluate(() => {
      const out = {};
      for (const [name, opts] of [["gpu", undefined], ["wrf", { willReadFrequently: true }]]) {
        const src = document.createElement("canvas");
        src.width = 260; src.height = 163;
        const sx = src.getContext("2d", opts); sx.fillStyle = "#3a5"; sx.fillRect(0, 0, 260, 163);
        for (const read of ["toDataURL", "getImageData"]) {
          const times = [];
          for (let i = 0; i < 40; i += 1) {
            const c = document.createElement("canvas");
            c.width = 300; c.height = 260;
            const x = c.getContext("2d", opts);
            x.fillStyle = "#fff"; x.fillRect(0, 0, 300, 260); x.drawImage(src, 20, 20); x.fillStyle = "#000"; x.font = "20px sans-serif"; x.fillText(`n ${i}`, 30, 230);
            const t = performance.now();
            if (read === "toDataURL") c.toDataURL("image/jpeg", 0.82); else x.getImageData(0, 0, 8, 8);
            times.push(performance.now() - t);
          }
          times.sort((a, b) => a - b);
          out[`${name} ${read}`] = { median: times[20].toFixed(2), p90: times[36].toFixed(2), max: times[39].toFixed(2) };
        }
      }
      return out;
    });
    console.log(`PROBE BENCH ${label} ${JSON.stringify(bench)}`);
  }
  console.log(`PROBE ${tag} ${JSON.stringify(done)} steps: ${steps.filter((s) => !/ beat$/.test(s)).map((s) => s.trim()).join(" | ")}`);
  server.close();
  server.closeAllConnections?.();
  if (!done) throw new Error("PROBE: the save never came back");
  void save;
}

module.exports = { probeSave };
