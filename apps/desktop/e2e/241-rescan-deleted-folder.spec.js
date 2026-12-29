// Add RAW Sources and Run Import go over every folder the library was
// imported from. One the user had removed and deleted was looked for all the
// same: "Import partially completed", each time (#789). And photos taken out
// of the library, their files still in the folder, came back with it.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

const RAW_FIXTURE = path.join(__dirname, "fixtures", "raw", "luna-morning.dng");

test.describe("folders deleted since they were imported", () => {
  test.describe.configure({ mode: "serial" });
  let ctx, root, trip, colour, raws;

  const w = () => ctx.window;
  const css = (value) => value.replace(/[\\"]/g, "\\$&");
  const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
  const status = () => w().evaluate(() => window.mediaWorkspace.getImportStatus());
  const partial = () => w().getByTestId("toast-card").filter({ hasText: "Import partially completed" });
  // The import after `previous` has ended, and what it did.
  const finished = async (previous) => {
    await expect.poll(async () => {
      const job = await status();
      return job?.jobId && job.jobId !== previous && !job.running ? job.status : null;
    }, { timeout: 60_000 }).toBe("succeeded");
    return status();
  };
  async function fromToolbar(entry) {
    await w().locator(".app-toolbar button").first().click();
    await w().locator(".app-toolbar").first().getByRole("button", { name: entry, exact: true }).click();
  }
  async function addRawSources(folder) {
    await ctx.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, folder);
    await fromToolbar("Add Raw Sources");
  }

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-rescan-")));
    trip = path.join(root, "Trip");
    colour = path.join(root, "P3 Color Test");
    raws = path.join(root, "RAWs");
    for (const folder of [trip, colour, raws]) fs.mkdirSync(folder);
    for (const name of ["kept.jpg", "removed.jpg"]) await writeUniqueJpeg(path.join(trip, name));
    await writeUniqueJpeg(path.join(colour, "p3.jpg"));
    fs.copyFileSync(RAW_FIXTURE, path.join(raws, "luna-morning.dng"));
    ctx = await launchApp({ testName: "rescan-deleted-folder", catalogFixture: "empty" });
    await expect(w().getByText("No indexed assets yet")).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, w(), [trip, colour]);
    await finished(null);
    await expect(galleryCards(w())).toHaveCount(3, { timeout: 15_000 });
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("a folder removed from the library and the disk is not looked for by Add Raw Sources", async () => {
    // One photo out of the library, its file left in the folder.
    await card(path.join(trip, "removed.jpg")).click({ button: "right" });
    await w().getByTestId("gallery-context-menu").getByText("Delete from Catalog", { exact: true }).click();
    await w().getByRole("button", { name: "Remove", exact: true }).click();
    await expect(card(path.join(trip, "removed.jpg"))).toHaveCount(0, { timeout: 15_000 });

    const row = w().locator(`[data-disk-folder="${css(colour)}"]`);
    if (!(await row.count())) await w().locator(`[data-disk-folder-toggle="${css(root)}"]`).dispatchEvent("click");
    await row.click({ button: "right" });
    await w().getByTestId("sidebar-disk-folder-menu").locator("[data-menu-item='remove']").click();
    await w().locator("[data-choice='library']").click();
    await expect(row).toHaveCount(0, { timeout: 15_000 });
    fs.rmSync(colour, { recursive: true });

    const before = (await status()).jobId;
    await addRawSources(raws);
    const job = await finished(before);
    expect(job.imageDirs).toEqual([trip]);
    expect(job.result.failed_sources).toBeUndefined();
    expect(job.phaseResults.find((phase) => phase.key === "scan_sources").result.discovered).toBe(1);
    await expect(card(path.join(trip, "kept.jpg"))).toBeVisible();
    await expect(card(path.join(trip, "removed.jpg"))).toHaveCount(0);
    await expect(partial()).toHaveCount(0);
  });

  test("a folder only deleted on disk is passed over by both, and new photos still come in", async () => {
    const extra = path.join(root, "Extra");
    fs.mkdirSync(extra);
    await writeUniqueJpeg(path.join(extra, "extra.jpg"));
    let before = (await status()).jobId;
    await importThroughToolbar(ctx.app, w(), [extra]);
    before = (await finished(before)).jobId;
    await expect(card(path.join(extra, "extra.jpg"))).toBeVisible({ timeout: 15_000 });
    fs.rmSync(extra, { recursive: true });
    await writeUniqueJpeg(path.join(trip, "new.jpg"));

    await addRawSources(raws);
    let job = await finished(before);
    expect(job.imageDirs).toEqual(expect.arrayContaining([trip, extra]));
    expect(job.result.failed_sources).toBeUndefined();
    await expect(card(path.join(trip, "new.jpg"))).toBeVisible({ timeout: 15_000 });

    await fromToolbar("Run Import Pipeline");
    job = await finished(job.jobId);
    expect(job.result.failed_sources).toBeUndefined();
    await expect(card(path.join(trip, "removed.jpg"))).toHaveCount(0);
    await expect(partial()).toHaveCount(0);
  });

  test("a folder the user picks is imported whole, removed photos too", async () => {
    const before = (await status()).jobId;
    await importThroughToolbar(ctx.app, w(), [trip]);
    await finished(before);
    await expect(card(path.join(trip, "removed.jpg"))).toBeVisible({ timeout: 15_000 });
  });
});
