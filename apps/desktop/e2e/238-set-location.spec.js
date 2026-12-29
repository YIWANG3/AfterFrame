// Putting photos somewhere by hand: right-click › Set Location…, a city or a
// landmark by name (or pasted coordinates). The location is the library's: the
// original files stay byte for byte, and exported copies say it in their EXIF.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, importAndWait, showFacet } = require("./helpers/app");
const { tagPhotos, readExif, writeUniqueJpeg, writeSyntheticDng } = require("./helpers/images");

sharp.cache(false);
const PARIS = [48.8584, 2.2945];
const KYOTO = { latitude: 35.0117, longitude: 135.7683 };
const exportKey = "ControlOrMeta+Shift+e";

let ctx, dir, files, originals;
const w = () => ctx.window;
const card = (name) => galleryCards(w()).and(w().locator(`[data-image-path$='${name}']`));
const dialog = () => w().getByTestId("location-dialog");
const options = () => dialog().getByRole("option");
const inspector = () => w().locator("[data-inspector-variant='panel']");
const source = () => inspector().getByTestId("inspector-location-source");
const idOf = (name) => card(name).getAttribute("data-asset-id");
const located = async (name) => w().evaluate((id) => window.mediaWorkspace.getAssetLocation(id), await idOf(name));

async function select(...names) {
  await card(names[0]).click();
  for (const name of names.slice(1)) await card(name).click({ modifiers: ["ControlOrMeta"] });
}

async function openDialog(name) {
  await card(name).click({ button: "right" });
  await w().getByTestId("gallery-context-menu").getByRole("button", { name: "Set Location…", exact: true }).click();
  await expect(dialog()).toBeVisible();
}

const undo = (text) => w().getByTestId("toast-card").filter({ hasText: text }).getByRole("button", { name: "Undo", exact: true }).click();

