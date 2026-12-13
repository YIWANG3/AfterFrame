// Lose two selected folders between opening the picker and accepting it.
// Both remaining folders import, and a manual retry imports just the gaps.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

test("a multi-folder import names unavailable sources and finishes the others", async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-import-sources-")));
  const folders = ["Trip", "Local", "Shoot", "Archive"].map((name) => path.join(root, name));
  const photos = folders.map((folder, i) => path.join(folder, `frame-${i}.jpg`));
  const ctx = await launchApp({ testName: "import-isolation" });
  const w = ctx.window;
  const status = () => w.evaluate(() => window.mediaWorkspace.getImportStatus());
  const finished = (previous, expected = "succeeded") => expect.poll(async () => {
    const job = await status();
    return job?.jobId && job.jobId !== previous && !job.running ? job.status : null;
  }, { timeout: 60_000 }).toBe(expected);
  const card = (file) => w.locator(`[data-gallery-item='true']${byImagePath(file)}`);
  try {
    for (const folder of folders) fs.mkdirSync(folder);
    for (const file of photos) await writeUniqueJpeg(file);
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    const before = (await status())?.jobId;
    const accept = await importThroughToolbar(ctx.app, w, folders, { hold: true });
    const missing = [folders[0], folders[2]];
    for (const folder of missing) fs.renameSync(folder, folder + "-offline");
    await accept();
    await finished(before);
    const partial = await status();
    expect(partial.result).toMatchObject({ partial: true, failed_sources: missing });
    const warning = w.getByTestId("toast-card").filter({ hasText: "Import partially completed" });
    await expect(warning).toContainText("Trip · Shoot", { timeout: 15_000 });
    await expect(warning).toContainText("import again");
    await w.getByTitle("Background activity", { exact: true }).click();
    const activity = w.getByTestId("activity-finished");
    await expect(activity).toHaveText("Import partially completed");
    await expect(activity.locator("span")).toHaveAttribute("title", missing.join("\n"));
    await w.keyboard.press("Escape");
    for (const file of [photos[1], photos[3]]) await expect(card(file)).toBeVisible({ timeout: 15_000 });

    for (const folder of missing) fs.renameSync(folder + "-offline", folder);
    await importThroughToolbar(ctx.app, w, folders);
    await finished(partial.jobId);
    const retry = await status();
    expect(retry.result.failed_sources).toBeUndefined();
    const index = retry.phaseResults.find((phase) => phase.result.newly_added != null);
    expect(index.result).toMatchObject({ newly_added: 2, already_in_catalog: 2 });
    for (const file of photos) await expect(card(file)).toBeVisible({ timeout: 15_000 });

    // A selection with no reachable source must still fail.
    const acceptOffline = await importThroughToolbar(ctx.app, w, missing, { hold: true });
    for (const folder of missing) fs.renameSync(folder, folder + "-offline");
    await acceptOffline();
    await finished(retry.jobId, "failed");
    const failed = await status();
    expect(failed.result.failed_sources).toEqual(missing);
    expect(failed.error).toBe(`import_source_unavailable: ${missing[0]}`);
    const failure = w.getByTestId("toast-card").filter({ hasText: "Couldn't import" });
    await expect(failure).toContainText("Trip · Shoot", { timeout: 15_000 });
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
