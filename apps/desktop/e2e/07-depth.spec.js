// Scene depth (Depth Anything V2) — exercises the compute-depth tool +
// useSceneDepth hook + IPC depth handlers, with the real model: on a Mac with
// Core ML (the tool comes from `npm run build:native`), on Windows through the
// sidecar with ONNX Runtime. A missing build or model (`npm run fetch:models`)
// fails here rather than skipping.
//
// A depth map is of the photo as it is shown, whatever way up its file stores
// the pixels: the same scene stored turned or mirrored gives the same map. It
// is kept, so a photo opened again has its depth at once, and one that was cut
// short (the app quit while writing it) is made again. So has a RAW the LUTs
// show another rendering of. The depth is the photo's, and is made from the panel
// of what can go behind something in it: each photo here has a text put on it.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, openEditorOn, openTool, closeEditor, lacks, callToolOk, importAndWait, waitForMcp, pickTool } = require("./helpers/app");
const { addTextLayer, selectLayers } = require("./helpers/document");
const { turnHeifClockwise, writeSyntheticDng, writeXmpOrientation } = require("./helpers/images");
const { REAL_IMAGE_PATHS } = require("./fixtures/make-real-images");
const { isCompletePng, readPngText } = require("../electron/ipc/pngText");
const { devPython } = require("../electron/sidecar/transport");

// Its cache keeps the files it read open, and Windows deletes no open file.
sharp.cache(false);

// SF skyline at dusk — a real photo with a genuine foreground→background depth
// gradient, so the model produces a meaningful depth map (a flat synthetic
// gradient gave the inference nothing real to estimate).
const DEPTH_FIXTURE = REAL_IMAGE_PATHS.find((p) => path.basename(p) === "0Y1A6707-9.jpg");

const HEIC_FIXTURE = path.resolve(__dirname, "fixtures", "heic", "iphone-style.heic");

const onMacOS = () => process.platform === "darwin";

// The URL the editor loads a photo from (utils/format.js localFileUrl).
const mediaUrl = (file) => `media://${file.split("/").map((segment) => encodeURIComponent(segment)).join("/")}`;

// The photos of the last tests, by name: one scene stored turned and mirrored
// with a tag that says so, and what each must come out like, stored plainly.
async function writePhotos(dir) {
  const file = (name) => path.join(dir, name);
  const { data, info } = await sharp(DEPTH_FIXTURE).resize(1200, 800, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const scene = () => sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
  const jpeg = (image, name, orientation) => (orientation ? image.withMetadata({ orientation }) : image).jpeg({ quality: 95 }).toFile(file(name));
  await jpeg(scene(), "upright.jpg");
  // EXIF: mirrored, upside down, a quarter clockwise.
  await jpeg(scene().flop(), "tag2.jpg", 2);
  await jpeg(scene().rotate(180), "tag3.jpg", 3);
  await jpeg(scene().rotate(270), "tag6.jpg", 6);
  await jpeg(scene().rotate(270), "sideways.jpg");
  await jpeg(scene().rotate(270), "again.jpg", 6);
  // An AVIF's turn is in its container, where sharp puts it, and compute-depth
  // has to find it there itself: nobody tells it.
  const avif = (image, name, orientation) => image.avif({ quality: 70, effort: 2 }).withMetadata({ orientation }).toFile(file(name));
  await avif(scene().rotate(180), "tag3.avif", 3);
  await avif(scene().rotate(270), "tag6.avif", 6);
  // Chromium shows a WebP as it is stored: on screen this one lies sideways.
  await scene().rotate(270).webp({ quality: 95 }).withMetadata({ orientation: 6 }).toFile(file("tag6.webp"));
  // A turn that only the XMP has, which Chromium does not read and Image I/O
  // does: on screen both are as they are stored. The GIF is what sips makes of
  // a turned JPEG, upright pixels and the turn they no longer need; without
  // sips it is a plain one.
  await jpeg(scene(), "xmp3.jpg");
  writeXmpOrientation(file("xmp3.jpg"), 3);
  if (onMacOS()) execFileSync("sips", ["-s", "format", "gif", file("tag6.jpg"), "--out", file("sips.gif")], { stdio: "ignore" });
  else await scene().gif().toFile(file("sips.gif"));
  await jpeg(sharp(file("sips.gif")), "gif-flat.jpg");
  // An iPhone's portrait: the turn is in the HEIC's container.
  fs.copyFileSync(HEIC_FIXTURE, file("turned.heic"));
  turnHeifClockwise(file("turned.heic"));
  if (onMacOS()) execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "95", HEIC_FIXTURE, "--out", file("heic-flat.jpg")], { stdio: "ignore" });
  else {
    const flatten = "import sys, pillow_heif; pillow_heif.open_heif(sys.argv[1]).to_pillow().convert('RGB').save(sys.argv[2], quality=95)";
    execFileSync(devPython(process.platform), ["-c", flatten, HEIC_FIXTURE, file("heic-flat.jpg")]);
  }
  await jpeg(sharp(file("heic-flat.jpg")).rotate(90), "heic-upright.jpg");
}

