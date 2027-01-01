// AI Repaint, main-process side (features/repaint/manifest.mjs `electron`):
// the repaint job's start and status, a photo's repaint history, the style
// library (a JSON file under userData/afterframe/) and the picker for style
// reference images. The providers' credentials, preferences and model listing
// are the host's (electron/ipc/ai.js): the editor's handwriting shares them.

const path = require("node:path");
const { changeList, readJsonInUse } = require("../../../electron/settingsStore");
const { applyAiStyleChange } = require("../../../shared/aiStyles.mjs");
const { withCatalog, jobStatusHandler } = require("../../../electron/ipc/guard");

function register({
  app,
  ipcMain,
  commands,
  dialogs,
  catalog: { state: getCatalogState },
  media: { addAllowedMediaDir },
  tasks: { startAiRepaintTask, latestJobStatus, formatJobStatus },
}) {
  function aiStylesPath() {
    return path.join(app.getPath("userData"), "afterframe", "ai-styles.json");
  }

  // One job, for who follows it: rejects when the sidecar fails, as "not
  // known" is no answer to "is it over" (ask again), and an empty status is
  // that there is no such job. Without an id, the latest one.
  const latestRepaint = jobStatusHandler({ getCatalogState, latestJobStatus, formatJobStatus }, "ai_repaint");
  ipcMain.handle("workspace:ai-repaint-status", withCatalog(getCatalogState, () => formatJobStatus(null), async (_event, { jobId } = {}) => {
    if (!jobId) return latestRepaint();
    return formatJobStatus(await commands.getJob(jobId));
  }));

  ipcMain.handle("workspace:ai-repaint-start", (_event, options) => startAiRepaintTask(options));

  ipcMain.handle("workspace:list-repaint-history", async (_event, assetPath) => {
    if (!assetPath) return [];
    return await commands.listRepaintHistory(assetPath);
  });

  // null: none saved yet. Ones that can't be read are an error, as the panel has the built-in ones
  // saved where there are none.
  ipcMain.handle("workspace:get-ai-styles", () => readJsonInUse(aiStylesPath()));

  // Answers the list as it is then; rejects, with the file as it was, where that can't be read.
  ipcMain.handle("workspace:update-ai-styles", (_event, change, builtIn) => (
    changeList(aiStylesPath(), (saved) => applyAiStyleChange(saved, change, builtIn))));

  // Style references: photos whose colours and mood the repaint should take
  // on. Several at once; each goes to the job as --reference, and their
  // folders are allowed through media:// for the panel's thumbnails.
  ipcMain.handle("workspace:pick-repaint-refs", async (event) => {
    const result = await dialogs.showOpenDialogFor(event, {
      title: "Choose reference images",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "heic", "tif", "tiff"] }],
      ...dialogs.pickerStart("repaintReference"),
    });
    if (result.canceled || !result.filePaths.length) return [];
    for (const dir of new Set(result.filePaths.map((p) => path.dirname(p)))) addAllowedMediaDir(dir);
    dialogs.rememberPicker("repaintReference", result.filePaths[0]);
    return result.filePaths;
  });
}

module.exports = { register };
