// #559. Use one preset across the desktop export actions, with the buttons
// and with the Lightroom Classic shortcut. Stub only the native pickers.
// All originals we write next to are generated in the temporary user data.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, galleryCards } = require("./helpers/app");

sharp.cache(false);

async function fixedFolder(ctx) {
  const { app, window: w, userDataDir } = ctx;
  const out = path.join(fs.realpathSync.native(userDataDir), "Photo Exports");
  fs.mkdirSync(out);
  await app.evaluate(({ dialog }, folder) => {
    globalThis.__exportDialogs = [];
    dialog.showOpenDialog = async () => {
      globalThis.__exportDialogs.push("folder");
      return { canceled: false, filePaths: [folder] };
    };
    dialog.showSaveDialog = async () => {
      globalThis.__exportDialogs.push("save");
      return { canceled: true };
    };
  }, out);
  await w.keyboard.press("ControlOrMeta+,");
  const settings = w.locator("[data-settings-overlay]");
  await settings.getByRole("button", { name: "Export", exact: true }).click();
  await settings.getByRole("button", { name: "New preset" }).click();
  await settings.getByLabel("Preset name").fill("Prints");
  await settings.getByLabel("Destination").selectOption("fixed");
  await expect(settings.getByText(out, { exact: true })).toBeVisible();
  await settings.getByLabel("File format").selectOption("png");
  await w.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  return out;
}

// At the smallest window size a completed export's 20-second notification
// covers the Split button or the next preset control.
async function dismissResults(w) {
  const dismiss = w.getByTestId("toast-card").getByRole("button", { name: "Dismiss" });
  while (await dismiss.count()) await dismiss.first().click({ timeout: 2_000 }).catch(() => {});
}

const exportKey = "ControlOrMeta+Shift+e";
const picker = (w) => w.getByRole("combobox", { name: "Export preset", exact: true });
async function registered(w, file, format) {
  await expect.poll(() => w.evaluate(
    (p) => window.mediaWorkspace.getAssetDetail(p).then((d) => d?.image_path ?? null, () => null), file,
  ), { timeout: 30_000 }).toBe(file);
  expect((await sharp(file).metadata()).format).toBe(format);
}

