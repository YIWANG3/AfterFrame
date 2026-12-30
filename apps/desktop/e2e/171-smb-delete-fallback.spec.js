// Permanent-delete fallback when the target volume has no Trash (e.g. an
// SMB/NAS share): Delete from Disk first tries shell.trashItem; if the volume
// has no Trash, a second confirmation says how many photos and files (a paired
// RAW among them) would be deleted for good, and exactly those are. Cancelling
// leaves files and catalog records untouched; a locked file or a damaged Trash
// never offers permanent deletion. The stub rejects with the sentences
// shell.trashItem gives on macOS (electron/deleteFromDisk.js), not with a code:
// the real one has none.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, byImagePath, callToolOk, galleryCards, importAndWait } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

test.describe.configure({ mode: "serial" });

const RAW_FIXTURES = path.resolve(__dirname, "fixtures", "raw");

let ctx, root, photosDir, trashDir, photos, pairJpg, pairRaw;
const w = () => ctx.window;
const photo = (n) => photos[n - 1];
const cardOf = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
const card = (n) => cardOf(photo(n));
const selected = () => w().locator("[data-gallery-item='true'][data-selected='true']");
const button = (name) => w().getByRole("button", { name, exact: true });
const trashDialog = () => w().getByText("Delete from disk", { exact: true });
const permanentDialog = () => w().getByText("Delete permanently?", { exact: true });

const onDisk = (n) => fs.existsSync(photo(n));
const toast = (text) => w().getByText(text, { exact: true });
const inTrash = (n) => fs.existsSync(path.join(trashDir, path.basename(photo(n))));
async function inLibrary(n) {
  const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
  return rows.some((row) => row.image_path === photo(n));
}

async function select(...numbers) {
  await card(numbers[0]).click();
  for (const n of numbers.slice(1)) await card(n).click({ modifiers: ["ControlOrMeta"] });
  await expect(selected()).toHaveCount(numbers.length);
}

// What the stubbed Trash does with a file of the photos folder: "unsupported"
// (the volume has none), "permission" (a locked file), "refused" (a damaged
// .Trashes); "mixed" takes `allowNames` and says "unsupported" to the rest.
async function stubTrashBehavior(mode, opts = {}) {
  await ctx.app.evaluate(({ shell }, { mode: m, from, to, allowNames }) => {
    const fsMain = process.getBuiltinModule("node:fs");
    const pathMain = process.getBuiltinModule("node:path");
    const allowed = new Set(allowNames || []);
    shell.trashItem = async (file) => {
      if (pathMain.dirname(file) !== from) throw new Error(`unexpected path: ${file}`);
      const name = pathMain.basename(file);
      if (m === "mixed" && allowed.has(name)) {
        fsMain.copyFileSync(file, pathMain.join(to, name));
        fsMain.rmSync(file, { maxRetries: 5, retryDelay: 100 });
        return;
      }
      if (m === "permission") throw new Error(`“${name}” couldn’t be moved to the trash because you don’t have permission to access it.`);
      if (m === "refused") throw new Error(`“${name}” couldn’t be moved to the trash.`);
      throw new Error(`“${name}” couldn’t be moved to the trash because the volume “photos” doesn’t have one.`);
    };
  }, { mode, from: photosDir, to: trashDir, allowNames: opts.allowNames || [] });
}

