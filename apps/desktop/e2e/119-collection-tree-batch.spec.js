// The sidebar's collection tree as a file manager's: ⌘-click and Shift-click
// choose rows without opening them, and the choice moves together (dragged,
// or right-click › Move to…) or is deleted together; a move says where the
// collections went, notes a name already there, and has Undo. Finder's keys
// work on a row: F2 renames, ⌘⇧N makes one inside, ⌘↑ goes to the one it
// sits in, Delete removes (asking first as its menu's Delete does).

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callTool: mcpTool, galleryCards } = require("./helpers/app");

let ctx;
const w = () => ctx.window;
const callTool = (name, args) => mcpTool(ctx.mcpPort, name, args);
const scroll = () => w().getByTestId("sidebar-folder-scroll");
const row = (name) => scroll().locator("[data-collection-id]").filter({ has: w().locator("span.truncate", { hasText: new RegExp(`^${name}$`) }) });
const rowNames = () => scroll().locator("[data-collection-id]").evaluateAll((rows) => rows.map((r) => `${r.dataset.folderDepth}:${r.querySelector("span.truncate")?.textContent}`));
const mod = process.platform === "darwin" ? "Meta" : "Control";
const folders = async () => {
  const { collections } = await callTool("manage_collections", { action: "list" });
  return Object.fromEntries(collections.filter((c) => c.kind === "manual").map((c) => [c.name, c]));
};
const make = async (name, parent) => (await callTool("manage_collections", { action: "create", name, ...(parent ? { parent_id: parent } : {}) })).collection_id;

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "collection-tree-batch" });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  // Top level, in custom order (new ones go on top): Trips, Beach, Snow, Food.
  await make("Food");
  await make("Snow");
  await make("Beach");
  const trips = await make("Trips");
  await make("Kyoto", trips);
  await expect.poll(rowNames, { timeout: 15_000 }).toEqual(["0:Trips", "0:Beach", "0:Snow", "0:Food"]);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("⌘-click and Shift-click choose rows without opening them; Escape lets go", async () => {
  await row("Beach").click({ modifiers: [mod] });
  await row("Food").click({ modifiers: [mod] });
  await expect(row("Beach")).toHaveAttribute("data-selected", "true");
  await expect(row("Food")).toHaveAttribute("data-selected", "true");
  await expect(row("Snow")).not.toHaveAttribute("data-selected", "true");
  // Still All Assets: nothing opened.
  await expect(w().getByTestId("gallery-title")).not.toHaveText(/Beach|Food/);
  await row("Beach").click();
  await expect(w().getByTestId("gallery-title")).toHaveText("Beach");
  await row("Food").click({ modifiers: ["Shift"] });
  await expect(scroll().locator("[data-selected='true']")).toHaveCount(3);
  await row("Snow").press("Escape");
  await expect(scroll().locator("[data-selected='true']")).toHaveCount(0);
});

test("the choice moves together from the menu, says where, notes a name already there, and Undo puts it back", async () => {
  // A second "Kyoto" at the top level, chosen with Beach.
  await make("Kyoto");
  await expect(row("Kyoto")).toHaveCount(1, { timeout: 10_000 }); // the one inside Trips is folded away
  await row("Beach").click({ modifiers: [mod] });
  await row("Kyoto").click({ modifiers: [mod] });
  await row("Kyoto").click({ button: "right" });
  await w().locator("[data-menu-item='move']").click();
  const tree = await folders();
  await w().locator(`[data-testid='sidebar-move-menu'] [data-move-target='${tree.Trips.collection_id}']`).click();
  await expect(w().getByText("Moved 2 collections into “Trips”")).toBeVisible({ timeout: 10_000 });
  await expect(w().getByText("One called “Kyoto” was already there.")).toBeVisible();
  const { collections: moved } = await callTool("manage_collections", { action: "list" });
  expect(moved.filter((c) => c.parent_collection_id === tree.Trips.collection_id).map((c) => c.name).sort())
    .toEqual(["Beach", "Kyoto", "Kyoto"]);

  await w().getByRole("button", { name: "Undo", exact: true }).click();
  // Trips stays open: Beach, on screen, was in it a moment ago.
  await expect.poll(rowNames, { timeout: 10_000 }).toEqual(["0:Kyoto", "0:Trips", "1:Kyoto", "0:Beach", "0:Snow", "0:Food"]);
  const { collections: back } = await callTool("manage_collections", { action: "list" });
  expect(back.find((c) => c.name === "Beach").parent_collection_id).toBeNull();
  await callTool("manage_collections", { action: "delete", collection_id: back.find((c) => c.name === "Kyoto" && !c.parent_collection_id).collection_id });
  await expect.poll(rowNames, { timeout: 10_000 }).toEqual(["0:Trips", "1:Kyoto", "0:Beach", "0:Snow", "0:Food"]);
});

test("a chosen row drags the whole choice into another", async () => {
  // From All Assets: a ⌘-click adds to the collection on screen, as Finder
  // adds to what is selected, and Beach is the target here.
  await w().getByRole("button", { name: /All Assets/i }).first().click();
  await row("Snow").click({ modifiers: [mod] });
  await row("Food").click({ modifiers: [mod] });
  // Still: a drag near the list's edges scrolls it (see the last test).
  await scroll().evaluate((el) => { el.scrollTop = 0; });
  const transfer = await w().evaluateHandle(() => new DataTransfer());
  await row("Snow").dispatchEvent("dragstart", { dataTransfer: transfer });
  const target = row("Beach");
  const box = await target.boundingBox();
  const point = { clientX: box.x + 24, clientY: box.y + box.height * 0.5 };
  await target.dispatchEvent("dragover", { dataTransfer: transfer, ...point });
  await expect(target).toHaveAttribute("data-folder-insertion", "into");
  await target.dispatchEvent("drop", { dataTransfer: transfer, ...point });
  await row("Snow").dispatchEvent("dragend", { dataTransfer: transfer });
  await transfer.dispose();
  await expect(w().getByText("Moved 2 collections into “Beach”")).toBeVisible({ timeout: 10_000 });
  // In the order they were chosen in, Beach opened to show them.
  await expect.poll(rowNames, { timeout: 10_000 }).toEqual(["0:Trips", "1:Kyoto", "0:Beach", "1:Snow", "1:Food"]);
});

