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
  let done = null;
  const save = window.evaluate(async ({ p, url, main }) => {
    globalThis.__probeUrl = url;
    globalThis.__probeMain = main;
    const beat = setInterval(() => { fetch(`${url}beat`, { mode: "no-cors" }).catch(() => {}); }, 500);
    try { await window.__afterframeTest.saveAs(p); } finally { clearInterval(beat); }
  }, { p: out, url: base, main: process.env.PROBE_MAIN === "1" }).then(() => { done = { ok: true, ms: Date.now() - t0 }; }, (error) => { done = { ok: false, ms: Date.now() - t0, error: String(error).slice(0, 300) }; });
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
  fs.writeFileSync(path.join(DIR, `${tag}-steps.txt`), steps.join("\n"));
  console.log(`PROBE ${tag} ${JSON.stringify(done)} steps: ${steps.filter((s) => !/ beat$/.test(s)).map((s) => s.trim()).join(" | ")}`);
  server.close();
  server.closeAllConnections?.();
  if (!done) throw new Error("PROBE: the save never came back");
  void save;
}

module.exports = { probeSave };
