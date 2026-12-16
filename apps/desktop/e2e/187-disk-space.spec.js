// #449. Simulate a full catalog or export volume without consuming disk
// space. The import runs in the real sidecar with an isolated catalog.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { launchApp, closeApp, galleryCards, importThroughToolbar, waitForEditor } = require("./helpers/app");
const { makeImportDir } = require("./helpers/images");

test("a full catalog waits, can be cancelled, then resumes a new import in place", async () => {
  test.setTimeout(90_000);
  const dir = makeImportDir("Space449", 2);
  const marker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "af-space-")), "full");
  const ctx = await launchApp({ testName: "space-import", env: { AFTERFRAME_E2E_LOW_SPACE_FILE: marker } });
  const w = ctx.window;
  const status = () => w.evaluate(() => window.mediaWorkspace.getImportStatus());
  const matches = () => w.evaluate(async () => (await window.mediaWorkspace.browseImages({
    status: "all", search: "Space449", limit: 10,
  })).length);
  const card = w.getByTestId("job-dock-card").filter({ hasText: /^Import/ });
  try {
    await galleryCards(w).first().waitFor();
    fs.writeFileSync(marker, "");
    await importThroughToolbar(ctx.app, w, [dir]);
    await expect(card).toContainText("Low disk space", { timeout: 15_000 });
    expect(await matches()).toBe(0);
    await card.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect.poll(async () => (await status()).status, { timeout: 15_000 }).toBe("cancelled");
    await expect(card).toHaveCount(0);

    await importThroughToolbar(ctx.app, w, [dir]);
    await expect(card).toContainText("Low disk space", { timeout: 15_000 });
    const waiting = await status();
    expect(waiting.result.space_wait.reason).toBe("low");
    expect(await matches()).toBe(0);
    fs.unlinkSync(marker);
    await expect.poll(async () => (await status()).status, { timeout: 30_000 }).toBe("succeeded");
    expect((await status()).jobId).toBe(waiting.jobId);
    expect(await matches()).toBe(2);
    await expect(card).toHaveCount(0);
  } finally {
    fs.rmSync(path.dirname(marker), { recursive: true, force: true });
    await closeApp(ctx.app, ctx.userDataDir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Save As reports a full destination without replacing the existing file", async () => {
  const ctx = await launchApp({ testName: "space-save" });
  const w = ctx.window;
  try {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(ctx.userDataDir), "export-"));
    const file = path.join(dir, "keep.jpg");
    fs.writeFileSync(file, "untouched");
    await ctx.app.evaluate(({ dialog }, target) => {
      const io = process.getBuiltinModule("node:fs").promises;
      const path = process.getBuiltinModule("node:path");
      const statfs = io.statfs.bind(io);
      io.statfs = async (folder, ...args) => {
        if (path.relative(path.dirname(target), folder) === "") return { blocks: 1e8, bsize: 4096, bavail: 0 };
        return statfs(folder, ...args);
      };
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    }, file);
    await galleryCards(w).first().click();
    await w.keyboard.press("e");
    await waitForEditor(w, { preview: true });
    await w.getByRole("button", { name: "Save As…", exact: true }).click();
    await expect(w.getByText(/Not enough disk space/).first()).toBeVisible({ timeout: 15_000 });
    expect(fs.readFileSync(file, "utf8")).toBe("untouched");
    expect(fs.readdirSync(dir)).toEqual(["keep.jpg"]);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});
