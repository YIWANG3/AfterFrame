// Enabling auto-sync (or re-syncing) a folder whose photos are already in the
// catalog must not open unchanged originals to re-check source readiness. On a
// NAS share, opening every unchanged JPEG to verify its EOI marker turned a
// watched-folder catch-up over ~19,000 unchanged photos into a 45-minute scan.
//
// Removing read permission (chmod 0o000) keeps stat(2) working with the same
// size and mtime while making any open(2) fail with EACCES. A new readable
// photo in the same folder still imports, and a new truncated JPEG is still
// deferred by validate_source_ready.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, callTool, byImagePath, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

test.describe("watched folder re-import skips reading unchanged files", () => {
  test.skip(process.platform === "win32", "chmod 0o000 to prove files are never opened is POSIX-only");
  test.describe.configure({ mode: "serial" });

  let ctx;
  let root;
  let exportsDir;
  let unchangedFiles = [];

  const card = (file) => ctx.window.locator(`[data-gallery-item='true']${byImagePath(file)}`);
  const importStatus = () => ctx.window.evaluate(() => window.mediaWorkspace.getImportStatus());

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-unchanged-noread-")));
    exportsDir = path.join(root, "Exports");
    fs.mkdirSync(exportsDir, { recursive: true });
    for (let i = 0; i < 5; i += 1) {
      unchangedFiles.push(await writeUniqueJpeg(path.join(exportsDir, `Unchanged_${i}.jpg`)));
    }

    ctx = await launchApp({ testName: "reimport-unchanged-no-read" });
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    let initial = await callTool(ctx.mcpPort, "import_directory", { image_dirs: [exportsDir] });
    const deadline = Date.now() + 60_000;
    while (!initial.done && initial.job_id && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const job = await callTool(ctx.mcpPort, "get_job_status", { job_id: initial.job_id });
      initial = { ...initial, done: !job.running, status: job.status, error: job.error };
    }
    expect(initial.status, JSON.stringify(initial)).toBe("succeeded");
    await expect.poll(async () => (await importStatus())?.running, { timeout: 30_000 }).toBe(false);
    for (const file of unchangedFiles) {
      await expect(card(file)).toBeVisible({ timeout: 30_000 });
    }
  });

  test.afterAll(async () => {
    for (const file of unchangedFiles) {
      try { fs.chmodSync(file, 0o644); } catch {}
    }
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("addWatchedDir skips opening unchanged photos while validating new ones", async () => {
    test.setTimeout(120_000);
    const firstJobId = (await importStatus())?.jobId;

    // Strip read permission from all 5 already-imported files: stat() still
    // matches (size, mtime), while any open() raises EACCES.
    for (const file of unchangedFiles) {
      fs.chmodSync(file, 0o000);
    }

    const newOk = await writeUniqueJpeg(path.join(exportsDir, "New_ok.jpg"));
    const newPartial = path.join(exportsDir, "New_partial.jpg");
    const validBytes = fs.readFileSync(newOk);
    fs.writeFileSync(newPartial, validBytes.subarray(0, Math.max(128, Math.floor(validBytes.length / 2))));

    // addWatchedDir triggers workspace:watched-import (respect_tombstones=True).
    await ctx.window.evaluate((dir) => window.mediaWorkspace.addWatchedDir(dir), exportsDir);

    await expect.poll(async () => {
      const st = await importStatus();
      return st?.jobId && st.jobId !== firstJobId && !st.running ? st.status : null;
    }, { timeout: 30_000, intervals: [250] }).toBe("succeeded");

    await expect(card(newOk)).toBeVisible({ timeout: 15_000 });
    await expect(card(newPartial)).toHaveCount(0);

    const status = await importStatus();
    const indexed = (status.phaseResults || []).find((phase) => phase.key === "index_processed_media")?.result || {};
    expect(indexed.already_in_catalog).toBe(unchangedFiles.length);
    expect(indexed.newly_added).toBe(1);
    expect(indexed.deferred_files).toBe(1);
    expect(indexed.unreadable?.count ?? 0).toBe(0);
  });
});