test("Save As and Split share an export folder, keep existing files and report a disconnected folder", async () => {
  const ctx = await launchApp({ testName: "export-preset-editor" });
  const { app, window: w, userDataDir } = ctx;
  try {
    await galleryCards(w).first().waitFor();
    const out = await fixedFolder(ctx);
    const source = path.join(fs.realpathSync.native(userDataDir), "panorama.jpg");
    await sharp({ create: { width: 1200, height: 480, channels: 3, background: "#238cdb" } }).jpeg().toFile(source);
    await w.reload();
    await galleryCards(w).first().waitFor();
    await w.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), source);
    await w.evaluate((p) => window.__afterframeTest.openEditor(p), source);
    await waitForEditor(w, { preview: true });
    await expect(picker(w).locator("option:checked")).toHaveText("Prints");
    const saveAs = w.getByRole("button", { name: "Save As…", exact: true });
    const existing = path.join(out, "panorama_edited.png");
    fs.writeFileSync(existing, "keep this");
    await saveAs.click();
    await registered(w, path.join(out, "panorama_edited 2.png"), "png");
    expect(fs.readFileSync(existing, "utf8")).toBe("keep this");
    await expect(saveAs).toBeEnabled();
    await w.keyboard.press(exportKey);
    await registered(w, path.join(out, "panorama_edited 3.png"), "png");
    await expect(saveAs).toBeEnabled();
    await dismissResults(w);
    await w.getByTestId("tool-split").click();
    const split = w.getByTestId("split-export");
    await split.click();
    await registered(w, path.join(out, "panorama_split_01.png"), "png");
    await registered(w, path.join(out, "panorama_split_02.png"), "png");
    await expect(split).toBeEnabled({ timeout: 15_000 });
    await w.keyboard.press(exportKey);
    await registered(w, path.join(out, "panorama_split_01 2.png"), "png");
    await registered(w, path.join(out, "panorama_split_02 2.png"), "png");
    await expect(split).toBeEnabled();
    expect(fs.existsSync(path.join(out, "panorama_edited 4.png"))).toBe(false);
    await dismissResults(w);
    await w.getByTestId("tool-crop").click();
    // Point the preset at a fresh folder and take that one away: Windows
    // may still have open handles to the previous outputs.
    const missing = path.join(userDataDir, "detached");
    fs.mkdirSync(missing);
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => {
        globalThis.__exportDialogs.push("folder");
        return { canceled: false, filePaths: [dir] };
      };
    }, missing);
    await picker(w).selectOption("manage");
    const settings = w.locator("[data-settings-overlay]");
    await settings.getByText("Change folder…").click();
    await expect(settings.getByText(missing, { exact: true })).toBeVisible();
    fs.rmdirSync(missing);
    await w.keyboard.press("Escape");
    await saveAs.click();
    await expect(w.getByTestId("toast-card").filter({ hasText: "Reconnect the drive" })).toBeVisible();
    expect(fs.existsSync(missing)).toBe(false);
    await dismissResults(w);

    await picker(w).selectOption("manage");
    await settings.getByRole("button", { name: "New preset" }).click();
    await settings.getByLabel("Preset name").fill("Local JPEG");
    await settings.getByLabel("Destination").selectOption("source");
    await settings.getByLabel("Subfolder", { exact: true }).fill("Deliveries");
    await settings.getByLabel("JPEG quality").fill("71");
    await settings.getByLabel("JPEG quality").press("Enter");
    await w.keyboard.press("Escape");
    await w.keyboard.press("ControlOrMeta+Shift+s");
    await registered(w, path.join(path.dirname(source), "Deliveries", "panorama_edited.jpg"), "jpeg");
    await expect(saveAs).toBeEnabled();
    await dismissResults(w);
    await picker(w).selectOption({ label: "Prints" });
    await picker(w).selectOption("manage");
    await settings.getByRole("button", { name: "Delete preset" }).click();
    await w.keyboard.press("Escape");
    await expect(picker(w)).toHaveValue("");
    expect(await app.evaluate(() => globalThis.__exportDialogs)).toEqual(["folder", "folder"]);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("single and batch collages use a preset without a save panel and Tool defaults waits for the panel", async () => {
  const ctx = await launchApp({ testName: "export-preset-collage" });
  const { app, window: w, userDataDir } = ctx;
  try {
    const cards = galleryCards(w);
    await cards.first().waitFor();
    const out = await fixedFolder(ctx);
    await cards.first().click();
    await cards.nth(7).click({ modifiers: ["Shift"] });
    await cards.first().click({ button: "right" });
    await w.getByText("Collage", { exact: true }).click();
    await w.getByRole("button", { name: "Single", exact: true }).click();
    const save = w.getByRole("button", { name: "Export", exact: true });
    await save.click();
    await expect.poll(() => fs.readdirSync(out).filter((f) => f.endsWith("_collage.png")), { timeout: 30_000 }).toHaveLength(1);
    await registered(w, path.join(out, fs.readdirSync(out).find((f) => f.endsWith("_collage.png"))), "png");
    await w.getByRole("button", { name: "Batch", exact: true }).click();
    await expect(w.getByTestId("batch-page-card")).toHaveCount(2);
    await w.getByRole("button", { name: /Export 2 to folder/ }).click();
    for (const name of ["collage_01.png", "collage_02.png"]) await registered(w, path.join(out, name), "png");
    expect(await app.evaluate(() => globalThis.__exportDialogs)).toEqual(["folder"]);

    await expect(w.getByRole("button", { name: /Export 2 to folder/ })).toBeEnabled();
    await w.keyboard.press(exportKey);
    for (const name of ["collage_01 2.png", "collage_02 2.png"]) await registered(w, path.join(out, name), "png");

    await w.getByRole("button", { name: "Single", exact: true }).click();
    await picker(w).selectOption("");
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = () => new Promise((resolve) => {
        globalThis.__cancelExport = () => resolve({ canceled: true });
      });
    });
    await save.click();
    await expect(w.getByRole("button", { name: "Choose save location…" })).toBeDisabled({ timeout: 20_000 });
    await expect.poll(() => app.evaluate(() => !!globalThis.__cancelExport)).toBe(true);
    await app.evaluate(() => globalThis.__cancelExport());
    await expect(save).toBeEnabled();
    await app.evaluate(() => { globalThis.__cancelExport = null; });
    await w.keyboard.press(exportKey);
    await expect.poll(() => app.evaluate(() => !!globalThis.__cancelExport), { timeout: 20_000 }).toBe(true);
    await app.evaluate(() => globalThis.__cancelExport());
    await expect(save).toBeEnabled();
    expect(fs.readdirSync(out).filter((file) => file.endsWith(".png"))).toHaveLength(5);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("Export follows the grid selection, only the visible lightbox photo, and a custom shortcut", async () => {
  const ctx = await launchApp({ testName: "export-shortcut" });
  const { app, window: w, userDataDir } = ctx;
  try {
    const cards = galleryCards(w);
    await cards.first().waitFor();
    await cards.first().click();
    await w.keyboard.press("ControlOrMeta+f");
    await expect(w.locator("input:focus")).toBeVisible();
    await w.keyboard.press(exportKey);
    await expect(w.getByRole("dialog", { name: /^Export/ })).toHaveCount(0);
    await w.keyboard.press("Escape");
    const out = await fixedFolder(ctx);
    const outputs = await Promise.all([0, 1].map(async (i) => {
      const source = await cards.nth(i).getAttribute("data-image-path");
      return path.join(out, path.parse(source).name + ".png");
    }));
    await cards.first().click();
    await cards.nth(1).click({ modifiers: ["Shift"] });
    const dialog = w.getByRole("dialog", { name: /^Export \d+ photo/ });
    await w.keyboard.press(exportKey);
    await expect(dialog).toHaveAccessibleName("Export 2 photos");
    await expect(dialog.getByText(out, { exact: true })).toBeVisible();
    await w.keyboard.press(exportKey);
    await expect(dialog).toHaveCount(1);
    expect(fs.readdirSync(out)).toEqual([]);
    await expect(dialog.getByRole("button", { name: "Export", exact: true })).toBeFocused();
    await w.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    for (const output of outputs) expect((await sharp(output).metadata()).format).toBe("png");

    await w.keyboard.press("Space");
    await expect(w.locator("[data-lightbox-viewport]")).toBeVisible();
    await w.keyboard.press(exportKey);
    await expect(dialog).toHaveAccessibleName("Export 1 photo");
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(fs.readdirSync(out).sort()).toEqual([...outputs, outputs[1].replace(/\.png$/, " 2.png")].map((p) => path.basename(p)).sort());
    await w.keyboard.press("Escape");

    await w.keyboard.press("ControlOrMeta+Slash");
    const row = w.locator("[data-shortcut-row='app.export']");
    await row.locator("[data-shortcut-key='Mod+Shift+KeyE']").click();
    await w.keyboard.press("Shift+k");
    await expect(row.locator("[data-shortcut-key='Shift+KeyK']")).toBeVisible();
    await w.keyboard.press("Escape");
    await cards.first().click();
    await cards.first().click({ button: "right" });
    const menu = w.getByTestId("gallery-context-menu");
    await menu.getByText("File Actions", { exact: true }).hover();
    const key = process.platform === "darwin" ? "⇧K" : "Shift+K";
    const item = menu.getByRole("button", { name: `Export… ${key}`, exact: true });
    await expect(item).toBeVisible();
    await item.click();
    await expect(dialog).toHaveAccessibleName("Export 1 photo");
    await w.keyboard.press("Escape");
    await w.keyboard.press(exportKey);
    await expect(dialog).toHaveCount(0);
    await w.keyboard.press("Shift+k");
    await expect(dialog).toBeVisible();
    await picker(w).selectOption("");
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    });
    const choose = dialog.getByRole("button", { name: "Choose folder…" });
    await choose.click();
    await expect(choose).toBeEnabled();
    expect(fs.readdirSync(out)).toHaveLength(3);
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, out);
    await choose.click();
    await expect(dialog).toHaveCount(0);
    const jpeg = outputs[0].replace(/\.png$/, ".jpg");
    expect((await sharp(jpeg).metadata()).format).toBe("jpeg");
    expect(fs.readdirSync(out)).toHaveLength(4);
  } finally {
    await closeApp(app, userDataDir);
  }
});
