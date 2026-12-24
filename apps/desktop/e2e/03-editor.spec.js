// Functional tests for the editor — opens with a fixture image, exercises
// the insert bar and each panel, saves, verifies the file lands on disk.
//
// Uses the window.__afterframeTest backdoor in App.jsx to open the editor
// directly without needing a catalog seeded.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { launchApp, closeApp, waitForEditor, insert, insertText, lacks, pickTool, panelOf } = require("./helpers/app");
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
    await waitForEditor(window, { preview: true });
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
  });

  test("editor opens on the fixture image", async () => {
    // Title in the header includes the filename
    await expect(window.getByText(/test-image\.jpg/i).first()).toBeVisible();
  });

  test("Crop is the default; aspect ratio panel renders", async () => {
    // 'Free' aspect or 'Aspect Ratio' label should be in the crop panel
    await expect(window.getByText(/Aspect Ratio/i).first()).toBeVisible();
  });

  test("each button of the insert bar puts in what it says, or opens its page", async () => {
    const button = (key) => window.getByTestId(`insert-${key}`);
    await insertText(window);
    expect(await panelOf(window)).toBe("layer");
    await expect(window.locator('[data-editor-panel="layer"] [data-editor-section="Presets"]').getByText("Presets", { exact: true })).toBeVisible();

    await insert(window, "frame");
    await expect(window.locator('[data-editor-panel="frames"] [data-frame-template]').first()).toBeVisible();
    await expect(button("frame")).toHaveAttribute("aria-pressed", "true");
    await insert(window, "sticker");
    await expect(window.locator('[data-editor-panel="stickers"]').getByTestId("sticker-handwriting")).toBeVisible();
    await expect(button("sticker")).toHaveAttribute("aria-pressed", "true");
    await expect(button("frame")).toHaveAttribute("aria-pressed", "false");

    // The picker cancelled: everything is as it was.
    await app.evaluate(({ dialog }) => {
      globalThis.pickers = [];
      dialog.showOpenDialog = async (...args) => {
        globalThis.pickers.push(args.at(-1).title);
        return { canceled: true, filePaths: [] };
      };
    });
    await insert(window, "image");
    await expect.poll(() => app.evaluate(() => globalThis.pickers)).toEqual(["Choose a picture"]);
    expect(await panelOf(window)).toBe("stickers");

    await insert(window, "shape");
    await expect(window.locator('[data-editor-panel="layer"] [data-editor-section="Overlay fill"]')).toBeVisible();
    expect(await window.evaluate(() => window.__afterframeTest.getState().layers.map((layer) => layer.type))).toEqual(["text", "overlay"]);
  });

  test("no panel has an Apply: Crop has Done, which goes to the panel of what is selected", async () => {
    const apply = window.getByRole("button", { name: /^Apply$/ });
    // Every one this build has, Crop last: what is selected then is the photo.
    const keys = [
      "artboard", "frames", "stickers", "split", "image", ...(lacks("lut") ? [] : ["lut"]), ...(lacks("stickerExtract") ? [] : ["cutout"]), "repaint", "crop",
    ];
    for (const key of keys) {
      await pickTool(window, key);
      // Its panel is there with its controls: an Apply would be one of them.
      const panel = window.locator(`[data-editor-panel="${key}"]`);
      await expect(panel.getByRole("button").last(), key).toBeVisible();
      await expect(window.getByTestId("crop-done")).toHaveCount(key === "crop" ? 1 : 0);
      await expect(apply).toHaveCount(0);
    }
    await window.getByRole("button", { name: "Done", exact: true }).click();
    await expect(window.locator('[data-editor-panel="image"]')).toBeVisible();
    await expect(window.getByTestId("crop-done")).toHaveCount(0);
  });

  test("Cut Out Subject opens on the detection, and the library is the insert bar's", async () => {
    test.skip(lacks("stickerExtract"), "the sticker browser and tool are macOS-only for now (electron/capabilities.js)");
    await pickTool(window, "cutout");
    await expect(window.getByRole("button", { name: /Detect subjects/i })).toBeVisible();
    await insert(window, "sticker");
    await expect(window.getByRole("heading", { name: /^Library$/i })).toBeVisible();
  });

  test("AI Repaint opens from the photo's panel without errors", async () => {
    await pickTool(window, "repaint");
    // A real panel anchor — the one-time prompt input (body-visible was vacuous)
    await expect(window.getByPlaceholder(/Enter a one-time prompt/i)).toBeVisible({ timeout: 5_000 });
  });
});
