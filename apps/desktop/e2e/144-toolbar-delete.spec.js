// The trash button in the gallery's toolbar (#500): there while photos are
// selected, for a hand that stays on the mouse, and the same action as ⌫ —
// the same question, the photos out of the library, their files left alone.
//
// The photos are temp files of this spec's.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, byImagePath, galleryCards, importAndWait } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

test.describe.configure({ mode: "serial" });

let ctx, root, photos;
const w = () => ctx.window;
const photo = (n) => photos[n - 1];
const card = (n) => w().locator(`[data-gallery-item='true']${byImagePath(photo(n))}`);
const selected = () => w().locator("[data-gallery-item='true'][data-selected='true']");
const trash = () => w().getByTestId("toolbar-delete");
const button = (name) => w().getByRole("button", { name, exact: true });

async function inLibrary(n) {
  const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
  return rows.some((row) => row.image_path === photo(n));
}
const place = async (n) => ({ file: fs.existsSync(photo(n)), record: await inLibrary(n) });
const KEPT = { file: true, record: true };
const REMOVED = { file: true, record: false };

async function select(...numbers) {
  await card(numbers[0]).click();
  for (const n of numbers.slice(1)) await card(n).click({ modifiers: ["ControlOrMeta"] });
  await expect(selected()).toHaveCount(numbers.length);
}

async function selectNone() {
  await w().keyboard.press("ControlOrMeta+d");
  await expect(selected()).toHaveCount(0);
}

test.beforeAll(async () => {
  test.setTimeout(150_000); // launch + an import, slower on CI
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-toolbar-delete-")));
  photos = [];
  for (let n = 1; n <= 5; n += 1) photos.push(await writeUniqueJpeg(path.join(root, `toolbar_delete_${n}.jpg`)));

  ctx = await launchApp({ testName: "toolbar-delete" });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  const imported = await importAndWait(ctx.mcpPort, { image_dirs: [root] });
  expect(imported.status).toBe("succeeded");
  for (let n = 1; n <= 5; n += 1) await expect(card(n)).toBeVisible({ timeout: 30_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

// Where the toolbar's other controls are, left to right. A narrower window
// (CI's) hides the size slider and then the layout menu: null, both times.
function controls() {
  return w().evaluate(() => {
    const x = (selector) => {
      const el = document.querySelector(`.app-toolbar ${selector}`);
      return el && el.getClientRects().length ? Math.round(el.getBoundingClientRect().x) : null;
    };
    return {
      slider: x("input[type='range']"),
      layout: x("[data-testid='display-mode-trigger']"),
      search: x("[data-toolbar-search]"),
      filters: x("button[title='Filters']"),
    };
  });
}

async function resize(width, height) {
  await ctx.app.evaluate(({ BrowserWindow }, [wd, ht]) => BrowserWindow.getAllWindows()[0].setSize(wd, ht), [width, height]);
}

test("the button is there only while photos are selected, and the rest of the toolbar stays put", async () => {
  const [width, height] = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  // As it opens, and narrow enough (the window's least width) that the size
  // slider and the layout menu give way.
  for (const narrow of [false, true]) {
    if (narrow) {
      await resize(400, height);
      await expect.poll(async () => (await controls()).slider).toBeNull();
    }
    await selectNone();
    await expect(trash()).toHaveCount(0);
    const before = await controls();
    expect(before.search).not.toBeNull();

    await select(1);
    await expect(trash()).toBeVisible();
    await expect(trash()).toHaveAttribute("title", "Remove from Library");
    await expect(trash()).toHaveAccessibleName("Remove from Library");
    expect(await controls()).toEqual(before);
    // By the next control, not over it.
    const button = await trash().boundingBox();
    expect(button.x + button.width).toBeLessThan(before.slider ?? before.layout ?? before.search);

    await selectNone();
    await expect(trash()).toHaveCount(0);
  }
  await resize(width, height);
});

test("a click asks what ⌫ asks; Cancel keeps the photos, Remove takes them out of the library and leaves their files", async () => {
  const removeTwo = w().getByText("Remove these 2 assets from the catalog?", { exact: true });
  await select(2, 3);
  await trash().click();
  await expect(removeTwo).toBeVisible();
  await button("Cancel").click();
  await expect(removeTwo).toHaveCount(0);
  expect(await place(2)).toEqual(KEPT);
  expect(await place(3)).toEqual(KEPT);
  await expect(selected()).toHaveCount(2);

  // The very question ⌫ puts.
  await w().keyboard.press("Backspace");
  await expect(removeTwo).toBeVisible();
  await button("Cancel").click();
  await expect(removeTwo).toHaveCount(0);

  await trash().click();
  await expect(removeTwo).toBeVisible();
  await button("Remove").click();
  await expect(card(2)).toHaveCount(0, { timeout: 15_000 });
  await expect(card(3)).toHaveCount(0);
  await expect.poll(() => place(2)).toEqual(REMOVED);
  await expect.poll(() => place(3)).toEqual(REMOVED);
  for (const n of [1, 4, 5]) expect(await place(n)).toEqual(KEPT);

  // One photo: the question in the singular.
  await select(4);
  await trash().click();
  await expect(w().getByText("Remove this asset from the catalog?", { exact: true })).toBeVisible();
  await button("Remove").click();
  await expect(card(4)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => place(4)).toEqual(REMOVED);
  for (const n of [1, 5]) expect(await place(n)).toEqual(KEPT);
});
