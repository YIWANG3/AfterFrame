// Move to Trash from the keyboard (⇧⌫ / ⇧⌦): the same action, behind the same
// question, as the context menu's "Delete from Disk…". In the grid it takes
// the selection; in the lightbox only the photo on screen, whatever else is
// selected behind it. It stays out of text fields and of a focused collection,
// shows in the context menu, the Edit menu and Settings → Keyboard Shortcuts,
// and can be rebound.
//
// Plain ⌫ / ⌦ and Edit › Delete, which leave the file where it is, go by the
// same rule: the selection in the grid, the photo on screen in the lightbox.
//
// The photos are temp files of this spec's, and the system Trash is replaced
// by a folder next to them: nothing reaches the real one.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, byImagePath, galleryCards, importAndWait } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");
const { lightbox } = require("./helpers/lightbox");

test.describe.configure({ mode: "serial" });

const KEY_LABEL = process.platform === "darwin" ? "⇧⌫" : "Shift+Backspace";

let ctx, root, photosDir, trashDir, photos;
const w = () => ctx.window;
const photo = (n) => photos[n - 1];
const card = (n) => w().locator(`[data-gallery-item='true']${byImagePath(photo(n))}`);
const selected = () => w().locator("[data-gallery-item='true'][data-selected='true']");
const shortcutRow = (id) => w().locator(`[data-shortcut-row='${id}']`);
const question = () => w().getByText("Delete from disk", { exact: true });
const button = (name) => w().getByRole("button", { name, exact: true });

const inTrash = (n) => fs.existsSync(path.join(trashDir, path.basename(photo(n))));
const onDisk = (n) => fs.existsSync(photo(n));
async function inLibrary(n) {
  const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
  return rows.some((row) => row.image_path === photo(n));
}
// Where the photo is: its file, its record, the Trash.
const place = async (n) => ({ file: onDisk(n), record: await inLibrary(n), trash: inTrash(n) });
const KEPT = { file: true, record: true, trash: false };
const GONE = { file: false, record: false, trash: true };
const REMOVED = { file: true, record: false, trash: false };

async function select(...numbers) {
  await card(numbers[0]).click();
  for (const n of numbers.slice(1)) await card(n).click({ modifiers: ["ControlOrMeta"] });
  await expect(selected()).toHaveCount(numbers.length);
}

// The Edit menu's item, as a click on it runs it.
function clickEditMenu(label) {
  return ctx.app.evaluate(({ Menu, BrowserWindow }, text) => {
    const find = (items) => {
      for (const item of items) {
        if (item.label === text) return item;
        const found = item.submenu && find(item.submenu.items);
        if (found) return found;
      }
      return null;
    };
    const item = find(Menu.getApplicationMenu().items);
    if (!item) throw new Error(`no menu item "${text}"`);
    item.click(item, BrowserWindow.getAllWindows()[0], {});
    return item.accelerator || null;
  }, label);
}

