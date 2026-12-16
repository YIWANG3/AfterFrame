const model = require("../semanticModel");
const { requireCatalogPath, withCatalog } = require("./guard");

function register({ ipcMain, dialog, shell, getMainWindow, getUserDataPath, catalog: { state }, commands, tasks }) {
  const target = model.directory(getUserDataPath());
  const current = () => requireCatalogPath(state);
  let transfer = null;
  let changing = false;

  ipcMain.handle("workspace:semantic-status", withCatalog(state, null, async (_event, counts) => {
    const info = await commands.semanticStatus(counts === true);
    const job = counts ? await tasks.latestJobStatus("semantic") : null;
    return { ...info, job, progress: transfer?.progress ?? null };
  }));
  ipcMain.handle("workspace:semantic-job", withCatalog(state, null, async (_event, id) => {
    const job = await commands.getJob(id);
    return job?.job_type === "semantic" ? tasks.formatJobStatus(job) : null;
  }));
  ipcMain.handle("workspace:semantic-search", async (_event, { catalogPath, query }) => {
    if (current() !== catalogPath) throw new Error("Catalog changed");
    const result = await commands.semanticSearch(query);
    if (current() !== catalogPath) throw new Error("Catalog changed");
    return result;
  });
  ipcMain.handle("workspace:semantic-action", async (_event, { action, catalogPath }) => {
    const check = () => {
      if (current() !== catalogPath) throw new Error("Catalog changed");
    };
    check();
    if (action === "cancel") {
      transfer?.controller.abort();
      return;
    }
    if (changing) throw new Error("Busy");
    changing = true;
    try {
      const manifest = await commands.semanticStatus();
      check();
      if (action === "source") {
        return await shell.openExternal(model.source(manifest.revision).replace("/resolve/", "/tree/"));
      }
      if (action === "clear") return await commands.clearSemanticIndex();
      if (action === "index" && manifest.installed && manifest.available) return await tasks.startSemanticTask(check);
      if (action === "remove") {
        if ((await tasks.latestJobStatus("semantic")).active) throw new Error("Index in use");
        check();
        return await model.remove(target, manifest);
      }
      if (manifest.present || !manifest.available || !["download", "import"].includes(action)) throw new Error("Unavailable");
      let folder;
      if (action === "import") {
        const picked = await dialog.showOpenDialog(getMainWindow(), { properties: ["openDirectory"] });
        if (picked.canceled || !picked.filePaths[0]) return;
        folder = picked.filePaths[0];
        check();
      }
      const controller = new AbortController();
      transfer = { controller, progress: 0 };
      try {
        await model.install({
          target, folder, manifest, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30 * 60_000)]),
          progress: (value) => { transfer.progress = value; },
        });
      } catch (error) {
        if (!controller.signal.aborted) throw error;
      }
    } finally {
      changing = false;
      transfer = null;
    }
  });
}

module.exports = { register };