// How alike two depth maps are: 1 the same, 0 nothing to do with each other.
function correlation(a, b) {
  expect(a.length).toBe(b.length);
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const [meanA, meanB] = [mean(a), mean(b)];
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i += 1) {
    ab += (a[i] - meanA) * (b[i] - meanB);
    aa += (a[i] - meanA) ** 2;
    bb += (b[i] - meanB) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

test.describe("Scene depth", () => {
  let app, window, userDataDir, mcpPort, photoDir, rawDir;

  test.beforeAll(async () => {
    ({ app, window, userDataDir, mcpPort } = await launchApp({ testName: "depth" }));
    // Open a real photograph via the backdoor so depth inference runs on an
    // image with actual scene structure rather than a flat gradient.
    await openOn(DEPTH_FIXTURE);
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    for (const dir of [photoDir, rawDir]) if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  // One button, which says whether there is a map: it makes the first, and then another.
  const depthButton = (says) => window.locator('[data-editor-panel="layer"]').getByTestId("depth-make").filter({ hasText: says });
  const generateButton = () => depthButton(/^Generate$/);
  const readyButton = () => depthButton(/^Regenerate$/);
  const cachedMaps = () => fs.readdirSync(path.join(userDataDir, "depth-cache")).filter((name) => name.endsWith(".png"));
  // Which files they are on the disk: a map that is made again is another file by the same name.
  const mapFiles = () => cachedMaps().map((name) => `${name} ${fs.statSync(path.join(userDataDir, "depth-cache", name), { bigint: true }).ino}`);
  // The panel of this layer, which has the photo's depth.
  async function openPanelOf(id) {
    await selectLayers(window, [id]);
    await openTool(window, "inspect");
  }
  // A photo opened, and a text on it, whose panel is there.
  async function openOn(file) {
    await openEditorOn(window, file);
    const { id } = await addTextLayer(window, "Behind");
    await openPanelOf(id);
  }

  async function makePhotos() {
    await closeEditor(window);
    if (photoDir) return;
    photoDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-depth-"));
    await writePhotos(photoDir);
    // In the catalog, and so its folder's photos may be shown.
    await window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), path.join(photoDir, "upright.jpg"));
  }

  // Opens the photo, generates its depth as a user does and closes it again:
  // the cached map's file and pixels. The map says it is of a photo the size
  // the editor shows this one at.
  async function generateDepth(name) {
    const file = path.join(photoDir, name);
    const before = cachedMaps();
    await openOn(file);
    await generateButton().click();
    await expect(readyButton()).toBeVisible({ timeout: 90_000 });
    await closeEditor(window);
    const made = cachedMaps().filter((map) => !before.includes(map));
    expect(made, name).toHaveLength(1);
    const map = path.join(userDataDir, "depth-cache", made[0]);
    const { space, srcW, srcH } = JSON.parse(readPngText(fs.readFileSync(map), "AfterFrame-Depth"));
    const shown = await window.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return { width: image.naturalWidth, height: image.naturalHeight };
    }, mediaUrl(file));
    expect({ space, width: srcW, height: srcH }, name).toEqual({ space: "S1", ...shown });
    return { map, shown, pixels: await sharp(fs.readFileSync(map)).extractChannel(0).raw().toBuffer() };
  }

  test("Generate makes the photo's depth, and where the text is in it can be set then", async () => {
    test.skip(lacks("depth"), "this build has no scene depth");
    test.setTimeout(120_000); // Allow the full 90 s below for a cold Core ML load.
    await expect(generateButton()).toBeVisible();
    await expect(window.getByTestId("depth-position")).toHaveCount(0);
    await expect(window.getByText("Show depth map", { exact: true })).toHaveCount(0);

    await generateButton().click();
    await expect(readyButton()).toBeVisible({ timeout: 90_000 });
    await expect(window.getByTestId("depth-position")).toBeVisible();
    await expect(window.getByText("Show depth map", { exact: true })).toBeVisible();
  });

  // What tells these apart (measured, this scene): the same map by another
  // road 0.999, its mirror image 0.6, upside down -0.4, sideways -0.05; the
  // HEIC's photo lying down against standing up 0.09. The map of a turned photo
  // is not the turned map (0.8): the model sees a different picture.
  test("the depth map is of the photo as it is shown, whatever way up its file stores it", async () => {
    test.skip(lacks("depth"), "this build has no scene depth");
    test.setTimeout(240_000);
    await makePhotos();

    const upright = await generateDepth("upright.jpg");
    expect(upright.shown).toEqual({ width: 1200, height: 800 });
    for (const name of ["tag2.jpg", "tag3.jpg", "tag6.jpg", "tag3.avif", "tag6.avif", "xmp3.jpg"]) {
      const { shown, pixels } = await generateDepth(name);
      expect(shown, name).toEqual(upright.shown);
      expect(correlation(pixels, upright.pixels), name).toBeGreaterThan(0.95);
    }

    const webp = await generateDepth("tag6.webp");
    expect(webp.shown, "Chromium ignores a WebP's tag").toEqual({ width: 800, height: 1200 });
    expect(correlation(webp.pixels, (await generateDepth("sideways.jpg")).pixels)).toBeGreaterThan(0.95);
    expect(correlation(webp.pixels, upright.pixels)).toBeLessThan(0.5);

    const gif = await generateDepth("sips.gif");
    expect(correlation(gif.pixels, (await generateDepth("gif-flat.jpg")).pixels)).toBeGreaterThan(0.95);

    const heic = await generateDepth("turned.heic");
    expect(heic.shown).toEqual({ width: 533, height: 800 });
    expect(correlation(heic.pixels, (await generateDepth("heic-upright.jpg")).pixels)).toBeGreaterThan(0.95);
  });

  test("a photo opened again has its depth; a map cut short is made again", async () => {
    test.skip(lacks("depth"), "this build has no scene depth");
    test.setTimeout(240_000);
    await makePhotos();
    const { map } = await generateDepth("again.jpg");
    const maps = cachedMaps();

    const photo = path.join(photoDir, "again.jpg");
    await openOn(photo);
    await expect(readyButton()).toBeVisible();
    await closeEditor(window);
    expect(cachedMaps()).toEqual(maps);

    const whole = fs.readFileSync(map);
    fs.writeFileSync(map, whole.subarray(0, Math.floor(whole.length / 2)));
    await openOn(photo);
    await generateButton().click();
    await expect(readyButton()).toBeVisible({ timeout: 90_000 });
    await closeEditor(window);
    expect(isCompletePng(fs.readFileSync(map))).toBe(true);
    expect(cachedMaps()).toEqual(maps);
  });

  // The editor opens a RAW on its preview, and the LUTs put Apple's render
  // in its place for as long as their page is open: two pictures, each with a map of its
  // own. This one's are of nothing alike, so their masks tell which is shown.
  // Where a RAW takes no LUT (Windows) there is the preview's map only, kept and found again.
  test("a RAW's depth stays when the LUTs show another rendering of it, and that one's is back when it is opened again", async () => {
    test.skip(lacks("depth"), "this build has no scene depth");
    test.setTimeout(300_000);
    await closeEditor(window);
    rawDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-depth-raw-"));
    // The embedded preview is the RAW's full size, so the editor opens on it.
    await writeSyntheticDng(path.join(rawDir, "depth.dng"), { previewWidth: 2048, previewHeight: 1152, previewOf: DEPTH_FIXTURE });
    await waitForMcp(mcpPort);
    expect(await importAndWait(mcpPort, { image_dirs: [rawDir] })).toMatchObject({ status: "succeeded" });
    const rows = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
    const raw = (rows.items || rows).find((row) => (row.image_path || "").endsWith("depth.dng"));
    expect(raw).toBeTruthy();

    const lutState = () => window.evaluate(() => window.__afterframeTest.getLutState());
    const mask = () => window.evaluate(() => window.__afterframeTest.getLayerMask("behind"));
    const red = `data:image/png;base64,${(await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ff0000" } }).png().toBuffer()).toString("base64")}`;

    // A layer half way in, and its panel.
    async function openRaw() {
      await callToolOk(mcpPort, "show_in_app", { asset_ids: [raw.asset_id] });
      await window.locator(`[data-gallery-item='true'][data-asset-id="${raw.asset_id}"]`).click();
      await window.keyboard.press("e");
      await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 30_000 });
      await waitForEditor(window, { preview: true, previewTimeout: 90_000 });
      expect((await lutState()).sourcePath).not.toMatch(/raw-edit-cache/);
      await window.evaluate((src) => {
        window.__afterframeTest.putLayers([{
          id: "behind", type: "image", src, natural: { w: 64, h: 64 },
          scale: 1, anchor: { u: 0.5, v: 0.5 }, rotation: 0, opacity: 100, occlusion: 0.5,
        }]);
      }, red);
      await openPanelOf("behind");
    }
    // To the photo's LUTs until its render is on screen, and back. With the layer selected they
    // would be the layer's.
    async function throughLut() {
      await openTool(window, "photo");
      await pickTool(window, "lut");
      await expect.poll(async () => (await lutState()).sourcePath, { timeout: 60_000 }).toMatch(/raw-edit-cache/);
      await waitForEditor(window, { preview: true, previewTimeout: 60_000 });
      await openPanelOf("behind");
      await window.evaluate(() => window.__afterframeTest.waitForRender());
    }

    const maps = cachedMaps().length;
    await openRaw();
    await generateButton().click();
    await expect(readyButton()).toBeVisible({ timeout: 90_000 });
    await expect.poll(mask).not.toBe(null);
    const ofPreview = await mask();
    if (lacks("lutRaw")) {
      const files = mapFiles();
      await closeEditor(window);
      await openRaw();
      await expect(readyButton()).toBeVisible();
      await expect.poll(mask).toEqual(ofPreview);
      expect(files).toHaveLength(maps + 1);
      expect(mapFiles()).toEqual(files);
      return;
    }

    // No map of the render: the preview's goes on, the same way round.
    await throughLut();
    await expect(readyButton()).toBeVisible();
    await expect.poll(mask).toEqual(ofPreview);
    expect(cachedMaps()).toHaveLength(maps + 1);

    // Its own, once it is made.
    await readyButton().click();
    await expect.poll(() => cachedMaps().length, { timeout: 90_000 }).toBe(maps + 2);
    await expect(readyButton()).toBeVisible({ timeout: 30_000 });
    let ofRender = null;
    await expect.poll(async () => {
      ofRender = await mask();
      return !!ofRender && ofRender.url !== ofPreview.url;
    }).toBe(true);

    await closeEditor(window);
    await openRaw();
    await expect(readyButton()).toBeVisible();
    await expect.poll(mask).toEqual(ofPreview);
    await throughLut();
    await expect(readyButton()).toBeVisible();
    await expect.poll(mask).toEqual(ofRender);
    await closeEditor(window);
    expect(cachedMaps()).toHaveLength(maps + 2);
  });
});
