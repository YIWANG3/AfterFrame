// #559. Use one preset across the desktop export actions, with the buttons
// and with the Lightroom Classic shortcut. Stub only the native pickers.
// All originals we write next to are generated in the temporary user data.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, galleryCards, importAndWait, pickTool } = require("./helpers/app");
const { turnHeifClockwise, writeSyntheticDng, readExif, writeExif } = require("./helpers/images");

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
// The editor's is in the card under the size in its top bar.
async function editorPicker(w) {
  const card = w.locator("[data-header-popover='export-menu']");
  if (!(await card.count())) await w.getByTestId("export-menu").click();
  await expect(card).toBeVisible();
  return card.getByRole("combobox", { name: "Export preset", exact: true });
}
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
    // The top bar says which one the files go by.
    await expect(w.getByTestId("export-menu")).toHaveText("Original · Prints");
    await expect((await editorPicker(w)).locator("option:checked")).toHaveText("Prints");
    await w.keyboard.press("Escape");
    await expect(w.locator("[data-header-popover]")).toHaveCount(0);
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
    await pickTool(w, "split");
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
    await pickTool(w, "crop");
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
    await (await editorPicker(w)).selectOption("manage");
    // It is put away as Settings opens over the editor.
    await expect(w.locator("[data-header-popover]")).toHaveCount(0);
    const settings = w.locator("[data-settings-overlay]");
    await settings.getByText("Change folder…").click();
    await expect(settings.getByText(missing, { exact: true })).toBeVisible();
    fs.rmdirSync(missing);
    await w.keyboard.press("Escape");
    await saveAs.click();
    await expect(w.getByTestId("toast-card").filter({ hasText: "Reconnect the drive" })).toBeVisible();
    expect(fs.existsSync(missing)).toBe(false);
    await dismissResults(w);

    await (await editorPicker(w)).selectOption("manage");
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
    await (await editorPicker(w)).selectOption({ label: "Prints" });
    await expect(w.getByTestId("export-menu")).toHaveText("Original · Prints");
    await (await editorPicker(w)).selectOption("manage");
    await settings.getByRole("button", { name: "Delete preset" }).click();
    await w.keyboard.press("Escape");
    await expect(await editorPicker(w)).toHaveValue("");
    await expect(w.getByTestId("export-menu")).toHaveText("Original");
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
  const ctx = await launchApp({ testName: "export-shortcut", catalogFixture: "empty" });
  const { app, window: w, userDataDir, mcpPort } = ctx;
  try {
    // Another worker starting a seeded catalog resets the shared fixtures'
    // timestamps. The version guard correctly refuses a changed original.
    const dir = path.join(userDataDir, "originals");
    fs.mkdirSync(dir);
    for (const [name, background] of [["a", "#305060"], ["b", "#ca7c46"], ["c", "#1a6a39"]]) {
      await sharp({ create: { width: 640, height: 480, channels: 3, background } })
        .jpeg().toFile(path.join(dir, name + ".jpg"));
    }
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    const cards = galleryCards(w);
    await expect(cards).toHaveCount(3);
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

async function exportShots(dialog, name) {
  if (!process.env.AF_EXPORT_SHOTS) return;
  for (const theme of ["dark", "light"]) {
    await dialog.evaluate((el, value) => { el.ownerDocument.documentElement.dataset.theme = value; }, theme);
    await dialog.screenshot({ path: path.join(process.env.AF_EXPORT_SHOTS, name + "-" + theme + ".png"), animations: "disabled" });
  }
}

// #702. A per-export format never changes the shared preset. The file on
// disk, including a turned HEIC and a RAW with a small preview, is the test.
test("convert a mixed selection to WebP, then choose a JPEG background in Chinese", async () => {
  const ctx = await launchApp({ testName: "export-format", catalogFixture: "empty", lightboxGpu: false });
  const { app, window: w, userDataDir, mcpPort } = ctx;
  try {
    const dir = path.join(userDataDir, "photos");
    fs.mkdirSync(dir);
    const phone = path.join(dir, "phone.heic");
    fs.copyFileSync(path.join(__dirname, "fixtures/heic/iphone-style.heic"), phone);
    turnHeifClockwise(phone);
    const model = readExif(phone)["IFD0:Model"];
    expect(model).toBeTruthy();
    await writeSyntheticDng(path.join(dir, "camera.dng"), { previewWidth: 256, previewHeight: 144 });
    await sharp({ create: { width: 180, height: 120, channels: 4, background: "#ff000000" } })
      .png().toFile(path.join(dir, "logo.png"));
    await sharp({ create: { width: 250, height: 120, channels: 3, background: "#15af90" } })
      .webp().toFile(path.join(dir, "graphic.webp"));
    await sharp({ create: { width: 320, height: 200, channels: 3, background: "#4455af" } })
      .jpeg().toFile(path.join(dir, "photo.jpg"));
    const originals = fs.readdirSync(dir).map((name) => [name, fs.readFileSync(path.join(dir, name))]);
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    const cards = galleryCards(w);
    await expect(cards).toHaveCount(5);
    const out = await fixedFolder(ctx);
    await cards.first().click();
    await cards.nth(4).click({ modifiers: ["Shift"] });
    await w.keyboard.press(exportKey);
    const dialog = w.getByRole("dialog", { name: "Export 5 photos" });
    const format = dialog.getByLabel("File format", { exact: true });
    await expect(format).toHaveValue("png");
    await format.selectOption("webp");
    await expect(dialog.getByText("This export only")).toBeVisible();
    await expect(dialog.getByLabel("Fill transparency")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 40_000 });
    for (const [name, width, height] of [
      ["phone", 533, 800], ["camera", 2048, 1152], ["logo", 180, 120], ["graphic", 250, 120], ["photo", 320, 200],
    ]) {
      const meta = await sharp(path.join(out, name + ".webp")).metadata();
      expect(meta).toMatchObject({ format: "webp", width, height });
      if (name === "logo") expect(meta.hasAlpha).toBe(true);
    }
    expect(readExif(path.join(out, "phone.webp"))["IFD0:Model"]).toBe(model);
    await dismissResults(w);
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    await w.keyboard.press(exportKey);
    const again = w.getByRole("dialog", { name: "导出 5 张照片" });
    const choose = again.getByLabel("文件格式", { exact: true });
    await expect(choose).toHaveValue("png");
    await choose.selectOption("jpeg");
    const background = again.getByLabel("透明区域填充");
    await expect(background).toHaveValue("#ffffff");
    await background.selectOption("#000000");
    if (process.env.AF_EXPORT_SHOTS) {
      const presets = again.getByRole("combobox").first();
      await presets.selectOption("");
      await exportShots(again, "format");
      await presets.selectOption({ label: "Prints" });
      await choose.selectOption("jpeg");
    }
    await again.getByRole("button", { name: "导出", exact: true }).click();
    await expect(again).toHaveCount(0, { timeout: 40_000 });
    const jpeg = await sharp(path.join(out, "logo.jpg")).raw().toBuffer();
    expect([...jpeg.subarray(0, 3)]).toEqual([0, 0, 0]);
    expect(fs.readdirSync(out)).toHaveLength(10);
    await expect(cards).toHaveCount(5);
    for (const [name, data] of originals) expect(fs.readFileSync(path.join(dir, name)).equals(data)).toBe(true);
  } finally {
    await closeApp(app, userDataDir);
  }
});

