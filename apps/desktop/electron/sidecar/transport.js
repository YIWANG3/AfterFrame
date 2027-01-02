// Sidecar transport — resident `serve` process with one-shot spawn fallback,
// secrets-to-env handoff, and detached job launching. Physically extracted
// from main.js (review P3-7); behavior unchanged. Everything binds to the
// catalog through getCatalogPath() at call time.

const { spawn } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { spawnSafely } = require("../spawnSafely");
const { devPython, devPythonLaunch } = require("./devPython");
const { canYieldToBrowsing } = require("./jobArgv");
const { LANES, laneOf, placeInLane } = require("./lanes");

// Every sidecar process: UTF-8 on its pipes whatever the system code page
// (Windows pipes default to the ANSI one, cp1252 or GBK, and Chinese text
// either garbles or crashes the process with UnicodeEncodeError; the sidecar
// also reconfigures its streams, for builds that ignore PYTHON* variables),
// and no console window on Windows.
const UTF8_ENV = { PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" };
const HIDDEN = { windowsHide: true };
const FOUND = "--found=";
// Settings can be opened before a catalog is (cli.py CATALOG_FREE_HANDLERS).
const CATALOG_FREE_COMMANDS = new Set(["list-ai-models"]);

function createSidecarTransport({ rootDir, sidecarSrc, semanticDir, isPackaged, resourcesPath, getCatalogPath, onIndexed = () => {}, spawnProcess = spawn, platform = process.platform, setPriority = os.setPriority, laneConfig = LANES }) {
  const processes = new Set();
  const pausedCatalogs = new Set();
  const catalogGenerations = new Map();
  const generationOf = (catalogPath) => catalogGenerations.get(catalogPath) || 0;
  const startProcess = (cmd, args, options) => spawnSafely(spawnProcess, cmd, args, options);

  function trackProcess(child, catalogPath, detached = false) {
    const state = { child, catalogPath, detached };
    state.closed = new Promise((resolve) => child.once("close", () => {
      processes.delete(state);
      resolve();
    }));
    processes.add(state);
    return child;
  }

  // Resetting a catalog is different from switching away: no process may keep
  // writing to this path, and pre-reset requests must not retry into its new DB.
  async function withCatalogPaused(catalogPath, action) {
    if (pausedCatalogs.has(catalogPath)) throw new Error("catalog reset already in progress");
    pausedCatalogs.add(catalogPath);
    catalogGenerations.set(catalogPath, generationOf(catalogPath) + 1);
    try {
      const active = [...processes].filter((state) => state.catalogPath === catalogPath);
      stopResidentSidecar(catalogPath);
      await Promise.all(active.map(async (state) => {
        const kill = (signal) => {
          try {
            // Detached jobs can own preview helpers; terminate their group too.
            if (state.detached && process.platform !== "win32") process.kill(-state.child.pid, signal);
            else state.child.kill(signal);
          } catch (_) { /* already exited */ }
        };
        kill("SIGTERM");
        const timer = setTimeout(() => kill("SIGKILL"), 2000);
        try { await state.closed; } finally { clearTimeout(timer); }
      }));
      return await action();
    } finally {
      pausedCatalogs.delete(catalogPath);
    }
  }
  // Secrets must never ride on argv — `ps` shows it to every local process and
  // our transport logs would print it. The transport strips `--api-key <value>`
  // and `--base-url <value>`, which can hold a key too, here and hands them to
  // the child via env instead; the sidecar falls back to those variables when
  // the flag is absent (cli.py main). (The resident path carries
  // commands over stdin JSON, which is already invisible to `ps`.)
  const SECRET_FLAGS = new Map([["--api-key", "MEDIA_WORKSPACE_API_KEY"], ["--base-url", "MEDIA_WORKSPACE_BASE_URL"]]);

  function extractSecretEnv(command) {
    const sanitized = [];
    const secretEnv = {};
    for (let i = 0; i < command.length; i += 1) {
      const name = SECRET_FLAGS.get(command[i]);
      if (name && i + 1 < command.length) {
        secretEnv[name] = String(command[i + 1]);
        i += 1;
        continue;
      }
      sanitized.push(command[i]);
    }
    return { sanitized, secretEnv };
  }

  function redactCommand(command) {
    return command
      .map((arg, i) => (SECRET_FLAGS.has(command[i - 1]) ? "***" : String(arg)))
      .join(" ");
  }

  // ---- Resident sidecar lanes -------------------------------------------------
  // Long-lived `serve` processes answer commands over line-delimited JSON,
  // skipping the ~150ms Python spawn+import cost per call. Each answers one
  // command at a time, so there is one per lane (./lanes.js): browsing (a
  // grid page, the Inspector) never waits behind the grid's check of the
  // originals in view, a folder scan, a Verify or an AI call. The background
  // lane runs below normal priority; it and the sources lane go away when
  // they have been idle a while.
  //
  // Requests wait here, not in the process's stdin, and go one at a time, in
  // the order they came but for a photo's details (placeInLane): a
  // command's time limit counts from when it starts, not from when it was
  // queued, and a command past its limit restarts its lane's process while the
  // requests behind it carry on in the new one. A process that dies on its own
  // fails only the request it was running, which falls back to the one-shot
  // path below. Job runners still spawn detached (launchSidecarJob).
  const lanes = new Map(); // lane name -> { name, config, catalogPath, child, queue, running, nextId, idleTimer }

  function killLaneChild(state) {
    const child = state.child;
    state.child = null;
    try { child?.kill(); } catch (_) { /* already gone */ }
  }

  function stopLane(state, reason) {
    if (lanes.get(state.name) === state) lanes.delete(state.name);
    clearTimeout(state.idleTimer);
    const entries = [...(state.running ? [state.running] : []), ...state.queue];
    state.running = null;
    state.queue = [];
    for (const entry of entries) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    killLaneChild(state);
  }

  function stopResidentSidecar(catalogPath = null) {
    for (const state of [...lanes.values()]) {
      if (catalogPath == null || state.catalogPath === catalogPath) stopLane(state, "resident sidecar stopped");
    }
  }

  function startLaneProcess(state) {
    let child;
    try {
      const { cmd, args, env } = sidecarCommand(["serve"]);
      child = trackProcess(startProcess(cmd, args, { cwd: rootDir, env, ...HIDDEN }), state.catalogPath);
    } catch (err) {
      console.warn(`[sidecar:resident] ${state.name} lane failed to start:`, err.message);
      return false;
    }
    if (state.config.belowNormal && child.pid) {
      try { setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it has already exited */ }
    }
    state.child = child;
    // Events of a process this lane has since let go of (restarted after a
    // time-out, stopped) are not this lane's business.
    const current = () => state.child === child;
    const gone = (reason) => {
      if (!current()) return;
      state.child = null;
      const entry = state.running;
      state.running = null;
      if (entry) {
        clearTimeout(entry.timer);
        entry.reject(new Error(reason));
      }
      pump(state);
    };
    const rl = readline.createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.ready) {
        console.log(`[sidecar:resident] ${state.name} lane ready for`, state.catalogPath);
        return;
      }
      if (msg.indexed) {
        if (current()) onIndexed(state.catalogPath);
        return;
      }
      const entry = state.running;
      if (!current() || !entry || entry.id !== msg.id) return;
      state.running = null;
      clearTimeout(entry.timer);
      entry.trace(msg.code !== 0 ? "FAILED" : "done");
      if (msg.code !== 0) entry.reject(new Error(msg.error || msg.stdout || "sidecar command failed"));
      else entry.resolve((msg.stdout || "").trim());
      pump(state);
    });
    child.stderr.on("data", (d) => console.warn("[sidecar:resident:stderr]", String(d).slice(0, 300)));
    // Async spawn failures (ENOENT etc.) arrive as 'error' events, not throws —
    // without a handler they'd crash the whole main process.
    child.on("error", (err) => {
      console.warn(`[sidecar:resident] ${state.name} lane process error:`, err.message);
      gone(`resident sidecar error: ${err.message}`);
    });
    // Late EPIPE on stdin (child died mid-write) is likewise an async event.
    child.stdin.on("error", (err) => {
      console.warn("[sidecar:resident] stdin error:", err.message);
    });
    child.on("exit", (code) => {
      if (!current()) return;
      console.warn(`[sidecar:resident] ${state.name} lane exited with code`, code);
      gone("resident sidecar exited");
    });
    return true;
  }

  // Send the next queued request, if the lane is free.
  function pump(state) {
    if (state.running || lanes.get(state.name) !== state) return;
    if (!state.queue.length) {
      scheduleIdleExit(state);
      return;
    }
    clearTimeout(state.idleTimer);
    if (!state.child && !startLaneProcess(state)) {
      stopLane(state, "resident sidecar failed to start");
      return;
    }
    const entry = state.queue.shift();
    state.running = entry;
    entry.startedAt = Date.now();
    entry.timer = setTimeout(() => timeOut(state, entry), entry.timeoutMs);
    try {
      state.child.stdin.write(JSON.stringify({ id: entry.id, argv: entry.command.map(String) }) + "\n");
    } catch (err) {
      clearTimeout(entry.timer);
      state.running = null;
      killLaneChild(state);
      entry.reject(err);
      pump(state);
    }
  }

  // The running command is past its limit: its process is likely stuck (a
  // drive that stopped answering). Fail it, and give the requests queued
  // behind it a new process instead of failing them too.
  function timeOut(state, entry) {
    if (state.running !== entry) return;
    state.running = null;
    entry.trace("TIMEOUT");
    console.error(`[sidecar:resident] ${state.name} lane: ${entry.command[0]} still running after ${entry.timeoutMs} ms — restarting its process`);
    killLaneChild(state);
    entry.reject(new Error(`sidecar timed out after ${entry.timeoutMs}ms: ${redactCommand(entry.command)}`));
    pump(state);
  }

  function scheduleIdleExit(state) {
    const idleMs = state.config.idleExitMs;
    if (!idleMs || !state.child) return;
    clearTimeout(state.idleTimer);
    state.idleTimer = setTimeout(() => {
      if (lanes.get(state.name) === state && !state.running && !state.queue.length) stopLane(state, "resident sidecar idle");
    }, idleMs);
    state.idleTimer.unref?.();
  }

  function ensureLane(name) {
    if (process.env.AFTERFRAME_SIDECAR_RESIDENT === "0") return null;
    const catalogPath = getCatalogPath();
    if (!catalogPath) return null;
    // Another catalog's processes go: a lane answers for one catalog.
    for (const state of [...lanes.values()]) {
      if (state.catalogPath !== catalogPath) stopLane(state, "resident sidecar stopped");
    }
    const existing = lanes.get(name);
    if (existing) return existing;
    const state = { name, config: laneConfig[name], catalogPath, child: null, queue: [], running: null, nextId: 1, idleTimer: null };
    if (!startLaneProcess(state)) return null;
    lanes.set(name, state);
    return state;
  }

  function callSidecarResident(command, timeoutMs) {
    const name = laneOf(command);
    const state = ensureLane(name);
    if (!state) return null;
    const same = state.config.joins
      && state.queue.find((waiting) => JSON.stringify(waiting.command) === JSON.stringify(command));
    if (same) return same;
    const entry = {
      id: state.nextId++, command, ...Promise.withResolvers(), timer: null,
      timeoutMs: timeoutMs ?? state.config.timeoutMs, queuedAt: Date.now(), startedAt: 0,
    };
    // Opt-in per-command trace (E2E runs set it): how long the caller
    // waited in all, of which how long the command itself ran.
    entry.trace = process.env.AFTERFRAME_SIDECAR_TRACE === "1"
      ? (outcome) => {
        const at = Date.now();
        console.log(`[sidecar:resident] ${outcome} ${command[0]} in ${at - entry.queuedAt}ms (${name}, ran ${at - entry.startedAt}ms, queued: ${state.queue.length})`);
      }
      : () => {};
    state.queue.splice(placeInLane(command, state.queue.map((waiting) => waiting.command)), 0, entry);
    pump(state);
    return entry;
  }

  async function callSidecarAsync(command, timeoutMs) {
    // Bind the call to the catalog it was issued against: a catalog switch
    // mid-flight rejects resident requests, and retrying via one-shot would
    // silently rebuild --catalog against the NEW path — wrong-library writes.
    const issuedCatalogPath = getCatalogPath();
    const issuedGeneration = generationOf(issuedCatalogPath);
    const assertCurrentCatalog = () => {
      if (CATALOG_FREE_COMMANDS.has(command[0])) return;
      if (getCatalogPath() !== issuedCatalogPath || generationOf(issuedCatalogPath) !== issuedGeneration) {
        throw new Error(`catalog switched or reset while command was in flight: ${command[0]}`);
      }
    };
    if (pausedCatalogs.has(issuedCatalogPath)) throw new Error("catalog reset in progress");
    const entry = callSidecarResident(command, timeoutMs);
    if (entry) {
      try {
        const result = await entry.promise;
        assertCurrentCatalog();
        return result;
      } catch (err) {
        // Genuine timeouts propagate (the command itself hung); transport-level
        // failures (process died, stopped) retry once via one-shot spawn.
        if (/timed out after/.test(err.message)) throw err;
        assertCurrentCatalog();
        console.warn("[sidecar:resident] falling back to one-shot:", err.message);
      }
    }
    assertCurrentCatalog();
    const lane = laneOf(command);
    const oneShot = () => callSidecarOneShot(command, timeoutMs ?? laneConfig[lane].timeoutMs, { background: !!laneConfig[lane].belowNormal });
    // Those who shared the request share this too.
    const result = await (entry ? entry.oneShot ??= oneShot() : oneShot());
    assertCurrentCatalog();
    return result;
  }

  // `background`: work nobody is waiting on. It runs below normal priority,
  // as a job does, so the window and the resident sidecar get the CPU first.
  function callSidecarOneShot(command, timeoutMs = 30000, { background = false, input, signal } = {}) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      const errChunks = [];
      // What a search came to has an ID for every photo in it: longer than a
      // command line may be (32,767 characters on Windows, 1 MB on a Mac).
      const found = command.find((arg) => String(arg).startsWith(FOUND));
      const { sanitized, secretEnv } = extractSecretEnv(command.map((arg) => (arg === found ? `${FOUND}-` : arg)));
      const written = input ?? found?.slice(FOUND.length);
      const { cmd, args, env } = sidecarCommand(sanitized);
      console.log("[sidecar:async]", cmd, redactCommand(args));
      const t0 = Date.now();
      // The Mac worker can own a Vision helper. Give it a private group so
      // abort and timeout reach the helper as well as Python.
      const detached = input != null && platform === "darwin";
      const child = trackProcess(startProcess(cmd, args, {
        cwd: rootDir, env: { ...env, ...secretEnv }, signal, detached, ...HIDDEN,
      }), getCatalogPath(), detached);
      const killGroup = () => {
        if (!detached || !child.pid) return;
        try { process.kill(-child.pid, "SIGKILL"); } catch { /* group already gone */ }
      };
      if (detached && signal) {
        signal.addEventListener("abort", killGroup, { once: true });
        child.once("close", () => signal.removeEventListener("abort", killGroup));
      }
      if (background && child.pid) {
        try { setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it has already exited */ }
      }

      const timer = setTimeout(() => {
        console.error("[sidecar:async] TIMEOUT after", timeoutMs, "ms — killing child");
        killGroup();
        child.kill("SIGKILL");
        reject(new Error(`sidecar timed out after ${timeoutMs}ms: ${redactCommand(sanitized)}`));
      }, timeoutMs);

      child.stdout.on("data", (data) => chunks.push(data));
      child.stderr.on("data", (data) => errChunks.push(data));
      child.on("close", (code) => {
        clearTimeout(timer);
        console.log("[sidecar:async] done in", Date.now() - t0, "ms, exit:", code);
        if (code !== 0) {
          const stderr = Buffer.concat(errChunks).toString();
          console.error("[sidecar:async] stderr:", stderr.slice(0, 500));
          reject(new Error(stderr || "sidecar command failed"));
          return;
        }
        resolve(Buffer.concat(chunks).toString().trim());
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        if (err.name !== "AbortError") console.error("[sidecar:async] spawn error:", err.message);
        reject(err);
      });
      // Image bytes never enter argv, logs or a temporary file. A cancelled
      // worker can close its pipe while the parent's write is still pending.
      if (written != null) {
        child.stdin.on("error", (err) => {
          if (!signal?.aborted) reject(err);
        });
        child.stdin.end(written);
      }
    });
  }

  async function callSidecarJsonAsync(command, timeoutMs) {
    const payload = await callSidecarAsync(command, timeoutMs);
    return payload ? JSON.parse(payload) : null;
  }

  // Its own short-lived process, for work measured in seconds (a full-size RAW
  // render): the resident sidecar is serial, and everything else would queue.
  async function callSidecarJsonOneShot(command, timeoutMs, options) {
    const payload = await callSidecarOneShot(command, timeoutMs, options);
    return payload ? JSON.parse(payload) : null;
  }

  // Sidecar: packaged = standalone binary, dev = python -m media_workspace
  const sidecarBin = isPackaged
    ? path.join(resourcesPath, "sidecar", "media-workspace", platform === "win32" ? "media-workspace.exe" : "media-workspace")
    : null;

  // Bundled AVFoundation video helper — the sidecar shells out to it for video
  // probe/poster/frames via this env var.
  const videoToolPath = isPackaged
    ? path.join(resourcesPath, "native", "bin", "video-tool")
    : path.join(rootDir, "apps", "desktop", "native", "bin", "video-tool");
  // People indexing is run by the sidecar so it can checkpoint jobs and write
  // catalog rows atomically. Electron resolves the packaged/dev path once and
  // passes it through the same environment boundary as video-tool.
  const peopleWorkerPath = isPackaged
    ? path.join(resourcesPath, "native", "bin", "people-worker")
    : path.join(rootDir, "apps", "desktop", "native", "bin", "people-worker");
  // Apple Vision feature prints for the look-alike index (visual job); the
  // runner hashes alone where the helper is absent (Windows).
  const imageFeaturesPath = isPackaged
    ? path.join(resourcesPath, "native", "bin", "image-features")
    : path.join(rootDir, "apps", "desktop", "native", "bin", "image-features");
  // ExifTool, which reads photo metadata (scripts/fetch-exiftool.mjs).
  const exifToolPath = isPackaged
    ? path.join(resourcesPath, "native", "exiftool")
    : path.join(rootDir, "apps", "desktop", "native", "exiftool");
  // FFmpeg, for video where there is no video-tool: Windows
  // (scripts/fetch-ffmpeg.mjs).
  const ffmpegPath = isPackaged
    ? path.join(resourcesPath, "native", "ffmpeg")
    : path.join(rootDir, "apps", "desktop", "native", "ffmpeg");
  const toolEnv = {
    ...(semanticDir ? { AFTERFRAME_SEMANTIC_DIR: semanticDir } : {}),
    VIDEO_TOOL_PATH: videoToolPath, PEOPLE_WORKER_PATH: peopleWorkerPath, IMAGE_FEATURES_PATH: imageFeaturesPath,
    EXIFTOOL_PATH: exifToolPath, FFMPEG_PATH: ffmpegPath,
  };

  function sidecarCommand(command) {
    if (pausedCatalogs.has(getCatalogPath())) throw new Error("catalog reset in progress");
    if (!getCatalogPath() && !CATALOG_FREE_COMMANDS.has(command[0])) {
      console.error("[sidecarCommand] No catalog is open! command:", redactCommand(command));
      throw new Error("No catalog is open");
    }
    const catalogArgs = getCatalogPath() ? ["--catalog", getCatalogPath()] : [];
    if (sidecarBin) {
      return {
        cmd: sidecarBin,
        args: [...catalogArgs, ...command],
        env: { ...process.env, ...UTF8_ENV, ...toolEnv },
      };
    }
    // Coverage runs (npm run e2e:coverage) wrap the dev sidecar in
    // `coverage run`: one data file per process (resident serve + every
    // detached job runner), combined by scripts/e2e-coverage.mjs. The
    // rcfile turns on SIGTERM handling so the resident process, which
    // stopResident kills with SIGTERM, still flushes its data.
    const coverageDir = process.env.AFTERFRAME_SIDECAR_COVERAGE;
    const coverageArgs = coverageDir
      ? ["-m", "coverage", "run", "--parallel-mode",
        "--rcfile", path.join(coverageDir, "sidecar.coveragerc"),
        "--data-file", path.join(coverageDir, ".coverage"),
        "--source", "media_workspace"]
      : [];
    const pythonPath = [sidecarSrc, process.env.AFTERFRAME_SIDECAR_COVERAGE_PYLIB].filter(Boolean).join(path.delimiter);
    const python = devPythonLaunch(platform);
    return {
      cmd: python.cmd,
      args: [...coverageArgs, "-m", "media_workspace", ...catalogArgs, ...command],
      env: { ...process.env, ...UTF8_ENV, PYTHONPATH: pythonPath, ...toolEnv, ...python.env },
    };
  }

  // One byte per burst of actual media requests. No polling, catalog writes
  // or renderer round trips, and a stalled worker must never block a photo.
  const analysisInputs = new Set();
  let nextPulse = 0;
  function noteMediaRead() {
    if (!analysisInputs.size) return;
    const now = performance.now();
    if (now < nextPulse) return;
    nextPulse = now + 200;
    for (const input of analysisInputs) {
      if (input.writable && !input.writableLength) input.write(".");
    }
  }

  function spawnDetachedSidecar(command) {
    const { sanitized, secretEnv } = extractSecretEnv(command);
    const { cmd, args, env } = sidecarCommand(sanitized);
    const paced = canYieldToBrowsing(command);
    const jobEnv = { ...env, ...secretEnv };
    if (paced) jobEnv.AFTERFRAME_BROWSE_PIPE = "1";
    const child = trackProcess(startProcess(cmd, args, {
      cwd: rootDir, env: jobEnv, detached: true, stdio: paced ? ["pipe", "ignore", "ignore"] : "ignore", ...HIDDEN,
    }), getCatalogPath(), true);
    if (paced && child.stdin) {
      const input = child.stdin;
      analysisInputs.add(input);
      const forget = () => analysisInputs.delete(input);
      input.on("error", forget); // A job can exit between the check and the write.
      child.once("close", forget);
      input.unref?.(); // Detached analysis must not keep the app alive.
    }
    // A job is background work. Below normal priority (nice 10 off Windows),
    // the window and the resident sidecar, which the user is waiting on, get
    // the CPU first while it runs; on an idle machine it runs as fast as
    // before. The ExifTool it starts inherits the priority.
    if (child.pid) {
      try { setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it has already exited */ }
    }
    return child;
  }

  // Who wants to know a job's runner is gone (the import pipeline,
  // ../pipeline.js): called with { jobId, code, command } once it exits, for
  // runners of the catalog that is still open.
  const jobExitListeners = new Set();
  function onJobExit(listener) {
    jobExitListeners.add(listener);
    return () => jobExitListeners.delete(listener);
  }

  // `command` is always the product of sidecar/jobArgv.js (the one module
  // that spells run-*-job argv); nothing else should hand-build it.
  function launchSidecarJob(command) {
    const catalogPath = getCatalogPath();
    const generation = generationOf(catalogPath);
    // Runners are detached with output ignored, so this line is the only
    // record of what was launched (e2e app-logs, user bug reports).
    console.log("[sidecar:job]", redactCommand(command));
    const child = spawnDetachedSidecar(command);
    // A runner that dies before its first update_job (spawn failure, argparse
    // rejection) would leave the row 'queued' until the heartbeat reaper —
    // and the UI polling it spinning. Mark it failed so the error surfaces
    // immediately. fail-job refuses to touch rows that already finished, so
    // a nonzero exit AFTER completion can't clobber a real outcome.
    const jobIdIdx = command.indexOf("--job-id");
    const jobId = jobIdIdx >= 0 ? command[jobIdIdx + 1] : null;
    const canReportFailure = () => getCatalogPath() === catalogPath
      && generationOf(catalogPath) === generation && !pausedCatalogs.has(catalogPath);
    if (jobId) {
      child.on("exit", (code) => {
        if (!canReportFailure()) return;
        const told = code === 0 || code == null ? Promise.resolve() : callSidecarJsonAsync([
          "fail-job", "--job-id", jobId,
          "--error", `sidecar job process exited with code ${code} before reporting status`,
        ]).catch(() => {});
        // After the failure is on record, so a listener reads the job as it ended.
        void told.then(() => {
          for (const listener of jobExitListeners) {
            try { listener({ jobId, code, command }); } catch (error) { console.warn("[sidecar:job] exit listener failed", error?.message || error); }
          }
        });
      });
      child.on("error", () => {
        if (!canReportFailure()) return;
        callSidecarJsonAsync([
          "fail-job", "--job-id", jobId,
          "--error", "sidecar job process failed to start",
        ]).catch(() => {});
      });
    }
    child.unref();
    return child;
  }

  return {
    callAsync: callSidecarAsync,
    callJsonAsync: callSidecarJsonAsync,
    callJsonOneShot: callSidecarJsonOneShot,
    launchJob: launchSidecarJob,
    noteMediaRead,
    onJobExit,
    stopResident: () => stopResidentSidecar(),
    // One lane's process, which starts again with its next command.
    async stopLane(name) {
      const state = lanes.get(name);
      const child = state?.child;
      if (!state) return;
      stopLane(state, "resident sidecar stopped");
      await [...processes].find((entry) => entry.child === child)?.closed;
    },
    withCatalogPaused,
  };
}

module.exports = { createSidecarTransport, devPython };
