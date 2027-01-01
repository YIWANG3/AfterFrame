const { kindOf } = require("../../shared/formats.mjs");
const model = require("../pictureModel");
const { requireCatalogPath, withCatalog } = require("./guard");

function register({ ipcMain, dialog, shell, getMainWindow, getUserDataPath, catalog: { state }, commands, tasks,
  readCatalogSettings, updateCatalogSettings, services, agentBridge }, fetchFile, stopSearch) {
  const target = model.directory(getUserDataPath());
  void model.removeOld(getUserDataPath());
  const current = () => requireCatalogPath(state);
  let transfer = null;
  let changing = false;
  const preference = (path) => readCatalogSettings?.(path)?.semanticAuto;
  const setAuto = (enabled, path) => updateCatalogSettings(() => ({ semanticAuto: enabled ? { enabled } : null }), path);

  // A thumbnail repaired in the gallery or via MCP has no jobs row. Record
  // the change in its own catalog, even if another one is now on screen.
  async function watchMedia(run, thumbnails) {
    const path = state().currentCatalogPath;
    const result = await run();
    const changed = thumbnails
      ? result?.generated > 0 && thumbnails.some((file) => kindOf(file) === "raw")
      : result?.refreshed > 0;
    if (!path || !changed) return result;
    try {
      if (preference(path)?.enabled) {
        await updateCatalogSettings(({ semanticAuto: auto }) => auto?.enabled
          ? { semanticAuto: { ...auto, media: (auto.media || 0) + 1 } } : {}, path);
      }
      if (state().currentCatalogPath === path) {
        services.pipeline.requestSweep();
        agentBridge.broadcastCatalogChanged("jobs", { jobType: "semantic" });
      }
    } catch (error) {
      console.warn("[semantic] could not schedule updated photos:", error.message);
    }
    return result;
  }

  // The import pipeline serializes sweeps, including in the absence of a window.
  // Acknowledging the source jobs at launch keeps a cancelled or failed pass
  // from relaunching itself. A later import gets a new token.
  async function catchUp() {
    const path = current();
    const pref = preference(path);
    if (!pref?.enabled || changing || tasks.semanticInUse()) return;
    const check = () => {
      if (changing || current() !== path || !preference(path)?.enabled) throw new Error("Catalog or preference changed");
    };
    const info = await commands.semanticStatus(false, true);
    check();
    if (!info.installed || !info.available || !info.sources ||
        info.sources.some((job) => job && ["running", "queued", "paused"].includes(job[1]))) return;
    const token = JSON.stringify([info.sources, pref.media || 0]);
    if (pref.after === token) return;
    const { indexed, total } = await commands.semanticStatus(true);
    check();
    const status = indexed < total ? await tasks.startSemanticTask(check, { auto: true }) : null;
    if (status?.busy) return;
    // A handoff may complete just as the user switches catalogs. Acknowledge
    // the original source, but never announce its job in the new catalog.
    await updateCatalogSettings(({ semanticAuto: auto }) => auto?.enabled
      ? { semanticAuto: { ...auto, after: token } } : {}, path);
    return state().currentCatalogPath === path ? status : null;
  }

  ipcMain.handle("workspace:semantic-status", withCatalog(state, null, async (_event, counts) => {
    const catalogPath = current();
    const info = await commands.semanticStatus(counts === true);
    if (catalogPath !== current()) return null;
    const job = counts ? await tasks.latestJobStatus("semantic") : null;
    if (catalogPath !== current()) return null;
    return { ...info, catalogPath, job, auto: counts && preference(catalogPath)?.enabled === true,
      progress: transfer?.progress ?? null, begun: info.present || !info.files ? 0 : model.begun(target, info) };
  }));
  ipcMain.handle("workspace:semantic-job", withCatalog(state, null, async (_event, id) => {
    const job = await commands.getJob(id);
    return job?.job_type === "semantic" ? tasks.formatJobStatus(job) : null;
  }));
  // The model is downloaded once: who asks while it is coming waits for that.
  let downloading = null;
  ipcMain.handle("workspace:semantic-action", (_event, options) => {
    if (options.action !== "download") return act(options);
    downloading ??= act(options).finally(() => { downloading = null; });
    return downloading;
  });
  async function act({ action, catalogPath, transferId, expectedTotal, jobId }) {
    const check = () => {
      if (current() !== catalogPath) throw new Error("Catalog changed");
    };
    if (action === "cancel" && transferId) {
      if (transfer?.id === transferId && transfer.catalogPath === catalogPath) transfer.controller.abort();
      return;
    }
    check();
    if (action === "cancel") {
      transfer?.controller.abort();
      return;
    }
    if (action === "stop") {
      const job = await tasks.latestJobStatus("semantic");
      check();
      if (job.active && job.jobId === jobId) await commands.cancelJob(jobId);
      return;
    }
    // Analyze this catalog as soon as the model is there, whoever downloads it
    // and however often: the sweep after a download, and the one on opening a
    // catalog, go by the preference.
    if (action === "auto-later") return setAuto(true, catalogPath);
    if (changing) throw new Error("Busy");
    changing = true;
    try {
      // Reserve before the first await. Closing the search while the manifest
      // loads must stop its own download, never a later one started in Settings.
      if (action === "download" || action === "import") {
        transfer = { id: transferId, catalogPath, controller: new AbortController(), progress: 0 };
      }
      const manifest = await commands.semanticStatus(action === "index" && expectedTotal != null);
      check();
      if (transfer?.controller.signal.aborted) return;
      if (action === "source") {
        return await shell.openExternal(model.source(manifest.revision).replace("/resolve/", "/tree/"));
      }
      if (action === "auto-on" || action === "auto-off") {
        const enabled = action === "auto-on";
        if (enabled && (!manifest.installed || !manifest.available)) throw new Error("Model unavailable");
        // An existing pass owns its cancellation. Don't arm an immediate
        // catch-up behind it that would undo the user's Stop action.
        if (enabled && (await tasks.latestJobStatus("semantic")).active) throw new Error("Index in use");
        check();
        await setAuto(enabled, catalogPath);
        check();
        return;
      }
      if (action === "clear") {
        if ((await tasks.latestJobStatus("semantic")).active) throw new Error("Index in use");
        check();
        const result = await commands.clearSemanticIndex();
        if (preference(catalogPath)?.enabled) await setAuto(false, catalogPath);
        return result;
      }
      if (action === "index" && manifest.installed && manifest.available) {
        if (expectedTotal != null && expectedTotal !== manifest.total) return { changed: true };
        if (expectedTotal != null && manifest.indexed >= manifest.total) return { ready: true };
        if (expectedTotal != null) {
          const job = await tasks.latestJobStatus("semantic");
          check();
          if (job.active) return job;
        }
        return await tasks.startSemanticTask(check);
      }
      if (action === "remove" || action === "remove-incomplete") {
        if (action === "remove-incomplete" && (manifest.installed || !manifest.present)) return;
        if ((await tasks.latestJobStatus("semantic")).active) throw new Error("Index in use");
        check();
        if (tasks.semanticInUse()) throw new Error("Model in use");
        // The search's process has the files open, which Windows would not move.
        await stopSearch?.();
        check();
        return await model.remove(target, manifest);
      }
      if (action === "discard") return await model.discard(target, manifest);
      if (manifest.present || !manifest.available || !["download", "import"].includes(action)) throw new Error("Unavailable");
      let folder;
      if (action === "import") {
        const picked = await dialog.showOpenDialog(getMainWindow(), { properties: ["openDirectory"] });
        if (picked.canceled || !picked.filePaths[0] || transfer.controller.signal.aborted) return;
        folder = picked.filePaths[0];
        check();
      }
      const { controller } = transfer;
      try {
        await model.install({
          target, folder, manifest, fetchFile, signal: controller.signal,
          progress: (value) => { transfer.progress = value; },
        });
        return { installed: true };
      } catch (error) {
        if (!controller.signal.aborted) throw error;
      }
    } finally {
      changing = false;
      transfer = null;
      // A sweep may have arrived during a model install or a catalog switch.
      const path = state().currentCatalogPath;
      if (path && preference(path)?.enabled) services.pipeline.requestSweep();
    }
  }
  return { catchUp, watchMedia, cancelTransfer: () => transfer?.controller.abort() };
}

module.exports = { register };
