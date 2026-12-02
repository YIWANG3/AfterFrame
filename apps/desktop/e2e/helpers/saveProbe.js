// PROBE: a save that takes more than 6 s gets every Electron process sampled.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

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
    const gpu = await app.evaluate(async ({ app: a }) => ({ status: a.getGPUFeatureStatus(), info: await Promise.race([a.getGPUInfo("complete").catch((e) => String(e)), new Promise((r) => setTimeout(() => r("getGPUInfo: no answer in 5 s"), 5000))]) }));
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
  while (!done && Date.now() - t0 < 6000) await sleep(50);
  if (!done) {
    console.log(`PROBE HANG ${tag}`);
    const sampleAll = (n) => {
      for (const m of metrics) {
        const file = path.join(DIR, `${tag}-${n}-${m.type.replace(/\W+/g, "_")}-${m.pid}.txt`);
        try { execFileSync("sudo", ["-n", "sample", String(m.pid), "2", "-mayDie", "-file", file], { stdio: "ignore", timeout: 60_000 }); } catch (e) { fs.writeFileSync(`${file}.err`, String(e)); }
      }
      try { execFileSync("sh", ["-c", `ps -axo pid,ppid,stat,%cpu,time,command | sort -k4 -rn | head -40 | cut -c1-220 > ${path.join(DIR, `${tag}-${n}-ps.txt`)}`]); } catch { /* */ }
    };
    sampleAll("a");
    fs.writeFileSync(path.join(DIR, `${tag}-metrics.json`), JSON.stringify(metrics, null, 1));
    try {
      const gpu = await app.evaluate(async ({ app: a }) => ({ status: a.getGPUFeatureStatus(), info: await Promise.race([a.getGPUInfo("complete").catch((e) => String(e)), new Promise((r) => setTimeout(() => r("getGPUInfo: no answer in 5 s"), 5000))]) }));
      fs.writeFileSync(path.join(DIR, `${tag}-gpu.json`), JSON.stringify(gpu, null, 1));
    } catch (e) { fs.writeFileSync(path.join(DIR, `${tag}-gpu.err`), String(e)); }
    while (!done && Date.now() - t0 < 30_000) await sleep(100);
    if (!done) sampleAll("b");
    while (!done && Date.now() - t0 < 150_000) await sleep(100);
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
