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
    await expect(clip.getByRole("button", { name: /Search by what photos show/ })).toHaveAttribute("aria-expanded", "false");
    await expect(button(clip, "Import folder…")).toBeHidden();
    const pets = w.getByTestId("pet-model");
    if (!lacks("people")) {
      await expect(w.getByTestId("face-model")).toContainText("ArcFace R100");
      await expect(pets).toContainText("DINOv2 Small · 40 MB");
      const download = button(pets, "Download model");
      await expect(download).toBeEnabled();
      await w.mouse.move(4, 4);
      await expect(download).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(download.locator("svg.lucide-download")).toBeVisible();
      await download.hover();
      await expect(download).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await w.mouse.move(4, 4);
      await expect(w.getByTestId("depth-model")).toContainText("Depth Anything V2 Small");
    } else {
      await expect(pets).toHaveCount(0);
      await expect(w.getByTestId("depth-model")).toHaveCount(0);
    }
    if (process.platform === "win32") await expect(w.getByTestId("text-analysis")).toContainText("RapidOCR");
    if (process.platform === "darwin") await expect(w.getByTestId("text-analysis")).toContainText("Apple Vision");
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    await expect(clip).toContainText("按画面内容搜索");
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
  test.skip(lacks("depth"), "Mac depth only");
  const { app, window: w, userDataDir } = await launchApp({ testName: "depth-settings" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await w.keyboard.press("ControlOrMeta+,");
    await nav(w, "Photo Analysis").click();
    const row = w.getByTestId("depth-model");
    await row.getByRole("button", { name: /Scene depth/ }).click();
    const other = path.join(userDataDir, "Alternate.mlpackage");
    fs.mkdirSync(other);
    await selectFile(app, other);
    await button(row, "Choose depth model…").click();
    await expect(row).toContainText("Alternate.mlpackage");
    await expect(row.getByText("Custom", { exact: true })).toBeVisible();
    await nav(w, "General").click();
    await nav(w, "Photo Analysis").click();
    await row.getByRole("button", { name: /Scene depth/ }).click();
    await button(row, "Use built-in model").click();
    await expect(row).toContainText("Depth Anything V2 Small");
    await expect(row.getByText("Built in", { exact: true })).toBeVisible();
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
    await expect(w.getByTestId("pet-model-needed")).toContainText("Pet recognition files are missing");
    await button(w.getByTestId("pet-model-needed"), "Recognize cats and dogs").click();
    await expect(w.getByTestId("pet-setup")).toContainText("already on for scans in all libraries");
    await w.keyboard.press("Escape");
    await button(w.getByTestId("pet-model-needed"), "Manage models").click();
    const row = w.getByTestId("pet-model");
    await row.getByRole("button", { name: /Pet recognition/ }).click();
    await selectFile(app, __filename);
    await button(row, "Import archive…").click();
    await expect(w.getByRole("alert")).toContainText("Installation failed");
    await expect(button(row, "Download model")).toBeEnabled();
    expect(fs.existsSync(pet.directory(userDataDir))).toBe(false);
    // Left on without its model, it can still be turned off, here in the same
    // row; then there is nothing to switch until the model is back.
    const toggle = row.getByRole("switch");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveCount(0);
    await expect(button(row, "Download model")).toBeEnabled();

    // Its download is drawn as the picture model's is (192). It has to start over.
    await expect(row).toContainText("DINOv2 Small · 40 MB");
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
    await button(row, "Download model").click();
    await expect(row).toContainText("DINOv2 Small · 20 MB / 40 MB");
    await expect(row.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    await app.evaluate(() => globalThis.petDownload.cut());
    await expect(row).toContainText("Download interrupted · 40 MB");
    await expect(row.getByRole("progressbar")).toHaveCount(0);
    await expect(button(row, "Retry")).toBeEnabled();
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
    await row.getByRole("button", { name: /Pet recognition/ }).click();
    await selectFile(app, archive);
    await button(row, "Import archive…").click();
    await expect(button(row, "Remove model")).toBeEnabled();
    const state = await w.evaluate(() => window.mediaWorkspace.getPeopleSettings());
    expect(state.pets).toMatchObject({ enabled: false, activeModelKey: BUNDLED_PET_MODEL_KEY, activeModel: { source: "download" } });
    expect(pet.complete(pet.directory(userDataDir))).toBe(true);
    await expect(row.getByText(/Custom model/)).toHaveCount(0);
    // The row is a switch now, and holds on to the model while it is on.
    const toggle = row.getByRole("switch");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(button(row, "Remove model")).toBeDisabled();
    await expect(w.evaluate(() => window.mediaWorkspace.petModelAction("remove"))).rejects.toThrow(/in use/);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await button(row, "Remove model").click();
    await button(w, "Cancel").click();
    expect(pet.complete(pet.directory(userDataDir))).toBe(true);
    await button(row, "Remove model").click();
    await button(w, "Confirm").click();
    await expect(button(row, "Download model")).toBeVisible();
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
