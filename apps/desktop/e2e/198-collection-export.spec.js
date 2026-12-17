// Export one collection from either context menu. Preview is read-only.
// Folder structure survives duplicate membership, interrupted writes and retries.
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { cloneAssets } = require("./helpers/clone-assets");

async function setup(testName) {
  let originals;
  const ctx = await launchApp({
    testName,
    prepareCatalog(dir) {
      originals = path.join(dir, "clone-images");
      cloneAssets(dir, ["museum", "street"]);
      sqlite(path.join(dir, "catalog.sqlite3"), `
        INSERT INTO collections (collection_id, name, kind) VALUES ('trips', 'Trips', 'manual');
        INSERT INTO collections (collection_id, name, kind, parent_collection_id)
          VALUES ('sub', 'Day / Night', 'manual', 'trips'), ('empty', 'Empty', 'manual', 'sub');
        INSERT INTO collection_items (collection_id, asset_id)
          SELECT 'trips', asset_id FROM assets WHERE stem = 'museum';
        INSERT INTO collection_items (collection_id, asset_id)
          SELECT 'sub', asset_id FROM assets WHERE stem IN ('museum', 'street');
        UPDATE assets SET app_rating=0;
        UPDATE assets SET app_rating=5 WHERE stem='museum';
        INSERT INTO collections (collection_id, name, kind, rules_json)
          VALUES ('rated198','Best','smart','{"version":1,"status":"rated"}');`);
    },
  });
  const out = fs.mkdtempSync(path.join(fs.realpathSync.native(ctx.userDataDir), "export-"));
  await ctx.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, out);
  return { ...ctx, out, originals };
}

async function open(w, selector) {
  await w.locator(selector).click({ button: "right" });
  await w.locator('[data-menu-item="export-tree"]').click();
  return w.getByRole("dialog", { name: /Export .* as folders/ });
}
const action = (dialog, name) => dialog.getByRole("button", { name, exact: true });

