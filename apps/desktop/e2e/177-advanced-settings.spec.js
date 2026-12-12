// Advanced controls start closed every time their panel opens. A keyboard
// can reach them, and closing them leaves the user's saved choices intact.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, lacks, openEditorOn, openTool } = require("./helpers/app");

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

test("a custom depth model stays selected and its filename is only shown on request", async () => {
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
    await openEditorOn(window, photo);
    await openTool(window, "image");
    const depth = window.locator('[data-editor-section="Scene Depth"]');
    const advanced = depth.getByText("Advanced depth settings");
    const filename = depth.getByText("Studio.mlpackage");
    await expect(depth.getByRole("button", { name: /Generate scene depth/ })).toBeVisible();
    await expect(advanced).toContainText("Custom");
    await expect(filename).toBeHidden();
    await advanced.click();
    await expect(filename).toBeVisible();
    await expect(depth.locator('[data-depth-model="custom"]')).toHaveAttribute("aria-pressed", "true");
    await expect(depth.getByRole("button", { name: "Built-in" })).toHaveAttribute("aria-pressed", "false");
    await advanced.click();
    await expect(advanced).toContainText("Custom");
    await expect(filename).toBeHidden();
  } finally {
    await closeApp(app, userDataDir);
  }
});
