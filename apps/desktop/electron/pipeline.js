// What happens around an import, decided in one place (docs/import-pipeline-
// redesign.md §5). Until this, the window did it: when its job poll saw an
// import succeed it started the follow-ups, so an import cancelled half-way,
// one that failed, one that ran while no window was open (an agent's) or
// while the app quit, left its photos without them; and background analysis
// ran on top of imports, every job for itself.
//
// A sweep, run when a job's runner exits, when a catalog opens, and every
// half minute while any job or follow-up is active (an import a previous run
// of the app started can end unseen; once idle the timer disarms until work
// arrives again, docs/review/2026-12-05-前后台资源争用梳理.md C3):
//   1. files arrivals from a sidebar drop and starts the next import in
//      order, whether asked for by a window, a watcher, an agent or the
//      sample catalog;
//   2. while an import runs, pauses the people scan (a core a worker, and an
//      import keeps most of the cores busy), the app's own pause, which it
//      lifts once imports are over (pause_requested 2, db/jobs.py); the
//      user's pause stays theirs, and a scan the user resumes meanwhile is
//      left to run. The automatic colour, look-alike and orientation
//      catch-ups, the check of the watched folders and batch HD previews
//      asked for meanwhile are noted and started then (tasks.js
//      deferUntilImportsEnd);
//   3. follows up the imports that ended (succeeded, cancelled or failed)
//      with photos they added: people and text recognition (Settings → Photo
//      Analysis "after import") and annotation (Settings → AI "after
//      import"). The last two take only the photos those imports added, not
//      every photo of the library without its text or a caption.
//      What it did is written to the import's job row, so each import is
//      followed up once, by whichever run of the app sees it end
//      (db/import_followups.py).
//
// Injected:
//   commands          sidecar verbs (listActiveJobs, pauseJob, pendingImportFollowups, …)
//   tasks             ./tasks.js starters
//   people            ipc/people.js api: startPeopleIndex, resumePeopleIndexJob, canIndex
//   annotation        ipc/annotation.js api: startAnnotationTask, hasProvider, importGrant
//   readAppSettings, getCatalogPath
//   announce(jobId, jobType)  tells the windows a job started (catalog-changed "jobs")

const PEOPLE = "people_index";
const TEXT = "local_ocr";
const SWEEP_EVERY_MS = 30_000;
const SWEEP_SOON_MS = 250;

const isActiveImport = (job) => job.job_type === "import" && (job.status === "queued" || job.status === "running");

