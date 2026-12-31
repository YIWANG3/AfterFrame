// The arrows in a collage: a press moves the photo in the selected cell 1 px and with Shift
// 10, as they do in the editor, but not while the list of export presets has the focus, which
// a press on a photo takes. How far it went is read off the screen, from a spot of light in
// the photo.

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callToolOk, importAndWait, waitForMcp, galleryCards } = require("./helpers/app");
const { readRaw } = require("./helpers/pixels");

let ctx;
const w = () => ctx.window;
const canvas = () => w().getByTestId("collage-canvas");
const deselect = () => w().getByTitle("Deselect (Esc)");
const presets = () => w().getByRole("combobox", { name: "Export preset", exact: true });

async function pressPhoto() {
  const box = await canvas().boundingBox();
  await canvas().click({ position: { x: box.width / 4, y: box.height / 2 } });
}

// The middle of the light around a point `across` the canvas and halfway down it, the middle of
// the left cell unless said, in CSS px: null where there is none. A mean, so it is as exact
// where a CSS px is one and a half of the screen's.
const REACH = 50;
async function spot(across = 1 / 4) {
  const box = await canvas().boundingBox();
  const clip = { x: Math.round(box.x + box.width * across) - REACH, y: Math.round(box.y + box.height / 2) - REACH, width: 2 * REACH, height: 2 * REACH };
  const { data, width, height } = await readRaw(await w().screenshot({ clip }));
  let [light, right, down] = [0, 0, 0];
  for (let i = 0; i < width * height; i++) {
    const v = data[4 * i] > 32 ? data[4 * i] : 0; // the photo's black is not quite none
    light += v;
    right += v * (i % width);
    down += v * Math.floor(i / width);
  }
  return light ? [(right / light) * (2 * REACH / width), (down / light) * (2 * REACH / height)] : null;
}

// How far pressing `key` moves the photo, [right, down].
async function press(key) {
  const before = await spot();
  await w().keyboard.press(key);
  await w().evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const after = await spot();
  return after.map((at, i) => Math.round(at - before[i]) + 0); // never -0
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "collage-arrow-keys" });
  await waitForMcp(ctx.mcpPort);
  // A preset to go to on the list: after it comes Manage presets, which opens Settings.
  await w().evaluate(() => {
    const preset = { id: "prints", name: "Prints", destination: "ask", folder: "", subfolder: "", format: "jpeg", quality: 90 };
    localStorage.setItem("afterframe.pref.export.presets", JSON.stringify({ presets: [preset], active: "" }));
  });
  await w().reload();
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  const folder = path.join(ctx.userDataDir, "arrows");
  fs.mkdirSync(folder);
  const light = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1000"><rect width="1500" height="1000"/><circle cx="750" cy="500" r="30" fill="#fff"/></svg>');
  for (const name of ["arrows-1", "arrows-2"]) await sharp(light).jpeg({ quality: 95 }).toFile(path.join(folder, `${name}.jpg`));
  await importAndWait(ctx.mcpPort, { image_dirs: [folder] });
  const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { query: "arrows-" });
  expect(assets).toHaveLength(2);
  await callToolOk(ctx.mcpPort, "show_in_app", { view: "collage", asset_ids: assets.map(({ asset_id }) => asset_id) });
  await w().getByRole("button", { name: "Single", exact: true }).click();
  await w().getByTitle("Left / Right", { exact: true }).click();
  await pressPhoto();
  await expect(deselect()).toBeVisible();
  await expect.poll(() => spot(), "the photo is drawn").not.toBeNull();
});
test.afterAll(async () => { if (ctx) await closeApp(ctx.app, ctx.userDataDir); });

test("an arrow moves the photo a pixel, with Shift ten", async () => {
  const went = [];
  for (const key of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Shift+ArrowRight", "Shift+ArrowDown", "Shift+ArrowLeft", "Shift+ArrowUp"]) went.push(await press(key));
  expect(went).toEqual([[1, 0], [0, 1], [-1, 0], [0, -1], [10, 0], [0, 10], [-10, 0], [0, -10]]);
});

test("on the list of export presets the arrows are the list's, until the photo is pressed", async () => {
  await presets().focus();
  await w().evaluate(() => {
    window.addEventListener("keydown", (event) => { window.__arrowTaken = event.defaultPrevented; }, { once: true });
  });
  // Right: Up and Down open the list on a Mac, where Right does nothing. Windows goes to the next.
  expect(await press("ArrowRight")).toEqual([0, 0]);
  expect(await w().evaluate(() => window.__arrowTaken), "the list has the key").toBe(false);
  await expect(presets()).toHaveValue(process.platform === "win32" ? "prints" : "");
  await expect(deselect()).toBeVisible();

  await pressPhoto();
  await expect(presets()).not.toBeFocused();
  expect(await press("ArrowRight")).toEqual([1, 0]);
});

test("a number typed and not entered is put in once a photo has been dragged, which goes where it is taken", async () => {
  const names = () => w().getByTestId("collage-image-list").locator("span").allTextContents();
  const padding = w().getByTestId("collage-padding-input");
  await w().getByTitle("Big Left", { exact: true }).click();
  await w().getByTestId("collage-gap-input").fill("0");
  await padding.fill("800");
  const before = await names();
  // Less than none waits until the field is left, and is none. What is pressed is the right
  // cell with the 800 and the left one without: the photos would change places.
  await padding.fill("-1");
  const box = await canvas().boundingBox();
  const at = [box.x + box.width * 0.62, box.y + box.height / 2];
  await w().mouse.move(...at);
  await w().mouse.down();
  await w().mouse.move(at[0], at[1] + 20, { steps: 4 });
  await w().mouse.up();
  await expect(padding).toHaveValue("0");
  await expect(padding).not.toBeFocused();
  expect(await names()).toEqual(before);
  // The right cell's photo went the 20 px down, give or take the px the middle is rounded to.
  await expect.poll(async () => Math.abs(((await spot(0.825))?.[1] ?? Infinity) - REACH - 20)).toBeLessThan(1.5);
});
