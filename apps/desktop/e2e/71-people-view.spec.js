// The candidate page remains useful before any groups exist: it should be
// reachable from the normal sidebar and explain the next local-only step.
// Group contents are covered by the sidecar persistence/query tests because
// they depend on a real Core ML model and face embeddings.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, lacks, galleryCards } = require("./helpers/app");

test.skip(lacks("people"), "people recognition is macOS-only for now (electron/capabilities.js)");

test.describe("without a face model", () => {
  let ctx;

  test.beforeAll(async () => {
    ctx = await launchApp({ testName: "people-view" });
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  });

  test("People sidebar opens the local people wall", async () => {
    const people = ctx.window.getByRole("navigation").first().getByRole("button", { name: "People & Pets", exact: true });
    await expect(people).toHaveCount(1);
    await people.click();
    await expect(ctx.window.getByRole("heading", { name: "People & Pets", exact: true })).toBeVisible();
    // A build without the bundled model can't scan; the empty state points to
    // Settings instead of offering a download.
    await expect(ctx.window.getByText("No face model in this build")).toBeVisible();
    await expect(ctx.window.getByRole("button", { name: "Scan", exact: true }).first()).toBeDisabled();
    await expect(ctx.window.getByText(/download/i)).toHaveCount(0);
  });
});

test.describe("with the built-in face model", () => {
  let ctx;

  test.beforeAll(async () => {
    ctx = await launchApp({ testName: "people-view-bundled", peopleModel: "stub" });
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  });

  test("People is ready to scan with nothing to download", async () => {
    await ctx.window.getByRole("navigation").first().getByRole("button", { name: "People & Pets", exact: true }).click();
    await expect(ctx.window.getByText("No people or pets yet")).toBeVisible();
    await expect(ctx.window.getByRole("button", { name: "Scan", exact: true }).first()).toBeEnabled();
  });

  test("Settings shows the built-in model as active and not removable", async () => {
    await ctx.window.keyboard.press("ControlOrMeta+,");
    await ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "People & Pets" }).click();
    await expect(ctx.window.getByText(/Built into AfterFrame · 125 MB/)).toBeVisible();
    await expect(ctx.window.getByRole("button", { name: /Download/ })).toHaveCount(0);
    await ctx.window.getByRole("button", { name: "Manage models" }).click();
    await expect(ctx.window.getByText("Installed models", { exact: true })).toBeHidden();
    await ctx.window.getByTestId("face-model").getByRole("button", { name: /Face recognition/ }).click();
    await expect(ctx.window.getByText("Installed models", { exact: true })).toBeVisible();
    await expect(ctx.window.getByTitle("Remove model")).toHaveCount(0);
    await ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "People & Pets" }).click();
    const autoIndex = ctx.window.getByText("Analyze people and pets after import", { exact: true })
      .locator("xpath=ancestor::div[contains(@class,'justify-between')][1]").getByRole("switch");
    await expect(autoIndex).toBeEnabled();
  });
});
