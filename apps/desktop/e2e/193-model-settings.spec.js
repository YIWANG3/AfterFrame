// Settings ▸ Photo Analysis: each local model sits with the feature that needs
// it. Visiting it must not install
// anything. The model is shared across catalogs, recognition stays opt-in.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { launchApp, closeApp, galleryCards, lacks } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const pet = require("../electron/petDownload");
const { BUNDLED_DINOV2_SMALL: model, BUNDLED_PET_MODEL_KEY } = require("../electron/petModel");

const archive = path.resolve(__dirname, "../native/.cache", path.basename(model.archive_url));
const nav = (w, name) => w.getByRole("navigation", { name: "Settings" }).getByRole("button", { name, exact: true });
const button = (w, name) => w.getByRole("button", { name, exact: true });

async function selectFile(app, file) {
  await app.evaluate(({ dialog }, selected) => {
    dialog.showOpenDialog = async () => ({ canceled: !selected, filePaths: selected ? [selected] : [] });
  }, file);
}

test("Photo Analysis lists only supported models and leaves optional files untouched", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "model-list", peopleModel: "stub" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await w.keyboard.press("ControlOrMeta+,");
    await nav(w, "Photo Analysis").click();
    const clip = w.getByTestId("semantic-model");
    await expect(clip).toBeVisible();
    // What there is to do with a model is in its feature's row, in view.
    const { available } = await w.evaluate(() => window.mediaWorkspace.semanticStatus(false));
    for (const name of ["Download 1.54 GB", "View source", "Import from file…"]) await expect(button(clip, name)).toHaveCount(available ? 1 : 0);
    const pets = w.getByTestId("pet-model");
    if (!lacks("people")) {
      await expect(w.getByTestId("people-analysis")).toContainText("Comes with the app · 125 MB");
      const download = button(pets, "Download 40 MB");
      await expect(download).toBeEnabled();
      await expect(download.locator("svg.lucide-download")).toBeVisible();
    } else {
      await expect(pets).toHaveCount(0);
    }
    const depth = w.getByTestId("depth-model");
    if (!lacks("depth")) {
      await expect(depth).toContainText("Comes with the app");
      // One of the user's own is a Core ML model: there is no choosing on Windows.
      await expect(button(depth, "Use another…")).toHaveCount(process.platform === "darwin" ? 1 : 0);
    } else {
      await expect(depth).toHaveCount(0);
    }
    if (process.platform !== "linux") await expect(w.getByTestId("text-analysis")).toBeVisible();
    // By what they are for: the models' own names are nowhere.
    const pane = w.locator("[data-settings-overlay]");
    const names = /SigLIP|DINOv2|ArcFace|Depth Anything|RapidOCR|Apple Vision|index/i;
    await expect(pane).not.toContainText(names);
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    await expect(clip).toContainText("画面内容");
    await expect(pane).not.toContainText(names);
    await expect(pane).not.toContainText("索引");
    const shots = process.env.AF_MODEL_SHOTS;
    if (shots) {
      for (const theme of ["light", "dark"]) {
        await w.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await w.screenshot({ path: path.join(shots, "models-" + theme + ".png"), animations: "disabled" });
      }
    }
    await w.keyboard.press("Escape");
    await w.keyboard.press("ControlOrMeta+,");
    await expect(clip).toBeVisible();
    // Settings left on a tab that no longer exists opens on the one it became.
    for (const old of ["models", "people"]) {
      await w.keyboard.press("Escape");
      await expect(clip).toHaveCount(0);
      await w.evaluate((id) => localStorage.setItem("afterframe.pref.settings.tab", JSON.stringify(id)), old);
      await w.keyboard.press("ControlOrMeta+,");
      await expect(clip).toBeVisible();
    }
    expect(fs.existsSync(pet.directory(userDataDir))).toBe(false);
    expect(fs.existsSync(require("../electron/pictureModel").directory(userDataDir))).toBe(false);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("depth selection can be changed and reset without modifying the chosen file", async () => {
  test.skip(process.platform !== "darwin" || lacks("depth"), "Only a Core ML model can be chosen");
  const { app, window: w, userDataDir } = await launchApp({ testName: "depth-settings" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await w.keyboard.press("ControlOrMeta+,");
    await nav(w, "Photo Analysis").click();
    const row = w.getByTestId("depth-model");
    const other = path.join(userDataDir, "Alternate.mlpackage");
    fs.mkdirSync(other);
    await selectFile(app, other);
    await button(row, "Use another…").click();
    await expect(row).toContainText("Alternate.mlpackage");
    await expect(row).toContainText("Your own");
    await nav(w, "General").click();
    await nav(w, "Photo Analysis").click();
    await button(row, "Use the app’s own").click();
    await expect(row).toContainText("Comes with the app");
    await expect(button(row, "Use the app’s own")).toHaveCount(0);
    expect(fs.existsSync(other)).toBe(true);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a missing pet model links to setup, rejects a bad archive, and never blocks face analysis", async () => {
  test.skip(lacks("people"), "Mac recognition only");
  const { app, window: w, userDataDir } = await launchApp({ testName: "pet-upgrade", peopleModel: "stub" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await w.evaluate(() => window.mediaWorkspace.setPetsEnabled(true));
    await w.getByRole("navigation").first().getByRole("button", { name: "People & Pets", exact: true }).click();
    await expect(button(w, "Scan").first()).toBeEnabled();
    await expect(w.getByTestId("pet-model-needed")).toContainText("The files for cats and dogs are missing");
    await button(w.getByTestId("pet-model-needed"), "Recognize cats and dogs").click();
    await expect(w.getByTestId("pet-setup")).toContainText("already on for scans in all libraries");
    await w.keyboard.press("Escape");
    await button(w.getByTestId("pet-model-needed"), "Manage models").click();
    const row = w.getByTestId("pet-model");
    await selectFile(app, __filename);
    await button(row, "Import from file…").click();
    await expect(w.getByRole("alert")).toContainText("Import didn’t finish");
    await expect(button(row, "Download 40 MB")).toBeEnabled();
    expect(fs.existsSync(pet.directory(userDataDir))).toBe(false);
    // Left on without its model, it can still be turned off, here in the same
    // row; then there is nothing to switch until the model is back.
    const toggle = row.getByRole("switch");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveCount(0);
    await expect(button(row, "Download 40 MB")).toBeEnabled();

    // Its download is drawn as the picture model's is (192). It has to start over.
    await app.evaluate(({ ipcMain }) => {
      const real = ipcMain._invokeHandlers.get("workspace:get-people-settings");
      const mock = globalThis.petDownload = { progress: null };
      ipcMain.removeHandler("workspace:get-people-settings");
      ipcMain.handle("workspace:get-people-settings", async (e) => {
        const current = await real(e);
        current.pets.download.progress = mock.progress;
        return current;
      });
      ipcMain.removeHandler("workspace:pet-model-action");
      ipcMain.handle("workspace:pet-model-action", () => {
        mock.progress = 0.5;
        return new Promise((_, reject) => { mock.cut = () => { mock.progress = null; reject(new Error("socket hang up")); }; });
      });
    });
    await button(row, "Download 40 MB").click();
    await expect(row).toContainText("Downloading 20 MB / 40 MB");
    await expect(row.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    await app.evaluate(() => globalThis.petDownload.cut());
    await expect(row).toContainText("Download interrupted");
    await expect(row.getByRole("progressbar")).toHaveCount(0);
    await expect(button(row, "Try again")).toBeEnabled();
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("official offline import preserves the old key, protects an enabled model and requires removal confirmation", async () => {
  test.skip(lacks("people") || !fs.existsSync(archive), "needs the pinned pet archive (npm run fetch:models -- pet)");
  const { app, window: w, userDataDir } = await launchApp({ testName: "pet-offline", peopleModel: "stub" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await w.keyboard.press("ControlOrMeta+,");
    await nav(w, "Photo Analysis").click();
    const row = w.getByTestId("pet-model");
    await selectFile(app, archive);
    await button(row, "Import from file…").click();
    await expect(button(row, "Remove")).toBeEnabled();
    // The size the download said.
    await expect(row).toContainText("Uses 40 MB");
    const state = await w.evaluate(() => window.mediaWorkspace.getPeopleSettings());
    expect(state.pets).toMatchObject({ enabled: false, activeModelKey: BUNDLED_PET_MODEL_KEY, activeModel: { source: "download" } });
    expect(pet.complete(pet.directory(userDataDir))).toBe(true);
    await expect(row).not.toContainText("license");
    // The row is a switch now, and holds on to the model while it is on.
    const toggle = row.getByRole("switch");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(w.evaluate(() => window.mediaWorkspace.petModelAction("remove"))).rejects.toThrow(/in use/);
    // Removing it says what to do first, and asks once that is done.
    const asked = row.getByRole("group", { name: /Remove from this computer/ });
    await button(row, "Remove").click();
    await expect(row).toContainText("Turn off Detect first");
    await expect(asked).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await button(asked, "Cancel").click();
    await expect(asked).toHaveCount(0);
    expect(pet.complete(pet.directory(userDataDir))).toBe(true);
    await button(row, "Remove").click();
    await button(asked, "Remove").click();
    await expect(button(row, "Download 40 MB")).toBeVisible();
    expect(fs.existsSync(pet.directory(userDataDir))).toBe(false);
    expect(fs.existsSync(archive)).toBe(true);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("People offers one local pet scan, cancels or retries setup and leaves future scans alone", async () => {
  test.skip(lacks("people"), "Recognition requires the Mac helper");
  const { app, window: w, userDataDir, catalogDir } = await launchApp({ testName: "pets-once", peopleModel: "stub" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await app.evaluate(({ ipcMain }) => {
      const settings = ipcMain._invokeHandlers.get("workspace:get-people-settings");
      const mock = globalThis.petTest = { actions: [], scans: [], progress: null };
      ipcMain.removeHandler("workspace:get-people-settings");
      ipcMain.handle("workspace:get-people-settings", async (e) => {
        const current = await settings(e);
        if (mock.ready) {
          current.pets.activeModelKey = "test-model";
          current.pets.activeModel = { available: true };
        }
        current.pets.download.progress = mock.progress;
        return current;
      });
      ipcMain.removeHandler("workspace:pet-model-action");
      ipcMain.handle("workspace:pet-model-action", (_, { action }) => {
        mock.actions.push(action);
        if (action === "cancel") {
          mock.progress = null;
          mock.finish();
        }
        if (action === "import") throw new Error("invalid test file");
        if (action === "download" && mock.actions.length === 4) throw new Error("ENOSPC");
        if (action === "download") {
          if (mock.actions.length === 1) {
            mock.progress = 0.3;
            return new Promise((resolve) => { mock.finish = resolve; });
          }
          mock.ready = true;
          return { installed: true };
        }
      });
      ipcMain.removeHandler("workspace:people-index-start");
      ipcMain.handle("workspace:people-index-start", (_, opts) => {
        mock.scans.push(opts);
        return { status: "succeeded", active: false, result: { pets: 0 } };
      });
    });
    await w.getByRole("navigation").first().getByRole("button", { name: "People & Pets", exact: true }).click();
    const entry = w.getByTestId("pet-recognition");
    await expect(entry).toContainText("people only");
    const dialog = w.getByTestId("pet-setup");
    const open = button(entry, "Recognize cats and dogs");
    await open.click();
    await expect(dialog).toContainText("40 MB");
    await expect(dialog).toContainText("Photos stay on this device");
    await expect(dialog).toContainText("this scan only");
    const shot = process.env.AF_PET_SHOTS;
    if (shot) {
      await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
      await expect(dialog).toContainText("只在本机处理");
      for (const theme of ["light", "dark"]) {
        await w.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await w.screenshot({ path: path.join(shot, "pets-" + theme + ".png"), animations: "disabled" });
      }
      await w.evaluate(() => window.__afterframeTest.setLocale("en"));
    }
    await w.keyboard.press("Escape");
    expect(await app.evaluate(() => globalThis.petTest.actions)).toEqual([]);
    await open.click();
    await button(dialog, "Download and scan").click();
    await expect(dialog).toContainText("30%");
    await expect(dialog).toContainText("12 MB / 40 MB");
    await expect(dialog.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "30");
    await button(dialog, "Cancel").click();
    await expect(dialog).toHaveCount(0);
    await open.click();
    await button(dialog, "Use offline file…").click();
    await expect(dialog.getByRole("alert")).toContainText("offline file");
    await button(dialog, "Download and scan").click();
    await expect(dialog.getByRole("alert")).toContainText("Not enough disk space");
    expect(await app.evaluate(() => globalThis.petTest.scans)).toEqual([]);
    await button(dialog, "Download and scan").click();
    await expect(dialog).toHaveCount(0);
    expect(await app.evaluate(() => globalThis.petTest.scans)).toEqual([{ catalogPath: catalogDir, includePetsOnce: true }]);
    await open.click();
    await expect(button(dialog, "Scan this library")).toBeEnabled();
    await expect(dialog).not.toContainText("40 MB");
    await w.keyboard.press("Escape");
    await w.getByTestId("people-scan").click();
    await expect.poll(() => app.evaluate(() => globalThis.petTest.scans)).toEqual([
      { catalogPath: catalogDir, includePetsOnce: true }, { catalogPath: catalogDir, includePetsOnce: false },
    ]);
    expect(await app.evaluate(() => globalThis.petTest.actions)).toEqual(["download", "cancel", "import", "download", "download"]);
    expect(await w.evaluate(() => window.mediaWorkspace.getPeopleSettings())).toMatchObject({
      pets: { enabled: false }, autoIndexOnImport: false,
    });
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("repairing incomplete pet files requires a separate confirmation and starts no scan", async () => {
  test.skip(lacks("people"), "Recognition requires the Mac helper");
  const { app, window: w, userDataDir } = await launchApp({ testName: "pets-incomplete", peopleModel: "stub" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    const files = pet.directory(userDataDir);
    fs.mkdirSync(files, { recursive: true });
    await w.getByRole("navigation").first().getByRole("button", { name: "People & Pets", exact: true }).click();
    await button(w, "Recognize cats and dogs").click();
    const dialog = w.getByTestId("pet-setup");
    await button(dialog, "Remove incomplete files").click();
    await expect(dialog).toContainText("for all libraries");
    await w.keyboard.press("Escape");
    expect(fs.existsSync(files)).toBe(true);
    await button(w, "Recognize cats and dogs").click();
    await button(dialog, "Remove incomplete files").click();
    await button(dialog, "Remove incomplete files").click();
    await expect(button(dialog, "Use offline file…")).toBeEnabled();
    expect(fs.existsSync(files)).toBe(false);
    expect((await w.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus())).active).toBe(false);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a completed pet download can be shared after switching libraries, the scan requires a new decision", async () => {
  test.skip(lacks("people"), "Recognition requires the Mac helper");
  const { app, window: w, userDataDir, catalogDir } = await launchApp({ testName: "pets-switch", peopleModel: "stub" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    const other = path.join(userDataDir, "Second.afcatalog");
    fs.mkdirSync(other);
    sqlite(path.join(catalogDir, "catalog.sqlite3"), `VACUUM INTO '${path.join(other, "catalog.sqlite3").replaceAll("'", "''")}'`);
    await app.evaluate(({ ipcMain }, next) => {
      const settings = ipcMain._invokeHandlers.get("workspace:get-people-settings");
      const mock = globalThis.switchPet = { actions: [], scans: [] };
      ipcMain.removeHandler("workspace:pick-catalog");
      ipcMain.handle("workspace:pick-catalog", () => next);
      ipcMain.removeHandler("workspace:get-people-settings");
      ipcMain.handle("workspace:get-people-settings", async (e) => {
        const state = await settings(e);
        if (mock.ready) state.pets.activeModel = { available: true };
        return state;
      });
      ipcMain.removeHandler("workspace:pet-model-action");
      ipcMain.handle("workspace:pet-model-action", async (_, { action, catalogPath }) => {
        mock.actions.push([action, catalogPath]);
        if (action === "download") {
          await new Promise((resolve) => { mock.finish = resolve; });
          mock.ready = true;
          return { installed: true };
        }
      });
      ipcMain.removeHandler("workspace:people-index-start");
      ipcMain.handle("workspace:people-index-start", (_, opts) => {
        mock.scans.push(opts);
        return { busy: true };
      });
    }, other);
    const people = button(w.getByRole("navigation").first(), "People & Pets");
    await people.click();
    await button(w, "Recognize cats and dogs").click();
    const dialog = w.getByTestId("pet-setup");
    await button(dialog, "Download and scan").click();
    await expect(dialog.getByRole("progressbar")).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("workspace:menu-action", "catalog:open"));
    await expect.poll(() => w.evaluate(async () => (await window.mediaWorkspace.getInfo()).catalogPath)).toBe(other);
    await expect(dialog).toHaveCount(0);
    await app.evaluate(() => globalThis.switchPet.finish());
    await people.click();
    await button(w, "Recognize cats and dogs").click();
    await expect(button(dialog, "Scan this library")).toBeEnabled();
    await expect(dialog).not.toContainText("40 MB");
    expect(await app.evaluate(() => globalThis.switchPet.actions)).toEqual([["download", catalogDir], ["cancel", catalogDir]]);
    expect(await app.evaluate(() => globalThis.switchPet.scans)).toEqual([]);
    await button(dialog, "Scan this library").click();
    await expect(dialog.getByRole("alert")).toContainText("Another scan");
    expect(await app.evaluate(() => globalThis.switchPet.scans)).toEqual([{ catalogPath: other, includePetsOnce: true }]);
  } finally {
    await closeApp(app, userDataDir);
  }
});
