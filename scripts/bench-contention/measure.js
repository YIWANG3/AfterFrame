#!/usr/bin/env node
// Foreground/background contention benchmark for AfterFrame
// (docs/review/2026-12-05-前后台资源争用梳理.md).
//
// ALWAYS clones the source catalog via APFS copy-on-write (`cp -c -R`) into a
// fresh output directory — never opens or modifies the source catalog.
// Launches an isolated Electron instance (own userData + MCP port +
// AFTERFRAME_SIDECAR_TRACE=1), runs the 1 Hz sampler, exercises browsing while
// stepping through background workloads, and writes probes.jsonl, events.jsonl,
// app.log, procs.csv, and system.csv for analyze.py.

const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");

const REPO = path.resolve(__dirname, "../..");
const DESKTOP = path.join(REPO, "apps/desktop");
// Playwright lives in apps/desktop/node_modules.
const { _electron: electron } = require(path.join(DESKTOP, "node_modules/@playwright/test"));

const ALL_PHASES = [
  "startup",
  "true_idle",
  "idle",
  "verify",
  "net_load",
  "visual",
  "import",
  "import_net",
  "people",
  "missing",
  "cooldown",
];

const DEFAULT_DURATIONS = {
  startup: 120,
  true_idle: 50,
  idle: 90,
  verify: 180,
  net_load: 90,
  visual: 120,
  import: 120,
  import_net: 90,
  people: 150,
  missing: 130,
  cooldown: 45,
};

const QUICK_DURATIONS = {
  startup: 20,
  true_idle: 24,
  idle: 20,
  verify: 30,
  net_load: 20,
  visual: 25,
  import: 25,
  import_net: 20,
  people: 30,
  missing: 25,
  cooldown: 15,
};

function parseArgs(argv) {
  const opts = {
    catalog: process.env.BENCH_CATALOG || "",
    out: process.env.BENCH_OUT || "",
    executable: process.env.BENCH_EXECUTABLE || "",
    netDir: process.env.BENCH_NET_DIR || "",
    importDir: process.env.BENCH_IMPORT_DIR || "",
    netIf: process.env.BENCH_NET_IF || "",
    dropPeople: Number(process.env.BENCH_DROP_PEOPLE ?? 3000),
    phases: (process.env.BENCH_PHASES || "").split(",").map((s) => s.trim()).filter(Boolean),
    quick: false,
    keepClone: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--catalog") opts.catalog = next();
    else if (arg === "--out") opts.out = next();
    else if (arg === "--executable") opts.executable = next();
    else if (arg === "--net-dir") opts.netDir = next();
    else if (arg === "--import-dir") opts.importDir = next();
    else if (arg === "--net-if") opts.netIf = next();
    else if (arg === "--drop-people") opts.dropPeople = Number(next());
    else if (arg === "--phases") opts.phases = next().split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--quick") opts.quick = true;
    else if (arg === "--keep-clone") opts.keepClone = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/bench-contention/measure.js --catalog <src.afcatalog> --out <dir> [options]\n"
        + "  --executable <path>   Packaged AfterFrame binary (default: apps/desktop dist)\n"
        + "  --net-dir <dir>       NAS directory with large files for 3x parallel read load\n"
        + "  --import-dir <dir>    Directory to import in the import phase (if catch-up isn't importing)\n"
        + "  --net-if <iface>      Network interface for netstat (default: auto)\n"
        + "  --drop-people <N>     Delete N people_asset_index rows in the CLONE (default: 3000; 0 skips)\n"
        + "  --phases <a,b,c>      Subset of: " + ALL_PHASES.join(",") + "\n"
        + "  --quick               Short phase durations (~3 min smoke run)\n"
        + "  --keep-clone          Do not delete the cloned catalog after exit",
      );
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!opts.catalog) throw new Error("--catalog is required (it will be APFS-cloned, never opened directly)");
  if (!opts.out) opts.out = path.join(os.tmpdir(), `afterframe-bench-contention-${Date.now()}`);
  if (!opts.phases.length) opts.phases = [...ALL_PHASES];
  for (const p of opts.phases) {
    if (!ALL_PHASES.includes(p)) throw new Error(`unknown phase: ${p}`);
  }
  return opts;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cloneCatalog(source, dest) {
  const realSrc = fs.realpathSync(source);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
  // APFS clone on macOS: fast and guaranteed isolated from the source catalog.
  if (process.platform === "darwin") {
    execFileSync("cp", ["-c", "-R", realSrc, dest], { stdio: "inherit" });
  } else {
    fs.cpSync(realSrc, dest, { recursive: true });
  }
  if (fs.realpathSync(dest) === realSrc) {
    throw new Error("refusing to run against the source catalog itself");
  }
}