// A source can disappear after preflight. Keep finished files out of retry,
// even when the selection also contains something that cannot be flattened.
test("skip animation, show an offline original, then export only the repaired file", async () => {
  const ctx = await launchApp({ testName: "export-retry", catalogFixture: "empty" });
  const { app, window: w, userDataDir, mcpPort } = ctx;
  try {
    const dir = path.join(userDataDir, "photos");
    fs.mkdirSync(dir);
    const source = path.join(dir, "away.jpg");
    await sharp({ create: { width: 64, height: 48, channels: 3, background: "#236fff" } }).jpeg().toFile(source);
    await sharp({ create: { width: 64, height: 48, channels: 3, background: "#23ff6f" } })
      .jpeg().toFile(path.join(dir, "here.jpg"));
    await sharp(Buffer.concat([Buffer.alloc(4800), Buffer.alloc(4800, 255)]), {
      raw: { width: 40, height: 80, channels: 3, pageHeight: 40 },
    }).webp({ loop: 0 }).toFile(path.join(dir, "moving.webp"));
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    const cards = galleryCards(w);
    await expect(cards).toHaveCount(3);
    const out = await fixedFolder(ctx);
    await cards.first().click();
    await cards.nth(2).click({ modifiers: ["Shift"] });
    await w.keyboard.press(exportKey);
    const dialog = w.getByRole("dialog", { name: "Export 3 photos" });
    await expect(dialog.getByText(/Skipped .* Animated/)).toBeVisible();
    const moved = path.join(userDataDir, "restore.jpg");
    fs.renameSync(source, moved);
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog.getByText("Original missing or offline")).toBeVisible();
    expect(fs.readdirSync(out)).toEqual(["here.png"]);
    fs.renameSync(moved, source);
    await dialog.getByRole("button", { name: "Check again" }).click();
    await dialog.getByRole("button", { name: "Retry remaining" }).click();
    await expect(dialog.getByText("1 photo left")).toBeVisible();
    await expect(dialog.getByText(/Skipped .* Animated/)).toBeVisible();
    expect(fs.readdirSync(out).sort()).toEqual(["away.png", "here.png"]);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

// #703. The number beside the example and the encoded photo agree for
// either orientation. Invalid inputs never reach the folder picker.
test("size a mixed batch and fit a single upright photo from the lightbox", async () => {
  const ctx = await launchApp({ testName: "export-size", catalogFixture: "empty", lightboxGpu: false });
  const { app, window: w, userDataDir, mcpPort } = ctx;
  try {
    const dir = path.join(userDataDir, "photos");
    fs.mkdirSync(dir);
    const phone = path.join(dir, "phone.heic");
    fs.copyFileSync(path.join(__dirname, "fixtures/heic/iphone-style.heic"), phone);
    turnHeifClockwise(phone);
    await sharp({ create: { width: 1200, height: 800, channels: 3, background: "#a37ccd" } })
      .jpeg().toFile(path.join(dir, "landscape.jpg"));
    await sharp({ create: { width: 160, height: 80, channels: 4, background: "#2050aa80" } })
      .png().toFile(path.join(dir, "small.png"));
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    const cards = galleryCards(w);
    await expect(cards).toHaveCount(3);
    const out = await fixedFolder(ctx);
    await cards.first().click();
    await cards.nth(2).click({ modifiers: ["Shift"] });
    await w.keyboard.press(exportKey);
    const dialog = w.getByRole("dialog", { name: "Export 3 photos" });
    const size = dialog.getByLabel("Size", { exact: true });
    await expect(size).toHaveValue("original");
    await size.selectOption("2048");
    const example = dialog.getByLabel("Example photo");
    await example.selectOption({ label: "landscape.jpg" });
    await expect(dialog.getByText("1200 × 800 → 1200 × 800 px")).toBeVisible();
    await size.selectOption("percent");
    const save = dialog.getByRole("button", { name: "Export", exact: true });
    const percent = dialog.getByLabel("Percentage");
    await percent.fill("101");
    await expect(save).toBeDisabled();
    await percent.fill("50");
    await expect(dialog.getByText("1200 × 800 → 600 × 400 px")).toBeVisible();
    await size.selectOption("edge");
    const edge = dialog.getByLabel("Longest edge in pixels");
    for (const text of ["", "-2", "25.5", "2e3"]) {
      await edge.fill(text);
      await expect(dialog.getByRole("alert")).toBeVisible();
      await expect(save).toBeDisabled();
    }
    expect(fs.readdirSync(out)).toEqual([]);
    await edge.fill("400");
    await example.selectOption({ label: "phone.heic" });
    await expect(dialog.getByText("533 × 800 → 267 × 400 px")).toBeVisible();
    await save.click();
    await expect(dialog).toHaveCount(0, { timeout: 20_000 });
    for (const [name, width, height] of [["phone", 267, 400], ["landscape", 400, 267], ["small", 160, 80]]) {
      const meta = await sharp(path.join(out, name + ".png")).metadata();
      expect(meta).toMatchObject({ width, height, format: "png" });
      if (name === "small") expect(meta.hasAlpha).toBe(true);
    }
    await dismissResults(w);
    await w.locator('[data-image-path$="phone.heic"]').first().dblclick();
    await expect(w.locator("[data-lightbox-viewport]")).toBeVisible();
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    await w.keyboard.press(exportKey);
    const one = w.getByRole("dialog", { name: "导出 1 张照片" });
    const mode = one.getByLabel("尺寸", { exact: true });
    await expect(mode).toHaveValue("original");
    await expect(one.getByLabel("文件格式")).toHaveValue("png");
    await one.getByRole("combobox").first().selectOption("");
    await mode.selectOption("box");
    await one.getByLabel("最大宽度").fill("200");
    await one.getByLabel("最大高度").fill("400");
    await expect(one.getByText("533 × 800 → 200 × 300 px")).toBeVisible();
    await exportShots(one, "size");
    await one.getByRole("button", { name: "选择文件夹…" }).click();
    await expect(one).toHaveCount(0);
    const jpeg = path.join(out, "phone.jpg");
    expect(await sharp(jpeg).metadata()).toMatchObject({ width: 200, height: 300, orientation: 1 });
    expect(readExif(jpeg)).toMatchObject({ "ExifIFD:ExifImageWidth": 200, "ExifIFD:ExifImageHeight": 300 });
    expect(await sharp(phone).metadata()).toMatchObject({ width: 533, height: 800 });
  } finally {
    await closeApp(app, userDataDir);
  }
});

// #704. The cap is per photo, measured after all metadata is included.
// Preserve the small file byte-for-byte while retrying the other one.
test("limit the final bytes, show mixed results and retry only the photo over the limit", async () => {
  const ctx = await launchApp({ testName: "export-compress", catalogFixture: "empty" });
  const { app, window: w, userDataDir, mcpPort } = ctx;
  try {
    const dir = path.join(userDataDir, "photos");
    fs.mkdirSync(dir);
    const small = path.join(dir, "small.jpg");
    const big = path.join(dir, "big.jpg");
    await sharp({ create: { width: 90, height: 60, channels: 3, background: "#2362ff" } }).jpeg().toFile(small);
    fs.copyFileSync(path.join(__dirname, "fixtures/real-images/B0016108.jpg"), big);
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    const cards = galleryCards(w);
    await expect(cards).toHaveCount(2);
    const out = await fixedFolder(ctx);
    await cards.first().click();
    await cards.nth(1).click({ modifiers: ["Shift"] });
    await w.keyboard.press(exportKey);
    const dialog = w.getByRole("dialog", { name: "Export 2 photos" });
    const format = dialog.getByLabel("File format");
    await expect(dialog.getByLabel("Lossless PNG optimization")).not.toBeChecked();
    await expect(dialog.getByLabel("Quality", { exact: true })).toHaveCount(0);
    await format.selectOption("jpeg");
    await expect(dialog.getByLabel("Quality", { exact: true })).toHaveValue("92");
    await dialog.getByLabel("Compression").selectOption("limit");
    const limit = dialog.getByLabel("File size limit");
    const save = dialog.getByRole("button", { name: "Export", exact: true });
    await limit.fill(".0001");
    await expect(save).toBeDisabled();
    await limit.fill("5");
    await save.click();
    await expect(dialog.getByText(/Over the limit/)).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByText(/Copied unchanged/)).toBeVisible();
    expect(fs.readdirSync(out)).toEqual(["small.jpg"]);
    expect(fs.readFileSync(path.join(out, "small.jpg")).equals(fs.readFileSync(small))).toBe(true);
    await limit.fill("500");
    await dialog.getByLabel("Allow further resizing").check();
    await dialog.getByRole("button", { name: "Retry remaining" }).click();
    await expect(dialog.getByText("Exported 2 photos")).toBeVisible({ timeout: 30_000 });
    expect(fs.readdirSync(out).sort()).toEqual(["big.jpg", "small.jpg"]);
    expect(fs.statSync(path.join(out, "big.jpg")).size).toBeLessThanOrEqual(500000);
    expect(fs.statSync(big).size).toBeGreaterThan(500000);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await dismissResults(w);
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    await w.keyboard.press(exportKey);
    const again = w.getByRole("dialog", { name: "导出 2 张照片" });
    await again.getByRole("combobox").first().selectOption("");
    await again.getByLabel("压缩", { exact: true }).selectOption("limit");
    await expect(again.getByLabel("文件大小上限")).toHaveValue("500");
    await expect(again.getByLabel("允许继续缩小尺寸")).not.toBeChecked();
    await exportShots(again, "compression");
    await w.keyboard.press("Escape");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("no partial copy when stopped before publication or when the destination is full", async () => {
  const ctx = await launchApp({ testName: "export-stop" });
  const { app, window: w, userDataDir } = ctx;
  try {
    const cards = galleryCards(w);
    await cards.first().waitFor();
    const out = await fixedFolder(ctx);
    await cards.first().click();
    await w.keyboard.press(exportKey);
    const dialog = w.getByRole("dialog", { name: "Export 1 photo" });
    await dialog.getByLabel("Lossless PNG optimization").check();
    await app.evaluate((_, folder) => {
      const io = process.getBuiltinModule("node:fs").promises;
      const path = process.getBuiltinModule("node:path");
      const statfs = io.statfs.bind(io);
      globalThis.__diskMode = "full";
      io.statfs = async (dir, ...args) => {
        if (path.relative(folder, dir) === "") {
          if (globalThis.__diskMode === "full") return { blocks: 1e8, bsize: 4096, bavail: 0 };
          if (globalThis.__diskMode === "wait" && (await io.readdir(dir)).some((name) => name.endsWith(".tmp"))) {
            globalThis.__diskMode = "normal";
            await new Promise((resolve) => { globalThis.__continueExport = resolve; });
          }
        }
        return statfs(dir, ...args);
      };
    }, out);
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("Not enough disk space");
    expect(fs.readdirSync(out)).toEqual([]);
    await app.evaluate(() => { globalThis.__diskMode = "wait"; });
    await dialog.getByRole("button", { name: "Retry remaining" }).click();
    await expect.poll(() => app.evaluate(() => !!globalThis.__continueExport), { timeout: 15_000 }).toBe(true);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await app.evaluate(() => globalThis.__continueExport());
    await expect(dialog.getByRole("status")).toHaveText("Export stopped");
    expect(fs.readdirSync(out)).toEqual([]);
    await dialog.getByRole("button", { name: "Retry remaining" }).click();
    await expect(dialog.getByText("Exported 1 photo")).toBeVisible();
    expect(fs.readdirSync(out)).toHaveLength(1);
  } finally {
    await closeApp(app, userDataDir);
  }
});

// #705. Decode the candidate shown by the renderer and compare its actual
// bytes with the delivered copy. Changing the view leaves the sample alone.
test("preview one photo at a time, pan at 100% and save exactly the bytes shown", async () => {
  const ctx = await launchApp({ testName: "export-preview", catalogFixture: "empty" });
  const { app, window: w, userDataDir, mcpPort } = ctx;
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1220, 840));
    const dir = path.join(userDataDir, "photos");
    fs.mkdirSync(dir);
    for (const [source, name] of [["0Y1A6707-9.jpg", "Scene.jpg"], ["B0016108.jpg", "View.jpg"]]) {
      fs.copyFileSync(path.join(__dirname, "fixtures/real-images", source), path.join(dir, name));
    }
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    const cards = galleryCards(w);
    await expect(cards).toHaveCount(2);
    const out = await fixedFolder(ctx);
    await cards.first().click();
    await cards.nth(1).click({ modifiers: ["Shift"] });
    await w.keyboard.press(exportKey);
    const dialog = w.getByRole("dialog", { name: "Export 2 photos" });
    const preview = dialog.getByRole("region", { name: "Photo preview" });
    const open = dialog.getByRole("button", { name: "Preview one" });
    await open.press("Enter");
    await expect(preview.getByText(/1 \/ 2/)).toBeVisible();
    await expect(preview.getByText(/\+\d/)).toBeVisible({ timeout: 15_000 });
    const output = preview.getByRole("img", { name: "Export", exact: true });
    await expect.poll(() => output.evaluate((el) => el.naturalWidth)).toBeGreaterThan(0);
    const url = await output.getAttribute("src");
    await preview.getByRole("button", { name: "100%" }).press("Enter");
    await preview.getByRole("group", { name: "Export" }).press("ArrowRight");
    const transforms = await preview.locator("img").evaluateAll((images) => images.map((img) => img.style.transform));
    expect(transforms).toEqual(["translate(-32px, 0px)", "translate(-32px, 0px)"]);
    await preview.getByRole("button", { name: "Fit", exact: true }).click();
    expect(await output.getAttribute("src")).toBe(url);
    await preview.getByRole("button", { name: "Next photo" }).click();
    await expect(preview.getByText(/2 \/ 2/)).toBeVisible();
    await expect(output).toBeVisible();
    expect(await output.getAttribute("src")).not.toBe(url);
    await picker(w).selectOption("");
    await dialog.getByLabel("Compression").selectOption("limit");
    const limit = dialog.getByLabel("File size limit");
    await limit.fill("1");
    await expect(preview.getByText(/exceeds the limit/)).toBeVisible({ timeout: 15_000 });
    await limit.fill("300");
    await limit.fill("180");
    await dialog.getByLabel("Allow further resizing").check();
    await expect(preview.getByText("This photo meets the limit.")).toBeVisible({ timeout: 25_000 });
    await expect.poll(() => output.evaluate((el) => el.naturalWidth)).toBeGreaterThan(0);
    expect(fs.readdirSync(out)).toEqual([]);
    await expect(cards).toHaveCount(2);
    const selected = (await preview.getByText(/2 \/ 2/).innerText()).split(" · ").at(-1);
    const shown = await output.evaluate(async (img) => {
      const response = await fetch(img.src);
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        response.blob().then((blob) => reader.readAsDataURL(blob));
      });
    });
    await exportShots(dialog, "preview");
    await dialog.getByRole("button", { name: "Choose folder…" }).click();
    await expect(dialog.getByText("Exported 2 photos")).toBeVisible({ timeout: 25_000 });
    expect(fs.readFileSync(path.join(out, selected)).equals(Buffer.from(shown, "base64"))).toBe(true);
    expect(fs.readdirSync(out)).toHaveLength(2);
    await expect(cards).toHaveCount(2);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a narrow preview switches with the keyboard and drops a replaced source without saving", async () => {
  const ctx = await launchApp({ testName: "export-preview-stale", catalogFixture: "empty" });
  const { app, window: w, userDataDir, mcpPort } = ctx;
  try {
    const dir = path.join(userDataDir, "photos");
    fs.mkdirSync(dir);
    const source = path.join(dir, "photo.png");
    await sharp({ create: { width: 600, height: 300, channels: 4, background: "#5ea4ba88" } }).png().toFile(source);
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    await galleryCards(w).first().waitFor();
    const out = await fixedFolder(ctx);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(800, 480);
      win.setSize(860, 720);
    });
    await galleryCards(w).first().click();
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    await w.keyboard.press(exportKey);
    const dialog = w.getByRole("dialog", { name: "导出 1 张照片" });
    await dialog.getByLabel("文件格式").selectOption("webp");
    await dialog.getByRole("button", { name: "试一张" }).click();
    const after = dialog.getByRole("img", { name: "成品" });
    await expect(after).toBeVisible();
    const url = await after.getAttribute("src");
    await dialog.getByRole("button", { name: "查看原图" }).press("Enter");
    await expect(dialog.getByRole("img", { name: "原图" })).toBeVisible();
    await dialog.getByRole("button", { name: "查看成品" }).press("Space");
    await expect(after).toHaveAttribute("src", url);
    await sharp({ create: { width: 840, height: 400, channels: 4, background: "#ee887788" } }).png().toFile(source);
    await expect(dialog.getByText(/原件已更改/)).toBeVisible({ timeout: 12_000 });
    await expect(after).toHaveCount(0);
    await w.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(fs.readdirSync(out)).toEqual([]);
    await expect(galleryCards(w)).toHaveCount(1);
  } finally {
    await closeApp(app, userDataDir);
  }
});