test.beforeAll(async () => {
  test.setTimeout(150_000);
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-smb-delete-")));
  photosDir = path.join(root, "photos");
  trashDir = path.join(root, "trash");
  fs.mkdirSync(photosDir);
  fs.mkdirSync(trashDir);
  photos = [];
  for (let n = 1; n <= 12; n += 1) {
    photos.push(await writeUniqueJpeg(path.join(photosDir, `smb_del_${n}.jpg`)));
  }
  // What a camera set to RAW+JPEG writes: one photo, two files.
  pairJpg = path.join(photosDir, "DSC_0001.JPG");
  pairRaw = path.join(photosDir, "DSC_0001.dng");
  fs.copyFileSync(path.join(RAW_FIXTURES, "luna-morning.jpg"), pairJpg);
  fs.copyFileSync(path.join(RAW_FIXTURES, "luna-morning.dng"), pairRaw);

  ctx = await launchApp({ testName: "smb-delete-fallback" });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });

  const imported = await importAndWait(ctx.mcpPort, { image_dirs: [photosDir] });
  expect(imported.status).toBe("succeeded");
  for (let n = 1; n <= 12; n += 1) await expect(card(n)).toBeVisible({ timeout: 30_000 });
  await expect(cardOf(pairJpg)).toBeVisible({ timeout: 30_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

test("cancelling the permanent-delete fallback keeps the file on disk and the card in the gallery", async () => {
  await stubTrashBehavior("unsupported");
  await select(1);
  await w().keyboard.press("Shift+Backspace");
  await expect(trashDialog()).toBeVisible();
  await button("Move to Trash").click();

  await expect(permanentDialog()).toBeVisible({ timeout: 10_000 });
  await expect(w().getByText(/^1 photo is on a volume or network share that has no Trash\./)).toBeVisible();
  await expect(w().getByText("1 file will be deleted right away, without going to the Trash. This can't be undone.", { exact: true })).toBeVisible();
  await button("Cancel").click();
  await expect(permanentDialog()).toHaveCount(0);

  // Neither file nor record was removed, and no error toast appeared.
  expect(onDisk(1)).toBe(true);
  expect(await inLibrary(1)).toBe(true);
  await expect(card(1)).toBeVisible();
  await expect(w().getByText(/Couldn't trash/i)).toHaveCount(0);
});

test("confirming the permanent-delete fallback unlinks multiple files and removes them from the catalog", async () => {
  await stubTrashBehavior("unsupported");
  await select(1, 2);
  await w().keyboard.press("Shift+Backspace");
  await expect(trashDialog()).toBeVisible();
  await button("Move to Trash").click();

  await expect(permanentDialog()).toBeVisible({ timeout: 10_000 });
  await expect(w().getByText(/^2 photos are on a volume or network share that has no Trash\./)).toBeVisible();
  await expect(w().getByText("2 files will be deleted right away, without going to the Trash. This can't be undone.", { exact: true })).toBeVisible();
  await button("Delete Permanently").click();
  await expect(permanentDialog()).toHaveCount(0);

  await expect(card(1)).toHaveCount(0, { timeout: 10_000 });
  await expect(card(2)).toHaveCount(0, { timeout: 10_000 });
  expect(onDisk(1)).toBe(false);
  expect(onDisk(2)).toBe(false);
  expect(inTrash(1)).toBe(false);
  expect(inTrash(2)).toBe(false);
  expect(await inLibrary(1)).toBe(false);
  expect(await inLibrary(2)).toBe(false);
});

test("mixed batch trashes supported files immediately and asks permanent confirmation only for unsupported ones", async () => {
  await stubTrashBehavior("mixed", { allowNames: [path.basename(photo(3))] });
  await select(3, 4);
  await w().keyboard.press("Shift+Backspace");
  await expect(trashDialog()).toBeVisible();
  await button("Move to Trash").click();

  await expect(permanentDialog()).toBeVisible({ timeout: 10_000 });
  await expect(w().getByText(/^1 photo is on a volume or network share that has no Trash\./)).toBeVisible();
  // Photo 3 was already trashed before asking about photo 4.
  expect(inTrash(3)).toBe(true);
  expect(onDisk(4)).toBe(true);

  await button("Delete Permanently").click();
  await expect(permanentDialog()).toHaveCount(0);

  await expect(card(3)).toHaveCount(0, { timeout: 10_000 });
  await expect(card(4)).toHaveCount(0, { timeout: 10_000 });
  expect(onDisk(3)).toBe(false);
  expect(onDisk(4)).toBe(false);
  expect(inTrash(4)).toBe(false);
  expect(await inLibrary(3)).toBe(false);
  expect(await inLibrary(4)).toBe(false);
});

test("a photo with a paired RAW: the confirmation counts both files and names the RAW, and both go", async () => {
  await stubTrashBehavior("unsupported");
  await cardOf(pairJpg).click();
  await expect(selected()).toHaveCount(1);
  await w().keyboard.press("Shift+Backspace");
  await expect(trashDialog()).toBeVisible();
  // The first question counts them too: one photo on screen, two files.
  await expect(w().getByText("Move these 2 files to the Trash and remove them from the catalog?")).toBeVisible();
  await expect(w().getByText("The original files, including 1 paired RAW file, are moved to the Trash (recoverable from there).")).toBeVisible();
  await button("Move to Trash").click();

  await expect(permanentDialog()).toBeVisible({ timeout: 10_000 });
  await expect(w().getByText(/^1 photo is on a volume or network share that has no Trash\./)).toBeVisible();
  await expect(w().getByText("2 files, including 1 paired RAW file, will be deleted right away, without going to the Trash. This can't be undone.", { exact: true })).toBeVisible();
  // Nothing went before the answer: the RAW was offered to the Trash too, and refused.
  expect(fs.existsSync(pairJpg)).toBe(true);
  expect(fs.existsSync(pairRaw)).toBe(true);
  await button("Delete Permanently").click();
  await expect(permanentDialog()).toHaveCount(0);

  await expect(cardOf(pairJpg)).toHaveCount(0, { timeout: 10_000 });
  expect(fs.existsSync(pairJpg)).toBe(false);
  expect(fs.existsSync(pairRaw)).toBe(false);
  expect(fs.readdirSync(trashDir)).not.toContain(path.basename(pairRaw));
});

// The second question can stay open for long, too. An agent keeps one of the
// photos it is about: that one isn't deleted for good, whatever the answer.
test("Delete Rejected Photos deletes none for good that is kept after all while it asks", async () => {
  for (const n of [10, 11, 12]) {
    await card(n).click();
    await w().keyboard.press("x");
    await expect(card(n)).toHaveAttribute("data-flag", "reject");
  }
  await stubTrashBehavior("mixed", { allowNames: [path.basename(photo(10))] });
  const kept = await card(11).getAttribute("data-asset-id");
  await w().keyboard.press("ControlOrMeta+Backspace");
  await expect(w().getByText("3 rejected photos in this view.")).toBeVisible();
  await w().locator("[data-choice='trash']").click();
  await expect(permanentDialog()).toBeVisible({ timeout: 10_000 });
  await expect(w().getByText(/^2 photos are on a volume or network share that has no Trash\./)).toBeVisible();
  await callToolOk(ctx.mcpPort, "update_assets", { asset_ids: [kept], flag: "none" });
  await button("Delete Permanently").click();
  await expect(toast("1 photo was kept")).toBeVisible();
  await expect(toast("Moved 1 rejected photo to the Trash, permanently deleted 1")).toBeVisible();
  for (const n of [10, 12]) await expect(card(n)).toHaveCount(0);
  await expect(card(11)).not.toHaveAttribute("data-flag", "reject");
  expect([inTrash(10), onDisk(11), await inLibrary(11), onDisk(12), await inLibrary(12)]).toEqual([true, true, true, false, false]);
  await expect(toast("Moved 1 rejected photo to the Trash, permanently deleted 1")).toHaveCount(0, { timeout: 15_000 });
});

test("Delete Rejected Photos with some trashed and some deleted for good says both counts", async () => {
  for (const n of [7, 8]) {
    await card(n).click();
    await w().keyboard.press("x");
    await expect(card(n)).toHaveAttribute("data-flag", "reject");
  }
  await stubTrashBehavior("mixed", { allowNames: [path.basename(photo(7))] });
  await w().keyboard.press("ControlOrMeta+Backspace");
  await expect(w().getByText("2 rejected photos in this view.")).toBeVisible();
  await w().locator("[data-choice='trash']").click();

  await expect(permanentDialog()).toBeVisible({ timeout: 10_000 });
  await expect(w().getByText(/^1 photo is on a volume or network share that has no Trash\./)).toBeVisible();
  await button("Delete Permanently").click();

  // Before: "Moved 2 rejected photos to the Trash".
  await expect(toast("Moved 1 rejected photo to the Trash, permanently deleted 1")).toBeVisible({ timeout: 10_000 });
  await expect(toast("Moved 2 rejected photos to the Trash")).toHaveCount(0);
  expect(inTrash(7)).toBe(true);
  expect(onDisk(8)).toBe(false);
  expect(inTrash(8)).toBe(false);
  expect(await inLibrary(7)).toBe(false);
  expect(await inLibrary(8)).toBe(false);
});

test("a locked file does not offer permanent deletion and reports the error", async () => {
  await stubTrashBehavior("permission");
  await select(5);
  await w().keyboard.press("Shift+Backspace");
  await expect(trashDialog()).toBeVisible();
  await button("Move to Trash").click();

  await expect(w().getByText("Couldn't trash 1 file", { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(permanentDialog()).toHaveCount(0);
  expect(onDisk(5)).toBe(true);
  expect(await inLibrary(5)).toBe(true);
  await expect(card(5)).toBeVisible();
});

test("a Trash that refuses without saying why, on a local disk, is a plain failure", async () => {
  // The last test's toast gone first, so the one awaited below is this one's.
  await expect(w().getByText("Couldn't trash 1 file", { exact: true })).toHaveCount(0, { timeout: 10_000 });
  await stubTrashBehavior("refused");
  await select(9);
  await w().keyboard.press("Shift+Backspace");
  await expect(trashDialog()).toBeVisible();
  await button("Move to Trash").click();

  await expect(w().getByText("Couldn't trash 1 file", { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(permanentDialog()).toHaveCount(0);
  expect(onDisk(9)).toBe(true);
  expect(await inLibrary(9)).toBe(true);
  await expect(card(9)).toBeVisible();
});
