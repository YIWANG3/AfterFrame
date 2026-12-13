// #518 F1. Quit during Move Files To on another disk, just after the first
// original has left its source folder. On reopening, both the moved and the
// untouched photo must still have a file, the same id and the same rating.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, galleryCards, importAndWait, byImagePath } = require("./helpers/app");
const { createDiskImage, attachDiskImage, detachDiskImage } = require("./helpers/disk-image");
const { writeUniqueJpeg } = require("./helpers/images");

test("a cross-volume move survives quitting before the next photo", async () => {
  test.skip(process.platform !== "darwin", "uses a mounted disk image");
  test.setTimeout(120_000);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-e2e-move-")));
  const image = path.join(root, "drive.dmg");
  const shoot = path.join(root, "shoot");
  let volume, ctx;
  try {
    createDiskImage(image, { sizeMb: 16, volumeName: `AFMOVE${process.pid}${Date.now().toString(36)}` });
    volume = attachDiskImage(image);
    const dest = path.join(volume, "Archive");
    fs.mkdirSync(dest);
    fs.mkdirSync(shoot);
    const first = await writeUniqueJpeg(path.join(shoot, "1.jpg"));
    const second = await writeUniqueJpeg(path.join(shoot, "2.jpg"));
    const contents = fs.readFileSync(first);
    ctx = await launchApp({ testName: "interrupted-move" });
    const w = ctx.window;
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    expect((await importAndWait(ctx.mcpPort, { image_dirs: [shoot] })).status).toBe("succeeded");
    const card = (file) => w.locator(`[data-gallery-item='true']${byImagePath(file)}`);
    await expect(card(first)).toBeVisible({ timeout: 15_000 });
    const ids = [await card(first).getAttribute("data-asset-id"), await card(second).getAttribute("data-asset-id")];
    await w.evaluate((ids) => window.mediaWorkspace.setAssetRating(ids, 5), ids);
    // Hold the callback after the real unlink. The old batch-end relink
    // would never get to run once we close the app here.
    await ctx.app.evaluate(({ dialog }, { first, dest }) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dest] });
      const io = process.getBuiltinModule("node:fs").promises;
      const unlink = io.unlink;
      io.unlink = async (file) => {
        await unlink(file);
        if (file === first) await new Promise(() => {});
      };
    }, { first, dest });
    await card(first).click();
    await card(second).click({ modifiers: ["ControlOrMeta"] });
    await card(second).click({ button: "right" });
    await w.getByRole("button", { name: "File Actions", exact: true }).hover();
    await w.getByRole("button", { name: "Move Files To…", exact: true }).click();
    await expect.poll(() => fs.existsSync(first), { timeout: 20_000 }).toBe(false);
    await ctx.app.close();
    const target = path.join(dest, "1.jpg");
    expect(fs.readFileSync(target)).toEqual(contents);
    expect(fs.existsSync(second)).toBe(true);
    expect(fs.readdirSync(dest)).toEqual(["1.jpg"]);

    ctx = await launchApp({ testName: "interrupted-move", reuseUserDataDir: ctx.userDataDir, keepCatalog: true });
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    for (const [i, file] of [target, second].entries()) {
      const row = ctx.window.locator(`[data-gallery-item='true'][data-asset-id='${ids[i]}']`);
      await expect(row).toHaveAttribute("data-image-path", file);
      const detail = await ctx.window.evaluate((id) => window.mediaWorkspace.getAssetDetailById(id), ids[i]);
      expect(detail).toMatchObject({ image_path: file, app_rating: 5 });
    }
  } finally {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (volume) await detachDiskImage(image, volume);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
