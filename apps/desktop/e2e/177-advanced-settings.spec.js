// Advanced controls start closed every time their panel opens. A keyboard
// can reach them, and closing them leaves the user's saved choices intact.
// The depth model of one's own is chosen in Settings, which the panel of a
// text on the photo opens at it.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, lacks, openEditorOn, insertText } = require("./helpers/app");

test("annotation limits stay saved behind a keyboard-accessible disclosure", async () => {
  const { app, window, userDataDir } = await launchApp({ testName: "advanced-annotation" });
  try {
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
    const pane = window.locator("[data-settings-overlay]");
    const advanced = pane.getByText("Advanced annotation settings", { exact: true });
    const openTab = async () => {
      await window.keyboard.press("ControlOrMeta+,");
      await pane.getByRole("navigation").getByRole("button", { name: "AI Annotation" }).click();
      await expect(advanced).toBeVisible();
    };
    const field = (name) => pane.getByRole("spinbutton", { name });
    await openTab();
    await expect(pane.getByRole("button", { name: "Add new provider" })).toBeVisible();
    for (const label of ["Auto-annotate on import", "Tag languages", "Custom instructions"]) {
      await expect(pane.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(pane.getByRole("spinbutton")).toHaveCount(0);
    await advanced.focus();
    await window.keyboard.press("Enter");
    await expect(field("Max tags per image")).toHaveValue("10");
    await expect(field("Max description length")).toHaveValue("200");
    await expect(field("Video frame interval")).toHaveValue("0");
    await expect(field("Concurrent requests")).toHaveValue("3");
    await field("Concurrent requests").fill("5");
    await advanced.focus();
    await window.keyboard.press("Space");
    await expect(pane.getByRole("spinbutton")).toHaveCount(0);
    await window.keyboard.press("Escape");
    await expect(pane).toHaveCount(0);
    await openTab();
    await expect(pane.getByRole("spinbutton")).toHaveCount(0);
    await advanced.click();
    await expect(field("Concurrent requests")).toHaveValue("5");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a custom depth model stays selected, and a text's panel says so, naming it only where it is chosen", async () => {
  test.skip(lacks("depth"), "The depth engine needs a supported macOS build.");
  const { app, window, userDataDir } = await launchApp({ testName: "advanced-depth" });
  try {
    // Choose a file before the editor mounts. No inference is needed to
    // inspect a saved choice, so an empty package in this test's profile suffices.
    const model = path.join(userDataDir, "Studio.mlpackage");
    fs.mkdirSync(model);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, model);
    await window.evaluate(() => window.mediaWorkspace.pickDepthModel());
    await window.reload();
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
    const photo = await window.evaluate(async () => (await window.mediaWorkspace.browseImages({ status: "all", limit: 20 }))
      .find((row) => row.asset_type !== "video"));
    await openEditorOn(window, photo, "none");
    await insertText(window);
    const depth = window.locator('[data-editor-panel="layer"] [data-editor-section="Scene Depth"]');
    const row = depth.getByTestId("depth-model-settings");
    await expect(depth.getByTestId("depth-make")).toHaveText("Generate");
    await expect(row).toContainText("Custom");
    await expect(row).toHaveAttribute("title", /Studio\.mlpackage$/);
    await expect(depth.getByText("Studio.mlpackage")).toHaveCount(0);

    // It opens Settings, over the editor, at the models: by its name there.
    await row.click();
    const item = window.getByTestId("depth-model");
    await expect(item).toContainText("Studio.mlpackage");
    await expect(item.getByText("Custom", { exact: true })).toBeVisible();
    await window.keyboard.press("Escape");
    await expect(item).toHaveCount(0);
    await expect(row).toContainText("Custom");

    // The built-in one put back there: the panel has no more to say of it.
    await row.click();
    await item.getByRole("button", { name: /Scene depth/ }).click();
    await item.getByRole("button", { name: "Use built-in model", exact: true }).click();
    await expect(item).toContainText("Depth Anything V2 Small");
    await window.keyboard.press("Escape");
    await expect(item).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await expect(depth.getByTestId("depth-make")).toHaveText("Generate");
    expect(fs.existsSync(model)).toBe(true);
  } finally {
    await closeApp(app, userDataDir);
  }
});