function dropPeopleIndexRows(cloneDir, count) {
  if (!count || count <= 0) return 0;
  const db = path.join(cloneDir, "catalog.sqlite3");
  const before = Number(execFileSync("sqlite3", [db, "SELECT COUNT(*) FROM people_asset_index;"], { encoding: "utf8" }).trim() || 0);
  if (!before) return 0;
  execFileSync("sqlite3", [
    db,
    `DELETE FROM people_asset_index WHERE rowid IN (SELECT rowid FROM people_asset_index ORDER BY rowid DESC LIMIT ${Math.floor(count)});`,
  ]);
  const after = Number(execFileSync("sqlite3", [db, "SELECT COUNT(*) FROM people_asset_index;"], { encoding: "utf8" }).trim() || 0);
  return before - after;
}

// Find up to 3 large files under `dir` (recursively, bounded walk) for parallel
// network-read saturation.
function pickLargeFiles(dir, want = 3) {
  if (!dir || !fs.existsSync(dir)) return [];
  const found = [];
  const queue = [dir];
  let visited = 0;
  while (queue.length && visited < 4000) {
    const cur = queue.shift();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(cur, entry.name);
      visited += 1;
      if (entry.isDirectory()) {
        if (queue.length < 400) queue.push(full);
      } else if (entry.isFile()) {
        try {
          const { size } = fs.statSync(full);
          if (size >= 20 * 1024 * 1024) found.push({ full, size });
        } catch { /* ignore unreadable */ }
      }
      if (visited >= 4000) break;
    }
  }
  found.sort((a, b) => b.size - a.size);
  if (!found.length) return [];
  const picked = [];
  for (let i = 0; i < want; i += 1) picked.push(found[i % found.length].full);
  return picked;
}

// Spawn 3 looping `dd` readers in their own process groups so stop() kills
// every shell and dd process immediately (fixing the leaked-dd bug from
// rounds 1–5).
function startNetLoad(files) {
  if (!files.length) return { count: 0, stop: () => {} };
  const children = files.map((file) => {
    const child = spawn(
      "/bin/sh",
      ["-c", 'while true; do dd if="$1" of=/dev/null bs=1m 2>/dev/null || sleep 0.2; done', "--", file],
      { detached: true, stdio: "ignore" },
    );
    return child;
  });
  return {
    count: children.length,
    stop() {
      for (const child of children) {
        if (!child.pid) continue;
        try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
        try { child.kill("SIGKILL"); } catch { /* already gone */ }
      }
    },
  };
}

