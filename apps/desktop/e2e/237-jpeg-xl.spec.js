// JPEG XL (issue #780). Neither Chromium nor Pillow decodes it. macOS does from
// macOS 14 on, and on Windows the FFmpeg the app brings: there a .jxl imports
// with its camera, gets a preview, opens in the lightbox (on the GPU, or as a
// JPEG where that can't draw it), in the editor and exports, in its own colours
// and upright. On an older Mac an import says that it left the file out, as it
// does of any type it can't read.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, callTool, galleryCards, importAndWait, byImagePath, openEditorOn, closeEditor, lacks,
} = require("./helpers/app");
const { lightbox } = require("./helpers/lightbox");
const { captureElement } = require("./helpers/screenshot");
const { readRaw, pixelAt } = require("./helpers/pixels");
const { readExif } = require("./helpers/images");

// 900 × 600 with a colour in each corner (fixtures/formats/make-format-fixtures.py):
// `turned` is stored on its side, so upright it is 600 × 900 and these are its
// corners from the top left. It is Display P3 (its red is 200, 40, 40 there);
// these are its colours in sRGB, which without its profile it would not have.
// `clear` fades in from the top.
const FORMATS = path.join(__dirname, "fixtures", "formats");
const [RED, GREEN, BLUE, YELLOW] = [[218, 0, 26], [0, 173, 36], [29, 71, 218], [214, 189, 0]];
const UPRIGHT = [BLUE, RED, YELLOW, GREEN];

let dir;
test.beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-jxl-")));
  for (const name of ["turned.jxl", "clear.jxl"]) fs.copyFileSync(path.join(FORMATS, name), path.join(dir, name));
  fs.copyFileSync(path.join(__dirname, "fixtures", "test-image.jpg"), path.join(dir, "beside.jpg"));
});
test.afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

// The assets of the folder that was imported, whole.
async function inFolder(mcpPort) {
  const { assets } = await callTool(mcpPort, "search_assets", { folder: dir, limit: 10 });
  return Promise.all(assets.map(({ asset_id }) => callTool(mcpPort, "get_asset", { asset_id })));
}

const near = (found, expected, by) => expected.every((value, i) => Math.abs(found[i] - value) <= by);

// Which corner of UPRIGHT a colour on the screen is, whose own profile moves
// all of them a little; -1 for one that is none of them (nothing drawn yet).
function whichCorner(found) {
  const off = UPRIGHT.map((colour) => Math.hypot(...colour.map((value, i) => value - found[i])));
  const least = Math.min(...off);
  return least < 60 ? off.indexOf(least) : -1;
}

// The four corners of a picture, or of the part `box` (0 to 1) of it.
async function corners(file, box = { x: 0, y: 0, width: 1, height: 1 }) {
  const raw = await readRaw(file);
  const at = (fx, fy) => pixelAt(raw, Math.floor(raw.width * (box.x + box.width * fx)), Math.floor(raw.height * (box.y + box.height * fy))).slice(0, 3);
  return [at(0.12, 0.08), at(0.88, 0.08), at(0.12, 0.92), at(0.88, 0.92)];
}

// The photo in the lightbox as it is on the screen: a fitted photo is centred.
async function onScreen(app, window, [width, height]) {
  const stage = lightbox(window).locator("[data-lightbox-viewport]");
  const layer = await stage.locator("[data-lightbox-photo]").boundingBox();
  const view = await stage.boundingBox();
  const scale = Math.min(layer.width / width, layer.height / height);
  const shown = { width: width * scale, height: height * scale };
  return corners(await captureElement(app, window, stage), {
    x: (layer.x - view.x + (layer.width - shown.width) / 2) / view.width,
    y: (layer.y - view.y + (layer.height - shown.height) / 2) / view.height,
    width: shown.width / view.width, height: shown.height / view.height,
  });
}

