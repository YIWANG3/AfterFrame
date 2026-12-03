// File output IPC: native save dialog, raw save-image (canvas blob → disk),
// and the high-resolution process-and-save fast-path (sharp-based rotate +
// flip + crop, with EXIF orientation handling, no canvas in the loop).

const path = require("path");
const fs = require("fs");
const sharp = require("../sharp");
// Same boundaries the renderer previews with — one copy for both processes.
const { panelBoundaries } = require("../../shared/splitGeometry.mjs");
// The orientation algebra and the rotated bounding box, likewise one copy.
const {
  d4Compose, d4FromExif, d4FromLegacy, d4SwapsAxes, d4ToSharp, rotatedBounds,
} = require("../../shared/editGeometry.mjs");
const { exportFormatForTarget } = require("../../shared/formats.mjs");
const { writeWhole } = require("../atomicReplace");

// An ICC profile's own word for the colours it describes: "RGB ", "GRAY", "CMYK".
const iccColorSpace = (icc) => icc.toString("latin1", 16, 20);

// dialogs: ipc/dialogs.js createDialogs() — the open / save helpers that
// make a dialog modal to the asking window where the platform wants that.
// t: returns a translator for the app's language (../i18n). A caller names
// its own title or button (the collage's "Save Collage"); the rest are these
// defaults, in that language.
function register({
  ipcMain,
  dialogs,
  rootDir,
  writeImageWithSourceMetadata,
  media: { addAllowedMediaDir },
  t,
}) {
  ipcMain.handle("workspace:pick-save-path", async (event, options) => {
    const translate = t();
    const result = await dialogs.showSaveDialogFor(event, {
      title: options?.title || translate("dialog.saveImageTitle"),
      defaultPath: options?.defaultPath || path.join(rootDir, "data", "edited-image.jpg"),
      buttonLabel: options?.buttonLabel || translate("dialog.saveImageButton"),
      filters: Array.isArray(options?.filters) ? options.filters : undefined,
    });
    if (result.canceled || !result.filePath) return null;
    return result.filePath;
  });

  // Directory picker for batch export (e.g. batch collage → N files).
  ipcMain.handle("workspace:pick-directory", async (event, options) => {
    const translate = t();
    const result = await dialogs.showOpenDialogFor(event, {
      title: options?.title || translate("dialog.exportFolderTitle"),
      defaultPath: options?.defaultPath || undefined,
      buttonLabel: options?.buttonLabel || translate("dialog.exportFolderButton"),
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths?.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle("workspace:save-image", async (_event, targetPath, arrayBuffer, sourceMetadataPath) => {
    if (!targetPath) throw new Error("Missing target path");
    addAllowedMediaDir?.(path.dirname(targetPath));
    const output = Buffer.from(arrayBuffer);
    // The editor's canvas save sends a 0.92 JPEG for a JPEG target: that is
    // written as it is, the metadata spliced in. Anything else is encoded to
    // the target's format at this quality (sharp's default would be 80).
    // Collages send a lossless PNG, so this is their only lossy pass, and a
    // .png target stays lossless.
    return await writeImageWithSourceMetadata(targetPath, output, sourceMetadataPath, { quality: 92 });
  });

  // Orientation + user transforms + crop, as one sharp pipeline positioned at
  // the requested region (the whole photo when `crop` is absent). Shared by the
  // single-image fast path and the split-panel export so both cut pixels from
  // exactly the same basis. Returns the pipeline plus the region's pixel size.
  async function buildRegionPipeline(options) {
    const {
      sourcePath,
      quarterTurns = 0,
      freeAngle = 0,
      flipX = false,
      flipY = false,
      crop,
      keepSource = false, // see encodeRegion
    } = options || {};

    // Read metadata (fast — no pixel decode)
    const meta = await sharp(sourcePath, { limitInputPixels: false }).metadata();

    // Order matters and is dictated by the canvas preview
    // (canvasHelpers.buildTransformedCanvas): the browser applies the flips
    // FIRST and the quarter turns last, on top of an <img> it already
    // EXIF-oriented.
    const byHand = d4FromLegacy({ quarterTurns, flipX, flipY });
    const turn = d4Compose(byHand, d4FromExif(meta.orientation));
    const orient = d4ToSharp(keepSource ? byHand : turn);

    // Stage 1 — orientation + user quarter turns + flips, merged into ONE
    // rotate + at most one flop. This is the basis the editor's crop rect and
    // free angle are expressed in (transformedPreview).
    // 0° still needs an explicit rotate(0) to suppress sharp's EXIF auto-orient.
    // keepSource lets it have the EXIF's part: only then does sharp take the tag
    // off, short of the colour conversion that comes with setting one.
    let pipeline = sharp(sourcePath, { limitInputPixels: false, sequentialRead: true, autoOrient: keepSource });
    pipeline = pipeline.rotate(orient.angle);
    if (orient.flop) pipeline = pipeline.flop();

    // Output dimensions: the source's, swapped when the composed rotation is a
    // quarter turn. (Mirrors never change the bounding box.)
    let w = meta.width;
    let h = meta.height;
    if (d4SwapsAxes(turn)) [w, h] = [h, w];

    if (freeAngle !== 0) {
      // Stage 2 — the free angle. The editor turns the photo under an
      // axis-aligned crop box about the box's centre; rotating about the
      // photo centre instead only shifts the box, so: rotate about the centre
      // into the bounding box, then extract the box at its rotated centre.
      // sharp allows one rotate per pipeline, hence the raw round-trip. Raw
      // pixels have no metadata; an uncompressed PNG has all of it.
      const { data, info } = await (keepSource
        ? withMetadataOf(pipeline, meta).png({ compressionLevel: 0 })
        : pipeline.raw()).toBuffer({ resolveWithObject: true });
      const w0 = info.width;
      const h0 = info.height;
      const rad = (freeAngle * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const stage1 = keepSource ? {} : { raw: { width: w0, height: h0, channels: info.channels } };
      pipeline = sharp(data, { ...stage1, limitInputPixels: false })
        .rotate(freeAngle, { background: { r: 0, g: 0, b: 0, alpha: 0 } });
      const { width: bw, height: bh } = rotatedBounds(w0, h0, freeAngle);
      // Crop box in the stage-1 basis (default: the whole photo, corners cut).
      const box = crop
        ? { x: crop.x * w0, y: crop.y * h0, width: crop.width * w0, height: crop.height * h0 }
        : { x: 0, y: 0, width: w0, height: h0 };
      const dx = box.x + box.width / 2 - w0 / 2;
      const dy = box.y + box.height / 2 - h0 / 2;
      const cx = bw / 2 + dx * cos - dy * sin;
      const cy = bh / 2 + dx * sin + dy * cos;
      const cw = Math.max(1, Math.round(box.width));
      const ch = Math.max(1, Math.round(box.height));
      const left = Math.max(0, Math.min(bw - cw, Math.round(cx - cw / 2)));
      const top = Math.max(0, Math.min(bh - ch, Math.round(cy - ch / 2)));
      const width = Math.min(cw, bw - left);
      const height = Math.min(ch, bh - top);
      pipeline = pipeline.extract({ left, top, width, height });
      return { pipeline, meta, width, height };
    }
    if (crop) {
      // Normalized crop → pixel rect
      const left = Math.max(0, Math.round(crop.x * w));
      const top = Math.max(0, Math.round(crop.y * h));
      const cw = Math.min(Math.round(w) - left, Math.max(1, Math.round(crop.width * w)));
      const ch = Math.min(Math.round(h) - top, Math.max(1, Math.round(crop.height * h)));
      // sharp mirrors before it extracts only when it also rotates. A mirror
      // on its own comes after the extract, so the rect is mirrored back into
      // the un-mirrored picture it is cut from.
      const extractLeft = orient.angle === 0 && orient.flop ? w - left - cw : left;
      pipeline = pipeline.extract({ left: extractLeft, top, width: cw, height: ch });
      return { pipeline, meta, width: cw, height: ch };
    }
    return { pipeline, meta, width: Math.round(w), height: Math.round(h) };
  }

  // Everything the source's file says, but for the turn its pixels have by now.
  // The colours stay in the source's own profile: withMetadata would convert
  // them to sRGB, and what of a Display P3 photo sRGB can't hold is lost. Not a
  // grey photo's profile, which the RGB that sharp writes can't have.
  function withMetadataOf(pipeline, meta) {
    if (meta.icc && iccColorSpace(meta.icc) !== "RGB ") return pipeline.keepMetadata().withMetadata({ orientation: 1 });
    return pipeline.keepMetadata().withExifMerge({ IFD0: { Orientation: "1" } });
  }

  // The oriented, cropped photo as an encode for `format`, with the source's
  // metadata. Shared by the fast path below and Overwrite (./overwrite.js).
  // `keepSource` (Overwrite): the source is about to go, so what a saved copy
  // does without is kept too: its own colour profile, and the EXIF and XMP of a
  // photo that is straightened.
  async function encodeRegion(options, format) {
    const { quality = 92, exif, keepSource = false } = options || {};
    const region = await buildRegionPipeline(options);
    // Keep EXIF and XMP, but the pixels are upright now: a surviving
    // orientation tag (6 on every portrait phone shot) makes each viewer turn
    // the saved file a second time.
    let pipeline = keepSource
      ? withMetadataOf(region.pipeline, region.meta)
      : region.pipeline.keepMetadata().withMetadata({ orientation: 1 });
    if (exif) pipeline = pipeline.withExifMerge({ ...exif, IFD0: { ...exif.IFD0, Orientation: "1" } });

    if (format === "png") return pipeline.png();
    if (format === "webp") return pipeline.webp({ quality });
    return pipeline.jpeg({ quality });
  }

  // Sharp-based "fast path" — bypasses canvas entirely and works at the
  // source's native resolution. Used by the editor when there are no overlay
  // layers (just rotate/flip/crop on the original image), and by the MCP
  // crop_assets tool's rect/rotate mode (hence the named function).
  // `exif` ({ IFD0, IFD2, IFD3 }, ../exif.js buildExifPayload) is merged over
  // the source's own: crop_assets passes the original's when `sourcePath` is
  // a render of it (../mcp/saveGeometry.js).
  async function processAndSave(options) {
    const { sourcePath, savePath } = options || {};
    if (!sourcePath || !savePath) throw new Error("Missing source or save path");

    const t0 = Date.now();
    console.log("[process-and-save] source:", sourcePath);

    const pipeline = await encodeRegion(options, exportFormatForTarget(savePath));
    await fs.promises.mkdir(path.dirname(savePath), { recursive: true });
    // Beside the target first: it may be the very file the pixels are read
    // from, under a name that doesn't show it (another case, a link).
    const result = await writeWhole(savePath, (temp) => pipeline.toFile(temp));

    console.log(`[process-and-save] ${result.width}×${result.height} in ${Date.now() - t0}ms → ${savePath}`);
    return { path: savePath, width: result.width, height: result.height };
  }

  // Split export: cut `region` (normalized, stage-1 basis) out of the oriented
  // photo ONCE, then slice that single raster into savePaths.length vertical
  // panels. Decoding once and slicing one buffer is what keeps the panels
  // seamless even with a free angle — per-panel crops would each rotate about
  // their own centre and drift apart.
  async function processAndSavePanels(options) {
    const { sourcePath, savePaths, region, quality = 92 } = options || {};
    if (!sourcePath) throw new Error("Missing source path");
    if (!Array.isArray(savePaths) || savePaths.length < 1) throw new Error("Missing panel save paths");
    if (!region) throw new Error("Missing split region");

    const t0 = Date.now();
    const count = savePaths.length;
    const { pipeline } = await buildRegionPipeline({ ...options, crop: region });
    const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
    const W = info.width;
    const H = info.height;
    if (W < count) throw new Error(`Region is only ${W}px wide; cannot split into ${count} panels`);
    const bounds = panelBoundaries(W, count);

    const results = [];
    for (let i = 0; i < count; i++) {
      const left = bounds[i];
      const width = bounds[i + 1] - left;
      const savePath = savePaths[i];
      const panel = await sharp(data, { raw: { width: W, height: H, channels: info.channels }, limitInputPixels: false })
        .extract({ left, top: 0, width, height: H })
        .png()
        .toBuffer();
      addAllowedMediaDir?.(path.dirname(savePath));
      await writeImageWithSourceMetadata(savePath, panel, sourcePath, { quality });
      results.push({ path: savePath, width, height: H, index: i });
    }

    console.log(`[process-and-save-panels] ${count} × ~${Math.round(W / count)}×${H} from ${W}×${H} in ${Date.now() - t0}ms`);
    return results;
  }

  ipcMain.handle("workspace:process-and-save", (_event, options) => processAndSave(options));
  ipcMain.handle("workspace:process-and-save-panels", (_event, options) => processAndSavePanels(options));

  return { processAndSave, encodeRegion };
}

// rotatedBounds: for saveFile.test.js, which checks it against sharp itself.
module.exports = { register, rotatedBounds };