test("preview has no side effects, missing originals can be retried without touching successes", async () => {
  const ctx = await setup("tree-retry");
  try {
    const { window: w, out, originals } = ctx;
    const absent = path.join(originals, "street.jpg");
    const original = fs.readFileSync(absent);
    fs.unlinkSync(absent);
    fs.writeFileSync(path.join(out, "Trips"), "keep");
    const dialog = await open(w, '[data-collection-id="trips"]');
    await action(dialog, "Choose folder and preview…").click();
    await expect(dialog.getByRole("status")).toHaveText("Folders 3 · Files 3 · Renamed 2 · Unavailable 1");
    const nested = path.join("Trips 2", "Day - Night");
    await expect(dialog.getByTestId("export-outline").getByTitle(path.join(nested, "street.jpg"), { exact: true })).toContainText("street.jpg");
    await expect(dialog).toContainText("Free space");
    expect(fs.readdirSync(out)).toEqual(["Trips"]);
    await action(dialog, "Export").click();
    await expect(dialog.getByRole("status")).toHaveText("Unfinished items · 1");
    const rootCopy = path.join(out, "Trips 2", "museum.jpg");
    expect(fs.readFileSync(rootCopy)).toEqual(original);
    expect(fs.readFileSync(path.join(out, nested, "museum.jpg"))).toEqual(original);
    expect(fs.readdirSync(path.join(out, nested, "Empty"))).toEqual([]);
    fs.writeFileSync(rootCopy, "changed after export");
    fs.writeFileSync(absent, original);
    await action(dialog, "Retry unfinished").click();
    await expect(dialog.getByRole("status")).toHaveText("Export complete · 3 files");
    expect(fs.readFileSync(path.join(out, nested, "street.jpg"))).toEqual(original);
    expect(fs.readFileSync(path.join(out, "Trips"), "utf8")).toBe("keep");
    expect(fs.readFileSync(rootCopy, "utf8")).toBe("changed after export");
    expect(fs.readdirSync(path.dirname(rootCopy)).sort()).toEqual(["Day - Night", "museum.jpg"]);
    expect(fs.readFileSync(path.join(originals, "museum.jpg"))).toEqual(original);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("a smart collection uses live matches, a fixed PNG preset and both managers", async () => {
  const ctx = await setup("tree-smart");
  try {
    const { window: w, out } = ctx;
    await galleryCards(w).first().waitFor();
    await w.evaluate((folder) => {
      localStorage.setItem("afterframe.pref.export.presets", JSON.stringify({
        presets: [{ id: "press", name: "Print", format: "png", quality: 95, destination: "fixed", folder, subfolder: "" }],
        active: "",
      }));
    }, out);
    await w.reload();
    const smart = '[data-smart-collection="rated198"]';
    const first = await open(w, smart);
    await action(first, "Choose folder and preview…").click();
    await expect(first.getByTestId("export-outline")).toContainText("museum.jpg");
    await w.keyboard.press("Escape");
    await expect(first).toHaveCount(0);
    expect(fs.readdirSync(out)).toEqual([]);
    await w.locator("[data-toolbar-search]").fill("street");
    await expect(galleryCards(w)).toHaveCount(1);
    await galleryCards(w).first().click();
    await w.keyboard.press("4");
    await expect(w.locator(smart).locator("span.tabular-nums")).toHaveText("2");
    await w.getByTestId("sidebar-more-collections").click();
    await w.getByTestId("sidebar-manage-folders").click();
    const manual = await open(w, '[data-folder-id="trips"]');
    await action(manual, "Cancel").click();
    await w.getByTestId("manager-tab-smart").click();
    const dialog = await open(w, '[data-manager-smart="rated198"]');
    await dialog.getByLabel("Export preset").selectOption("press");
    await action(dialog, "Preview").click();
    await expect(dialog.getByRole("status")).toContainText("Folders 1 · Files 2");
    await expect(dialog.getByTestId("export-outline")).toContainText("street.png");

    // Another program takes the previewed name just before the rendered
    // file is published. Do not take the next planned name instead.
    const occupied = path.join(out, "Best", "street.png");
    await ctx.app.evaluate((_, target) => {
      const io = process.getBuiltinModule("node:fs").promises;
      const path = process.getBuiltinModule("node:path");
      const link = io.link;
      io.link = async (source, dest) => {
        if (path.relative(target, dest) === "") {
          io.link = link;
          await io.writeFile(target, "keep", { flag: "wx" });
        }
        return link(source, dest);
      };
    }, occupied);
    await action(dialog, "Export").click();
    await expect(dialog.getByRole("status")).toHaveText("Unfinished items · 1");
    await expect(dialog.getByTestId("export-outline")).toContainText("Name taken");
    expect(fs.readFileSync(occupied, "utf8")).toBe("keep");
    expect(fs.readdirSync(path.dirname(occupied)).sort()).toEqual(["museum.png", "street.png"]);
    fs.unlinkSync(occupied);
    await action(dialog, "Retry unfinished").click();
    await expect(dialog.getByRole("status")).toHaveText("Export complete · 2 files");
    expect(fs.readdirSync(path.join(out, "Best")).sort()).toEqual(["museum.png", "street.png"]);
    expect((await sharp(path.join(out, "Best", "street.png")).metadata()).format).toBe("png");
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("a full destination blocks confirmation and going back writes nothing", async () => {
  const ctx = await setup("tree-space");
  try {
    await ctx.app.evaluate((_, folder) => {
      const io = process.getBuiltinModule("node:fs").promises;
      const path = process.getBuiltinModule("node:path");
      const statfs = io.statfs.bind(io);
      io.statfs = async (dir, ...args) => path.relative(folder, dir) === ""
        ? { blocks: 1e8, bsize: 4096, bavail: 0 } : statfs(dir, ...args);
    }, ctx.out);
    const dialog = await open(ctx.window, '[data-collection-id="trips"]');
    await action(dialog, "Choose folder and preview…").click();
    await expect(dialog.getByRole("alert")).toContainText("Not enough disk space");
    await expect(action(dialog, "Export")).toBeDisabled();
    await action(dialog, "Back").click();
    await action(dialog, "Cancel").click();
    expect(fs.readdirSync(ctx.out)).toEqual([]);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});