function createImportPipeline({
  commands,
  tasks,
  people,
  annotation,
  semantic,
  readAppSettings,
  getCatalogPath,
  readsText = ["darwin", "win32"].includes(process.platform),
  announce = () => {},
  filed = () => {},
  importFailed = () => {},
  log = console,
  sweepEveryMs = SWEEP_EVERY_MS,
  sweepSoonMs = SWEEP_SOON_MS,
}) {
  let queue = [];
  let behind = null;
  let starting = Promise.resolve();
  const filings = new Map();
  const deferred = new Map();
  // Scans the user resumed while an import ran: left to run until imports end.
  const resumedByUser = new Set();
  let sweeping = null;
  let again = false;
  let soon = null;
  let timer = null;
  let timerInterval;
  let running = false;

  function armTimer() {
    if (!running) return;
    // A dropped folder fills at the live grid's pace. Only imports into
    // folders need this while running, even with no window open.
    const interval = filings.size ? Math.min(4000, sweepEveryMs) : sweepEveryMs;
    if (timer && interval === timerInterval) return;
    timerInterval = interval;
    if (timer) clearInterval(timer);
    timer = setInterval(sweepSoon, interval);
    timer.unref?.();
  }

  function disarmTimer() {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  const startDeferred = {
    colors: (options) => tasks.startColorsTask(options),
    visual: (options) => tasks.startVisualTask(options),
    orientation: () => tasks.startOrientationTask(),
    preview: (options) => tasks.startPreviewTask(options.kind || "preview"),
    // Cancelling an import stops what waits behind it (advanceImports): the
    // check too, which would only bring in the rest of the same folder.
    watched_scan: async ({ dirs }) => (
      (await tasks.latestJobStatus("import")).status === "cancelled" ? null : tasks.startWatchedScanTask(dirs)
    ),
  };

  // ── imports ──────────────────────────────────────────────────────────────

  // Checking for a running job and creating its row are two separate
  // sidecar calls. Serialize them with the sweep that takes the next
  // request, so two callers can't both find the lane empty. A switch
  // replaces the queue, invalidating callers still waiting for their turn.
  function inOrder(run) {
    const owner = queue;
    const path = getCatalogPath();
    const check = () => {
      if (queue !== owner || getCatalogPath() !== path) throw new Error("Catalog changed during import.");
    };
    const result = starting.then(() => {
      check();
      return run(check);
    });
    starting = result.catch(() => {});
    return result;
  }

  // A drop also takes photos already in the catalog. Match by path now,
  // during the import, and once more on its own job's exit (also on cancel).
  // Never keep filing those paths during a later, unrelated import.
  async function fileArrivals(targets, check) {
    let added = 0;
    for (const { collectionId, paths, mirror } of targets) {
      try {
        const result = await commands.collectionAddPaths(collectionId, paths, { mirror: Boolean(mirror) });
        added += result?.added || 0;
      } catch (error) {
        // The user may have deleted the target folder during import.
        log.warn?.("[pipeline] filing imported photos failed:", error?.message || error);
      }
      check();
    }
    if (added) filed();
  }

  async function tryStart(options, check, grant) {
    const status = await tasks.startImportTask(options, check, grant);
    check();
    behind = status.jobId;
    if (!status.busy && options.fileInto?.length) filings.set(status.jobId, options.fileInto);
    return status;
  }

  function startImport(options, { fromWindow = false } = {}) {
    const owner = queue;
    // Opting in during a long import must never include its queued folders.
    const grant = annotation?.importGrant?.();
    return inOrder(async (check) => {
      if (fromWindow && options.catalogPath && options.catalogPath !== getCatalogPath()) return null;
      if (options.fileInto?.length) await fileArrivals(options.fileInto, check);
      // During the gap between a runner exiting and its sweep, don't
      // let a new arrival jump past folders that are already waiting.
      const status = queue.length ? { jobId: behind, busy: true } : await tryStart(options, check, grant);
      if (!status.busy) return status;
      // Each request keeps its own roots, mode, folders and tombstone
      // policy. A watcher must never change a manual re-import into auto.
      queue.push({ options, fromWindow, grant });
      armTimer();
      return { ...status, queued: true, queuedImports: queue.length };
    }).catch((error) => {
      // A window that switched catalogs has no use for the old reply.
      // An agent awaiting the result still needs an explicit failure.
      if (fromWindow && owner !== queue) return null;
      throw error;
    });
  }

  function queuedChanges(jobId) {
    if (jobId !== behind || !queue.length) return null;
    return queue.reduce((counts, { options }) => ({
      media: counts.media + (options.imageDirs?.length || 0),
      sources: counts.sources + (options.rawDirs?.length || 0),
    }), { media: 0, sources: 0 });
  }

  async function advanceImports(check) {
    let active = await commands.listActiveJobs();
    check();
    for (const [jobId, targets] of filings) {
      await fileArrivals(targets, check);
      if (!active.some((job) => job.job_id === jobId)) filings.delete(jobId);
    }
    if (active.some(isActiveImport) || !queue.length) return active;

    // As before, cancelling an import stops the window's queued changes
    // too. An independent request an agent was promised stays queued.
    const previous = await commands.getJob(behind);
    check();
    if (previous?.status === "cancelled") {
      for (let i = queue.length - 1; i >= 0; --i) {
        if (queue[i].fromWindow) queue.splice(i, 1);
      }
    }
    while (queue.length) {
      let status;
      try {
        status = await tryStart(queue[0].options, check, queue[0].grant);
      } catch (error) {
        check();
        // A rejected request must not strand the ones behind it.
        queue.shift();
        log.warn?.("[pipeline] queued import failed to start:", error?.message || error);
        importFailed();
        continue;
      }
      if (!status.busy) {
        queue.shift();
        announce(status.jobId, "import");
      }
      active = await commands.listActiveJobs();
      check();
      break;
    }
    return active;
  }

  function importStarted() {
    sweepSoon();
  }

  function deferUntilImportsEnd(type, options) {
    if (startDeferred[type]) {
      const dirs = [...(deferred.get(type)?.dirs || []), ...(options?.dirs || [])];
      deferred.set(type, { ...(options || {}), ...(dirs.length ? { dirs } : {}) });
      armTimer();
    }
  }

  function jobResumed(jobId) {
    if (jobId) resumedByUser.add(String(jobId));
  }

  // ── the sweep ────────────────────────────────────────────────────────────

  function sweepSoon() {
    if (soon) return;
    soon = setTimeout(() => {
      soon = null;
      void sweep();
    }, sweepSoonMs);
    soon.unref?.();
  }

  // One sweep at a time; asked for during one, it runs again after.
  function sweep() {
    if (sweeping) {
      again = true;
      return sweeping;
    }
    const owner = queue;
    sweeping = (async () => {
      try {
        do {
          again = false;
          await sweepOnce();
        } while (again && owner === queue);
      } catch (error) {
        log.warn?.("[pipeline] sweep failed:", error?.message || error);
      } finally {
        if (owner === queue) sweeping = null;
      }
    })();
    return sweeping;
  }

  async function sweepOnce() {
    if (!getCatalogPath()) {
      disarmTimer();
      return;
    }
    const owner = queue;
    const catalogPath = getCatalogPath();
    const check = () => {
      if (owner !== queue || catalogPath !== getCatalogPath()) throw new Error("Catalog changed during follow-up");
    };
    let active = await inOrder(advanceImports);
    check();
    const importing = active.some(isActiveImport);

    if (importing) {
      for (const job of active) {
        if (job.job_type !== PEOPLE || job.cancel_requested || resumedByUser.has(job.job_id)) continue;
        if (job.status === "running" || job.status === "queued") {
          await commands.pauseJob(job.job_id, { forImport: true });
          check();
        }
      }
    } else {
      resumedByUser.clear();
      let startedAny = false;
      for (const job of active) {
        if (job.job_type === PEOPLE && job.status === "paused" && job.paused_for_import && !job.cancel_requested) {
          const resumed = await people.resumePeopleIndexJob(job.job_id);
          check();
          announce(resumed?.jobId || job.job_id, PEOPLE);
          startedAny = true;
        }
      }
      for (const [type, options] of [...deferred]) {
        deferred.delete(type);
        const status = await startDeferred[type](options);
        check();
        if (status?.jobId && status.running) announce(status.jobId, type);
        startedAny = true;
      }
      if (startedAny) active = await commands.listActiveJobs();
      check();
    }

    const pendingLeft = await followUp(active, importing, catalogPath, check);
    check();
    if (semantic && !importing && !queue.length && !active.some((job) =>
      ["import", "preview", "watched_scan", "semantic"].includes(job.job_type))) {
      try {
        const status = await semantic.catchUp();
        check();
        if (status?.jobId) announce(status.jobId, "semantic");
      } catch (error) {
        check();
        log.warn?.("[pipeline] semantic update failed:", error?.message || error);
      }
    }
    if (active.length > 0 || pendingLeft || queue.length > 0 || filings.size || deferred.size > 0) armTimer();
    else disarmTimer();
  }

  // The ended imports' people scan, text recognition and annotation. One scan covers them all
  // (it takes every photo not yet analyzed), once no import runs and no scan
  // is under way: a running one made its list when it started and won't see
  // these photos. One annotation job takes all their photos. What can't
  // start yet is left unrecorded and tried on the next sweep.
  async function followUp(active, importing, catalogPath, check) {
    const pending = await commands.pendingImportFollowups();
    check();
    if (!pending.length) return false;
    const settings = readAppSettings() || {};
    const marks = new Map(pending.map((item) => [item.job_id, {}]));
    const withPhotos = pending.filter((item) => item.new_assets > 0);
    for (const item of pending) {
      if (item.new_assets > 0) continue;
      const mark = marks.get(item.job_id);
      if (!item.followups.people) mark.people = "none";
      if (!item.followups.text) mark.text = "none";
      if (!item.followups.annotation) mark.annotation = "none";
    }

    const forPeople = withPhotos.filter((item) => !item.followups.people);
    if (forPeople.length) {
      let state = null;
      if (!settings.peopleRecognition?.autoIndexOnImport || !people?.canIndex?.()) {
        state = "off";
      } else if (!importing && !active.some((job) => job.job_type === PEOPLE)) {
        try {
          const started = await people.startPeopleIndex({ auto: true });
          check();
          announce(started?.jobId, PEOPLE);
          state = "started";
        } catch (error) {
          check();
          log.warn?.("[pipeline] people scan after import failed to start:", error?.message || error);
          state = "failed";
        }
      }
      if (state) for (const item of forPeople) marks.get(item.job_id).people = state;
    }

    const forText = withPhotos.filter((item) => !item.followups.text);
    if (forText.length) {
      let state = null;
      if (!settings.textRecognition?.autoOnImport || !readsText) {
        state = "off";
      } else if (!importing && !active.some((job) => job.job_type === TEXT)) {
        try {
          const started = await tasks.startLocalOcrTask({ importJobIds: forText.map((item) => item.job_id), auto: true }, check);
          check();
          if (!started?.busy) {
            announce(started?.jobId, TEXT);
            state = "started";
          }
        } catch (error) {
          check();
          log.warn?.("[pipeline] text recognition after import failed to start:", error?.message || error);
          state = "failed";
        }
      }
      if (state) for (const item of forText) marks.get(item.job_id).text = state;
    }

    check();
    const annotationGrant = annotation?.importGrant?.();
    const forAnnotation = withPhotos.filter((item) => {
      if (item.followups.annotation) return false;
      if (annotationGrant && item.annotation_grant === annotationGrant) return true;
      marks.get(item.job_id).annotation = "off";
      return false;
    });
    if (forAnnotation.length) {
      let state = null;
      const available = await annotation.hasProvider();
      check();
      if (!available || annotation.importGrant() !== annotationGrant) {
        state = "off";
      } else if (!active.some((job) => job.job_type === "annotation")) {
        const importJobIds = forAnnotation.map((item) => item.job_id);
        const count = Number((await commands.annotationCount({ importJobIds }))?.count || 0);
        check();
        if (count === 0) {
          state = "none";
        } else {
          try {
            const started = await annotation.startAnnotationTask({
              scope: "import", importJobIds, onlyMissing: true, auto: true, catalogPath, annotationGrant,
            });
            check();
            if (!started?.busy) {
              announce(started?.jobId, "annotation");
              state = "started";
            }
          } catch (error) {
            check();
            log.warn?.("[pipeline] annotation after import failed to start:", error?.message || error);
            state = "failed";
          }
        }
      }
      if (state) for (const item of forAnnotation) marks.get(item.job_id).annotation = state;
    }

    check();
    let pendingLeft = false;
    for (const item of pending) {
      const mark = marks.get(item.job_id);
      const done = ["people", "text", "annotation"].every((kind) => mark[kind] || item.followups[kind]);
      if (!done) pendingLeft = true;
      if (!Object.keys(mark).length) continue;
      await commands.markImportFollowups(item.job_id, { ...mark, done });
      check();
    }
    return pendingLeft;
  }

  // ── life cycle ───────────────────────────────────────────────────────────

  function start() {
    running = true;
    sweepSoon();
  }

  function stop() {
    running = false;
    disarmTimer();
    if (soon) clearTimeout(soon);
    soon = null;
  }

  // What was queued or noted belongs to the catalog it was asked for in.
  function catalogChanged() {
    queue = [];
    // A long import in the old catalog owns its own promise chain. Queued
    // operations on it fail their owner check. The new catalog can start now.
    starting = Promise.resolve();
    sweeping = null;
    again = false;
    behind = null;
    filings.clear();
    deferred.clear();
    resumedByUser.clear();
    sweepSoon();
  }

  return {
    startImport,
    runCatalogImport: (run) => inOrder(async (check) => {
      if (queue.length || (await commands.listActiveJobs()).some(isActiveImport)) return { error: "busy" };
      check();
      try {
        const result = await run();
        check();
        return result;
      } finally { sweepSoon(); }
    }),
    queuedChanges,
    importStarted,
    deferUntilImportsEnd,
    jobResumed,
    requestSweep: sweepSoon,
    jobExited: sweepSoon,
    catalogChanged,
    sweep,
    start,
    stop,
    queuedImports: () => queue.length,
  };
}

module.exports = { createImportPipeline };
