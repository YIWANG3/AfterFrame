// crop_assets on originals sharp cannot decode:
// a HEIC (sharp's libvips has no HEVC decoder) and a PSD. Until the
// fix every one came back as { error } with no file written. The editor never
// reads those originals either: it works on the full-size JPEG that media://
// renders in their place (electron/media/protocol.js), and its crop rect and
// turns are expressed in that render. So the tool cuts from the render, and
// what it writes must be what the editor shows: the same size, the same way
// up, the same pixels. The checks against the editor load the media:// URL in
// the window exactly as the editor does (useEditorImage.js).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callToolOk, waitForMcp, importAndWait } = require("./helpers/app");
const { turnHeifClockwise, writeSyntheticDng } = require("./helpers/images");

const HEIC_FIXTURE = path.resolve(__dirname, "fixtures", "heic", "iphone-style.heic");
const PSD_FIXTURE = path.resolve(__dirname, "fixtures", "formats", "layered.psd");
// What the fixtures show: iphone-style.heic is 800 × 533 (its clean aperture
// cuts the coded 534 rows to 533), layered.psd 320 × 213. And a RAW: a synthetic
// DNG of 2048 × 1152 whose embedded preview is smaller (helpers/images.js), which the
// editor edits from the RAW rendered at its full size (R2's C7).
const HEIC_SIZE = { width: 800, height: 533 };
const PSD_SIZE = { width: 320, height: 213 };
const RAW_SIZE = { width: 2048, height: 1152 };

let ctx;
let importDir;
const ids = {};

const crop = (assetId, args) => callToolOk(ctx.mcpPort, "crop_assets", { asset_ids: [assetId], ...args });

// The URL the editor loads a photo from (utils/format.js localFileUrl).
const mediaUrl = (file) => `media://${file.split("/").map((segment) => encodeURIComponent(segment)).join("/")}`;

// The editor's view of `file`: its size as the editor sees it, and the part
// `rect` (normalized) covers, drawn at `size` — RGB bytes.
async function editorView(file, rect, size) {
  return ctx.window.evaluate(async ({ url, rect, size }) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    await image.decode();
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    context.imageSmoothingQuality = "high";
    context.drawImage(image, rect.x * width, rect.y * height, rect.w * width, rect.h * height, 0, 0, size.width, size.height);
    const rgba = context.getImageData(0, 0, size.width, size.height).data;
    return { width, height, rgb: Array.from(rgba).filter((_, index) => index % 4 !== 3) };
  }, { url: mediaUrl(file), rect, size });
}

// A written file at `size`, RGB bytes, the way up its tag says.
async function fileView(file, size) {
  const data = await sharp(file).rotate().resize(size.width, size.height, { fit: "fill" }).removeAlpha().raw().toBuffer();
  return Array.from(data);
}

const meanDifference = (a, b) => a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / a.length;

// One crop_assets result: a file of `width` × `height`, upright, that joined
// the source's version stack with the original's camera EXIF. (A RAW's heads a
// stack of its own, `ownStack`: see the RAW's test.)
async function expectDerived(source, result, { width, height }, { ownStack = false } = {}) {
  expect(result.error, JSON.stringify(result)).toBeUndefined();
  expect(fs.existsSync(result.path)).toBe(true);
  const meta = await sharp(result.path).metadata();
  expect({ width: meta.width, height: meta.height }).toEqual({ width, height });
  expect({ width: result.width, height: result.height }).toEqual({ width, height });
  expect(meta.orientation ?? 1).toBe(1);
  const detail = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: result.new_asset_id });
  const stack = detail.resource_set?.set_id || detail.resource_set_id;
  if (ownStack) expect(stack).toBeTruthy();
  else expect(stack).toBe(source.resource_set_id);
  return detail;
}

async function findAsset(name) {
  const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { query: name, limit: 5 });
  expect(assets, name).toHaveLength(1);
  return assets[0];
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  importDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-crop-heic-"));
  fs.copyFileSync(HEIC_FIXTURE, path.join(importDir, "IMG_5101.HEIC"));
  fs.copyFileSync(HEIC_FIXTURE, path.join(importDir, "IMG_5102.HEIC"));
  turnHeifClockwise(path.join(importDir, "IMG_5102.HEIC"));
  fs.copyFileSync(PSD_FIXTURE, path.join(importDir, "LAYOUT_5103.psd"));
  await writeSyntheticDng(path.join(importDir, "RAW_5104.dng"));
  ctx = await launchApp({ testName: "mcp-crop-heic" });
  await waitForMcp(ctx.mcpPort);
  const imported = await importAndWait(ctx.mcpPort, { image_dirs: [importDir] });
  expect(imported.status).toBe("succeeded");
  for (const name of ["IMG_5101", "IMG_5102", "LAYOUT_5103", "RAW_5104"]) ids[name] = await findAsset(name);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (importDir) fs.rmSync(importDir, { recursive: true, force: true });
});

