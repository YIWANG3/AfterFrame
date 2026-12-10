// Permanent-delete fallback when the target volume does not support the OS
// Trash (e.g. an SMB/NAS share): Delete from Disk first tries shell.trashItem;
// if the volume refuses Trash, a clear second confirmation asks before
// permanently deleting the original files from disk. Cancelling leaves both
// files and catalog records untouched; permission errors never offer permanent
// deletion.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, byImagePath, galleryCards, importAndWait } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

test.describe.configure({ mode: "serial" });

let ctx, root, photosDir, trashDir, photos;
const w = () => ctx.window;
const photo = (n) => photos[n - 1];
const card = (n) => w().locator(`[data-gallery-item='true']${byImagePath(photo(n))}`);
const selected = () => w().locator("[data-gallery-item='true'][data-selected='true']");
const button = (name) => w().getByRole("button", { name, exact: true });
const trashDialog = () => w().getByText("Delete from disk", { exact: true });
const permanentDialog = () => w().getByText("Delete permanently?", { exact: true });

const onDisk = (n) => fs.existsSync(photo(n));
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

async function stubTrashBehavior(mode, opts = {}) {
  await ctx.app.evaluate(({ shell }, { mode: m, from, to, allowNames }) => {
    const fsMain = process.getBuiltinModule("node:fs");
    const pathMain = process.getBuiltinModule("node:path");
    const allowed = new Set(allowNames || []);
    shell.trashItem = async (file) => {
      if (pathMain.dirname(file) !== from) throw new Error(`unexpected path: ${file}`);
      if (m === "mixed" && allowed.has(pathMain.basename(file))) {
        fsMain.copyFileSync(file, pathMain.join(to, pathMain.basename(file)));
        fsMain.rmSync(file, { maxRetries: 5, retryDelay: 100 });
        return;
      }
      if (m === "permission") {
        const err = new Error("EACCES: permission denied");
        err.code = "EACCES";
        throw err;
      }
      throw new Error("The volume doesn’t have a Trash");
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
  for (let n = 1; n <= 6; n += 1) {
    photos.push(await writeUniqueJpeg(path.join(photosDir, `smb_del_${n}.jpg`)));
  }

  ctx = await launchApp({ testName: "smb-delete-fallback" });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });

  const imported = await importAndWait(ctx.mcpPort, { image_dirs: [photosDir] });
  expect(imported.status).toBe("succeeded");
  for (let n = 1; n <= 6; n += 1) await expect(card(n)).toBeVisible({ timeout: 30_000 });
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
  await expect(w().getByText(/doesn't support the Trash/i)).toBeVisible();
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
  await expect(w().getByText(/These 2 files are on a volume or network share/i)).toBeVisible();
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
  await expect(w().getByText(/This file is on a volume or network share/i)).toBeVisible();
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

test("permission denied does not offer permanent deletion and reports the error", async () => {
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