test.beforeAll(async () => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-location-")));
  const file = (name) => path.join(dir, name);
  for (const name of ["one.jpg", "two.jpg", "located.jpg"]) await writeUniqueJpeg(file(name));
  await writeSyntheticDng(file("camera.dng"), { previewWidth: 256, previewHeight: 144 });
  tagPhotos([
    { file: file("one.jpg"), taken: "2026:04:01 09:00:00" },
    { file: file("two.jpg"), taken: "2026:04:01 10:00:00" },
    { file: file("located.jpg"), taken: "2026:04:01 11:00:00", gps: PARIS },
    { file: file("camera.dng"), taken: "2026:04:01 12:00:00", gps: PARIS },
  ]);
  files = ["one.jpg", "two.jpg", "located.jpg", "camera.dng"].map(file);
  originals = files.map((name) => fs.readFileSync(name));
  ctx = await launchApp({ testName: "set-location", catalogFixture: "empty" });
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  await expect(galleryCards(w())).toHaveCount(4, { timeout: 15_000 });
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test.afterEach(() => {
  // Whatever a test did, no original was written.
  files.forEach((name, i) => expect(fs.readFileSync(name).equals(originals[i]), name).toBe(true));
});

test("several photos are put in a city by name; the one with GPS stays, and Undo takes it back", async () => {
  await select("one.jpg", "two.jpg", "located.jpg");
  await openDialog("two.jpg");
  await expect(dialog().getByText("Set Location of 3 Photos", { exact: true })).toBeVisible();
  await expect(dialog().getByTestId("location-input")).toBeFocused();
  await expect(dialog().getByTestId("location-skip-gps")).toBeChecked();
  await expect(dialog().getByText("Skip the 1 with GPS", { exact: true })).toBeVisible();
  await expect(dialog().getByTestId("location-apply")).toBeDisabled();

  // In either script; the city before the sights with its name in theirs.
  await w().keyboard.type("kyoto tower");
  await expect(options().first()).toHaveText("Kyoto TowerKyoto · Japan");
  await dialog().getByTestId("location-input").fill("京都");
  await expect(options().first()).toHaveText("KyotoJapan");
  await expect(options().first()).toHaveAttribute("data-place-id", "wd:Q34600");
  await expect(options().first()).toHaveAttribute("aria-selected", "true");
  await expect(options().nth(1)).toBeVisible();
  await w().keyboard.press("ArrowDown");
  await expect(options().nth(1)).toHaveAttribute("aria-selected", "true");
  await w().keyboard.press("ArrowUp");
  await w().keyboard.press("Enter");

  await expect(dialog()).toHaveCount(0);
  await expect(w().getByText("2 photos set to Kyoto", { exact: true })).toBeVisible();
  await expect(w().getByText("1 with GPS left as it was", { exact: true })).toBeVisible();
  for (const name of ["one.jpg", "two.jpg"]) {
    expect(await located(name)).toMatchObject({ source: "manual", precision_level: "locality", place_id: "wd:Q34600" });
  }
  expect((await located("located.jpg")).source).toBe("exif");
  const { cities } = await w().evaluate(() => window.mediaWorkspace.getFacetValues({ status: "all" }));
  expect(cities.map(({ value, count }) => [value, count])).toEqual(expect.arrayContaining([["Kyoto", 2]]));

  await undo("2 photos set to Kyoto");
  await expect(w().getByText("Location change undone", { exact: true })).toBeVisible();
  for (const name of ["one.jpg", "two.jpg"]) expect(await located(name)).toBeNull();
});

test("the Inspector says where a photo is and who says so, sets it and clears it", async () => {
  await card("one.jpg").click();
  await inspector().getByTestId("inspector-set-location").click();
  await expect(dialog().getByText("Set Location of 1 Photo", { exact: true })).toBeVisible();
  await w().keyboard.type("golden gate bridge");
  await expect(options().first()).toHaveText("Golden Gate BridgeSan Francisco · United States");
  await options().first().dblclick();
  await expect(dialog()).toHaveCount(0);
  await expect(inspector().getByTestId("inspector-location")).toHaveText("Golden Gate Bridge · San Francisco · United States");
  await expect(source()).toHaveText("Set by hand");

  await source().getByTestId("inspector-clear-location").click();
  await expect(source()).toHaveCount(0);
  await expect(w().getByText("Location cleared from 1 photo", { exact: true })).toBeVisible();

  // A photo with GPS can be moved, and its GPS comes back.
  await card("located.jpg").click();
  await expect(source()).toHaveText("GPS (EXIF)");
  await source().getByTestId("inspector-set-location").click();
  await expect(dialog().getByTestId("location-skip-gps")).toHaveCount(0);
  await w().keyboard.type("25.6065, 100.2676");
  await expect(options()).toHaveCount(1);
  await expect(options()).toContainText("25.6065, 100.2676");
  await w().keyboard.press("Enter");
  await expect(source()).toHaveText("Set by hand");
  await openDialog("located.jpg");
  await dialog().getByTestId("location-clear").click();
  await expect(source()).toHaveText("GPS (EXIF)");
});

test("a photo put somewhere leaves the view of photos without a location, and Undo brings it back", async () => {
  await w().getByRole("button", { name: "Filters", exact: true }).click();
  await showFacet(w(), "location_source");
  await w().locator("[data-filter-bar]").getByRole("button", { name: "Location source", exact: true }).click();
  await w().locator('[data-facet-option="none"]').click();
  await w().keyboard.press("Escape");
  await expect(galleryCards(w())).toHaveCount(2);

  // Enter straight after typing, before the places are there, still counts.
  await openDialog("one.jpg");
  await w().keyboard.type("kyoto");
  await w().keyboard.press("Enter");
  await expect(card("one.jpg")).toHaveCount(0);
  await expect(card("two.jpg")).toBeVisible();
  await undo("1 photo set to Kyoto");
  await expect(card("one.jpg")).toBeVisible();
  await w().getByRole("button", { name: /^Clear/ }).click();
  await expect(galleryCards(w())).toHaveCount(4);
});

test("exported copies say the place, over the camera's own GPS; Remove location leaves it out", async () => {
  const placed = await w().evaluate(async (ids) => window.mediaWorkspace.setAssetLocations(ids, { placeId: "wd:Q34600" }),
    await Promise.all(["one.jpg", "located.jpg", "camera.dng"].map(idOf)));
  expect(placed.updated).toBe(3);
  const out = path.join(dir, "out");
  fs.mkdirSync(out);
  await ctx.app.evaluate(({ dialog: native }, folder) => {
    native.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, out);

  async function exportPhotos(names, metadata) {
    await select(...names);
    await w().keyboard.press(exportKey);
    const panel = w().getByRole("dialog", { name: /^Export \d+ photo/ });
    await panel.getByLabel("Metadata").selectOption(metadata);
    await panel.getByRole("button", { name: "Choose folder…", exact: true }).click(); // no preset: it asks for the folder
    await expect(panel).toHaveCount(0, { timeout: 60_000 });
  }

  await exportPhotos(["one.jpg", "two.jpg", "located.jpg", "camera.dng"], "keep");
  for (const name of ["one.jpg", "located.jpg", "camera.jpg"]) {
    const tags = readExif(path.join(out, name));
    expect(tags["GPS:GPSLatitude"], name).toBeCloseTo(KYOTO.latitude, 1);
    expect(tags["GPS:GPSLongitude"], name).toBeCloseTo(KYOTO.longitude, 1);
  }
  expect(Object.keys(readExif(path.join(out, "two.jpg"))).filter((key) => key.includes("GPSL"))).toEqual([]);

  await exportPhotos(["one.jpg"], "location");
  expect(Object.keys(readExif(path.join(out, "one 2.jpg"), { allGroups: true })).filter((key) => key.includes("GPS"))).toEqual([]);
});
