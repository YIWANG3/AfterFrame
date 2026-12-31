// Settings ▸ General ▸ Backup & transfer: export providers + API keys from one
// profile, import them into a fresh one. Native save/open dialogs are stubbed
// in the main process (same trick as 25-collage-batch).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

const PASSWORD = "transfer-pass-1";
let exportFile;

test.beforeAll(() => {
  exportFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-transfer-")), "settings.afsettings");
});

test.afterAll(() => {
  fs.rmSync(path.dirname(exportFile), { recursive: true, force: true });
});

async function openGeneralSettings(window) {
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
  await window.keyboard.press("ControlOrMeta+,");
  await window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "General" }).click();
  await expect(window.getByText("Backup & transfer")).toBeVisible();
}

test("export with keys, then import into a fresh profile", async () => {
  const source = await launchApp({ testName: "transfer-export" });
  try {
    await source.window.evaluate(async () => {
      const mw = window.mediaWorkspace;
      await mw.updateAiPreferences({
        kind: "add", provider: { id: "p_e2e", type: "nanobanana", name: "E2E Gemini" },
      });
      await mw.setAiProviderToken("p_e2e", "gem-secret-123");
      await mw.saveAnnotationSettings({
        providers: [{ id: "a_e2e", type: "anthropic", name: "E2E Claude" }],
        activeProviderId: "a_e2e",
        maxTags: 7,
      });
      await mw.setAnnotationKey("a_e2e", "claude-secret-456");
    });
    await source.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, exportFile);

    await openGeneralSettings(source.window);
    await source.window.getByRole("button", { name: "Export…" }).click();
    const keys = source.window.getByRole("switch", { name: "Include API keys" });
    await expect(keys).not.toBeChecked();
    await expect(source.window.getByTestId("transfer-pass")).toHaveCount(0);
    await keys.click();
    const scope = source.window.getByTestId("transfer-key-scope");
    await expect(scope).toContainText("E2E Gemini");
    await expect(scope).toContainText("E2E Claude");
    await source.window.getByTestId("transfer-section-annotation").uncheck();
    await expect(scope).not.toContainText("E2E Claude");
    await expect(scope).toContainText("E2E Gemini");
    await source.window.getByTestId("transfer-section-annotation").check();
    await expect(scope).toContainText("E2E Claude");
    await source.window.getByTestId("transfer-pass").fill(PASSWORD);
    await source.window.getByTestId("transfer-section-annotation").uncheck();
    await source.window.getByTestId("transfer-section-repaint").uncheck();
    await expect(keys).not.toBeChecked();
    await expect(keys).toBeDisabled();
    await source.window.getByTestId("transfer-section-annotation").check();
    await source.window.getByTestId("transfer-section-repaint").check();
    await keys.click();
    await expect(source.window.getByTestId("transfer-pass")).toHaveValue("");
    await source.window.getByTestId("transfer-pass").fill(PASSWORD);
    await source.window.getByTestId("transfer-pass-confirm").fill("different-pass");
    await source.window.getByTestId("transfer-export-confirm").click();
    await expect(source.window.getByText("Passwords do not match")).toBeVisible();
    await source.window.getByTestId("transfer-pass-confirm").fill(PASSWORD);
    await source.window.getByTestId("transfer-export-confirm").click();
    await expect(source.window.getByTestId("transfer-export-result")).toContainText("Includes 2 API keys");
  } finally {
    await closeApp(source.app, source.userDataDir);
  }

  const text = fs.readFileSync(exportFile, "utf-8");
  expect(text).toContain("E2E Gemini");
  expect(text).not.toContain("gem-secret-123");
  expect(text).not.toContain("claude-secret-456");

  const target = await launchApp({ testName: "transfer-import" });
  try {
    await target.app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, exportFile);

    await openGeneralSettings(target.window);
    await target.window.getByRole("button", { name: "Import…" }).click();
    await expect(target.window.getByText("E2E Gemini")).toBeVisible();
    await expect(target.window.getByText(/contains 2 keys/)).toBeVisible();

    // Wrong password writes nothing.
    await target.window.getByTestId("transfer-import-pass").fill("wrong-password");
    await target.window.getByTestId("transfer-import-confirm").click();
    await expect(target.window.getByText("Incorrect password")).toBeVisible();
    expect(await target.window.evaluate(() => window.mediaWorkspace.getAiPreferences())).toEqual({});

    await target.window.getByTestId("transfer-import-pass").fill(PASSWORD);
    await target.window.getByTestId("transfer-import-confirm").click();
    await expect(target.window.getByTestId("transfer-import-result")).toContainText("Imported 2 API keys");
    await expect(target.window.getByTestId("transfer-import-result")).not.toContainText("Sign in or add a key");
    await target.window.getByTestId("transfer-import-done").click();
    await target.window.waitForLoadState("domcontentloaded");

    const restored = await target.window.evaluate(async () => {
      const mw = window.mediaWorkspace;
      return {
        prefs: await mw.getAiPreferences(),
        annotation: await mw.getAnnotationSettings(),
        repaintKey: (await mw.getAiProviderToken("p_e2e"))?.token,
        annotationKey: (await mw.getAnnotationKey("a_e2e"))?.token,
      };
    });
    expect(restored.prefs.activeProvider).toBe("p_e2e");
    expect(restored.annotation.maxTags).toBe(7);
    expect(restored.repaintKey).toBe("gem-secret-123");
    expect(restored.annotationKey).toBe("claude-secret-456");

    // Stored re-encrypted for this profile, not as plaintext.
    const settingsText = fs.readFileSync(path.join(target.userDataDir, "afterframe", "settings.json"), "utf-8");
    expect(settingsText).not.toContain("gem-secret-123");
  } finally {
    await closeApp(target.app, target.userDataDir);
  }
});