// #706. ExifTool reads every group of the actual deliveries, independently
// of the application's block verifier. Use synthetic private values only.
test("filter location from the real export and preview and retain only the chosen credits", async () => {
  test.setTimeout(120_000);
  const ctx = await launchApp({ testName: "export-privacy", catalogFixture: "empty", lightboxGpu: false });
  const { app, window: w, userDataDir, mcpPort } = ctx;
  try {
    const dir = path.join(userDataDir, "photos");
    fs.mkdirSync(dir);
    const photo = path.join(dir, "portrait.jpg");
    const phone = path.join(dir, "phone.heic");
    const raw = path.join(dir, "sensor.dng");
    const thumb = path.join(userDataDir, "thumbnail.jpg");
    await sharp({ create: { width: 40, height: 30, channels: 3, background: "#126633" } }).jpeg().toFile(thumb);
    await sharp({ create: { width: 800, height: 640, channels: 3, background: "#49527c" } }).jpeg().toFile(photo);
    const credits = { "IFD0:Artist": "林晓", "IFD0:Copyright": "© 2026 林晓" };
    writeExif(photo, {
      ...credits, "IFD0:Orientation": 6, "IFD0:Model": "Camera 1", "ExifIFD:SerialNumber": "private-serial",
      "GPS:GPSLatitude": 12.25, "GPS:GPSLatitudeRef": "N", "GPS:GPSLongitude": 33.75, "GPS:GPSLongitudeRef": "E",
      "XMP-photoshop:City": "private-city", "IPTC:City": "private-place", "XMP-exif:GPSLatitude": "12.25",
      "ThumbnailImage<": thumb,
    });
    fs.copyFileSync(path.join(__dirname, "fixtures/heic/iphone-style.heic"), phone);
    turnHeifClockwise(phone);
    await writeSyntheticDng(raw, { previewWidth: 256, previewHeight: 144 });
    writeExif(raw, credits);
    const xmpOnly = path.join(dir, "xmp.jpg");
    await sharp({ create: { width: 420, height: 220, channels: 3, background: "#a06573" } }).jpeg().toFile(xmpOnly);
    writeExif(xmpOnly, { "XMP-dc:Creator": "林晓", "XMP-dc:Rights": "© 2026 林晓", "XMP-photoshop:City": "private-city" });
    const all = (file) => readExif(file, { allGroups: true });
    const original = all(photo);
    expect(Object.keys(original).some((key) => key.includes("GPSLatitude"))).toBe(true);
    expect(Object.keys(original).some((key) => key.includes("ThumbnailImage"))).toBe(true);
    expect(Object.values(original)).toContain("private-city");
    expect(Object.values(original)).toContain("private-place");
    const originals = [photo, phone, raw, xmpOnly].map((file) => [file, fs.readFileSync(file)]);
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    const cards = galleryCards(w);
    await expect(cards).toHaveCount(4);
    const out = await fixedFolder(ctx);
    await cards.first().click();
    await cards.nth(3).click({ modifiers: ["Shift"] });
    await w.keyboard.press(exportKey);
    const dialog = w.getByRole("dialog", { name: "Export 4 photos" });
    const metadata = dialog.getByLabel("Metadata");
    await expect(metadata).toHaveValue("keep");
    await dialog.getByRole("button", { name: "Preview one" }).click();
    const output = dialog.locator('img[alt="Export"]');
    await expect(output).toHaveAttribute("src", /^blob:/, { timeout: 20_000 });
    const originalUrl = await output.getAttribute("src");
    await metadata.selectOption("location");
    await expect(dialog.getByText(/can still reveal a place/)).toBeVisible();
    await expect(output).toHaveAttribute("src", /^blob:/, { timeout: 20_000 });
    expect(await output.getAttribute("src")).not.toBe(originalUrl);
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });

    function filtered(file) {
      const tags = all(file);
      expect(Object.keys(tags).filter((key) => /GPS|XMP|IPTC|City|Thumbnail|SerialNumber|MakerNote|PreviewImage/.test(key))).toEqual([]);
      expect(JSON.stringify(tags).includes("private-")).toBe(false);
      return tags;
    }
    const portrait = path.join(out, "portrait.png");
    expect(filtered(portrait)).toMatchObject({ ...credits, "IFD0:Model": "Camera 1" });
    expect(await sharp(portrait).metadata()).toMatchObject({ width: 640, height: 800, orientation: 1 });
    expect(filtered(path.join(out, "phone.png"))["IFD0:Model"]).toBeTruthy();
    expect(filtered(path.join(out, "sensor.png"))).toMatchObject(credits);
    expect(filtered(path.join(out, "xmp.png"))).toMatchObject(credits);
    await dismissResults(w);
    await w.locator('[data-image-path$="portrait.jpg"]').first().click();
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    for (const [format, mode, suffix] of [["webp", "credit", ".webp"], ["jpeg", "strip", ".jpg"]]) {
      await w.keyboard.press(exportKey);
      const one = w.getByRole("dialog", { name: "导出 1 张照片" });
      const choice = one.getByLabel("元数据");
      await expect(choice).toHaveValue("keep");
      await one.getByRole("combobox").first().selectOption("");
      await one.getByLabel("文件格式").selectOption(format);
      await choice.selectOption(mode);
      if (mode === "credit") await exportShots(one, "metadata");
      await one.getByRole("button", { name: "选择文件夹…" }).click();
      await expect(one).toHaveCount(0);
      const tags = filtered(path.join(out, "portrait" + suffix));
      expect(tags["IFD0:Model"]).toBeUndefined();
      if (mode === "credit") expect(tags).toMatchObject(credits);
      else expect(tags["IFD0:Artist"]).toBeUndefined();
    }
    for (const [file, data] of originals) expect(fs.readFileSync(file).equals(data)).toBe(true);
    await expect(cards).toHaveCount(4);
  } finally {
    await closeApp(app, userDataDir);
  }
});