for (const lightboxGpu of [true, false]) {
  test(`a JPEG XL imports, opens and exports (${lightboxGpu ? "on the GPU where there is one" : "without the GPU"})`, async () => {
    test.skip(lacks("jxl"), "nothing decodes JPEG XL on macOS 12 and 13");
    test.setTimeout(120_000);
    const { app, window, mcpPort, userDataDir } = await launchApp({ testName: "jpeg-xl", lightboxGpu });
    try {
      const imported = await importAndWait(mcpPort, { image_dirs: [dir] });
      expect(imported.status).toBe("succeeded");
      const find = async (name) => {
        const assets = await inFolder(mcpPort);
        const found = assets.find((asset) => path.basename(asset.image_path) === name);
        expect(found, `${name} among ${assets.map((asset) => asset.image_path)}`).toBeTruthy();
        return found;
      };
      const turned = await find("turned.jxl");
      expect(turned.asset_type).toBe("image");
      expect(turned.image_metadata).toMatchObject({ camera_make: "AfterFrame", camera_model: "Test camera", iso: 200 });
      const small = await corners(turned.image_preview_path);
      small.forEach((found, i) => expect(near(found, UPRIGHT[i], 12), `preview corner ${i}: ${found}`).toBe(true));

      // In the lightbox at full size.
      const gpu = lightboxGpu && await window.evaluate(async () =>
        Boolean(window.mediaWorkspace.largeImageOpen && await navigator.gpu?.requestAdapter()));
      const open = async (asset, layer) => {
        await callTool(mcpPort, "show_in_app", { asset_ids: [asset.asset_id] });
        await window.locator(`[data-gallery-item='true']${byImagePath(asset.image_path)}`).dblclick();
        const shown = lightbox(window).locator(`[data-lightbox-layer='${layer}']`);
        await expect(shown).toHaveCSS("visibility", "visible", { timeout: 15_000 });
        return shown;
      };
      const full = await open(turned, gpu ? "gpu" : "detail");
      if (!gpu) await expect.poll(() => full.evaluate((img) => [img.naturalWidth, img.naturalHeight])).toEqual([600, 900]);
      await expect.poll(async () => (await onScreen(app, window, [600, 900])).map(whichCorner), { timeout: 15_000 })
        .toEqual([0, 1, 2, 3]);
      await window.keyboard.press("Escape");
      await expect(lightbox(window)).toHaveCount(0);

      // One with transparency is on white there, as its thumbnail is.
      const clear = await open(await find("clear.jxl"), "detail");
      const top = await clear.evaluate(async (img) => {
        const canvas = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
        const pixels = canvas.getContext("2d");
        pixels.drawImage(await createImageBitmap(await (await fetch(img.src)).blob()), 0, 0);
        return [...pixels.getImageData(450, 3, 1, 1).data];
      });
      expect(Math.min(...top), `the top of clear.jxl: ${top}`).toBeGreaterThan(240);
      await window.keyboard.press("Escape");

      // What the Export dialog does with each photo (e2e/177 is the dialog).
      const folder = path.join(fs.realpathSync(userDataDir), "exports");
      fs.mkdirSync(folder);
      const exported = await window.evaluate(async ({ source, folder }) => {
        const [{ version }] = await window.mediaWorkspace.inspectPhotoExport([source]);
        return window.mediaWorkspace.exportPhotoCopy({ source, version, folder, format: "jpeg", background: "#ffffff", quality: 95 });
      }, { source: turned.image_path, folder });
      expect(exported.problem, JSON.stringify(exported)).toBeUndefined();
      const output = await sharp(exported.path).autoOrient().toBuffer({ resolveWithObject: true });
      expect([output.info.width, output.info.height]).toEqual([600, 900]);
      expect(readExif(exported.path)["IFD0:Model"]).toBe("Test camera");
      (await corners(exported.path)).forEach((found, i) => expect(near(found, UPRIGHT[i], 12), `exported corner ${i}: ${found}`).toBe(true));

      await openEditorOn(window, turned);
      const { width, height } = (await window.evaluate(() => window.__afterframeTest.getState())).outputRect;
      expect(width / height).toBeCloseTo(600 / 900, 2);
      await closeEditor(window);
    } finally {
      await closeApp(app, userDataDir);
    }
  });
}

test("where nothing decodes it, an import says so and Settings doesn't list it", async () => {
  test.skip(!lacks("jxl"), "this computer reads JPEG XL");
  test.setTimeout(90_000);
  const { app, window, mcpPort, userDataDir } = await launchApp({ testName: "jpeg-xl-none" });
  try {
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
    expect((await importAndWait(mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    const assets = await inFolder(mcpPort);
    expect(assets.map((asset) => path.basename(asset.image_path))).toEqual(["beside.jpg"]);
    const toast = window.getByTestId("toast-card").filter({ hasText: "Skipped 2 unsupported files" });
    await expect(toast).toContainText("JXL ×2", { timeout: 10_000 });
    await toast.getByRole("button", { name: "Supported formats" }).click();
    const photos = window.locator("[data-format-list='image']");
    await expect(photos).toContainText("heic");
    await expect(photos).not.toContainText("jxl");
  } finally {
    await closeApp(app, userDataDir);
  }
});
