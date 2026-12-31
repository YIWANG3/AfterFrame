// Edit › Delete and Edit › Delete Rejected Photos… while something is open over
// the photos. The app's own menu can be reached over any dialog, and both ask a
// question: they used to put away the one that was being asked, as if it had
// been cancelled, and ask theirs in its place. Now they leave what is open
// alone, as Edit › Move to Trash… and the keys do. Over the lightbox they work.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { lightbox } = require("./helpers/lightbox");

let ctx;
const w = () => ctx.window;
const card = (id) => w().locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
const cancel = () => w().locator("[data-layer='confirm']").getByRole("button", { name: "Cancel", exact: true }).click();
const removeQuestion = () => w().getByText("Remove this asset from the catalog?", { exact: true });
const rejectedQuestion = () => w().getByText("1 rejected photo in this view.", { exact: true });

const rows = () => w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
const has = async (id) => (await rows()).some((row) => row.asset_id === id);

// The Edit menu's item, as a click on it runs it.
function clickEditMenu(label) {
  return ctx.app.evaluate(({ Menu, BrowserWindow }, text) => {
    const edit = Menu.getApplicationMenu().items.find((item) => item.label === "Edit");
    const item = edit.submenu.items.find((entry) => entry.label === text);
    if (!item) throw new Error(`no item "${text}" in the Edit menu`);
    item.click(item, BrowserWindow.getAllWindows()[0], {});
  }, label);
}

// The commands one after the other, each with the time a question of its own
// would need to show: Delete looks for the photo's versions first, for half a
// second at most (useAssetActions.js, COUNT_LIMIT_MS).
async function clickInTurn(...labels) {
  for (const label of labels) {
    await clickEditMenu(label);
    await w().waitForTimeout(800);
  }
}
const DELETE = "Delete";
const DELETE_REJECTED = "Delete Rejected Photos…";

let rejected, picked;

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "menu-behind-question" });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  rejected = await galleryCards(w()).nth(0).getAttribute("data-asset-id");
  picked = await galleryCards(w()).nth(1).getAttribute("data-asset-id");
  await card(rejected).click();
  await w().keyboard.press("x");
  await expect.poll(async () => (await rows()).find((row) => row.asset_id === rejected)?.app_flag).toBe(-1);
  await card(picked).click();
  await expect(card(picked)).toHaveAttribute("data-selected", "true");
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("the question about the selection stays while Edit › Delete Rejected Photos… is clicked", async () => {
  await w().keyboard.press("Backspace");
  await expect(removeQuestion()).toBeVisible();
  await clickInTurn(DELETE, DELETE_REJECTED);
  await expect(removeQuestion()).toBeVisible();
  await expect(rejectedQuestion()).toHaveCount(0);
  await cancel();
  await expect(removeQuestion()).toHaveCount(0);
  // Nor is one waiting behind it.
  await expect(rejectedQuestion()).toHaveCount(0);
});

test("nothing is asked over Settings", async () => {
  await w().keyboard.press("ControlOrMeta+Slash");
  await expect(w().getByTestId("shortcuts-settings")).toBeVisible();
  await clickInTurn(DELETE, DELETE_REJECTED);
  await expect(removeQuestion()).toHaveCount(0);
  await expect(rejectedQuestion()).toHaveCount(0);
  await w().keyboard.press("Escape");
  await expect(w().getByTestId("shortcuts-settings")).toHaveCount(0);
});

test("over the lightbox both ask", async () => {
  await expect(card(picked)).toHaveAttribute("data-selected", "true");
  await w().keyboard.press("Space");
  await expect(lightbox(w())).toBeVisible();
  for (const [label, question] of [[DELETE, removeQuestion], [DELETE_REJECTED, rejectedQuestion]]) {
    await clickEditMenu(label);
    await expect(question()).toBeVisible();
    await cancel();
    await expect(question()).toHaveCount(0);
    await expect(lightbox(w())).toBeVisible();
  }
  await w().keyboard.press("Space");
  await expect(lightbox(w())).toHaveCount(0);
});

test("a question over the lightbox stays as well", async () => {
  await w().keyboard.press("Space");
  await expect(lightbox(w())).toBeVisible();
  await w().keyboard.press("Backspace");
  await expect(removeQuestion()).toBeVisible();
  await clickInTurn(DELETE_REJECTED);
  await expect(removeQuestion()).toBeVisible();
  await expect(rejectedQuestion()).toHaveCount(0);
  await cancel();
  await expect(removeQuestion()).toHaveCount(0);
  await w().keyboard.press("Space");
  await expect(lightbox(w())).toHaveCount(0);
});

test("the question about the rejected photos stays while Edit › Delete is clicked, and its answer counts", async () => {
  await clickEditMenu(DELETE_REJECTED);
  await expect(rejectedQuestion()).toBeVisible();
  await clickInTurn(DELETE_REJECTED, DELETE);
  await expect(rejectedQuestion()).toBeVisible();
  await expect(removeQuestion()).toHaveCount(0);
  await w().locator("[data-choice='library']").click();
  await expect(card(rejected)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => has(rejected)).toBe(false);
  expect(await has(picked)).toBe(true);
});
