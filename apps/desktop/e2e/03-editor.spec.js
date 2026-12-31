// Functional tests for the editor — opens with a fixture image, exercises
// the Add bar, the photo's rail and each panel.
//
// Uses the window.__afterframeTest backdoor in App.jsx to open the editor
// directly without needing a catalog seeded.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const { launchApp, closeApp, waitForEditor, insert, insertText, lacks, openTool, pickTool, panelOf } = require("./helpers/app");
const { registerPhoto } = require("./helpers/slices");
const { ensureFixture } = require("./fixtures/make-fixture");

test.describe("Editor functional", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({ testName: "editor" }));
    // A copy, in the library: the packaged app shows no file of the repository's that is not.
    const fixturePath = path.join(fs.realpathSync.native(userDataDir), "photos", "test-image.jpg");
    fs.mkdirSync(path.dirname(fixturePath));
    fs.copyFileSync(await ensureFixture(), fixturePath);
    await registerPhoto(window, fixturePath);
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

  test("each button of the Add bar puts in what it says, or opens its page", async () => {
    const button = (key) => window.getByTestId(`insert-${key}`);
    await expect(window.locator("[data-insert-bar] button")).toHaveText(["Text", "Sticker", "Image", "Shape"]);
    await insertText(window);
    expect(await panelOf(window)).toBe("layer");
    await expect(window.locator('[data-editor-panel="layer"] [data-editor-section="Presets"]').getByText("Presets", { exact: true })).toBeVisible();

    await expect(button("sticker")).toHaveAttribute("aria-pressed", "false");
    if (lacks("stickerExtract")) {
      await expect(button("sticker")).toHaveAttribute("aria-disabled", "true");
    } else {
      await insert(window, "sticker");
      await expect(window.locator('[data-editor-panel="stickers"]').getByPlaceholder("Search stickers…")).toBeVisible();
      await expect(button("sticker")).toHaveAttribute("aria-pressed", "true");
    }
    const before = await panelOf(window);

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
    expect(await panelOf(window)).toBe(before);

    await button("shape").click();
    await expect(window.locator("[data-shape-menu] [role='menuitem']")).toHaveText(["Rectangle", "Ellipse", "Triangle", "Polygon", "Star", "Line", "Arrow", "Overlay"]);
    await window.getByTestId("shape-wash").click();
    await expect(window.locator("[data-shape-menu]")).toHaveCount(0);
    await expect(window.locator('[data-editor-panel="layer"] [data-editor-section="Overlay fill"]')).toBeVisible();
    expect(await window.evaluate(() => window.__afterframeTest.getState().leaves.map((layer) => layer.type))).toEqual(["text", "shape"]);
  });

  test("the rail by the panel opens each of the photo's tools, and is pressed where that is open", async () => {
    const buttons = window.locator("[data-photo-rail] button");
    await expect(buttons).toHaveText(["Crop", "Frame", ...(lacks("lut") ? [] : ["LUT"]), "Cut Out", "Repaint", "Split"]);
    await openTool(window, "none");
    // What this build lacks is greyed there.
    for (const key of ["crop", "frame", ...(lacks("lut") ? [] : ["lut"]), ...(lacks("stickerExtract") ? [] : ["cutout"]), "repaint", "split"]) {
      await window.getByTestId(`tool-${key}`).click();
      await expect.poll(() => panelOf(window)).toBe(key);
      await expect(window.locator("[data-photo-rail] button[aria-pressed='true']")).toHaveCount(1);
      await expect(window.getByTestId(`tool-${key}`)).toHaveAttribute("aria-pressed", "true");
    }
    // The one that is on, pressed again, closes it.
    await window.getByTestId("tool-split").click();
    await expect(window.locator("[data-photo-rail] button[aria-pressed='true']")).toHaveCount(0);
    expect(await window.evaluate(() => window.__afterframeTest.getState())).toMatchObject({ mode: "properties", page: null });
  });

  test("no panel has an Apply: Crop has Done, which goes to the panel of what is selected", async () => {
    const apply = window.getByRole("button", { name: /^Apply$/ });
    // Every one this build has, Crop last, with the photo selected.
    const keys = [
      "artboard", "frame", "stickers", "split", ...(lacks("lut") ? [] : ["lut"]), ...(lacks("stickerExtract") ? [] : ["cutout"]), "repaint", "crop",
    ];
    for (const key of keys) {
      if (key === "crop") await openTool(window, "photo");
      await pickTool(window, key);
      // Its panel is there with its controls: an Apply would be one of them.
      const panel = window.locator(`[data-editor-panel="${key}"]`);
      await expect(panel.getByRole("button").last(), key).toBeVisible();
      await expect(window.getByTestId("crop-done")).toHaveCount(key === "crop" ? 1 : 0);
      await expect(apply).toHaveCount(0);
    }
    await window.getByRole("button", { name: "Done", exact: true }).click();
    await expect(window.locator('[data-editor-panel="photo"]').getByTestId("frame-photo-radius")).toBeVisible();
    await expect(window.getByTestId("crop-done")).toHaveCount(0);
  });

  test("Cut Out opens on the detection, the library under it", async () => {
    test.skip(lacks("stickerExtract"), "the sticker browser and tool are macOS-only for now (electron/capabilities.js)");
    await pickTool(window, "cutout");
    const panel = window.locator('[data-editor-panel="cutout"]');
    await expect(panel.getByRole("button", { name: /Detect subjects/i })).toBeVisible();
    await expect(panel.getByRole("heading", { name: /^Library$/i })).toBeVisible();
  });

  test("AI Repaint opens from the rail without errors", async () => {
    await pickTool(window, "repaint");
    // A real panel anchor — the one-time prompt input (body-visible was vacuous)
    await expect(window.getByPlaceholder(/Enter a one-time prompt/i)).toBeVisible({ timeout: 5_000 });
  });
});