async function withTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout:${label}:${ms}ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const durations = opts.quick ? QUICK_DURATIONS : DEFAULT_DURATIONS;
  const outDir = path.resolve(opts.out);
  fs.mkdirSync(outDir, { recursive: true });

  const cloneDir = path.join(outDir, "clone.afcatalog");
  const userDataDir = path.join(outDir, "user-data");
  fs.mkdirSync(userDataDir, { recursive: true });

  console.log(`[bench] cloning ${opts.catalog} -> ${cloneDir}`);
  cloneCatalog(opts.catalog, cloneDir);
  const droppedPeople = dropPeopleIndexRows(cloneDir, opts.dropPeople);
  console.log(`[bench] clone ready (dropped ${droppedPeople} people_asset_index rows)`);

  const eventsStream = fs.createWriteStream(path.join(outDir, "events.jsonl"), { flags: "a" });
  const probesStream = fs.createWriteStream(path.join(outDir, "probes.jsonl"), { flags: "a" });
  const appLogStream = fs.createWriteStream(path.join(outDir, "app.log"), { flags: "a" });
  const phaseFile = path.join(outDir, "phase.txt");

  let currentPhase = "boot";
  const recordEvent = (type, data = {}) => {
    const row = { ts_ms: Date.now(), phase: currentPhase, type, ...data };
    eventsStream.write(JSON.stringify(row) + "\n");
  };
  const recordProbe = (kind, data = {}) => {
    const row = { ts_ms: Date.now(), phase: currentPhase, kind, ...data };
    probesStream.write(JSON.stringify(row) + "\n");
  };
  const setPhase = (name) => {
    currentPhase = name;
    fs.writeFileSync(phaseFile, `${name}\n`);
    recordEvent("phase_start", { name });
    console.log(`\n[bench] === PHASE: ${name} ===`);
  };

  // Auto-discover NAS root and sample video paths from the clone.
  let netFiles = pickLargeFiles(opts.netDir, 3);
  let sampleVideos = [];
  try {
    const db = path.join(cloneDir, "catalog.sqlite3");
    const vidOut = execFileSync(
      "sqlite3",
      [db, "SELECT canonical_path FROM assets WHERE lower(extension) IN ('.mp4','.mov','.m4v','.mkv') AND canonical_path IS NOT NULL LIMIT 10;"],
      { encoding: "utf8" },
    ).trim();
    sampleVideos = vidOut ? vidOut.split("\n").filter(Boolean) : [];
    if (!netFiles.length && !opts.netDir) {
      const samplePath = execFileSync(
        "sqlite3",
        [db, "SELECT canonical_path FROM assets WHERE canonical_path LIKE '/Volumes/%' ORDER BY file_size DESC LIMIT 1;"],
        { encoding: "utf8" },
      ).trim();
      if (samplePath) {
        const parts = samplePath.split("/");
        const root = parts.slice(0, 3).join("/");
        if (fs.existsSync(root)) netFiles = pickLargeFiles(path.dirname(samplePath), 3);
      }
    }
  } catch { /* ignore */ }
  console.log(`[bench] net-load files: ${netFiles.length ? netFiles.map((f) => path.basename(f)).join(", ") : "(none)"}; videos: ${sampleVideos.length}`);

  const mcpPort = await freePort();
  const env = {
    ...process.env,
    AFTERFRAME_USER_DATA: userDataDir,
    AFTERFRAME_MCP_PORT: String(mcpPort),
    AFTERFRAME_AGENT_HOME: path.join(userDataDir, "agent-home"),
    AFTERFRAME_CLAUDE_CLI: "none",
    AFTERFRAME_SIDECAR_TRACE: "1",
    MEDIA_WORKSPACE_CATALOG: cloneDir,
    NODE_ENV: "test",
  };
  delete env.VITE_DEV_SERVER_URL;

  const launchOpts = opts.executable
    ? { executablePath: path.resolve(opts.executable), args: [], env }
    : { args: [DESKTOP], cwd: DESKTOP, env };

  const startedAt = Date.now();
  const writeAppLog = (source, text) => {
    const stamp = Date.now();
    for (const line of String(text).split("\n")) {
      if (line.trim()) appLogStream.write(`${stamp}\t${currentPhase}\t[${source}]\t${line}\n`);
    }
  };

  setPhase("startup");
  recordEvent("meta", {
    catalog: opts.catalog,
    executable: opts.executable || "dev:dist",
    phases: opts.phases,
    quick: opts.quick,
    droppedPeople,
    netFiles,
    importDir: opts.importDir,
  });

  const app = await electron.launch(launchOpts);
  const rootPid = app.process().pid;
  app.process().stdout?.on("data", (chunk) => writeAppLog("main", chunk));
  app.process().stderr?.on("data", (chunk) => writeAppLog("main:err", chunk));

  // Start the 1 Hz sampler right away.
  const samplerArgs = [
    path.join(__dirname, "sampler.py"),
    "--root-pid", String(rootPid),
    "--catalog", cloneDir,
    "--out", outDir,
  ];
  if (opts.netIf) samplerArgs.push("--net-if", opts.netIf);
  const sampler = spawn("python3", samplerArgs, { stdio: ["ignore", "ignore", "pipe"] });
  sampler.stderr.on("data", (chunk) => writeAppLog("sampler:err", chunk));

  const w = await app.firstWindow();
  w.on("console", (msg) => writeAppLog(`renderer:${msg.type()}`, msg.text()));
  w.on("pageerror", (err) => writeAppLog("renderer:pageerror", err.stack || err.message));

  await w.waitForSelector("[data-gallery-item='true']", { timeout: 60_000 });
  const firstCardMs = Date.now() - startedAt;
  recordEvent("first_card", { ms: firstCardMs });
  console.log(`[bench] first card visible in ${firstCardMs} ms`);

  const totalAssets = await w.evaluate(async () => {
    const s = await window.mediaWorkspace.getSummary().catch(() => null);
    return Number(s?.total_assets || s?.image_assets || 1000);
  });

  // ── Simulated user probes ─────────────────────────────────────────────────
  let loopCount = 0;
  let lastFolderAsk = 0;
  let lastClickedPath = "";
  let scrollDeep = false;

  // Time from actual pointerdown to inspector-source-path[data-path] matching
  // the clicked card (matches rounds 1–5 without Playwright's pre-click overhead).
  await w.evaluate(() => {
    window.__benchDownMs = 0;
    window.addEventListener("pointerdown", () => { window.__benchDownMs = performance.now(); }, true);
  });

  async function timedCardClick(chosen) {
    const locator = w.locator(`[data-gallery-item='true'][data-asset-id='${chosen.id}']`).first();
    const prevDown = await w.evaluate(() => window.__benchDownMs || 0);
    const waitInspector = w.evaluate(([expected, afterDown]) => new Promise((resolve, reject) => {
      const check = () => {
        const down = window.__benchDownMs || 0;
        if (down <= afterDown) return false;
        const el = document.querySelector("[data-testid='inspector-source-path']");
        if (el && el.getAttribute("data-path") === expected) {
          resolve(Math.max(0, Math.round(performance.now() - down)));
          return true;
        }
        return false;
      };
      const obs = new MutationObserver(() => {
        if (check()) { clearTimeout(timer); obs.disconnect(); window.__benchCancelWait = null; }
      });
      const timer = setTimeout(() => { obs.disconnect(); window.__benchCancelWait = null; reject(new Error("timeout:inspector:60000ms")); }, 60_000);
      window.__benchCancelWait = () => { clearTimeout(timer); obs.disconnect(); resolve(-1); };
      obs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-path"] });
    }), [chosen.path, prevDown]);
    // Prevent unhandled rejection if locator.click() throws before we await waitInspector.
    waitInspector.catch(() => {});
    try {
      await locator.click({ timeout: 5_000 });
    } catch (err) {
      await w.evaluate(() => window.__benchCancelWait?.()).catch(() => {});
      throw err;
    }
    const ms = await waitInspector;
    return { ok: ms >= 0, ms };
  }

  async function probeClick() {
    const cards = await w.evaluate(() => {
      const scroller = document.querySelector("[data-testid='gallery-scroll']");
      const box = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      return [...document.querySelectorAll("[data-gallery-item='true']")]
        .map((el) => {
          const r = el.getBoundingClientRect();
          const imgPath = el.dataset.imagePath || "";
          return {
            id: el.dataset.assetId || "",
            path: imgPath,
            video: /\.(mp4|mov|m4v|mkv|avi)$/i.test(imgPath),
            visible: r.bottom > box.top + 20 && r.top < box.bottom - 20 && r.width > 10 && r.height > 10,
          };
        })
        .filter((c) => c.visible && c.id && c.path);
    });
    if (!cards.length) return;
    const pool = cards.filter((c) => c.path !== lastClickedPath);
    const chosen = (pool.length ? pool : cards)[Math.floor(Math.random() * (pool.length ? pool.length : cards.length))];
    lastClickedPath = chosen.path;
    try {
      const res = await timedCardClick(chosen);
      recordProbe("click", { ms: res.ms, video: chosen.video, ok: res.ok, ...(res.error ? { error: res.error } : {}) });
    } catch (err) {
      const msg = String(err.message || err).slice(0, 120);
      // If the virtualized card left the DOM before Playwright clicked it,
      // skip rather than counting a fake 60 s Inspector timeout.
      if (msg.includes("locator.click:")) {
        recordProbe("click_skip", { video: chosen.video, error: msg });
      } else {
        recordProbe("click", { ms: 60_000, video: chosen.video, ok: false, error: msg });
      }
    }
  }

  let videoCursor = 0;
  async function probeVideoHoverClick() {
    const cards = await w.evaluate(() => {
      const scroller = document.querySelector("[data-testid='gallery-scroll']");
      const box = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      return [...document.querySelectorAll("[data-gallery-item='true']")]
        .map((el) => {
          const r = el.getBoundingClientRect();
          const imgPath = el.dataset.imagePath || "";
          return {
            id: el.dataset.assetId || "",
            path: imgPath,
            video: /\.(mp4|mov|m4v|mkv|avi)$/i.test(imgPath),
            visible: r.bottom > box.top + 20 && r.top < box.bottom - 20 && r.width > 10 && r.height > 10,
          };
        })
        .filter((c) => c.visible && c.id && c.path);
    });
    const vid = cards.find((c) => c.video);
    const other = cards.find((c) => c.id !== vid?.id && c.path !== lastClickedPath);
    if (!other) return;
    if (!vid && !sampleVideos.length) return;
    lastClickedPath = other.path;
    try {
      if (vid) {
        await w.locator(`[data-gallery-item='true'][data-asset-id='${vid.id}']`).first().hover({ timeout: 5_000 });
        await sleep(250);
      } else {
        const videoPath = sampleVideos[videoCursor++ % sampleVideos.length];
        // Same fire-and-forget IPC GalleryCard.onVideoEnter sends (B12).
        await w.evaluate((p) => { void window.mediaWorkspace.videoKeyframes?.(p, 12)?.catch?.(() => {}); }, videoPath);
        await sleep(100);
      }
      const res = await timedCardClick(other);
      recordProbe("video_hover_click", { ms: res.ms, ok: res.ok, via: vid ? "hover" : "ipc" });
    } catch (err) {
      recordProbe("video_hover_click", { ms: 60_000, ok: false, error: String(err.message || err).slice(0, 120) });
    }
  }

  async function probeGridPage() {
    const maxOffset = Math.max(0, totalAssets - 180);
    const offset = Math.floor(Math.random() * (maxOffset + 1));
    const t0 = Date.now();
    try {
      const count = await withTimeout(
        w.evaluate((off) => window.mediaWorkspace.browseImages({ status: "all", limit: 180, offset: off }).then((r) => (r || []).length), offset),
        60_000,
        "grid_page",
      );
      recordProbe("grid_page", { ms: Date.now() - t0, offset, count, ok: true });
    } catch (err) {
      recordProbe("grid_page", { ms: Date.now() - t0, offset, ok: false, error: String(err.message || err).slice(0, 120) });
    }
  }

  async function probeScroll() {
    const t0 = Date.now();
    try {
      const result = await w.evaluate(async (deep) => {
        const scroller = document.querySelector("[data-testid='gallery-scroll']");
        if (!scroller) return { ok: false };
        const step = Math.max(400, scroller.clientHeight * 3);
        let nextTop = scroller.scrollTop + step;
        if (!deep && nextTop > scroller.scrollHeight - scroller.clientHeight - 50) nextTop = 0;
        scroller.scrollTop = nextTop;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const deadline = performance.now() + 15_000;
        while (performance.now() < deadline) {
          const box = scroller.getBoundingClientRect();
          const imgs = [...scroller.querySelectorAll("[data-gallery-item='true'] img")].filter((img) => {
            const r = img.getBoundingClientRect();
            return r.bottom > box.top && r.top < box.bottom;
          });
          if (imgs.length && imgs.every((img) => img.complete && img.naturalWidth > 0)) {
            return { ok: true, imgs: imgs.length, top: Math.round(scroller.scrollTop) };
          }
          await new Promise((r) => setTimeout(r, 20));
        }
        return { ok: false, timeout: true, top: Math.round(scroller.scrollTop) };
      }, scrollDeep);
      recordProbe("scroll_thumbs", { ms: Date.now() - t0, ...result });
    } catch (err) {
      recordProbe("scroll_thumbs", { ms: Date.now() - t0, ok: false, error: String(err.message || err).slice(0, 120) });
    }
  }

  async function probeFolders(force = false) {
    const now = Date.now();
    if (!force && now - lastFolderAsk < 30_000) return;
    lastFolderAsk = now;
    const t0 = Date.now();
    try {
      const count = await withTimeout(
        w.evaluate(() => window.mediaWorkspace.listFolders().then((r) => (r?.folders || []).length)),
        60_000,
        "list_folders",
      );
      recordProbe("list_folders", { ms: Date.now() - t0, count, ok: true });
    } catch (err) {
      recordProbe("list_folders", { ms: Date.now() - t0, ok: false, error: String(err.message || err).slice(0, 120) });
    }
  }

  async function runBrowseLoopUntil(deadlineMs, { allowClick = true, allowScroll = true, folderEveryMs = 30_000, onTick = null } = {}) {
    while (Date.now() < deadlineMs) {
      loopCount += 1;
      if (allowClick) await probeClick();
      if (Date.now() >= deadlineMs) break;
      if (allowClick && loopCount % 5 === 0) await probeVideoHoverClick();
      if (Date.now() >= deadlineMs) break;
      await probeGridPage();
      if (Date.now() >= deadlineMs) break;
      if (allowScroll && loopCount % 3 === 0) await probeScroll();
      if (Date.now() >= deadlineMs) break;
      if (Date.now() - lastFolderAsk >= folderEveryMs) await probeFolders(true);
      if (onTick && await onTick()) break;
      await sleep(300);
    }
  }

  async function cancelActiveJobs(types) {
    const jobs = await w.evaluate(() => window.mediaWorkspace.getActiveJobs().catch(() => []));
    for (const job of jobs || []) {
      if (!types || types.includes(job.jobType)) {
        await w.evaluate((id) => window.mediaWorkspace.cancelJob(id).catch(() => null), job.jobId);
        recordEvent("job_cancelled", { jobId: job.jobId, jobType: job.jobType });
      }
    }
    const waitUntil = Date.now() + 20_000;
    while (Date.now() < waitUntil) {
      const remaining = await w.evaluate(() => window.mediaWorkspace.getActiveJobs().catch(() => []));
      if (!(remaining || []).some((j) => !types || types.includes(j.jobType))) break;
      await sleep(400);
    }
  }

  // ── Phase runner ──────────────────────────────────────────────────────────
  let activeNet = null;
  // Always cancel background jobs before closing so detached job runners
  // (import, verify, people) do not outlive the benchmark.
  const cleanup = async () => {
    activeNet?.stop();
    activeNet = null;
    await cancelActiveJobs(null).catch(() => {});
  };
  try {
    for (const phase of opts.phases) {
      const durMs = (durations[phase] || 60) * 1000;
      if (phase !== "startup") setPhase(phase);

      if (phase === "startup") {
        // Browse while watched_scan runs; stop early once watched_scan finishes and 20 s passed.
        const minEnd = Date.now() + Math.min(20_000, durMs);
        const deadline = Date.now() + durMs;
        let scanLogged = false;
        await runBrowseLoopUntil(deadline, {
          onTick: async () => {
            const st = await w.evaluate(() => window.mediaWorkspace.getWatchedScanStatus().catch(() => null));
            if (st && !st.running && st.status && !scanLogged) {
              scanLogged = true;
              const summary = st.result ? { ...st.result, new_files: Array.isArray(st.result.new_files) ? st.result.new_files.length : st.result.new_files } : null;
              recordEvent("watched_scan_done", { status: st.status, result: summary });
              console.log("[bench] watched_scan done:", JSON.stringify(summary));
            }
            return scanLogged && Date.now() >= minEnd;
          },
        });
      } else if (phase === "true_idle") {
        // Measure true idle (no probe clicks/scrolling) in Gallery and People & Pets (C3).
        const half = Math.floor(durMs / 2);
        await sleep(3_000);
        recordEvent("true_idle_gallery_start");
        await sleep(half);
        recordEvent("true_idle_gallery_end");
        await w.getByRole("navigation").getByRole("button", { name: "People & Pets", exact: true }).click().catch(() => {});
        await sleep(3_000);
        recordEvent("true_idle_people_start");
        await sleep(half);
        recordEvent("true_idle_people_end");
        await w.getByRole("navigation").getByRole("button", { name: /^All Assets/ }).click().catch(() => {});
        await sleep(1_500);
      } else if (phase === "idle") {
        await runBrowseLoopUntil(Date.now() + durMs);
      } else if (phase === "verify") {
        const t0 = Date.now();
        await w.evaluate(() => window.mediaWorkspace.startVerify());
        let logged = false;
        await runBrowseLoopUntil(Date.now() + durMs, {
          onTick: async () => {
            const st = await w.evaluate(() => window.mediaWorkspace.getVerifyStatus().catch(() => null));
            if (st && !st.running && st.status && !logged) {
              logged = true;
              recordEvent("verify_done", { ms: Date.now() - t0, status: st.status, result: st.result });
              console.log("[bench] verify done:", Math.round((Date.now() - t0) / 1000) + "s", JSON.stringify(st.result));
              return true;
            }
            return false;
          },
        });
      } else if (phase === "net_load") {
        activeNet = startNetLoad(netFiles);
        recordEvent("net_load_started", { readers: activeNet.count });
        await runBrowseLoopUntil(Date.now() + durMs);
        activeNet.stop();
        activeNet = null;
        recordEvent("net_load_stopped");
        await sleep(3_000);
      } else if (phase === "visual") {
        const t0 = Date.now();
        await w.evaluate(() => window.mediaWorkspace.startVisualAnalysis({ force: true }).catch(() => null));
        let logged = false;
        await runBrowseLoopUntil(Date.now() + durMs, {
          onTick: async () => {
            const st = await w.evaluate(() => window.mediaWorkspace.getVisualStatus().catch(() => null));
            if (st && !st.running && st.status && !logged) {
              logged = true;
              recordEvent("visual_done", { ms: Date.now() - t0, status: st.status, result: st.result });
              return true;
            }
            return false;
          },
        });
        await cancelActiveJobs(["visual"]);
      } else if (phase === "import") {
        scrollDeep = true;
        const already = await w.evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running).catch(() => false));
        if (!already && opts.importDir && fs.existsSync(opts.importDir)) {
          await w.evaluate((dir) => window.mediaWorkspace.startImport({ mode: "processed_only", imageDirs: [dir] }), opts.importDir);
          recordEvent("import_started", { dir: opts.importDir });
        } else {
          recordEvent("import_existing", { running: already });
        }
        await runBrowseLoopUntil(Date.now() + durMs);
        scrollDeep = false;
      } else if (phase === "import_net") {
        scrollDeep = true;
        activeNet = startNetLoad(netFiles);
        recordEvent("net_load_started", { readers: activeNet.count });
        await runBrowseLoopUntil(Date.now() + durMs);
        activeNet.stop();
        activeNet = null;
        scrollDeep = false;
        recordEvent("net_load_stopped");
        await cancelActiveJobs(["import"]);
        await sleep(3_000);
      } else if (phase === "people") {
        // Ensure no import is running so pipeline.js doesn't auto-pause people_index (C2).
        await cancelActiveJobs(["import"]);
        const t0 = Date.now();
        const started = await w.evaluate(() => window.mediaWorkspace.startPeopleIndex({}).catch((e) => ({ error: String(e) })));
        recordEvent("people_started", { started });
        await runBrowseLoopUntil(Date.now() + durMs, {
          onTick: async () => {
            const st = await w.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus().catch(() => null));
            if (st && !st.active && st.status) {
              recordEvent("people_done", { ms: Date.now() - t0, status: st.status, result: st.result });
              return true;
            }
            return false;
          },
        });
        const finalPeople = await w.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus().catch(() => null));
        recordEvent("people_end_status", { status: finalPeople?.status, result: finalPeople?.result });
        await cancelActiveJobs(["people_index"]);
        await sleep(2_000);
      } else if (phase === "missing") {
        // Open Missing filter view and refresh every 40 s while probing list-folders (B8 + B11).
        const filterBar = w.locator("[data-filter-bar]");
        if (!(await filterBar.isVisible().catch(() => false))) {
          await w.getByRole("button", { name: "Filters" }).click();
          await filterBar.waitFor({ state: "visible", timeout: 5_000 }).catch(() => {});
        }
        const addFilter = filterBar.getByRole("button", { name: "Add filter", exact: true });
        if (await addFilter.isVisible().catch(() => false)) {
          await addFilter.click();
          const slot = w.locator("[data-facet-slot='missing']");
          await slot.waitFor({ state: "visible", timeout: 5_000 }).catch(() => {});
          if (await slot.isVisible().catch(() => false) && (await slot.getAttribute("aria-checked")) !== "true") {
            await slot.click();
          }
          await w.keyboard.press("Escape");
        }
        const chip = filterBar.locator("[data-testid='filter-missing']");
        if (await chip.isVisible().catch(() => false)) {
          await chip.click();
          recordEvent("missing_view_opened");
        } else {
          recordEvent("missing_view_open_failed");
        }
        let lastRefresh = Date.now();
        await runBrowseLoopUntil(Date.now() + durMs, {
          allowClick: false,
          allowScroll: false,
          folderEveryMs: 10_000,
          onTick: async () => {
            if (Date.now() - lastRefresh >= 40_000) {
              lastRefresh = Date.now();
              await w.locator(".app-toolbar button[title='Refresh']").click().catch(() => {});
              recordEvent("missing_refresh");
            }
            return false;
          },
        });
        if (await chip.isVisible().catch(() => false)) await chip.click().catch(() => {});
        await sleep(1_000);
      } else if (phase === "cooldown") {
        await runBrowseLoopUntil(Date.now() + durMs);
      }
      recordEvent("phase_end", { name: phase });
    }
  } finally {
    await cleanup();
    try { sampler.kill("SIGTERM"); } catch { /* ignore */ }
    await app.close().catch(() => {});
    eventsStream.end();
    probesStream.end();
    appLogStream.end();
    if (!opts.keepClone) {
      await sleep(500);
      fs.rmSync(cloneDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
    }
  }
  console.log(`\n[bench] done. Run: python3 scripts/bench-contention/analyze.py ${outDir}`);
}

main().catch((err) => {
  console.error("[bench] fatal:", err);
  process.exit(1);
});
