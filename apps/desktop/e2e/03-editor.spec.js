// Functional tests for the editor — opens with a fixture image, exercises
// each tool's panel, saves, verifies the file lands on disk.
//
// Uses the window.__afterframeTest backdoor in App.jsx to open the editor
// directly without needing a catalog seeded.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { launchApp, closeApp, lacks } = require("./helpers/app");
const { ensureFixture } = require("./fixtures/make-fixture");

test.describe("Editor functional", () => {
  let app, window, userDataDir, fixturePath;

  test.beforeAll(async () => {
    fixturePath = await ensureFixture();
    ({ app, window, userDataDir } = await launchApp({ testName: "editor" }));
    // Open editor on the fixture image
    await window.evaluate((p) => window.__afterframeTest.openEditor(p), fixturePath);
    // Wait for editor chrome to appear (Save button is a stable marker)
    await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
  });

  test("editor opens on the fixture image", async () => {
    // Title in the header includes the filename
    await expect(window.getByText(/test-image\.jpg/i).first()).toBeVisible();
  });

  test("Crop tool is the default; aspect ratio panel renders", async () => {
    // 'Free' aspect or 'Aspect Ratio' label should be in the crop panel
    await expect(window.getByText(/Aspect Ratio/i).first()).toBeVisible();
  });

  test("can switch to Text tool — TEXT panel renders", async () => {
    await window.getByRole("button", { name: /^Text$/i }).first().click();
    await expect(window.locator('[data-editor-section="Presets"]').getByText("Presets", { exact: true })).toBeVisible();
    // The Text tool's own section is "Add" now; its layers are in the layers panel.
    await expect(window.locator('[data-editor-section="Add"]')).toBeVisible();
    await expect(window.getByRole("button", { name: "Add text layer" })).toBeVisible();
  });

  test("no tool has an Apply: the crop tool has Done, which goes back to the tool from before", async () => {
    const apply = window.getByRole("button", { name: /^Apply$/ });
    // Every tool this build has, with Frame right before Crop: Done goes back to it. A
    // tool's button is named by its label, which is not always its key.
    const tools = [
      "inspect", "text", ...(lacks("lut") ? [] : ["lut"]), "split", ...(lacks("stickerExtract") ? [] : ["sticker"]), "ai", "frame", "crop",
    ];
    const testIds = { inspect: "tool-properties", ai: "tool-ai-repaint" };
    for (const tool of tools) {
      await window.getByTestId(testIds[tool] ?? `tool-${tool}`).click();
      await expect.poll(() => window.evaluate(() => window.__afterframeTest.getState().tool)).toBe(tool);
      await expect(window.getByTestId("crop-done")).toHaveCount(tool === "crop" ? 1 : 0);
      await expect(apply).toHaveCount(0);
    }
    await window.getByRole("button", { name: "Done", exact: true }).click();
    await expect(window.locator("[data-frame-templates]")).toBeVisible();
    await expect(window.getByTestId("crop-done")).toHaveCount(0);
  });

  test("can switch to Sticker tool — detection and library render together", async () => {
    test.skip(lacks("stickerExtract"), "the sticker browser and tool are macOS-only for now (electron/capabilities.js)");
    await window.getByRole("button", { name: /^Sticker$/i }).first().click();
    await expect(window.getByRole("button", { name: /Detect subjects/i })).toBeVisible();
    await expect(window.getByRole("heading", { name: /^Library$/i })).toBeVisible();
  });

  test("can switch to AI Repaint tool — panel renders without errors", async () => {
    await window.getByRole("button", { name: /AI Repaint/i }).first().click();
    // A real panel anchor — the one-time prompt input (body-visible was vacuous)
    await expect(window.getByPlaceholder(/Enter a one-time prompt/i)).toBeVisible({ timeout: 5_000 });
  });
});
