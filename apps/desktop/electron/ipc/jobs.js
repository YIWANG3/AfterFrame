// Background job IPC — import / enrichment / preview pipelines.
// Each pair: a *-status query that returns the latest job snapshot,
// and a *-start handler that kicks off a new run via the sidecar.

const { withCatalog, jobStatusHandler, requireCatalogPath, catalogRequired } = require("./guard");

function register({
  ipcMain,
  catalog: { state: getCatalogState },
  commands,
  readAppSettings,
  updateAppSettings,
  services,
  tasks: {
    formatJobStatus, latestJobStatus,
    startEnrichmentTask, startPreviewTask, startColorsTask, startVisualTask, startLocalOcrTask, startOrientationTask, startWatchedScanTask, startVerifyTask,
    listActiveJobsFormatted, resumeJob,
  },
}) {
  const guarded = (fallback, fn) => withCatalog(getCatalogState, fallback, fn);
  const status = (jobType) => jobStatusHandler({ getCatalogState, latestJobStatus, formatJobStatus }, jobType);

  // The next import may already be running by the time the window
  // observes a finish. Its toast needs the result of the job that ended.
  const latestImport = status("import");
  ipcMain.handle("workspace:import-status", guarded(() => formatJobStatus(null), async (_event, jobId) => {
    if (!jobId) return latestImport();
    return formatJobStatus(await commands.getJob(jobId));
  }));
  ipcMain.handle("workspace:import-start", (_event, options) => services.pipeline.startImport(options, { fromWindow: true }));

  ipcMain.handle("workspace:enrichment-status", status("enrichment"));
  ipcMain.handle("workspace:enrich-start", () => startEnrichmentTask());

  ipcMain.handle("workspace:preview-status", status("preview"));
  ipcMain.handle("workspace:preview-start", (_event, kind) => startPreviewTask(kind || "preview"));

  // The latest job plus how many photos have colours and how many still
  // need them, for Settings ▸ Library.
  ipcMain.handle("workspace:colors-status", guarded(() => formatJobStatus(null), async () => {
    try {
      const [job, counts] = await Promise.all([latestJobStatus("colors"), commands.colorStatus().catch(() => null)]);
      return { ...job, analyzed: counts?.analyzed || 0, missing: counts?.missing || 0 };
    } catch { return formatJobStatus(null); }
  }));
  ipcMain.handle("workspace:colors-start", (_event, options) => startColorsTask(options || {}));

  ipcMain.handle("workspace:local-ocr-start", (_event, options) => {
    const catalog = requireCatalogPath(getCatalogState);
    if (options?.catalogPath && options.catalogPath !== catalog) throw new Error("Catalog changed");
    return startLocalOcrTask(options, () => {
      if (requireCatalogPath(getCatalogState) !== catalog) throw new Error("Catalog changed");
    });
  });
  ipcMain.handle("workspace:local-ocr-status", guarded(null, async (_event, id) => {
    const job = await commands.getJob(id);
    return job?.job_type === "local_ocr" ? formatJobStatus(job) : null;
  }));
  ipcMain.handle("workspace:clear-local-text", guarded(catalogRequired(), (_event, assetId) => commands.clearLocalText(assetId)));

  // The look-alike index: the latest job plus how many photos have their
  // hash and how many still need one.
  ipcMain.handle("workspace:visual-status", guarded(() => formatJobStatus(null), async () => {
    try {
      const [job, counts] = await Promise.all([latestJobStatus("visual"), commands.visualStatus().catch(() => null)]);
      return { ...job, hashed: counts?.hashed || 0, embedded: counts?.embedded || 0, missing: counts?.missing || 0 };
    } catch { return formatJobStatus(null); }
  }));
  ipcMain.handle("workspace:visual-start", (_event, options) => startVisualTask(options || {}));

  // Settings ▸ Photo Analysis: per analysis the photos done and to do, and its
  // latest job. Search by description has its own (ipc/semantic.js).
  ipcMain.handle("workspace:analysis-status", guarded(null, async () => {
    const catalogPath = requireCatalogPath(getCatalogState);
    const [counts, ...jobs] = await Promise.all([
      commands.analysisStatus(services.people?.indexModels()),
      ...["people_index", "local_ocr", "visual"].map(latestJobStatus),
    ]);
    if (catalogPath !== requireCatalogPath(getCatalogState)) return null;
    const [people, text, visual] = [counts.people, counts.text, counts.visual].map((count, index) => ({ done: 0, total: 0, ...count, job: jobs[index] }));
    return { catalogPath, people, visual, text: { ...text, auto: readAppSettings()?.textRecognition?.autoOnImport === true } };
  }));
  // Read when an import ends (../pipeline.js), as people's autoIndexOnImport.
  ipcMain.handle("workspace:set-text-auto", async (_event, enabled) => {
    await updateAppSettings((settings) => ({
      ...settings, textRecognition: { ...(settings?.textRecognition || {}), autoOnImport: enabled === true },
    }));
  });

  // Reading the shape of older thumbnails (portrait / landscape).
  ipcMain.handle("workspace:orientation-status", status("orientation"));
  ipcMain.handle("workspace:orientation-start", () => startOrientationTask());

  // The catch-up of the watched folders on opening a catalog (tasks.js).
  ipcMain.handle("workspace:watched-scan-status", status("watched_scan"));
  ipcMain.handle("workspace:watched-scan-start", guarded(() => formatJobStatus(null), (_event, dirs) => startWatchedScanTask(dirs)));
  // File ▸ Verify Files (tasks.js). verify-assets (ipc/assets.js) stays for
  // a folder's Sync and the agents' maintain_library.
  ipcMain.handle("workspace:verify-status", status("verify"));
  ipcMain.handle("workspace:verify-start", guarded(() => formatJobStatus(null), (_event, options) => startVerifyTask(options || {})));

  // ── Unified job handling ───────────────────────────────────────────────────
  // All queued/running jobs across every type, formatted for the renderer.
  // A sidecar failure must NOT be swallowed into [] — the renderer's poll reads
  // an empty list as "everything finished" and would fire finish side effects
  // for jobs that are still running, then stop polling. Let it reject so the
  // caller can tell "query failed" apart from "nothing is active".
  ipcMain.handle("workspace:active-jobs", guarded([], async () => {
    const jobs = await listActiveJobsFormatted();
    for (const job of jobs) {
      if (job.jobType === "import") job.queuedChanges = services.pipeline.queuedChanges(job.jobId);
    }
    return jobs;
  }));

  // Cooperative cancel: flags the job; the runner notices at its next
  // progress checkpoint and exits with status='cancelled'.
  ipcMain.handle("workspace:cancel-job", guarded(null, (_event, jobId) => (jobId ? commands.cancelJob(jobId) : null)));

  // People indexing is intentionally cooperative: it checkpoints only after a
  // complete asset so pausing never commits a partial face set. The generic
  // handlers keep the Activity Center future-proof for other resumable jobs.
  ipcMain.handle("workspace:pause-job", guarded(null, (_event, jobId) => (jobId ? commands.pauseJob(jobId) : null)));

  ipcMain.handle("workspace:resume-job", guarded(null, (_event, jobId) => (jobId ? resumeJob(jobId) : null)));
}

module.exports = { register };