test("a default transfer leaves saved keys and account sessions behind and lists connections to restore", async () => {
  const file = path.join(path.dirname(exportFile), "preferences.afsettings");
  const source = await launchApp({ testName: "preferences-export" });
  try {
    const w = source.window;
    await w.evaluate(async () => {
      const api = window.mediaWorkspace;
      await api.saveAnnotationSettings({
        providers: [
          { id: "local", type: "anthropic", name: "Demo Studio" },
          { id: "plan", type: "chatgpt", name: "Demo account" },
          { id: "other", type: "openai_compatible", name: "Custom service", baseUrl: "http://127.0.0.1:1" },
        ],
        activeProviderId: "local", maxTags: 7,
      });
      await api.setAnnotationKey("local", "example-only");
    });
    await source.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, file);
    await openGeneralSettings(w);
    await w.getByRole("button", { name: "Export…" }).click();
    await expect(w.getByRole("switch", { name: "Include API keys" })).not.toBeChecked();
    await expect(w.getByText(/Only settings are included/)).toBeVisible();
    if (process.env.AF_TRANSFER_SHOTS) {
      await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
      await expect(w.getByText(/默认只导出设置/)).toBeVisible();
      for (const theme of ["light", "dark"]) {
        await w.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await w.screenshot({ path: path.join(process.env.AF_TRANSFER_SHOTS, "settings-" + theme + ".png"), animations: "disabled" });
      }
      await w.evaluate(() => window.__afterframeTest.setLocale("en"));
    }
    await w.getByTestId("transfer-export-confirm").click();
    await expect(w.getByTestId("transfer-export-result")).toBeVisible();
  } finally {
    await closeApp(source.app, source.userDataDir);
  }
  const data = fs.readFileSync(file, "utf-8");
  expect(JSON.parse(data).secrets).toBeNull();
  expect(data).not.toContain("example-only");
  const target = await launchApp({ testName: "preferences-import" });
  try {
    await target.app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, file);
    await openGeneralSettings(target.window);
    await target.window.getByRole("button", { name: "Import…" }).click();
    await target.window.getByTestId("transfer-import-confirm").click();
    await expect(target.window.getByTestId("transfer-import-result")).toContainText("Sign in or add a key for Demo Studio · Demo account");
    await expect(target.window.getByTestId("transfer-import-result")).toContainText("Check whether Custom service needs a key");
    expect(await target.window.evaluate(async () => (await window.mediaWorkspace.getAnnotationSettings()).maxTags)).toBe(7);
  } finally {
    await closeApp(target.app, target.userDataDir);
  }
});

test("a changed list of keys requires a fresh review and an empty list needs no password", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "transfer-scope" });
  try {
    await app.evaluate(({ dialog }) => {
      globalThis.exportCount = 0;
      dialog.showSaveDialog = async () => { globalThis.exportCount++; return { canceled: true }; };
    });
    await openGeneralSettings(w);
    await w.getByRole("button", { name: "Export…" }).click();
    const keys = w.getByRole("switch", { name: "Include API keys" });
    const save = w.getByTestId("transfer-export-confirm");
    await keys.click();
    await expect(w.getByTestId("transfer-key-scope")).toContainText("No saved keys");
    await expect(save).toBeDisabled();
    await expect(w.getByTestId("transfer-pass")).toHaveCount(0);
    await keys.click();
    await w.evaluate(async () => {
      const api = window.mediaWorkspace;
      await api.saveAnnotationSettings({ providers: [{ id: "one", name: "One", type: "anthropic" }] });
      await api.setAnnotationKey("one", "example-only");
    });
    await keys.click();
    await expect(w.getByTestId("transfer-key-scope")).toContainText("One");
    await w.getByTestId("transfer-pass").fill(PASSWORD);
    await w.getByTestId("transfer-pass-confirm").fill(PASSWORD);
    await w.evaluate(() => window.mediaWorkspace.saveAnnotationSettings({ providers: [] }));
    await save.click();
    await expect(w.getByRole("alert")).toContainText("Couldn’t verify");
    expect(await app.evaluate(() => globalThis.exportCount)).toBe(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("the exported file is offered under the date it is here, not the one it is in UTC", async () => {
  // Twelve hours behind UTC, or fourteen ahead: a zone that is on another day than UTC now.
  const zone = new Date().getUTCHours() < 11 ? "Etc/GMT+12" : "Etc/GMT-14";
  const source = await launchApp({ testName: "transfer-date", env: { TZ: zone } });
  try {
    await source.app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async (_window, options) => {
        globalThis.__offered = options.defaultPath;
        return { canceled: true };
      };
    });
    await openGeneralSettings(source.window);
    await source.window.getByRole("button", { name: "Export…" }).click();
    await source.window.getByTestId("transfer-export-confirm").click();
    const offered = () => source.app.evaluate(() => globalThis.__offered);
    await expect.poll(offered).toBeTruthy();
    const here = new Date().toLocaleDateString("sv", { timeZone: zone });
    expect(path.basename(await offered())).toBe(`AfterFrame Settings ${here}.afsettings`);
  } finally {
    await closeApp(source.app, source.userDataDir);
  }
});
