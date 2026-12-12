// The import queue belongs to the open catalog in main. While one import
// runs, a watcher, a manual re-import and an agent can all ask for photos.
// The watcher must respect removals, the manual import must undo them, and
// all three requests must survive losing the window that submitted them.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, importThroughToolbar, importAndWait, callTool, waitForMcp } = require("./helpers/app");
const { makeImportDir, writeUniqueJpeg } = require("./helpers/images");

test("queued watcher, manual and MCP imports keep their own files and survive replacing the window", async () => {
  test.setTimeout(150_000);
  const ctx = await launchApp({ testName: "import-queue", env: { AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS: "150" } });
  const mcp = (name, args) => callTool(ctx.mcpPort, name, args);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-queue-")));
  const running = fs.realpathSync(makeImportDir("busy", 100));
  const dock = ctx.window.getByTestId("job-dock-card").filter({ hasText: /^Import/ });
  try {
    await waitForMcp(ctx.mcpPort);
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    const [removed, manual, fresh, agent] = await Promise.all(["removed", "manual", "fresh", "agent"]
      .map((name) => writeUniqueJpeg(path.join(root, `Queue524_${name}.jpg`))));
    // Two photos removed from the catalog, both still on disk.
    const before = await importAndWait(ctx.mcpPort, { image_dirs: [removed, manual] });
    expect(before.status).toBe("succeeded");
    const { assets } = await mcp("search_assets", { query: "Queue524" });
    expect(assets).toHaveLength(2);
    expect((await mcp("delete_assets", { asset_ids: assets.map((a) => a.asset_id) })).deleted).toBe(2);
    await expect(dock).toHaveCount(0, { timeout: 15_000 });

    await importThroughToolbar(ctx.app, ctx.window, [running]);
    await expect(dock).toBeVisible({ timeout: 15_000 });
    const first = await ctx.window.evaluate(() => window.mediaWorkspace.getImportStatus());
    // The same notification as chokidar, independent of fs-watch timing on CI.
    await ctx.app.evaluate(({ BrowserWindow }, files) => {
      BrowserWindow.getAllWindows()[0].webContents.send("workspace:watched-import", files);
    }, [removed, fresh]);
    await expect(dock).toContainText("Queued changes: 2 media · 0 sources", { timeout: 15_000 });
    await importThroughToolbar(ctx.app, ctx.window, [manual]);
    await expect(dock).toContainText("Queued changes: 3 media · 0 sources", { timeout: 15_000 });
    const queued = await mcp("import_directory", { image_dirs: [agent] });
    expect(queued).toMatchObject({ queued: true, job_id: null, running_job_id: first.jobId });
    await expect(dock).toContainText("Queued changes: 4 media · 0 sources", { timeout: 15_000 });

    // On macOS even the last window can close. Elsewhere a reload also
    // discards the renderer's entire React tree without quitting the app.
    if (process.platform === "darwin") await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].destroy());
    else await ctx.window.reload();
    await expect.poll(async () => (await mcp("search_assets", { query: "Queue524_agent" })).count,
      { timeout: 90_000, intervals: [500, 1000] }).toBe(1);
    if (process.platform === "darwin") {
      const reopened = ctx.app.waitForEvent("window");
      await ctx.app.evaluate(({ app }) => app.emit("activate"));
      ctx.window = await reopened;
    }
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    const names = () => ctx.window.evaluate(async () => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", search: "Queue524", limit: 10 });
      return rows.map((row) => row.stem).sort();
    });
    await expect.poll(names, { timeout: 15_000 }).toEqual(["Queue524_agent", "Queue524_fresh", "Queue524_manual"]);
    // A finish report for the first import still names that job after
    // the next three have started.
    const finished = await ctx.window.evaluate((id) => window.mediaWorkspace.getImportStatus(id), first.jobId);
    expect(finished).toMatchObject({ status: "succeeded", jobId: first.jobId });
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
    for (const dir of [root, running]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("cancelling the import cancels queued window changes but keeps the agent's request", async () => {
  test.setTimeout(90_000);
  const ctx = await launchApp({ testName: "import-cancel-queue", env: { AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS: "150" } });
  const mcp = (name, args) => callTool(ctx.mcpPort, name, args);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-cancel-queue-")));
  const running = fs.realpathSync(makeImportDir("busy", 100));
  const dock = ctx.window.getByTestId("job-dock-card").filter({ hasText: /^Import/ });
  try {
    await waitForMcp(ctx.mcpPort);
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    const manual = await writeUniqueJpeg(path.join(root, "Queue524_window.jpg"));
    const agent = await writeUniqueJpeg(path.join(root, "Queue524_agent.jpg"));
    await importThroughToolbar(ctx.app, ctx.window, [running]);
    await expect(dock).toBeVisible({ timeout: 15_000 });
    const first = await ctx.window.evaluate(() => window.mediaWorkspace.getImportStatus());
    await importThroughToolbar(ctx.app, ctx.window, [manual]);
    await expect(dock).toContainText("Queued changes: 1 media · 0 sources", { timeout: 15_000 });
    const queued = await mcp("import_directory", { image_dirs: [agent] });
    expect(queued).toMatchObject({ queued: true, running_job_id: first.jobId });
    await dock.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect.poll(async () => (await mcp("get_job_status", { job_id: first.jobId })).status, { timeout: 30_000 })
      .toBe("cancelled");
    await expect.poll(async () => (await mcp("search_assets", { query: "Queue524_agent" })).count, { timeout: 30_000 }).toBe(1);
    expect((await mcp("search_assets", { query: "Queue524_window" })).count).toBe(0);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
    for (const dir of [root, running]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
