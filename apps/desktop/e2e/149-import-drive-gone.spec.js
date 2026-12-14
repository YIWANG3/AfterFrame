// An import whose drive isn't there fails and says which folder (#518). It
// used to "succeed": a folder on a drive that wasn't connected imported as
// an empty folder, without a word, and a drive that dropped while its folder
// was walked left the rest out. The user connects the drive and imports
// again, which takes up what the first one didn't.
// The drive is a disk image mounted under /Volumes and ejected (hdiutil).
// Each file of an import is followed by a wait, and to eject it part way the
// spec holds the import after its first file (AFTERFRAME_E2E_IMPORT_HOLD_FILE)
// until the drive is gone: with the wait alone, an eject on a slow CI runner
// once came after the last file.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");
const { createDiskImage, attachDiskImage, detachDiskImage } = require("./helpers/disk-image");

const FILE_DELAY_MS = 700;

test.describe("an import whose drive isn't there", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  test.describe.configure({ mode: "serial" });
  const ctx = {};
  let root, image, volume, shoot, trip, hold;

  const w = () => ctx.window;
  const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
  const pathsIn = async (folder) => (await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 })))
    .map((row) => row.image_path).filter((file) => file.startsWith(folder + path.sep)).sort();
  const importStatus = () => w().evaluate(() => window.mediaWorkspace.getImportStatus());
  const processed = async () => Number((await importStatus())?.result?.current_phase?.result?.processed || 0);
  const importEnded = () => expect.poll(async () => !!(await importStatus())?.running, { timeout: 60_000, intervals: [250] }).toBe(false);
  // The next import to end after the one with this id, and how.
  const nextImportEnds = (afterJobId) => expect.poll(async () => {
    const status = await importStatus();
    return status?.jobId && status.jobId !== afterJobId && !status.running ? status.status : null;
  }, { timeout: 60_000, intervals: [250] });
  const dismissToasts = async () => {
    const buttons = w().locator("[data-testid='toast-card'] button[aria-label='Dismiss']");
    while (await buttons.count()) await buttons.first().click();
  };
  const failedToast = (name) => w().getByText(`Couldn't import “${name}”`, { exact: true });
  const runImportPipeline = () => ctx.app.evaluate(({ Menu, BrowserWindow }) => {
    const find = (items) => {
      for (const item of items || []) {
        if (item.label === "Run Import Pipeline") return item;
        const inner = find(item.submenu?.items);
        if (inner) return inner;
      }
      return null;
    };
    const item = find(Menu.getApplicationMenu()?.items);
    if (!item) return false;
    const win = BrowserWindow.getAllWindows()[0];
    item.click(undefined, win, win?.webContents);
    return true;
  });
  const attach = () => attachDiskImage(image);
  const detach = async () => {
    if (volume) await detachDiskImage(image, volume);
  };
  // Imports `folders` and ejects the drive a file in. The import waits after
  // that file while `hold` is there, so the drive goes while the folder is
  // still being read, however long the eject takes.
  const importEjectingAfterOneFile = async (folders) => {
    fs.writeFileSync(hold, "");
    try {
      await importThroughToolbar(ctx.app, w(), folders);
      await expect.poll(processed, { timeout: 30_000, intervals: [100] }).toBeGreaterThanOrEqual(1);
      await detach();
      // Still at that file: the rest of the folder comes after the eject.
      expect(await processed()).toBe(1);
    } finally {
      fs.rmSync(hold, { force: true });
    }
  };

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-drive-gone-")));
    image = path.join(root, "drive.dmg");
    hold = path.join(root, "hold-import");
    createDiskImage(image, { sizeMb: 24, volumeName: `AFE2EGONE${process.pid}${Date.now().toString(36)}` });
    volume = attach();
    shoot = path.join(volume, "Shoot");
    trip = path.join(volume, "Trip");
    fs.mkdirSync(shoot);
    fs.mkdirSync(path.join(trip, "Day 2"), { recursive: true });
    for (const name of ["a", "b"]) await writeUniqueJpeg(path.join(shoot, `Shoot_${name}.jpg`));
    for (const name of ["a", "b", "c", "d", "e"]) await writeUniqueJpeg(path.join(trip, `Trip_${name}.jpg`));
    await writeUniqueJpeg(path.join(trip, "Day 2", "Trip_f.jpg"));

    Object.assign(ctx, await launchApp({
      testName: "import-drive-gone",
      env: { AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS: String(FILE_DELAY_MS), AFTERFRAME_E2E_IMPORT_HOLD_FILE: hold },
    }));
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, w(), [shoot]);
    await expect(card(path.join(shoot, "Shoot_a.jpg"))).toBeVisible({ timeout: 30_000 });
    await importEnded();
  });

  test.afterAll(async () => {
    if (ctx.app) await closeApp(ctx.app, ctx.userDataDir);
    await detach();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("ejected part way: the import fails and says which folder isn't connected", async () => {
    // A file in, the drive goes.
    await importEjectingAfterOneFile([trip]);
    expect(fs.existsSync(volume)).toBe(false);

    await expect(failedToast("Trip")).toBeVisible({ timeout: 30_000 });
    await expect(w().getByText(/^Its drive or network share isn't connected/)).toBeVisible();
    const status = await importStatus();
    expect(status).toMatchObject({ running: false, status: "failed", error: `import_source_unavailable: ${trip}` });
    // Not the whole folder: the import didn't carry on as if it were done.
    expect((await pathsIn(trip)).length).toBeLessThan(6);
  });

  test("Run Import Pipeline reports both offline folders and finishes the local roots", async () => {
    await dismissToasts();
    const before = [...await pathsIn(shoot), ...await pathsIn(trip)];
    const last = (await importStatus())?.jobId;
    expect(await runImportPipeline()).toBe(true);
    // The fixture catalog also has three connected local roots.
    await nextImportEnds(last).toBe("succeeded");
    const job = await importStatus();
    expect(job.result.partial).toBe(true);
    expect([...job.result.failed_sources].sort()).toEqual([shoot, trip].sort());
    expect(job.phaseResults.find((p) => p.result.already_in_catalog != null).result.already_in_catalog).toBeGreaterThan(0);
    const warning = w().getByTestId("toast-card").filter({ hasText: "Import partially completed" });
    await expect(warning).toContainText("Shoot", { timeout: 10_000 });
    await expect(warning).toContainText("Trip");
    // Its photos are still in the library, as they were.
    expect([...await pathsIn(shoot), ...await pathsIn(trip)]).toEqual(before);
    expect(await pathsIn(shoot)).toHaveLength(2);
  });

  test("connected again: importing the folder again brings in the rest", async () => {
    expect(attach()).toBe(volume);
    const last = (await importStatus())?.jobId;
    await importThroughToolbar(ctx.app, w(), [trip]);
    await nextImportEnds(last).toBe("succeeded");
    expect((await importStatus())?.imageDirs).toEqual([trip]);
    await expect(card(path.join(trip, "Day 2", "Trip_f.jpg"))).toBeVisible({ timeout: 15_000 });
    expect(await pathsIn(trip)).toHaveLength(6);
    expect(await pathsIn(shoot)).toHaveLength(2);
  });

  test("ejecting one drive mid-import still brings in the next local folder", async () => {
    await dismissToasts();
    const remote = path.join(volume, "Remote");
    const local = path.join(root, "Local");
    fs.mkdirSync(remote);
    fs.mkdirSync(local);
    for (let i = 0; i < 6; i++) await writeUniqueJpeg(path.join(remote, `remote-${i}.jpg`));
    const photo = path.join(local, "local.jpg");
    await writeUniqueJpeg(photo);
    const last = (await importStatus())?.jobId;
    await importEjectingAfterOneFile([remote, local]);
    await nextImportEnds(last).toBe("succeeded");
    expect((await importStatus()).result).toMatchObject({ partial: true, failed_sources: [remote] });
    await expect(w().getByText("Import partially completed", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(card(photo)).toBeVisible({ timeout: 15_000 });
    const kept = await pathsIn(remote);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(6);
  });
});
