// A photo on a drive or network share that isn't connected is not missing
// (#518 P0). Offline used to read as missing everywhere, and worse:
//   - Verify Files (and the Missing view) handed the record — rating, tags,
//     folders — to a copy of the same bytes imported from elsewhere, while the
//     drive was merely unplugged; the drive's file came back as a bare photo;
//   - Delete from Disk removed the records of photos whose files it couldn't
//     reach (the dialog had promised the Trash);
//   - Remove from Library wrote no tombstone, so the drive's photos came back
//     with the drive.
// The drive is a disk image mounted under /Volumes and ejected (hdiutil).

const { test, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

test.describe("photos on a drive that isn't connected", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  test.describe.configure({ mode: "serial" });
  const ctx = {};
  let root, image, volume, local, nas, copy, ids;

  const w = () => ctx.window;
  const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
  const rows = () => w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 }));
  const rowById = async (id) => (await rows()).find((row) => row.asset_id === id) || null;
  const toast = (text) => w().getByText(text, { exact: true });
  const verifyFiles = () => ctx.app.evaluate(({ Menu, BrowserWindow }) => {
    const file = Menu.getApplicationMenu()?.items.find((item) => item.label === "File");
    const item = file?.submenu?.items.find((entry) => entry.label === "Verify Files");
    if (!item) return false;
    const win = BrowserWindow.getAllWindows()[0];
    item.click(undefined, win, win?.webContents);
    return true;
  });
  async function contextMenu(file, item) {
    await card(file).click();
    await card(file).click({ button: "right" });
    await w().getByText(item, { exact: true }).click();
  }
  async function importAndWait(paths) {
    await importThroughToolbar(ctx.app, w(), paths);
    for (const file of paths) await expect(card(file)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), {
      timeout: 30_000, intervals: [250],
    }).toBe(false);
  }
  const attach = () => {
    const out = execFileSync("hdiutil", ["attach", image, "-nobrowse"], { encoding: "utf8" });
    const mount = out.split("\n").map((line) => line.split("\t").pop().trim()).find((field) => field.startsWith("/Volumes/"));
    if (!mount) throw new Error(`no mount point in: ${out}`);
    return mount;
  };
  const detach = () => {
    if (volume && fs.existsSync(volume)) execFileSync("hdiutil", ["detach", volume, "-force"], { stdio: "ignore" });
  };

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-offline-")));
    image = path.join(root, "drive.dmg");
    execFileSync("hdiutil", ["create", "-size", "16m", "-fs", "HFS+", "-volname", `AFE2EOFF${process.pid}${Date.now().toString(36)}`, image], { stdio: "ignore" });
    volume = attach();
    nas = {};
    for (const name of ["one", "two", "three"]) nas[name] = await writeUniqueJpeg(path.join(volume, `Nas_${name}.jpg`));
    local = path.join(root, "Local");
    fs.mkdirSync(local);
    copy = path.join(local, "Nas_one.jpg");
    fs.copyFileSync(nas.one, copy);

    Object.assign(ctx, await launchApp({ testName: "offline-originals" }));
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await importAndWait(Object.values(nas));
    // A copy of one of them, imported from the local disk while the drive is
    // there: a photo of its own (a backup, say).
    await importAndWait([copy]);
    ids = {};
    for (const [name, file] of Object.entries(nas)) ids[name] = await card(file).getAttribute("data-asset-id");
    ids.copy = await card(copy).getAttribute("data-asset-id");
    expect(new Set(Object.values(ids)).size).toBe(4);
    await card(nas.one).click();
    await w().keyboard.press("4");
    await expect.poll(async () => (await rowById(ids.one))?.app_rating).toBe(4);
    detach();
    expect(fs.existsSync(volume)).toBe(false);
  });

  test.afterAll(async () => {
    if (ctx.app) await closeApp(ctx.app, ctx.userDataDir);
    detach();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("Verify Files says they aren't connected, leaves them as they were, and doesn't hand one to its copy", async () => {
    expect(await verifyFiles()).toBe(true);
    await expect(toast("3 photos not connected")).toBeVisible({ timeout: 15_000 });
    const one = await rowById(ids.one);
    expect(one).toMatchObject({ image_path: nas.one, app_rating: 4, exists_on_disk: true });
    expect(await rowById(ids.copy)).toMatchObject({ image_path: copy });
    expect((await rows()).length).toBeGreaterThanOrEqual(4);
    expect(await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "missing", limit: 1000 }).then((list) => list.length))).toBe(0);
    for (const file of Object.values(nas)) {
      await expect(card(file).locator("[data-source-state]")).toHaveAttribute("data-source-state", "offline", { timeout: 10_000 });
    }
  });

  test("the Inspector says the drive isn't connected, not that the file moved", async () => {
    await card(nas.two).click();
    const banner = w().getByTestId("inspector-missing");
    await expect(banner).toHaveAttribute("data-source-state", "offline", { timeout: 10_000 });
    await expect(banner).toContainText("The drive or network share this photo is on isn't connected");
  });

  test("Delete from Disk leaves it alone, file and record, and says why", async () => {
    await contextMenu(nas.three, "Delete from Disk…");
    await w().getByRole("button", { name: "Move to Trash" }).click();
    await expect(toast("1 photo wasn't deleted")).toBeVisible({ timeout: 10_000 });
    await expect(card(nas.three)).toBeVisible();
    expect(await rowById(ids.three)).toMatchObject({ image_path: nas.three });
  });

  test("Remove from Library while it isn't connected: it doesn't come back with the drive", async () => {
    await contextMenu(nas.two, "Delete from Catalog");
    await w().getByRole("button", { name: "Remove", exact: true }).click();
    await expect(card(nas.two)).toHaveCount(0, { timeout: 10_000 });

    expect(attach()).toBe(volume);
    const scan = await w().evaluate((dir) => window.mediaWorkspace.scanNewMedia([dir]), volume);
    expect(scan.new_files).toEqual([]);
    expect(scan.tombstoned).toBe(1);
    // Back: the others are there again, nothing is missing.
    expect(await verifyFiles()).toBe(true);
    await expect(toast("All files present")).toBeVisible({ timeout: 15_000 });
    expect(await rowById(ids.three)).toMatchObject({ image_path: nas.three, exists_on_disk: true });
  });
});
