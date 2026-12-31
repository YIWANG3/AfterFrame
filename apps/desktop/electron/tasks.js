// Background-task starters: turn a UI/MCP request into a job row plus a
// detached sidecar runner (import / enrichment / previews / AI repaint /
// text-to-image / the watched-folder catch-up), and the one job-status shape every surface reads.
// Extracted from main.js (review 2026-09-16 §2). Injected rather than
// imported so tests can drive it with fakes:
//   app                              userData path for the handwriting cache
//   readAppSettings                  HD-preview opt-in
//   commands                         sidecar verb layer (job rows)
//   launchSidecarJob                 transport.launchJob (detached runners;
//                                    argv comes from sidecar/jobArgv.js only)
//   addAllowedMediaDir               media:// allowlist for repaint outputs
//   providerCredentials   provider tokens (keychain-backed) → { apiKey, baseUrl }
//   resumePeopleIndexJob             ipc/people.js: a paused people job needs
//                                    its worker relaunched, not a status flip
//   onImportStarted                  ./pipeline.js: an import began (background
//                                    analysis makes way for it)
//   deferUntilImportsEnd(type, opts) ./pipeline.js: automatic analysis asked for
//                                    while an import runs, started once it is over
//   onJobResumed(jobId)              ./pipeline.js: the user (or an agent) resumed
//                                    a job, which an import then doesn't pause
//   isWatchedDir(dir)                ./watcher.js: the open catalog watches it
// The job-list projection, the resume routing and the default repaint
// provider live here too (review 2026-10-14 §D): the IPC handlers and the
// MCP tools used to carry a copy each, and a people_index resume that only
// one side knew about would have left the other unable to resume.

const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const jobArgv = require("./sidecar/jobArgv");

// What the job list sorts by (jobs.priority, highest first, then oldest):
// what the user asked for, ahead of what the app started on its own (catch-
// ups, follow-ups of an import, watched folders). Two kinds and nothing in
// between; the order jobs RUN in is ./pipeline.js's, not this.
const PRIORITY = Object.freeze({ user: 1, auto: 0 });

