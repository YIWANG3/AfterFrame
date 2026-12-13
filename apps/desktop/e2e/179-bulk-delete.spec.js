// #518: Delete Rejected Photos spans the source check's 500-file limit.
// One original stops answering between the sidecar's check and the Trash.
// Its card and rating must survive while every other file reaches the Trash.
const { test, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { launchApp, closeApp, galleryCards, byImagePath } = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");

test("Delete Rejected Photos checks the whole selection and keeps a photo that disconnects", async () => {
  const stems = Array.from({ length: 502 }, (_, n) => `bulk-delete-${n}`);
  const ctx = await launchApp({
    testName: "bulk-delete",
    prepareCatalog(dir) {
      cloneAssets(dir, stems);
      execFileSync("sqlite3", [path.join(dir, "catalog.sqlite3"),
        "UPDATE assets SET app_flag = -1, app_rating = 5 WHERE stem LIKE 'bulk-delete-%'"]);
    },
  });
  try {
    const w = ctx.window;
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    const source = path.join(ctx.catalogDir, "clone-images");
    const kept = path.join(source, "bulk-delete-250.jpg");
    const trash = path.join(ctx.catalogDir, "mock-trash");
    fs.mkdirSync(trash);
    // Only the main process sees the disconnect. The actual sidecar reads
    // all files on disk. Never touch the system Trash.
    await ctx.app.evaluate(({ shell }, { source, kept, trash }) => {
      const io = process.getBuiltinModule("node:fs").promises;
      const paths = process.getBuiltinModule("node:path");
      const stat = io.stat;
      io.stat = async (file, ...args) => {
        if (file === kept) throw Object.assign(new Error("Disconnected"), { code: "ENOTCONN" });
        return stat(file, ...args);
      };
      shell.trashItem = async (file) => {
        if (paths.dirname(file) !== source) throw new Error("Unexpected file");
        await io.rename(file, paths.join(trash, paths.basename(file)));
      };
    }, { source, kept, trash });

    await w.keyboard.press("ControlOrMeta+Backspace");
    await expect(w.getByText("502 rejected photos in this view.")).toBeVisible();
    await w.locator("[data-choice='trash']").click();
    await expect(w.getByText("1 photo wasn't deleted", { exact: true })).toBeVisible({ timeout: 20_000 });
    expect(fs.readdirSync(source)).toEqual([path.basename(kept)]);
    expect(fs.readdirSync(trash)).toHaveLength(501);
    const rows = await w.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 }));
    const remaining = rows.filter((row) => path.dirname(row.image_path) === source);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({ image_path: kept, app_rating: 5, app_flag: -1 });
    await expect(w.locator(`[data-gallery-item='true']${byImagePath(kept)}`)).toBeVisible();
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});