test.beforeAll(async () => {
  test.setTimeout(150_000); // launch + an import, slower on CI
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-trash-key-")));
  photosDir = path.join(root, "photos");
  trashDir = path.join(root, "trash");
  fs.mkdirSync(photosDir);
  fs.mkdirSync(trashDir);
  photos = [];
  for (let n = 1; n <= 11; n += 1) photos.push(await writeUniqueJpeg(path.join(photosDir, `trash_key_${n}.jpg`)));

  ctx = await launchApp({ testName: "trash-shortcut" });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  const stubbed = await ctx.app.evaluate(({ shell }, { from, to }) => {
    const fsMain = process.getBuiltinModule("node:fs");
    const pathMain = process.getBuiltinModule("node:path");
    const stub = async (file) => {
      if (pathMain.dirname(file) !== from) throw new Error(`not one of this spec's photos: ${file}`);
      fsMain.copyFileSync(file, pathMain.join(to, pathMain.basename(file)));
      fsMain.rmSync(file, { maxRetries: 5, retryDelay: 100 });
    };
    shell.trashItem = stub;
    return shell.trashItem === stub;
  }, { from: photosDir, to: trashDir });
  expect(stubbed).toBe(true);

  const imported = await importAndWait(ctx.mcpPort, { image_dirs: [photosDir] });
  expect(imported.status).toBe("succeeded");
  for (let n = 1; n <= 11; n += 1) await expect(card(n)).toBeVisible({ timeout: 30_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

test("⇧⌫ asks; Cancel changes nothing, Move to Trash takes the file and the record", async () => {
  await select(1);
  await w().keyboard.press("Shift+Backspace");
  await expect(question()).toBeVisible();
  await expect(w().getByText("Move this file to the Trash and remove it from the catalog?")).toBeVisible();
  await button("Cancel").click();
  await expect(question()).toHaveCount(0);
  expect(await place(1)).toEqual(KEPT);
  await expect(card(1)).toHaveAttribute("data-selected", "true");

  // Escape cancels too.
  await w().keyboard.press("Shift+Backspace");
  await expect(question()).toBeVisible();
  await w().keyboard.press("Escape");
  await expect(question()).toHaveCount(0);
  expect(await place(1)).toEqual(KEPT);

  await w().keyboard.press("Shift+Backspace");
  await button("Move to Trash").click();
  await expect(card(1)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => place(1)).toEqual(GONE);
  expect(await place(2)).toEqual(KEPT);

  // Plain ⌫ is still the one that leaves the file where it is.
  await select(2);
  await w().keyboard.press("Backspace");
  await expect(button("Remove")).toBeVisible();
  await expect(question()).toHaveCount(0);
  await button("Cancel").click();
  expect(await place(2)).toEqual(KEPT);
});

test("⇧⌦ takes the whole selection of the grid", async () => {
  await select(2, 3);
  await w().keyboard.press("Shift+Delete");
  await expect(w().getByText("Move these 2 files to the Trash and remove them from the catalog?")).toBeVisible();
  await button("Move to Trash").click();
  await expect(card(2)).toHaveCount(0, { timeout: 15_000 });
  await expect(card(3)).toHaveCount(0);
  await expect.poll(() => place(2)).toEqual(GONE);
  await expect.poll(() => place(3)).toEqual(GONE);
  expect(await place(4)).toEqual(KEPT);
});

test("in the lightbox it takes the photo on screen only, not the others selected behind it", async () => {
  await select(4, 5, 6);
  await w().keyboard.press("Space");
  await expect(lightbox(w())).toBeVisible();
  await expect(lightbox(w()).locator("[data-lightbox-title]")).toContainText("trash_key_6");

  await w().keyboard.press("Shift+Backspace");
  await expect(w().getByText("Move this file to the Trash and remove it from the catalog?")).toBeVisible();
  await button("Cancel").click();
  await expect(question()).toHaveCount(0);
  await expect(lightbox(w())).toBeVisible();

  // Edit › Move to Trash says the same.
  await clickEditMenu("Move to Trash…");
  await expect(w().getByText("Move this file to the Trash and remove it from the catalog?")).toBeVisible();
  await button("Cancel").click();
  await expect(question()).toHaveCount(0);

  await w().keyboard.press("Shift+Backspace");
  await button("Move to Trash").click();
  await expect(card(6)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => place(6)).toEqual(GONE);
  expect(await place(4)).toEqual(KEPT);
  expect(await place(5)).toEqual(KEPT);
  // With its photo gone the lightbox closes, as it does after ⌫.
  await expect(lightbox(w())).toHaveCount(0);
});

test("removing from the library takes the photo on screen in the lightbox, the selection in the grid", async () => {
  const removeOne = w().getByText("Remove this asset from the catalog?", { exact: true });
  const removeTwo = w().getByText("Remove these 2 assets from the catalog?", { exact: true });
  await select(8, 9, 10);
  await w().keyboard.press("Space");
  await expect(lightbox(w()).locator("[data-lightbox-title]")).toContainText("trash_key_10");

  // ⌫, ⌦ and Edit › Delete all ask about the one photo.
  for (const ask of [
    () => w().keyboard.press("Backspace"),
    () => w().keyboard.press("Delete"),
    () => clickEditMenu("Delete"),
  ]) {
    await ask();
    await expect(removeOne).toBeVisible();
    await button("Cancel").click();
    await expect(removeOne).toHaveCount(0);
    await expect(lightbox(w())).toBeVisible();
  }

  await w().keyboard.press("Backspace");
  await button("Remove").click();
  await expect(card(10)).toHaveCount(0, { timeout: 15_000 });
  await expect(lightbox(w())).toHaveCount(0);
  await expect.poll(() => place(10)).toEqual(REMOVED);
  expect(await place(8)).toEqual(KEPT);
  expect(await place(9)).toEqual(KEPT);

  await select(8, 9);
  await w().keyboard.press("Space");
  await expect(lightbox(w()).locator("[data-lightbox-title]")).toContainText("trash_key_9");
  await clickEditMenu("Delete");
  await expect(removeOne).toBeVisible();
  await button("Remove").click();
  await expect(card(9)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => place(9)).toEqual(REMOVED);
  expect(await place(8)).toEqual(KEPT);

  // In the grid both still take the whole selection.
  await expect(lightbox(w())).toHaveCount(0);
  await select(8, 11);
  await clickEditMenu("Delete");
  await expect(removeTwo).toBeVisible();
  await button("Cancel").click();
  await expect(removeTwo).toHaveCount(0);
  await w().keyboard.press("Backspace");
  await expect(removeTwo).toBeVisible();
  await button("Remove").click();
  await expect(card(8)).toHaveCount(0, { timeout: 15_000 });
  await expect(card(11)).toHaveCount(0);
  await expect.poll(() => place(8)).toEqual(REMOVED);
  await expect.poll(() => place(11)).toEqual(REMOVED);
});

test("typing in a text field, and a focused collection, keep the keys to themselves", async () => {
  await select(4);
  await w().keyboard.press("ControlOrMeta+f");
  const search = w().getByPlaceholder("Search", { exact: true });
  await expect(search).toBeFocused();
  await search.pressSequentially("trash");
  await w().keyboard.press("Shift+Backspace");
  await expect(search).toHaveValue("tras");
  await expect(question()).toHaveCount(0);
  // Nor from the Edit menu while the caret is in a field.
  await clickEditMenu("Move to Trash…");
  await w().keyboard.press("Backspace");
  await expect(search).toHaveValue("tra");
  await expect(question()).toHaveCount(0);
  await search.fill("");
  await search.blur();
  await expect.poll(() => galleryCards(w()).count()).toBeGreaterThan(4);

  // A collection's row with the keyboard: Delete there is about the collection
  // (an empty one goes without a question), the photo selected is left alone.
  await w().getByTitle("New collection").click();
  const field = w().getByTestId("sidebar-folder-scroll").locator("input");
  await field.fill("Keepers");
  await field.press("Enter");
  const row = w().locator("[data-collection-id]", { hasText: "Keepers" });
  await expect(row).toBeVisible();
  await select(4);
  await row.focus();
  await w().keyboard.press("Shift+Delete");
  await expect(row).toHaveCount(0);
  await expect(question()).toHaveCount(0);
  expect(await place(4)).toEqual(KEPT);
});

test("the menus show it, and Settings rebinds it", async () => {
  await select(5);
  const entry = () => w().getByRole("button", { name: /^Delete from Disk…/ });
  await card(5).click({ button: "right" });
  await expect(entry()).toContainText(KEY_LABEL);
  await w().keyboard.press("Escape");
  await expect(entry()).toHaveCount(0);

  // In the Edit menu without an accelerator, which would fire while typing.
  expect(await clickEditMenu("Move to Trash…")).toBeNull();
  await expect(question()).toBeVisible();
  await button("Cancel").click();
  await expect(question()).toHaveCount(0);

  await w().keyboard.press("ControlOrMeta+Slash");
  await expect(w().getByTestId("shortcuts-settings")).toBeVisible();
  await expect(shortcutRow("photo.trash")).toContainText("Move to Trash…");
  await expect(shortcutRow("photo.trash").locator("[data-shortcut-key='Shift+Delete']")).toBeVisible();
  await shortcutRow("photo.trash").locator("[data-shortcut-key='Shift+Backspace']").click();
  await expect(w().locator("[data-shortcut-recorder='true']")).toBeFocused();
  await w().keyboard.press("ControlOrMeta+Shift+J");
  await expect(shortcutRow("photo.trash").locator("[data-shortcut-key='Mod+Shift+KeyJ']")).toBeVisible();
  await w().keyboard.press("Escape");
  await expect(w().getByTestId("shortcuts-settings")).toHaveCount(0);

  await card(5).click({ button: "right" });
  await expect(entry()).toContainText(process.platform === "darwin" ? "⇧⌘J" : "Ctrl+Shift+J");
  await w().keyboard.press("Escape");
  await expect(entry()).toHaveCount(0);

  // The old key does nothing (Space would not open the lightbox under a
  // question); the new one asks.
  await select(5);
  await w().keyboard.press("Shift+Backspace");
  await w().keyboard.press("Space");
  await expect(lightbox(w())).toBeVisible();
  await w().keyboard.press("Space");
  await expect(lightbox(w())).toHaveCount(0);
  await w().keyboard.press("ControlOrMeta+Shift+J");
  await button("Move to Trash").click();
  await expect(card(5)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => place(5)).toEqual(GONE);
  expect(await place(7)).toEqual(KEPT);
});