function createTaskStarters({
  app,
  readAppSettings,
  commands,
  launchSidecarJob,
  addAllowedMediaDir,
  providerCredentials,
  resumePeopleIndexJob,
  onImportStarted = () => {},
  deferUntilImportsEnd = null,
  onJobResumed = () => {},
  onSemanticIdle = () => {},
  pinRepaintInput = () => {},
  getCatalogPath = () => null,
  isWatchedDir = () => true,
}) {
  function formatJobStatus(job) {
    if (!job) {
      return {
        running: false,
        active: false,
        paused: false,
        pausedForImport: false,
        startedAt: null,
        finishedAt: null,
        exitCode: null,
        phase: null,
        phaseLabel: null,
        phaseIndex: 0,
        phaseCount: 0,
        rawDirs: [],
        imageDirs: [],
        mode: null,
        kind: null,
        redo: false,
        auto: false,
        phaseResults: [],
        progress: 0,
        result: null,
        error: null,
        status: null,
        jobId: null,
        origin: null,
        createdAt: null,
        updatedAt: null,
      };
    }
    const payload = job.payload || {};
    const result = job.result || {};
    const status = String(job.status || "");
    return {
      running: status === "queued" || status === "running",
      active: status === "queued" || status === "running" || status === "paused",
      paused: status === "paused",
      // Paused by the app while an import runs (./pipeline.js), not by the user.
      pausedForImport: status === "paused" && job.paused_for_import === true,
      startedAt: job.created_at || null,
      finishedAt: status === "succeeded" || status === "failed" ? job.updated_at || null : null,
      exitCode: status === "failed" ? 1 : status === "succeeded" ? 0 : null,
      phase: payload.phase || null,
      phaseLabel: payload.phase_label || null,
      phaseIndex: Number(payload.phase_index || 0),
      phaseCount: Number(payload.phase_count || 0),
      rawDirs: Array.isArray(payload.raw_dirs) ? payload.raw_dirs : [],
      imageDirs: Array.isArray(payload.image_dirs) ? payload.image_dirs : [],
      mode: payload.mode || null,
      kind: payload.kind || null,
      // Every photo of the library again, not a selection of them nor just
      // the ones with something left to do.
      redo: payload.force === true && (job.job_type !== "local_ocr" || payload.library === true) && payload.scope !== "selection",
      // Started by the app itself, which then says less when it ends.
      auto: payload.auto === true,
      phaseResults: Array.isArray(result.phase_results) ? result.phase_results : [],
      progress: Number(job.progress || 0),
      result,
      error: job.error || null,
      status,
      jobId: job.job_id,
      // A repaint: the photo it was asked for (startAiRepaintTask).
      origin: payload.origin_path ? { assetId: payload.origin_asset_id || null, path: payload.origin_path } : null,
      createdAt: job.created_at || null,
      updatedAt: job.updated_at || null,
    };
  }

  async function latestJobStatus(jobType) {
    return formatJobStatus(await commands.latestJob(jobType));
  }

  async function createJob(jobType, payload, options) {
    return await commands.createJob(jobType, payload, { priority: PRIORITY.user, ...(options || {}) });
  }

  // Automatic analysis waits for imports (docs/import-pipeline-redesign.md
  // §5.3): a catch-up asked for while an import runs is noted and started
  // when imports are over, so it doesn't take the cores an import is using.
  // A run the user or an agent asked for goes ahead. `null` when it may go
  // ahead now.
  async function deferredForImport(type, options) {
    if (!deferUntilImportsEnd) return null;
    const importing = await latestJobStatus("import");
    if (!importing.running) return null;
    deferUntilImportsEnd(type, options || {});
    return { ...(await latestJobStatus(type)), running: false, deferred: true };
  }

  // Every queued / running / paused job, as the renderer's JobDock and the
  // MCP list_active_jobs tool read it.
  async function listActiveJobsFormatted() {
    const jobs = await commands.listActiveJobs();
    return jobs.map((job) => ({
      ...formatJobStatus(job),
      jobType: job.job_type,
      cancel_requested: !!job.cancel_requested,
    }));
  }

  // People, semantic, OCR and look-alike jobs checkpoint and exit on pause.
  // Relaunch their workers on resume. This is the common routing for the
  // Activity Center button and the MCP resume_job tool.
  async function resumeJob(jobId) {
    const catalogPath = getCatalogPath();
    const job = await commands.getJob(jobId);
    if (job?.job_type === "people_index" && resumePeopleIndexJob) {
      const resumed = await resumePeopleIndexJob(jobId);
      // Asked for: an import running now doesn't pause it again.
      onJobResumed(jobId);
      if (resumed != null) return resumed;
    }
    if (job?.job_type === "semantic" && job.status === "paused") {
      if (getCatalogPath() !== catalogPath) throw new Error("Catalog changed");
      return launchSemantic(() => commands.resumeJob(jobId));
    }
    const relaunch = { local_ocr: jobArgv.localOcrJob, visual: jobArgv.visualJob }[job?.job_type];
    if (relaunch && job.status === "paused") {
      const resumed = await commands.resumeJob(jobId);
      if (resumed?.status === "queued") launchSidecarJob(relaunch({ jobId }));
      return resumed;
    }
    return await commands.resumeJob(jobId);
  }

  // The repaint provider the app would use (Settings → AI): the active one,
  // else the first, with the model the user picked for it in the editor
  // (selectedModels). Null when none is configured.
  function activeRepaintProvider() {
    const prefs = readAppSettings()?.aiPreferences || {};
    const providers = Array.isArray(prefs.providers) ? prefs.providers : [];
    const active = providers.find((p) => p.id === prefs.activeProvider) || providers[0];
    if (!active) return null;
    return { provider: active, model: prefs.selectedModels?.[active.id] || "" };
  }

  async function startEnrichmentTask() {
    const current = await latestJobStatus("enrichment");
    if (current.running) {
      return current;
    }
    const job = await createJob("enrichment", {});
    launchSidecarJob(jobArgv.enrichmentJob({ jobId: job.job_id }));
    return formatJobStatus(job);
  }

  // The imports and checks of the watched folders between their row in the
  // catalog and their runner. A catalog switch waits for them (main.js
  // performSwitch): one that came in between left the row queued with nothing
  // running it, and every later import (or check) of that catalog, a watched
  // folder's too, waited behind it until the row was given up as stalled (ten
  // minutes, db/jobs.py).
  const launches = new Set();

  // `start` creates the row and launches its runner.
  async function handOver(start) {
    const launch = start();
    launches.add(launch);
    try { return await launch; } finally { launches.delete(launch); }
  }

  // The pipeline serializes this check and the launch, and keeps a busy
  // request in its queue until the current import ends.
  async function startImportTask(options, checkCatalog = () => {}, annotationGrant) {
    const mode = String(options?.mode || "combined");
    const rawDirs = [...new Set((options?.rawDirs || []).filter(Boolean))];
    const imageDirs = [...new Set((options?.imageDirs || []).filter(Boolean))];
    const needsSources = mode === "source_only" || mode === "source_with_media" || mode === "combined";
    const needsProcessed = mode === "processed_only" || mode === "processed_with_sources" || mode === "combined";
    if (needsSources && !rawDirs.length) {
      throw new Error("choose at least one Source file or folder");
    }
    if (needsProcessed && !imageDirs.length) {
      throw new Error("choose at least one image folder");
    }
    const current = await latestJobStatus("import");
    checkCatalog();
    if (current.running) {
      return { ...current, busy: true };
    }
    const job = await handOver(async () => {
      const row = await createJob("import", {
        raw_dirs: rawDirs, image_dirs: imageDirs, mode,
        ...(annotationGrant ? { annotation_grant: annotationGrant } : {}),
      },
        { priority: options?.auto === true ? PRIORITY.auto : PRIORITY.user });
      checkCatalog();
      launchSidecarJob(jobArgv.importJob({
        jobId: row.job_id,
        mode,
        rawDirs,
        imageDirs,
        generateHd: readAppSettings()?.previews?.generateHd === true,
        analyzeColors: readAppSettings()?.previews?.analyzeColors !== false,
        // Auto imports (watched dirs live + catch-up) respect tombstones; a
        // manual re-import is the user's way to clear one.
        respectTombstones: options?.auto === true,
        rescan: options?.rescan,
      }));
      return row;
    });
    onImportStarted(job.job_id);
    return formatJobStatus(job);
  }

  async function startPreviewTask(kind = "preview") {
    const current = await latestJobStatus("preview");
    if (current.running) {
      return current;
    }
    const deferred = await deferredForImport("preview", { kind });
    if (deferred) return deferred;
    const job = await createJob("preview", { kind, asset_type: "image" });
    launchSidecarJob(jobArgv.previewJob({
      jobId: job.job_id, kind, assetType: "image",
      analyzeColors: readAppSettings()?.previews?.analyzeColors !== false,
    }));
    return formatJobStatus(job);
  }

  // Dominant colours for photos whose preview predates the colour filter
  // (new previews get theirs as they are rendered). Nothing to do is the
  // common case after the first pass, so it is answered without a job.
  // `force` redoes every photo (Settings ▸ Library, after the extraction
  // changed); otherwise only the ones still without colours.
  async function startColorsTask({ force = false, auto = false } = {}) {
    const current = await latestJobStatus("colors");
    if (current.running) {
      return current;
    }
    const deferred = auto ? await deferredForImport("colors", { force, auto }) : null;
    if (deferred) return deferred;
    // The automatic catch-up honours the switch; a run asked for in
    // Settings is explicit and goes ahead regardless.
    if (auto && readAppSettings()?.previews?.analyzeColors === false) {
      return { ...current, running: false, missing: 0, disabled: true };
    }
    const status = await commands.colorStatus();
    // An older extraction's colours (stale) count as all needing redoing.
    const redoAll = force || status?.stale === true;
    const count = redoAll ? (status?.analyzed || 0) + (status?.missing || 0) : (status?.missing || 0);
    if (!(count > 0)) {
      return { ...current, running: false, missing: 0 };
    }
    // The automatic catch-up is listed below the user's own work; a run they
    // asked for in Settings is theirs.
    const job = await createJob("colors", { count, force }, { priority: auto ? PRIORITY.auto : PRIORITY.user });
    launchSidecarJob(jobArgv.colorsJob({ jobId: job.job_id, force }));
    return { ...formatJobStatus(job), missing: status?.missing || 0 };
  }

  // Reject a second request explicitly, rather than
  // pretending its selection was added to the running (or paused) job.
  // A catalog switch waits only for the queued-row → spawn handoff.
  // Detached jobs in previous catalogs still use the shared model.
  const semanticWorkers = new Set();
  let semanticLaunch = null;
  async function launchSemantic(queue) {
    if (semanticLaunch) throw new Error("Index launch in progress");
    semanticLaunch = (async () => {
      const model = await commands.semanticStatus();
      if (!model.available || !model.installed) throw new Error("Model unavailable");
      const job = await queue();
      if (job?.status === "queued") {
        const child = launchSidecarJob(jobArgv.semanticJob({ jobId: job.job_id }));
        if (child) {
          semanticWorkers.add(child);
          const release = () => {
            // A worker left in the previous catalog does not send a normal
            // job-exit event to the new one. Wake its pending auto pass too.
            if (semanticWorkers.delete(child) && semanticWorkers.size === 0) onSemanticIdle();
          };
          child.once("close", release);
          // Failure to spawn has no pid. A later error (e.g. failure to
          // signal a live worker) must keep the model protected until close.
          child.once("error", () => { if (!child.pid) release(); });
        }
      }
      return job;
    })();
    try {
      return await semanticLaunch;
    } finally {
      semanticLaunch = null;
    }
  }

  async function startSemanticTask(checkCatalog, { auto = false } = {}) {
    if ((await latestJobStatus("semantic")).active || semanticLaunch) return { busy: true };
    checkCatalog();
    return formatJobStatus(await launchSemantic(() => {
      checkCatalog();
      return createJob("semantic", {}, { priority: auto ? PRIORITY.auto : PRIORITY.user });
    }));
  }

  // What to read: a selection, a collection, the whole library (Settings ▸
  // Photo Analysis), or what some imports added (./pipeline.js, `auto`).
  let startingOcr = false;
  async function startLocalOcrTask(
    { assetIds, collectionId, includeDescendants, library, importJobIds, force, auto = false } = {}, checkCatalog = () => {},
  ) {
    if (startingOcr) return { busy: true };
    const ids = Array.isArray(assetIds) ? assetIds.filter((id) => typeof id === "string" && id) : [];
    const folder = typeof collectionId === "string" && collectionId;
    const imports = Array.isArray(importJobIds) ? importJobIds.map(String) : [];
    if (!folder && !ids.length && !library && !imports.length) throw new Error("Choose images or a collection");
    startingOcr = true;
    try {
      if ((await latestJobStatus("local_ocr")).active) return { busy: true };
      checkCatalog();
      const scope = folder ? { collection_id: folder, include_descendants: !!includeDescendants }
        : ids.length ? { asset_ids: ids } : imports.length ? { import_job_ids: imports } : { library: true };
      const job = await createJob("local_ocr", { ...scope, force: force === true, ...(auto ? { auto: true } : {}) },
        { priority: auto ? PRIORITY.auto : PRIORITY.user });
      checkCatalog();
      launchSidecarJob(jobArgv.localOcrJob({ jobId: job.job_id }));
      return formatJobStatus(job);
    } finally {
      startingOcr = false;
    }
  }

  // The look-alike index (hash and, on a Mac, feature print) for photos
  // whose preview has none yet: the catch-up after an import. Nothing to do
  // is answered without a job; `force` redoes every photo.
  // `auto`: the catch-up on opening a catalog (an agent's index_lookalikes is
  // asked for). One the user paused is the answer too: opening the catalog
  // again must not start another beside it.
  async function startVisualTask({ force = false, auto = false } = {}) {
    const current = await latestJobStatus("visual");
    if (current.active) {
      return current;
    }
    const deferred = auto ? await deferredForImport("visual", { force, auto }) : null;
    if (deferred) return deferred;
    const status = await commands.visualStatus();
    const count = force ? (status?.hashed || 0) + (status?.missing || 0) : (status?.missing || 0);
    if (!(count > 0)) {
      return { ...current, running: false, missing: 0 };
    }
    const job = await createJob("visual", { count, force }, { priority: auto ? PRIORITY.auto : PRIORITY.user });
    launchSidecarJob(jobArgv.visualJob({ jobId: job.job_id, force }));
    return { ...formatJobStatus(job), missing: status?.missing || 0 };
  }

  // How each photo shows (portrait / landscape), read off thumbnails made
  // before the shape was recorded: a catalog from an older version, once.
  // New thumbnails record theirs. Nothing to do is answered without a job.
  // Only ever the catch-up on opening a catalog, so it waits for imports.
  async function startOrientationTask() {
    const current = await latestJobStatus("orientation");
    if (current.running) {
      return current;
    }
    const deferred = await deferredForImport("orientation", {});
    if (deferred) return deferred;
    const status = await commands.orientationStatus();
    const count = status?.missing || 0;
    if (!(count > 0)) {
      return { ...current, running: false, missing: 0 };
    }
    const job = await createJob("orientation", { count }, { priority: PRIORITY.auto });
    launchSidecarJob(jobArgv.orientationJob({ jobId: job.job_id }));
    return { ...formatJobStatus(job), missing: count };
  }

  // The catch-up on opening a catalog: which files landed in its watched
  // folders while the app was closed or another catalog was open. The renderer
  // imports what it finds, once the job is over (App.jsx). It waits for an
  // import that runs: what that one hasn't got to yet would read as new, and
  // be announced and imported once more. A job of its own, not a sidecar request:
  // listing watched folders on a network share takes longer than a request
  // may hold the resident sidecar (docs/review/2026-12-05-前后台资源争用梳理.md,
  // A1). One at a time: a run that is still going, from before the app was
  // last quit even, is the one the renderer follows.
  async function startWatchedScanTask(dirs) {
    const list = [...new Set((Array.isArray(dirs) ? dirs : []).map(String).filter(Boolean))];
    const current = await latestJobStatus("watched_scan");
    if (current.running) return { ...current, alreadyRunning: true };
    if (!list.length) return current;
    const deferred = await deferredForImport("watched_scan", { dirs: list });
    if (deferred) return deferred;
    // Asked for by a window whose catalog was switched meanwhile: another
    // catalog's folders are none of this one's to import.
    const watched = list.filter(isWatchedDir);
    if (!watched.length) return current;
    const job = await handOver(async () => {
      const row = await createJob("watched_scan", { dirs: watched }, { priority: PRIORITY.auto });
      launchSidecarJob(jobArgv.watchedScanJob({ jobId: row.job_id }));
      return row;
    });
    return formatJobStatus(job);
  }

  // File ▸ Verify Files: every original statted, the missing ones marked.
  // A job of its own, not a sidecar request: on a network share a large
  // library takes half a minute and more, and the grid and the Inspector
  // waited behind it (docs/review/2026-12-05-前后台资源争用梳理.md, B3).
  // One at a time: asked again while one runs, the running one is the answer.
  async function startVerifyTask({ scope = "all" } = {}) {
    const current = await latestJobStatus("verify");
    if (current.running) return current;
    const job = await createJob("verify", { scope: ["image", "raw"].includes(scope) ? scope : "all" });
    launchSidecarJob(jobArgv.verifyJob({ jobId: job.job_id }));
    return formatJobStatus(job);
  }

  function deriveAiRepaintOutputPath(sourcePath) {
    const source = path.resolve(sourcePath);
    const ext = ".png";
    const parsed = path.parse(source);
    const shortId = crypto.randomBytes(4).toString("hex");
    return path.join(parsed.dir, `${parsed.name}_ai-repaint_${shortId}${ext}`);
  }

  // One repaint at a time, whoever asks for it (the editor, an agent). A second
  // start waits until the first has its row, and then finds it running.
  let repaintStart = Promise.resolve();

  async function startAiRepaintTask(options) {
    const sourcePath = String(options?.sourcePath || "");
    const prompt = String(options?.prompt || "");
    const providerId = String(options?.provider || "");
    const providerType = String(options?.providerType || "nanobanana");
    if (!sourcePath) {
      throw new Error("Missing source image");
    }
    // The job may outlive the editor, whose copy of a photo it is overwriting
    // would go with it (./heldOriginals.js). Before anything is awaited: the
    // editor can close meanwhile.
    pinRepaintInput(sourcePath);
    const model = String(options?.model || "");
    const isUpscale = providerType === "jimeng" && model === "jimeng_i2i_seed3_tilesr_cvtob";
    if (!prompt.trim() && !isUpscale) {
      throw new Error("Missing prompt");
    }
    // Style reference images: the result should take on their colours and
    // mood. The sidecar sends them to the provider after the photo itself.
    const referencePaths = (Array.isArray(options?.referencePaths) ? options.referencePaths : [])
      .map((p) => String(p || "").trim())
      .filter(Boolean);
    const started = repaintStart.then(() => createAiRepaintJob({ ...options, sourcePath, prompt, providerId, providerType, model, referencePaths }));
    repaintStart = started.catch(() => {});
    return started;
  }

  async function createAiRepaintJob({ sourcePath, prompt, providerId, providerType, model, referencePaths, ...options }) {
    const current = await latestJobStatus("ai_repaint");
    if (current.running) return { ...current, alreadyRunning: true };
    const { apiKey, baseUrl } = await resolveProviderCredentials(providerId, providerType);
    if (!apiKey) {
      throw new Error(`No API token configured for provider.`);
    }
    // The version is of the original and lands next to it. The editor's
    // sourcePath is not always it: the (catalog) preview of a RAW, the version
    // in use. So callers pass outputBasePath = the original's path.
    const originPath = options.outputBasePath || sourcePath;
    const outputPath = options.outputPath || deriveAiRepaintOutputPath(originPath);
    // The sidecar writes the result next to the source; allow the renderer to
    // load it back via media:// (same as editor saves / crops / video proxies).
    // Repaint outputs aren't registered as catalog roots, so without this the
    // before/after compare 403s on the freshly-written file.
    addAllowedMediaDir(path.dirname(outputPath));
    const payload = {
      provider: providerType,
      source_path: sourcePath,
      output_path: outputPath,
      // Whose repaint it is, as the renderer knows the photo: a window that
      // did not start the job (or was closed since) tells by it.
      origin_path: originPath,
      origin_asset_id: options.originAssetId || null,
      prompt,
      aspect_ratio: options.aspectRatio || null,
      image_size: options.resolution ? String(options.resolution).toUpperCase() : null,
      temperature: typeof options.temperature === "number" ? options.temperature : null,
      model,
      // The folder the editor was opened from, when its box is ticked: the
      // job puts the result there (it may finish after the editor closes).
      collection_id: options.collectionId ? String(options.collectionId) : null,
      reference_paths: referencePaths,
    };
    const job = await createJob("ai_repaint", payload);
    launchSidecarJob(jobArgv.aiRepaintJob({
      jobId: job.job_id,
      provider: providerType,
      inputPath: sourcePath,
      outputPath,
      originPath,
      prompt,
      aspectRatio: payload.aspect_ratio,
      imageSize: payload.image_size,
      temperature: payload.temperature,
      model,
      baseUrl,
      apiKey,
      collectionId: payload.collection_id,
      referencePaths,
    }));
    return formatJobStatus(job);
  }

  // Stored provider token → { apiKey, baseUrl } (tokens.js providerCredentials).
  const resolveProviderCredentials = (providerId, providerType) => providerCredentials(providerId, providerType);

  // Text-to-image (handwriting stickers). Output is a sticker source asset, not
  // a photo derivative: it lands in userData/handwriting-cache (already inside
  // the baseline media:// allowlist) keyed by a hash of the generation params,
  // so an identical request returns the cached file without another paid call.
  function handwritingCachePath(params) {
    const key = crypto
      .createHash("sha1")
      .update(JSON.stringify(params))
      .digest("hex");
    return path.join(app.getPath("userData"), "handwriting-cache", `${key}.png`);
  }

  // The cache only ever grows (every Regenerate mints a new seed → new key, and
  // placed stickers are baked to data: URLs, so old entries are never read
  // again). Trim to a byte budget by oldest mtime; cache hits bump mtime so
  // recently reused entries survive. Runs fire-and-forget per generation.
  const HANDWRITING_CACHE_MAX_BYTES = 200 * 1024 * 1024;
  let handwritingTrimRunning = false;
  async function trimHandwritingCache() {
    if (handwritingTrimRunning) return;
    handwritingTrimRunning = true;
    try {
      const dir = path.join(app.getPath("userData"), "handwriting-cache");
      const names = await fs.promises.readdir(dir).catch(() => []);
      const entries = [];
      for (const name of names) {
        if (!name.endsWith(".png")) continue;
        const filePath = path.join(dir, name);
        const stat = await fs.promises.stat(filePath).catch(() => null);
        if (stat) entries.push({ filePath, size: stat.size, mtimeMs: stat.mtimeMs });
      }
      let total = entries.reduce((sum, e) => sum + e.size, 0);
      if (total <= HANDWRITING_CACHE_MAX_BYTES) return;
      entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const entry of entries) {
        if (total <= HANDWRITING_CACHE_MAX_BYTES) break;
        await fs.promises.unlink(entry.filePath).catch(() => {});
        total -= entry.size;
      }
    } finally {
      handwritingTrimRunning = false;
    }
  }

  async function startTextImageTask(options) {
    const prompt = String(options?.prompt || "");
    if (!prompt.trim()) {
      throw new Error("Missing prompt");
    }
    const providerId = String(options?.provider || "");
    const providerType = String(options?.providerType || "nanobanana");
    const model = String(options?.model || "");
    const aspectRatio = options?.aspectRatio || null;
    const imageSize = options?.imageSize ? String(options.imageSize).toUpperCase() : null;
    const quality = options?.quality || null;
    const refImagePath = options?.refImagePath ? String(options.refImagePath) : null;
    // seed lets the UI request several candidates for otherwise identical params
    // without colliding in the cache.
    const seed = Number(options?.seed || 0);

    const outputPath = handwritingCachePath({
      providerType, model, prompt, aspectRatio, imageSize, quality, refImagePath, seed,
    });
    if (fs.existsSync(outputPath)) {
      // Bump recency so the LRU trim keeps entries that still get hits.
      const now = new Date();
      fs.promises.utimes(outputPath, now, now).catch(() => {});
      return {
        ...formatJobStatus(null),
        running: false,
        status: "succeeded",
        progress: 1,
        result: { output_path: outputPath, cached: true },
      };
    }

    const current = await latestJobStatus("text_image");
    if (current.running) {
      return current;
    }
    const { apiKey, baseUrl } = await resolveProviderCredentials(providerId, providerType);
    // Env fallback (dev): the sidecar reads these when no --api-key is passed.
    const envFallback =
      providerType === "openai" ? Boolean(process.env.OPENAI_API_KEY)
      : providerType === "jimeng" ? Boolean(process.env.VOLC_ACCESSKEY && process.env.VOLC_SECRETKEY)
      : providerType === "nanobanana" ? Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)
      : providerType === "ark" ? Boolean(process.env.ARK_API_KEY)
      : false;
    if (!apiKey && providerType !== "mock" && !envFallback) {
      throw new Error("No API token configured for provider.");
    }

    const payload = {
      provider: providerType,
      output_path: outputPath,
      prompt,
      aspect_ratio: aspectRatio,
      image_size: imageSize,
      quality,
      model,
      seed,
    };
    const job = await createJob("text_image", payload);
    launchSidecarJob(jobArgv.textImageJob({
      jobId: job.job_id,
      provider: providerType,
      outputPath,
      prompt,
      aspectRatio,
      imageSize,
      quality,
      model,
      baseUrl,
      refImagePath,
      apiKey,
    }));
    void trimHandwritingCache();
    return formatJobStatus(job);
  }

  return {
    formatJobStatus,
    latestJobStatus,
    createJob,
    listActiveJobsFormatted,
    resumeJob,
    activeRepaintProvider,
    startEnrichmentTask,
    startImportTask,
    startPreviewTask,
    startAiRepaintTask,
    jobLaunch: () => [...launches][0] ?? null,
    semanticLaunch: () => semanticLaunch,
    semanticInUse: () => !!semanticLaunch || semanticWorkers.size > 0,
    startColorsTask, startVisualTask, startLocalOcrTask, startSemanticTask,
    startOrientationTask,
    startWatchedScanTask,
    startVerifyTask,
    startTextImageTask,
    resolveProviderCredentials,
  };
}

module.exports = { PRIORITY, createTaskStarters };
