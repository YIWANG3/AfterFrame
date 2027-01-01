// Dragging photos from the grid brings the collections used last up from the
// bottom of it, and "All" opens every collection. The drag itself is the
// operating system's and Playwright can't make one, so these send the page the
// events it gets from one, with the grid's own marker of what is dragged
// (components/galleryDrag.js).

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callTool: mcpTool, galleryCards } = require("./helpers/app");

let ctx;
let assets;
const ids = {};
const w = () => ctx.window;
const callTool = (name, args) => mcpTool(ctx.mcpPort, name, args);
const pockets = () => w().getByTestId("collection-pockets");
const pocket = (key) => pockets().locator(`[data-pocket="${ids[key] || key}"]`);
const panel = () => w().getByTestId("collection-panel");
const inPanel = (key) => panel().locator(`[data-pocket="${ids[key]}"]`);
const members = async (key) => (await callTool("manage_collections", { action: "browse", collection_id: ids[key], limit: 100 })).assets.map((a) => a.asset_id).sort();
const toast = (text) => w().getByTestId("toast-card").filter({ hasText: text });

const pickUp = (list) => w().evaluate((dragged) => {
  window.__mediaWorkspaceDraggingAssetIds = dragged;
  window.__mediaWorkspaceDraggingAssetId = dragged[0];
}, list.map((asset) => asset.asset_id));

