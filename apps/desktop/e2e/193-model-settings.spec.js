// A single place to manage local models. Visiting it must not install
// anything. The model is shared across catalogs, recognition stays opt-in.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { launchApp, closeApp, galleryCards, lacks } = require("./helpers/app");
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

test("library shortcut lists only supported models and leaves optional files untouched", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "model-list", peopleModel: "stub" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await w.keyboard.press("ControlOrMeta+,");
    await nav(w, "Library").click();
    const manage = button(w, "Manage models");
    await w.mouse.move(4, 4);
    await expect(manage).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await manage.hover();
    await expect(manage).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await manage.click();
    const clip = w.getByTestId("semantic-model");
    await expect(clip).toBeVisible();
    await expect(clip.getByRole("button", { name: /Search by description/ })).toHaveAttribute("aria-expanded", "false");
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
    if (process.platform === "win32") await expect(w.getByTestId("ocr-model")).toContainText("RapidOCR");
    if (process.platform === "darwin") await expect(w.getByTestId("vision-model")).toContainText("Apple Vision");
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    await expect(clip).toContainText("自然语言找图");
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
    expect(fs.existsSync(pet.directory(userDataDir))).toBe(false);
    expect(fs.existsSync(require("../electron/semanticModel").directory(userDataDir))).toBe(false);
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
    await nav(w, "Local Models").click();
    const row = w.getByTestId("depth-model");
    await row.getByRole("button", { name: /Scene depth/ }).click();
    const other = path.join(userDataDir, "Alternate.mlpackage");
    fs.mkdirSync(other);
    await selectFile(app, other);
    await button(row, "Choose depth model…").click();
    await expect(row).toContainText("Alternate.mlpackage");
    await expect(row.getByText("Custom", { exact: true })).toBeVisible();
    await nav(w, "General").click();
    await nav(w, "Local Models").click();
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
    await button(w.getByTestId("pet-model-needed"), "Manage models").click();
    const row = w.getByTestId("pet-model");
    await row.getByRole("button", { name: /Pet recognition/ }).click();
    await selectFile(app, __filename);
    await button(row, "Import archive…").click();
    await expect(w.getByRole("alert")).toContainText("Installation failed");
    await expect(button(row, "Download model")).toBeEnabled();
    expect(fs.existsSync(pet.directory(userDataDir))).toBe(false);
    await nav(w, "People & Pets").click();
    const toggle = w.getByText("Recognize pets", { exact: true }).locator("xpath=ancestor::div[contains(@class,'justify-between')][1]").getByRole("switch");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toBeDisabled();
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
    await nav(w, "Local Models").click();
    const row = w.getByTestId("pet-model");
    await row.getByRole("button", { name: /Pet recognition/ }).click();
    await selectFile(app, archive);
    await button(row, "Import archive…").click();
    await expect(button(row, "Remove model")).toBeEnabled();
    const state = await w.evaluate(() => window.mediaWorkspace.getPeopleSettings());
    expect(state.pets).toMatchObject({ enabled: false, activeModelKey: BUNDLED_PET_MODEL_KEY, activeModel: { source: "download" } });
    expect(pet.complete(pet.directory(userDataDir))).toBe(true);
    await expect(row.getByText(/Custom model/)).toHaveCount(0);
    await w.evaluate(() => window.mediaWorkspace.setPetsEnabled(true));
    await expect(w.evaluate(() => window.mediaWorkspace.petModelAction("remove"))).rejects.toThrow(/in use/);
    await w.evaluate(() => window.mediaWorkspace.setPetsEnabled(false));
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