test("rect, quarter_turns and free_angle each cut a HEIC at the size the editor would", async () => {
  test.setTimeout(90_000);
  const source = ids.IMG_5101;
  const original = (await callToolOk(ctx.mcpPort, "get_asset", { asset_id: source.asset_id })).image_path;

  // The middle quarter: 400 × 266.5 rounds to 267 rows, as saveFile.js rounds.
  const rect = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  const cut = (await crop(source.asset_id, { rect })).results[0];
  const detail = await expectDerived(source, cut, { width: 400, height: 267 });
  // EXIF from the original, though the pixels came from its render.
  expect(detail.image_metadata).toMatchObject({ camera_make: "Canon", camera_model: "Canon EOS R6m2" });
  const size = { width: 20, height: 14 };
  const editor = await editorView(original, rect, size);
  expect({ width: editor.width, height: editor.height }).toEqual(HEIC_SIZE);
  expect(meanDifference(await fileView(cut.path, size), editor.rgb)).toBeLessThan(8);

  const turned = (await crop(source.asset_id, { quarter_turns: 1 })).results[0];
  await expectDerived(source, turned, { width: HEIC_SIZE.height, height: HEIC_SIZE.width });

  // Straightening keeps the box the photo was in.
  const straightened = (await crop(source.asset_id, { free_angle: 6 })).results[0];
  await expectDerived(source, straightened, HEIC_SIZE);
});

test("a HEIC an iPhone turned (irot) is cut the way up the editor shows it", async () => {
  test.setTimeout(60_000);
  const source = ids.IMG_5102;
  const original = (await callToolOk(ctx.mcpPort, "get_asset", { asset_id: source.asset_id })).image_path;
  // The top half of the portrait the editor shows.
  const rect = { x: 0, y: 0, w: 1, h: 0.5 };
  const size = { width: 14, height: 10 };
  const editor = await editorView(original, rect, size);
  expect({ width: editor.width, height: editor.height }).toEqual({ width: HEIC_SIZE.height, height: HEIC_SIZE.width });

  const cut = (await crop(source.asset_id, { rect })).results[0];
  await expectDerived(source, cut, { width: HEIC_SIZE.height, height: HEIC_SIZE.width / 2 });
  expect(meanDifference(await fileView(cut.path, size), editor.rgb)).toBeLessThan(8);
});

test("a PSD is cut from its render too", async () => {
  const source = ids.LAYOUT_5103;
  const cut = (await crop(source.asset_id, { rect: { x: 0, y: 0, w: 0.5, h: 1 } })).results[0];
  const detail = await expectDerived(source, cut, { width: PSD_SIZE.width / 2, height: PSD_SIZE.height });
  expect(detail.image_metadata).toMatchObject({ camera_make: "Canon" });
});

// The ratio mode was Pillow's, in the photo's own format, and could do none of the three.
test("a ratio cuts a HEIC, a PSD and a RAW as well, the way up the editor shows them", async () => {
  test.setTimeout(120_000);
  // The portrait's middle: 267 rows to spare, 133 of them above.
  const heic = ids.IMG_5102;
  const cut = (await crop(heic.asset_id, { ratio: "1:1" })).results[0];
  await expectDerived(heic, cut, { width: HEIC_SIZE.height, height: HEIC_SIZE.height });
  expect(cut.source).toBe("transcode");
  const original = (await callToolOk(ctx.mcpPort, "get_asset", { asset_id: heic.asset_id })).image_path;
  const size = { width: 16, height: 16 };
  const editor = await editorView(original, { x: 0, y: 133 / HEIC_SIZE.width, w: 1, h: HEIC_SIZE.height / HEIC_SIZE.width }, size);
  expect(meanDifference(await fileView(cut.path, size), editor.rgb)).toBeLessThan(8);

  const psd = (await crop(ids.LAYOUT_5103.asset_id, { ratio: "1:1", gravity: "left" })).results[0];
  await expectDerived(ids.LAYOUT_5103, psd, { width: PSD_SIZE.height, height: PSD_SIZE.height });

  const raw = (await crop(ids.RAW_5104.asset_id, { ratio: "4:3" })).results[0];
  await expectDerived(ids.RAW_5104, raw, { width: 1536, height: RAW_SIZE.height }, { ownStack: true });
  expect(raw.source).toBe("full-render");
});

// A RAW is cut from the picture the editor edits it from: rendered at its full size, as
// its embedded preview is smaller. The result is a version of the RAW: paired with it,
// and the first of a version stack of its own, as an edit the editor saves of a RAW is
// (services/sidecar derived.py register_image_file); the RAW is in none.
test("a RAW is cut from its full render, as the editor shows it, a version of the RAW", async () => {
  test.setTimeout(120_000);
  const source = ids.RAW_5104;
  const raw = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: source.asset_id });
  expect(raw.asset_type).toBe("raw");
  const rect = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  const cut = (await crop(source.asset_id, { rect })).results[0];
  expect(cut.source, JSON.stringify(cut)).toBe("full-render");
  await expectDerived(source, cut, { width: RAW_SIZE.width / 2, height: RAW_SIZE.height / 2 }, { ownStack: true });
  const after = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: source.asset_id });
  expect(after.resource_set?.set_id || after.resource_set_id || null).toBe(raw.resource_set?.set_id || raw.resource_set_id || null);
  await expect.poll(async () => (await ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p), cut.path))?.raw_path, { timeout: 15_000 })
    .toBe(raw.image_path);

  // The picture the editor has of the RAW (useRawEditSource): the same render.
  const hd = (await callToolOk(ctx.mcpPort, "get_asset", { asset_id: source.asset_id })).image_preview_hd_path;
  const shown = await ctx.window.evaluate((options) => window.mediaWorkspace.rawEditSource(options), {
    path: raw.image_path, hdPath: hd, width: RAW_SIZE.width, height: RAW_SIZE.height,
  });
  expect(shown.full).toBe(true);
  const size = { width: 32, height: 18 };
  const editor = await editorView(shown.path, rect, size);
  expect({ width: editor.width, height: editor.height }).toEqual(RAW_SIZE);
  expect(meanDifference(await fileView(cut.path, size), editor.rgb)).toBeLessThan(8);
});