async function send(type, target) {
  await target.evaluate((el, name) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    el.dispatchEvent(new DragEvent(name, {
      bubbles: true, cancelable: true, dataTransfer: new DataTransfer(),
      clientX: left + width / 2, clientY: top + height / 2,
    }));
  }, type);
}
const overGrid = () => send("dragover", galleryCards(w()).first());

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "collection-pockets" });
  await expect(galleryCards(w())).toHaveCount(14, { timeout: 30_000 });
  ({ assets } = await callTool("search_assets", { limit: 4, sort: "captured-desc" }));
  for (const name of ["Autumn", "Birds", "City", "Desert", "Evening", "Forest"]) {
    ids[name] = (await callTool("manage_collections", { action: "create", name })).collection_id;
  }
  // Used last, latest first: Forest, City, Birds, Autumn.
  for (const name of ["Autumn", "Birds", "City", "Forest"]) {
    await callTool("manage_collections", { action: "add_items", collection_id: ids[name], asset_ids: [assets[0].asset_id] });
  }
  await expect(w().getByTestId("sidebar-folder-scroll").locator("[data-collection-id]")).toHaveCount(6, { timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("a drag brings up the four used last; Undo takes out only what the drop put in", async () => {
  await expect(pockets()).toHaveCount(0);
  await pickUp([assets[0], assets[1]]);
  await overGrid();
  await expect(pockets()).toHaveAttribute("data-up", "true");
  await expect(pockets().locator("[data-pocket]")).toHaveCount(5);
  for (const name of ["Forest", "City", "Birds", "Autumn"]) await expect(pocket(name)).toContainText(name);
  await expect(pocket("all")).toContainText("6 collections");
  // The two it stands for besides hold no photo: it shows one the row has.
  await expect(pocket("all")).toContainText("+2");
  await expect(pocket("all").locator("img")).toHaveCount(1);

  await send("dragover", pocket("City"));
  await expect(pocket("City")).toHaveAttribute("data-over", "true");
  // Back over the photos, a card no longer says it is the one.
  await overGrid();
  await expect(pocket("City")).toHaveAttribute("data-over", "false");
  await expect(pockets()).toHaveAttribute("data-up", "true");
  await send("dragover", pocket("City"));
  await expect(pocket("City")).toHaveAttribute("data-over", "true");
  await send("drop", pocket("City"));
  // One of the two was in it already.
  await expect(toast("Added 1 photo to “City”")).toBeVisible();
  await expect.poll(() => members("City")).toEqual([assets[0].asset_id, assets[1].asset_id].sort());
  await expect(pockets()).toHaveCount(0);

  await toast("Added 1 photo to “City”").getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => members("City")).toEqual([assets[0].asset_id]);
});

test("resting on All opens every collection, and a drop on one adds there", async () => {
  await pickUp([assets[2]]);
  await overGrid();
  await expect(pockets()).toHaveAttribute("data-up", "true");
  await send("dragover", pocket("all"));
  await expect(panel()).toHaveAttribute("data-up", "true");
  await expect(panel().locator("[data-pocket]")).toHaveCount(6);
  await send("dragover", inPanel("Desert"));
  await expect(inPanel("Desert")).toHaveAttribute("data-over", "true");
  await send("drop", inPanel("Desert"));
  await expect(toast("Added 1 photo to “Desert”")).toBeVisible();
  await expect.poll(() => members("Desert")).toEqual([assets[2].asset_id]);
  await expect(panel()).toHaveCount(0);
});

test("let go on All, the photos wait while a collection is looked for by name", async () => {
  await pickUp([assets[1], assets[2], assets[3]]);
  await overGrid();
  await expect(pockets()).toHaveAttribute("data-up", "true");
  await send("dragover", pocket("all"));
  await send("drop", pocket("all"));
  await expect(panel()).toHaveAttribute("data-parked", "true");
  await expect(w().getByTestId("pockets-held")).toContainText("3");
  const filter = w().getByPlaceholder("Filter collections");
  await expect(filter).toBeFocused();
  await w().keyboard.type("eve");
  await expect(panel().locator("[data-pocket]")).toHaveCount(1);
  await expect(inPanel("Evening")).toHaveAttribute("data-active", "true");
  await w().keyboard.press("Enter");
  await expect(toast("Added 3 photos to “Evening”")).toBeVisible();
  await expect.poll(() => members("Evening")).toEqual([1, 2, 3].map((i) => assets[i].asset_id).sort());
  await expect(panel()).toHaveCount(0);

  // Escape puts them down again, in nothing.
  await pickUp([assets[3]]);
  await overGrid();
  await send("dragover", pocket("all"));
  await send("drop", pocket("all"));
  await expect(filter).toBeFocused();
  await w().keyboard.press("Escape");
  await expect(panel()).toHaveCount(0);
  expect(await members("Autumn")).toEqual([assets[0].asset_id]);
});

test("a drag that leaves the window takes the pockets with it", async () => {
  await pickUp([assets[0]]);
  await overGrid();
  await expect(pockets()).toHaveAttribute("data-up", "true");
  await send("dragleave", w().locator("body"));
  await expect(pockets()).toHaveCount(0);
  await w().evaluate(() => { window.__mediaWorkspaceDraggingAssetIds = null; window.__mediaWorkspaceDraggingAssetId = null; });
});

test("a card shows a collection the way the collections page does, with its name in full under the cover", async () => {
  const name = "Half Moon Bay Pier Sunset";
  ids[name] = (await callTool("manage_collections", { action: "create", name })).collection_id;
  await callTool("manage_collections", { action: "add_items", collection_id: ids[name], asset_ids: assets.map((asset) => asset.asset_id) });
  await expect(w().getByTestId("sidebar-folder-scroll").locator(`[data-collection-id="${ids[name]}"]`)).toContainText("4", { timeout: 15_000 });
  await pickUp([assets[0]]);
  await overGrid();
  const card = pocket(name);
  const cover = card.locator("[data-cover-count]");
  await expect(cover).toHaveAttribute("data-cover-count", "4");
  await expect(cover.locator("img")).toHaveCount(4);
  await expect(card).toContainText("4 items");
  const label = card.getByText(name, { exact: true });
  expect(await label.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);

  // The photo in the hand covers what is level with the pointer: the card
  // aimed at is one solid colour, and its name is clear of the cover.
  const plain = await card.evaluate((el) => getComputedStyle(el).backgroundColor);
  await send("dragover", card);
  await expect(card).toHaveAttribute("data-over", "true");
  await expect.poll(() => card.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(plain);
  // Both measured in one frame: the tray can still be sliding up.
  const [labelBox, coverBox] = await label.evaluate(
    (el, over) => [el, over].map((it) => it.getBoundingClientRect().toJSON()), await cover.elementHandle(),
  );
  for (const box of [labelBox, coverBox]) expect(Math.min(box.width, box.height)).toBeGreaterThan(0);
  expect(labelBox.top).toBeGreaterThanOrEqual(coverBox.bottom);

  await send("dragleave", w().locator("body"));
  await expect(pockets()).toHaveCount(0);
  await w().evaluate(() => { window.__mediaWorkspaceDraggingAssetIds = null; window.__mediaWorkspaceDraggingAssetId = null; });
});

test("All shows a photo from each of the next collections, and how many more there are on the last", async () => {
  // Used last, latest first: North to Kiosk, which are the row, then Jungle to
  // Garden. The row's photo is Garden's: taken from the row, it would come first.
  const next = ["Jungle", "Island", "Harbor", "Garden"];
  const added = [...next.map((name, i) => [name, assets[i]]).reverse(), ...["Kiosk", "Lake", "Market", "North"].map((name) => [name, assets[3]])];
  for (const [name, asset] of added) {
    ids[name] = (await callTool("manage_collections", { action: "create", name })).collection_id;
    await callTool("manage_collections", { action: "add_items", collection_id: ids[name], asset_ids: [asset.asset_id] });
  }
  for (const [name] of added) {
    await expect(w().getByTestId("sidebar-folder-scroll").locator(`[data-collection-id="${ids[name]}"]`)).toContainText("1", { timeout: 15_000 });
  }
  await pickUp([assets[0]]);
  await overGrid();
  await expect(pocket("North")).toBeVisible();
  for (const name of next) await expect(pocket(name)).toHaveCount(0);

  const photos = pocket("all").locator("img");
  await expect(photos).toHaveCount(4);
  const covers = await Promise.all(next.map((name) => inPanel(name).locator("img").getAttribute("src")));
  expect(new Set(covers).size).toBe(4);
  expect(await photos.evaluateAll((images) => images.map((img) => img.getAttribute("src")))).toEqual(covers);
  const total = Object.keys(ids).length;
  const last = photos.last().locator("..");
  await expect(last).toHaveText(`+${total - 4}`);
  await expect(pocket("all")).toContainText(`${total} collections`);

  // In a card squeezed by a narrow window the number is whole, or not there at
  // all and the photo not dimmed for it.
  const number = (width) => last.locator(".cover-more").evaluate((el, maxWidth) => {
    el.closest("[data-pocket]").style.maxWidth = maxWidth;
    const range = document.createRange();
    range.selectNodeContents(el.firstElementChild);
    const [text, dimmed, photo] = [range, el.firstElementChild, el].map((it) => it.getBoundingClientRect());
    if (dimmed.top >= photo.bottom) return "left out";
    return text.left >= photo.left && text.right <= photo.right ? "whole" : "cut off";
  }, width);
  expect(await number("none")).toBe("whole");
  expect(await number("34px")).toBe("left out");

  await send("dragleave", w().locator("body"));
  await expect(pockets()).toHaveCount(0);
  await w().evaluate(() => { window.__mediaWorkspaceDraggingAssetIds = null; window.__mediaWorkspaceDraggingAssetId = null; });
});