test("Finder's keys on a row: F2 renames, ⌘⇧N makes one inside, ⌘↑ goes up, Delete removes", async () => {
  await row("Snow").click();
  await expect(w().getByTestId("gallery-title")).toContainText("Snow");
  await row("Snow").focus();
  await w().keyboard.press("F2");
  const field = scroll().locator("input");
  await field.fill("Alps");
  await field.press("Enter");
  await expect(row("Alps")).toBeVisible({ timeout: 10_000 });

  await row("Alps").focus();
  await w().keyboard.press(`${mod}+Shift+KeyN`);
  const sub = w().getByTestId("sidebar-new-subfolder").locator("input");
  await sub.fill("Zermatt");
  await sub.press("Enter");
  await expect(row("Zermatt")).toBeVisible({ timeout: 10_000 });
  expect((await folders()).Zermatt.parent_collection_id).toBe((await folders()).Alps.collection_id);

  await row("Zermatt").click();
  await row("Zermatt").focus();
  await w().keyboard.press(`${mod}+ArrowUp`);
  await expect(w().getByTestId("gallery-title")).toContainText("Alps", { timeout: 10_000 });

  await row("Zermatt").focus();
  await w().keyboard.press("Delete");
  // Empty and with nothing inside: gone without a question, as from its menu.
  await expect(row("Zermatt")).toHaveCount(0, { timeout: 10_000 });
});

test.describe("on the manager page", () => {
  const card = (name) => w().locator("[data-folder-id]").filter({ has: w().locator("[data-folder-name]", { hasText: new RegExp(`^${name}$`) }) });
  const location = (name) => card(name).locator("[data-folder-location]");

  test("the selection bar moves the selection", async () => {
    await w().getByTestId("sidebar-more-collections").click();
    await w().getByTestId("sidebar-manage-folders").click();
    await expect(w().getByTestId("manager-tab-collections")).toHaveAttribute("aria-selected", "true", { timeout: 10_000 });
    // Alps (Snow, renamed above) and Food are in Beach: both to Trips.
    await card("Alps").click();
    await card("Food").click({ modifiers: [mod] });
    await w().getByTestId("folders-move-selected").click();
    const tree = await folders();
    await w().locator(`[data-testid='folders-move-menu'] [data-move-target='${tree.Trips.collection_id}']`).click();
    await expect(location("Alps")).toHaveText("Trips", { timeout: 10_000 });
    await expect(location("Food")).toHaveText("Trips");
    await w().keyboard.press("Escape");
  });

  test("a card dragged onto another goes inside it, the selection with it", async () => {
    await card("Alps").click();
    await card("Food").click({ modifiers: [mod] });
    const transfer = await w().evaluateHandle(() => new DataTransfer());
    await card("Food").dispatchEvent("dragstart", { dataTransfer: transfer });
    await card("Beach").dispatchEvent("dragover", { dataTransfer: transfer });
    await card("Beach").dispatchEvent("drop", { dataTransfer: transfer });
    await card("Food").dispatchEvent("dragend", { dataTransfer: transfer });
    await transfer.dispose();
    await expect(location("Alps")).toHaveText("Beach", { timeout: 10_000 });
    await expect(location("Food")).toHaveText("Beach");
    // Not into itself or a collection under it: Beach onto Alps is refused.
    const again = await w().evaluateHandle(() => new DataTransfer());
    await card("Beach").dispatchEvent("dragstart", { dataTransfer: again });
    await card("Alps").dispatchEvent("dragover", { dataTransfer: again });
    await card("Alps").dispatchEvent("drop", { dataTransfer: again });
    await card("Beach").dispatchEvent("dragend", { dataTransfer: again });
    await again.dispose();
    await expect(location("Beach")).toHaveCount(0);
    await w().keyboard.press("Escape");
  });

  test("a card dragged onto a collection in the sidebar goes inside it", async () => {
    await expect(location("Alps")).toHaveText("Beach");
    // Trips is the list's first row, inside the band at its top edge where a
    // drag scrolls the list up. Scrolled down at all (CI's smaller window
    // leaves it so), the list would scroll under the drag and carry the row
    // off the point measured here: the drop would land in its top quarter,
    // "before Trips". At the top it has nowhere to go.
    await scroll().evaluate((el) => { el.scrollTop = 0; });
    const transfer = await w().evaluateHandle(() => new DataTransfer());
    await card("Alps").dispatchEvent("dragstart", { dataTransfer: transfer });
    const target = row("Trips");
    const box = await target.boundingBox();
    const point = { clientX: box.x + 24, clientY: box.y + box.height * 0.5 };
    await scroll().dispatchEvent("dragover", { dataTransfer: transfer, ...point });
    await target.dispatchEvent("dragover", { dataTransfer: transfer, ...point });
    // The row says where the drop goes: inside it.
    await expect(target).toHaveAttribute("data-folder-insertion", "into");
    await target.dispatchEvent("drop", { dataTransfer: transfer, ...point });
    await card("Alps").dispatchEvent("dragend", { dataTransfer: transfer });
    await transfer.dispose();
    await expect(location("Alps")).toHaveText("Trips", { timeout: 10_000 });
  });
});