// An undecodable credit must never silently disappear, leak into the error,
// or make another item fail. The existing XMP sidecar stays untouched.
test("withhold a damaged credit and retry without relaxing the privacy choice", async () => {
  const ctx = await launchApp({ testName: "export-credit-retry", catalogFixture: "empty" });
  const { app, window: w, userDataDir, mcpPort } = ctx;
  try {
    const dir = path.join(userDataDir, "photos");
    fs.mkdirSync(dir);
    const good = path.join(dir, "ok.jpg");
    const broken = path.join(dir, "repair.jpg");
    await sharp({ create: { width: 160, height: 80, channels: 3, background: "#3388bb" } }).jpeg().toFile(good);
    await sharp({ create: { width: 180, height: 80, channels: 3, background: "#22bb88" } }).jpeg().toFile(broken);
    writeExif(good, { "IPTC:By-line": "Example" });
    writeExif(broken, { "XMP-dc:Creator": "sensitive-\ufffd" });
    const sidecar = path.join(dir, "ok.xmp");
    const text = '<x:xmpmeta xmlns:x="adobe:ns:meta/">private-sidecar</x:xmpmeta>';
    fs.writeFileSync(sidecar, text);
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    const cards = galleryCards(w);
    await expect(cards).toHaveCount(2);
    const out = await fixedFolder(ctx);
    await cards.first().click();
    await cards.nth(1).click({ modifiers: ["Shift"] });
    await w.keyboard.press(exportKey);
    const dialog = w.getByRole("dialog", { name: "Export 2 photos" });
    const metadata = dialog.getByLabel("Metadata");
    await metadata.selectOption("credit");
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog.getByText(/Couldn’t verify metadata removal/)).toBeVisible({ timeout: 15_000 });
    await expect(dialog).not.toContainText("sensitive");
    expect(fs.readdirSync(out)).toEqual(["ok.png"]);
    expect(readExif(path.join(out, "ok.png"))["IFD0:Artist"]).toBe("Example");
    writeExif(broken, { "XMP-dc:Creator": "Corrected" });
    await dialog.getByRole("button", { name: "Check again" }).click();
    await expect(metadata).toHaveValue("credit");
    await dialog.getByRole("button", { name: "Retry remaining" }).click();
    await expect(dialog.getByText("Exported 2 photos")).toBeVisible();
    expect(fs.readdirSync(out).sort()).toEqual(["ok.png", "repair.png"]);
    expect(readExif(path.join(out, "repair.png"))["IFD0:Artist"]).toBe("Corrected");
    expect(fs.readFileSync(sidecar, "utf8")).toBe(text);
  } finally {
    await closeApp(app, userDataDir);
  }
});
