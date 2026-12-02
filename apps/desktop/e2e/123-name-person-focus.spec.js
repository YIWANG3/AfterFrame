// The naming popover (components/NamePersonPopover.jsx) takes the keyboard as
// soon as it opens: type a name, press Enter. It opens from the people wall,
// the people inspector and a photo's face list; each is opened with a real
// click here, and the name typed at whatever has the focus.
//
// Every test gets its own catalog: naming the candidate uses it up.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, lacks, galleryCards } = require("./helpers/app");

test.skip(lacks("people"), "people recognition is macOS-only for now (electron/capabilities.js)");

let app, window, userDataDir;

test.beforeEach(async () => {
  ({ app, window, userDataDir } = await launchApp({ testName: "name-person-focus", catalogFixture: "people" }));
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
});
test.afterEach(async () => { await closeApp(app, userDataDir); });

const nameField = () => window.getByPlaceholder("Type a name…");
const tile = (name) => window.getByRole("main").getByRole("button", { name, exact: true });

async function openPeoplePage() {
  await window.getByRole("navigation").getByRole("button", { name: "People & Pets", exact: true }).click();
  await expect(tile("Lin Xi")).toBeVisible({ timeout: 10_000 });
}

test("Add name on the people wall: type and press Enter", async () => {
  await openPeoplePage();
  await tile("Add name").click();
  await expect(nameField()).toBeFocused();

  await window.keyboard.type("Chen Mo");
  await window.keyboard.press("Enter");

  await expect(nameField()).toHaveCount(0);
  await expect(tile("Chen Mo")).toBeVisible();
  await expect(tile("Add name")).toHaveCount(0);
  // Enter named the person and did not open their photos.
  await expect(window.getByRole("heading", { name: "People & Pets", exact: true })).toBeVisible();
});

test("renaming from the people inspector: the old name is selected, typing replaces it", async () => {
  await openPeoplePage();
  await window.getByRole("button", { name: "Open Lin Xi in the library" }).click();
  await window.getByRole("complementary").getByTitle("Rename", { exact: true }).click();
  await expect(nameField()).toBeFocused();

  await window.keyboard.type("Lin Xiaoyu");
  await expect(nameField()).toHaveValue("Lin Xiaoyu");
  await window.keyboard.press("Enter");

  await expect(nameField()).toHaveCount(0);
  await expect(tile("Lin Xiaoyu")).toBeVisible();
  await expect(tile("Lin Xi")).toHaveCount(0);
});

test("Add name in a photo's face list: type and press Enter", async () => {
  await window.getByPlaceholder("Search").fill("chenmo_solo_00");
  await expect(galleryCards(window)).toHaveCount(1, { timeout: 10_000 });
  await galleryCards(window).first().click();
  // The inspector shows the photo selected before until this one has loaded,
  // and that switch closes the popover.
  const inspector = window.getByRole("complementary").filter({ hasText: "chenmo_solo_00.jpg" });
  await inspector.getByTitle("Add name", { exact: true }).click();
  await expect(nameField()).toBeFocused();

  await window.keyboard.type("Chen Mo");
  await window.keyboard.press("Enter");

  await expect(nameField()).toHaveCount(0);
  await expect(inspector.getByTitle("See Chen Mo’s photos")).toBeVisible();
});
