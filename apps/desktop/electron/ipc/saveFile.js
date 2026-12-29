// File output IPC: native save dialog, raw save-image (canvas blob → disk),
// and the high-resolution process-and-save fast-path (sharp-based rotate +
// flip + crop, with EXIF orientation handling, no canvas in the loop).

const path = require("path");
const fs = require("fs");
const sharp = require("../sharp");
// Same boundaries and panels the renderer reads out and cuts — one copy for both processes.
const { windowsOf, windowsTile } = require("../../shared/splitGeometry.mjs");
// The orientation algebra, the rotated bounding box and the pixels a crop cuts,
// likewise one copy.
const {
  D4_ID, boxToPx, d4Compose, d4Dims, d4FromExif, d4FromLegacy, d4Invert, d4ToSharp, geometryFromLegacy,
  makeFrames, rotatedBounds, sharpLattice,
} = require("../../shared/editGeometry.mjs");
const { exportFormatForTarget } = require("../../shared/formats.mjs");
const { DEFAULT_QUALITY, qualityOf } = require("../../shared/saveQuality.mjs");
const { writeWhole, writeNew } = require("../atomicReplace");
const { exportSetTargets } = require("../exportSet");
const { writtenAs } = require("../editRecipes");
const { savePickList } = require("../pickList");
const { readSourceExif, withExifBlock, withExifText, withPosition, xmpWithoutGps } = require("../exif");
// The orientation the editor sees a photo in (none for a WebP's tag).
const { orientationOf } = require("./renditionInfo");

// An ICC profile's own word for the colours it describes: "RGB ", "GRAY", "CMYK".
const iccColorSpace = (icc) => icc.toString("latin1", 16, 20);

const sameLattice = (a, b) =>
  ["left", "top", "width", "height"].every((key) => a.extract?.[key] === b.extract[key]) &&
  ["width", "height"].every((key) => a.bounds?.[key] === b.bounds[key]);

// A picture's size { w, h } as the editor shows it, upright, of sharp's metadata().
const uprightSizeOf = (meta) => d4Dims(d4FromExif(orientationOf(meta)), meta.width, meta.height);

// The same of a file, off its header; sharp's error for one it cannot read.
async function uprightSize(file) {
  return uprightSizeOf(await sharp(file, { limitInputPixels: false }).metadata());
}

// The pixels to cut out of the turned photo (shared/editGeometry.mjs, sharpLattice),
// worked out of the file's own size `s1` (upright): { extract, bounds }. The editor's
// save gives the ones its plan has (`expected`, render/renderPlan.js), worked out of
// the picture it decoded; they are only checked against these, and where they differ
// `mismatch` says so (buildRegionPipeline) and these are cut.
function latticeOfFile({ quarterTurns, freeAngle, flipX, flipY, crop }, s1, expected, mismatch) {
  const geometry = geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop: crop ?? null });
  const { extract, bounds } = sharpLattice(makeFrames(geometry, { s1 }));
  const lattice = { extract, bounds };
  if (expected && !sameLattice(expected, lattice)) {
    mismatch(`the plan's ${JSON.stringify(expected)}, the file's ${JSON.stringify(lattice)}`, "cutting the file's");
  }
  return lattice;
}

// How a file of a set (a split's panels, a batch collage's pages) meets one of its
// name: `unique`, never, under the first free name; `replace`, the files the user chose
// to write over (export-set-targets counted them first) in the folder `replaceIn`, the
// rest as `unique`; `create`, its folder made first; none, a save panel's path
// (../imageMetadata.js).
function writeMode(options) {
  const mode = {};
  if (options?.unique) mode.unique = true;
  if (options?.replace) mode.replace = Array.isArray(options.replace) ? options.replace.filter((file) => typeof file === "string") : [];
  if (typeof options?.replaceIn === "string") mode.replaceIn = options.replaceIn;
  if (options?.create) mode.create = true;
  return mode;
}

// The file a write just made, as it is on disk (lstat's device and inode, whole: a
// Windows file id is 64 bits): what a cut that fails removes, and only while it is
// still that file.
async function madeHere(file) {
  const entry = await fs.promises.lstat(file, { bigint: true }).catch(() => null);
  return entry?.isFile() ? { file, dev: entry.dev, ino: entry.ino } : null;
}

async function removeIfMade({ file, dev, ino }) {
  const now = await fs.promises.lstat(file, { bigint: true }).catch(() => null);
  if (now?.isFile() && now.dev === dev && now.ino === ino) await fs.promises.rm(file, { force: true }).catch(() => {});
}

// dialogs: ipc/dialogs.js createDialogs() — the open / save helpers that
// make a dialog modal to the asking window where the platform wants that.
// t: returns a translator for the app's language (../i18n). A caller names
// its own title or button (the collage's "Save Collage"); the rest are these
// defaults, in that language. commands: the sidecar's (readImageMetadata, for
// processAndSave's metadataPath). readSourceParts (../imageMetadata.js): a
// source's metadata, read once for the many panels of a split. strictRounding: a cut
// that falls back to the rounding from before the lattice is an error, as in every
// launch the tests make (buildRegionPipeline).
function register({
  ipcMain,
  dialogs,
  rootDir,
  writeImageWithSourceMetadata,
  readSourceParts = null,
  media: { addAllowedMediaDir },
  t,
  commands = null,
  strictRounding = process.env.AFTERFRAME_TEST_API === "1",
}) {
  let oldRoundings = 0; // cuts that fell back (roundAsBefore), for a test to ask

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

  ipcMain.handle("workspace:save-pick-list", (event, request) =>
    savePickList(request, (options) => dialogs.showSaveDialogFor(event, options)));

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

  // Fixed destinations must still be mounted. Only the optional single
  // subfolder may be created, never the parent of a missing destination.
  ipcMain.handle("workspace:prepare-export-directory", async (_event, folder, child) => {
    if (typeof folder !== "string" || !path.isAbsolute(folder)) return null;
    try {
      if (!(await fs.promises.stat(folder)).isDirectory()) return null;
      if (!child) return folder;
      if (typeof child !== "string" || /[/\\:\0]/.test(child) || child === "." || child === "..") return null;
      const dir = path.join(folder, child);
      await fs.promises.mkdir(dir).catch((err) => {
        if (err.code !== "EEXIST") throw err;
      });
      return (await fs.promises.lstat(dir)).isDirectory() ? dir : null;
    } catch {
      return null;
    }
  });

  // Which of a set's files are there already, before it is drawn; or the whole set
  // under one free name (Keep Both). ../exportSet.js.
  ipcMain.handle("workspace:export-set-targets", (_event, request) => exportSetTargets(request));

  ipcMain.handle("workspace:save-image", async (_event, targetPath, arrayBuffer, sourceMetadataPath, options) => {
    if (!targetPath) throw new Error("Missing target path");
    const quality = qualityOf(options?.quality);
    addAllowedMediaDir?.(path.dirname(targetPath));
    const output = Buffer.from(arrayBuffer);
    // The editor's canvas save sends a JPEG for a JPEG target: that is written
    // as it is, the metadata spliced in. Anything else is encoded to the
    // target's format at the quality asked for, ours where none is (sharp's
    // default would be 80). The editor sends a lossless PNG for a WebP, and
    // collages always do, so this is their only lossy pass; a .png target
    // stays lossless. `exifPath`: whose EXIF it is where that is not the pixels'
    // file's (a RAW's edit), the XMP the pixels' file's all the same.
    const exifPath = options?.exifPath ? String(options.exifPath) : null;
    const saved = await writeImageWithSourceMetadata(targetPath, output, sourceMetadataPath, { quality, exifPath, ...writeMode(options) });
    return { ...saved, ...(await writtenAs(saved?.path ?? targetPath)) };
  });

  // Orientation + user transforms + crop, as one sharp pipeline positioned at
  // the requested region (the whole photo when `crop` is absent). Shared by the
  // single-image fast path and the split-panel export so both cut pixels from
  // exactly the same basis. Returns the pipeline plus the region's pixel size.
  // `strict` (the editor's slices): the file not cut on the plan's whole pixels is
  // an error ("lattice-mismatch"), not said and cut otherwise: the panels would not
  // be where the editor read them out.
  // `pixels`: the bytes to read them from, where they are not the file's as it is
  // (withExifOf); what it says of itself (its orientation, its profile) is the file's.
  async function buildRegionPipeline(options, { strict = false, pixels = null } = {}) {
    const {
      sourcePath,
      quarterTurns = 0,
      freeAngle = 0,
      flipX = false,
      flipY = false,
      crop,
      // The editor's save (render/sharpRoute.js): { expected }, the whole pixels its
      // plan cuts, held against the file's (latticeOfFile).
      lattice = null,
      keepSource = false, // see encodeRegion
    } = options || {};

    const mismatch = (what, instead, fatal = strict) => {
      if (fatal) throw new Error(`lattice-mismatch: ${what} (${sourcePath})`);
      console.warn(`[process-and-save] lattice mismatch: ${what} → ${instead} (${sourcePath})`);
    };
    // Nothing is known to come to this: it is counted, and an error in a test.
    const roundAsBefore = (what) => {
      oldRoundings += 1;
      mismatch(what, "rounding as before", strict || strictRounding);
    };

    // Read metadata (fast — no pixel decode)
    const meta = await sharp(sourcePath, { limitInputPixels: false }).metadata();

    // Order matters and is dictated by the canvas preview
    // (canvasHelpers.buildTransformedCanvas): the browser applies the flips
    // FIRST and the quarter turns last, on top of an <img> it already
    // EXIF-oriented (a WebP's tag it ignores: orientationOf).
    const byHand = d4FromLegacy({ quarterTurns, flipX, flipY });
    const fromExif = d4FromExif(orientationOf(meta));
    const turn = d4Compose(byHand, fromExif);
    // keepSource lets sharp turn by the tag (autoOrient): only then does sharp
    // take the tag off, short of the colour conversion that comes with setting
    // one. It turns a WebP by its tag too, which is turned back here.
    const byTag = keepSource ? d4FromExif(meta.orientation) : D4_ID;
    const orient = d4ToSharp(d4Compose(turn, d4Invert(byTag)));
    const cut = latticeOfFile(options, uprightSizeOf(meta), lattice?.expected, mismatch);

    // Stage 1 — orientation + user quarter turns + flips, merged into ONE
    // rotate + at most one flop. This is the basis the editor's crop rect and
    // free angle are expressed in (transformedPreview).
    // 0° still needs an explicit rotate(0) to suppress sharp's EXIF auto-orient.
    let pipeline = sharp(pixels ?? sourcePath, { limitInputPixels: false, sequentialRead: true, autoOrient: keepSource });
    // A 16-bit RGB or grey photo with no profile is sRGB, as the editor shows it: converted
    // as one (withMetadata), libvips would take it for another colour space. Only that one:
    // a profile says what the colours are, and CMYK is converted by its own.
    if (!meta.icc && (meta.space === "rgb16" || meta.space === "grey16")) pipeline = pipeline.pipelineColourspace("srgb");
    pipeline = pipeline.rotate(orient.angle);
    if (orient.flop) pipeline = pipeline.flop();

    if (freeAngle !== 0) {
      // Stage 2 — the free angle. The editor turns the photo under an
      // axis-aligned crop box about the box's centre; rotating about the
      // photo centre instead only shifts the box, so: rotate about the centre
      // into the bounding box, then extract the box at its rotated centre.
      // sharp allows one rotate per pipeline, hence the round-trip, through an
      // uncompressed PNG: it has all of the source's metadata (raw pixels have
      // none), its EXIF, XMP and colour profile, for a Save As as for Overwrite.
      // A straightened copy is then written as an upright one is (encodeRegion).
      const { data, info } = await withMetadataOf(pipeline, meta).png({ compressionLevel: 0 })
        .toBuffer({ resolveWithObject: true });
      const w0 = info.width;
      const h0 = info.height;
      const rad = (freeAngle * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      pipeline = sharp(data, { limitInputPixels: false })
        .rotate(freeAngle, { background: { r: 0, g: 0, b: 0, alpha: 0 } });
      const { width: bw, height: bh } = rotatedBounds(w0, h0, freeAngle);
      if (cut.bounds.width === bw && cut.bounds.height === bh) {
        pipeline = pipeline.extract(cut.extract);
        return { pipeline, meta, width: cut.extract.width, height: cut.extract.height };
      }
      // Not the size its header said (the file was written anew between the two reads):
      // the box is rounded here, for the size it has.
      roundAsBefore(`the file turns to ${bw}×${bh}, not ${cut.bounds.width}×${cut.bounds.height}`);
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
    const { left, top, width, height } = cut.extract;
    const { width: w, height: h } = cut.bounds; // the turned photo's
    if (left === 0 && top === 0 && width === w && height === h) return { pipeline, meta, width, height };
    // sharp mirrors before it extracts only when it also rotates. A mirror
    // on its own comes after the extract, so the rect is mirrored back into
    // the un-mirrored picture it is cut from.
    const extractLeft = orient.angle === 0 && orient.flop ? w - left - width : left;
    pipeline = pipeline.extract({ left: extractLeft, top, width, height });
    return { pipeline, meta, width, height };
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
  // does without is kept too: its own colour profile.
  async function encodeRegion(options, format) {
    const { quality = DEFAULT_QUALITY, exif, gps, keepSource = false } = options || {};
    const region = await buildRegionPipeline(options, { pixels: exif ? await withExifOf(options.sourcePath, exif) : null });
    // Keep EXIF and XMP, but the pixels are upright now: a surviving
    // orientation tag (6 on every portrait phone shot) makes each viewer turn
    // the saved file a second time.
    let pipeline = keepSource
      ? withMetadataOf(region.pipeline, region.meta)
      : region.pipeline.keepMetadata().withMetadata({ orientation: 1 });
    if (exif) pipeline = pipeline.withExifMerge({ ...exif.fields, IFD0: { ...exif.fields.IFD0, Orientation: "1" } });
    const xmp = gps ? xmpWithoutGps(region.meta.xmp) : null;
    if (xmp) pipeline = pipeline.withXmp(xmp);

    if (format === "png") return pipeline.png();
    if (format === "webp") return pipeline.webp({ quality });
    return pipeline.jpeg({ quality });
  }

  // The bytes of the pixels' file with another file's EXIF (`exif`, ../exif.js) in it:
  // that file's block for its own, or the author and copyright the other has and its own
  // has not (a RAW's rendition). Null where the file is right as it is.
  async function withExifOf(sourcePath, { block, text }) {
    if (!block && !text) return null;
    const own = block ? null : (await sharp(sourcePath, { limitInputPixels: false }).metadata()).exif ?? null;
    const wanted = block ?? withExifText(own, text);
    return wanted === own ? null : await withExifBlock(await fs.promises.readFile(sourcePath), wanted);
  }

  // The EXIF of `metadataPath`, where it is another file than the pixels': a
  // RAW's, for a save cut from its rendition (an agent's, R2's C7). Only the
  // EXIF: the XMP stays the pixels' file's, as crop_assets has it. A RAW the
  // sidecar cannot read is saved with what the rendition has.
  async function exifOf({ sourcePath, metadataPath, exif }) {
    if (exif || !metadataPath || metadataPath === sourcePath || !commands?.readImageMetadata) return exif;
    return await readSourceExif(commands.readImageMetadata, metadataPath).catch((error) => {
      console.warn(`[process-and-save] no EXIF read from ${metadataPath}:`, error?.message || error);
      return null;
    }) || undefined;
  }

  // A Save As's encode, whose metadata may be another file's (exifOf): the fast path's,
  // and Overwrite's of a saved file that is edited again (./overwrite.js). `gps`: where the
  // user put the photo, for an exported copy to say (the catalog's file-location).
  async function encodeCopy(options, format) {
    const exif = await exifOf(options);
    return await encodeRegion({
      ...options, keepSource: false, exif: options.gps ? await withPosition(exif, options.gps, options.sourcePath) : exif,
    }, format);
  }

  // Sharp-based "fast path" — bypasses canvas entirely and works at the
  // source's native resolution. Used by the editor when there are no overlay
  // layers (just rotate/flip/crop on the original image), and by the MCP
  // crop_assets tool (hence the named function).
  // `exif` ({ block, fields, text }, ../exif.js composeExif) goes before the
  // source's own: crop_assets passes the original's when `sourcePath` is
  // a render of it (../mcp/saveGeometry.js). `metadataPath`: the file whose
  // EXIF that is, read here (exifOf), where no `exif` is given.
  // Resolves to { path, width, height, fingerprint } (../editRecipes.js writtenAs).
  async function processAndSave(options) {
    const { sourcePath, savePath } = options || {};
    if (!sourcePath || !savePath) throw new Error("Missing source or save path");

    const t0 = Date.now();
    console.log("[process-and-save] source:", sourcePath);

    const pipeline = await encodeCopy(options, exportFormatForTarget(savePath));
    if (options.unique) {
      const { path: actual, result } = await writeNew(savePath, (temp) => pipeline.toFile(temp), {
        exactName: options.exactName === true,
      });
      return { path: actual, ...(await writtenAs(actual, result)) };
    }
    await fs.promises.mkdir(path.dirname(savePath), { recursive: true });
    // Beside the target first: it may be the very file the pixels are read
    // from, under a name that doesn't show it (another case, a link).
    const result = await writeWhole(savePath, (temp) => pipeline.toFile(temp));

    console.log(`[process-and-save] ${result.width}×${result.height} in ${Date.now() - t0}ms → ${savePath}`);
    return { path: savePath, ...(await writtenAs(savePath, result)) };
  }

  // Split export: the slices of the editor's artboard (cutSlices). One without a `count`
  // and a `region` is of the split before R3, which is no more.
  async function processAndSavePanels(options) {
    const { sourcePath, savePaths, region, count } = options || {};
    if (!sourcePath) throw new Error("Missing source path");
    if (!Array.isArray(savePaths) || savePaths.length < 1) throw new Error("Missing panel save paths");
    if (!region || count == null) throw new Error("Missing split region or count (a split from before R3)");
    return await cutSlices(options);
  }

  // The slices of the editor's artboard (R3; docs/edit-document.md 6.5), where the artboard
  // is the photo turned and cut and nothing else (render/sharpRoute.js): the photo cut once
  // as a Save As cuts it, read out once, and cut into `count` panels of `region` (normalized
  // to that cut) by the windows the editor cuts and reads out by too (windowsOf), worked out
  // here on the cut itself. With the plan's whole pixels (`lattice.expected`) comes `size`,
  // the artboard's in the plan: a cut on other whole pixels of the file, or of another size,
  // is not the artboard whose panels the editor read out, and is refused, "lattice-mismatch"
  // (the editor cuts them on a canvas then). Without them, a picture of the photo smaller
  // than the file, the file's own are cut. The source's metadata is read once for all the
  // panels (review 2026-11-28, B6); `metadataPath` is whose EXIF it is (a RAW's), as
  // save-image's exifPath. Resolves to { size, panels }: the cut's { w, h }, and each
  // panel's { path, width, height, fingerprint, index, window }.
  async function cutSlices(options) {
    const { sourcePath, savePaths, region, count, size = null, quality = DEFAULT_QUALITY, metadataPath = null } = options;
    if (savePaths.length !== count) throw new Error(`${savePaths.length} save paths for ${count} panels`);
    const t0 = Date.now();
    const { pipeline } = await buildRegionPipeline(options, { strict: !!options.lattice?.expected });
    // In the colours Save As encodes (encodeRegion): read out bare, a 16-bit photo with a
    // profile comes out in other colours than its Save As.
    const { data, info } = await pipeline.keepMetadata().withMetadata({ orientation: 1 }).raw().toBuffer({ resolveWithObject: true });
    const cut = { w: info.width, h: info.height };
    if (size && (size.w !== cut.w || size.h !== cut.h)) {
      throw new Error(`lattice-mismatch: the plan's artboard is ${size.w}×${size.h}, the file's cut ${cut.w}×${cut.h} (${sourcePath})`);
    }
    const windows = windowsOf(boxToPx(region, cut.w, cut.h), count);
    if (!windows || !windowsTile(windows, cut)) {
      throw new Error(`${JSON.stringify(region)} of ${cut.w}×${cut.h} is not ${count} panels a pixel wide or more`);
    }
    const parts = readSourceParts ? await readSourceParts(sourcePath, { exifPath: metadataPath }) : null;
    const raw = { width: cut.w, height: cut.h, channels: info.channels };
    const mode = writeMode(options);
    const panels = [];
    // The panels this cut wrote where there was no file: gone again where it fails, so
    // that the canvas, which then writes the set (saveDocument's saveSlices), finds their
    // names free and not " 2" beside each. One written over (Replace) is the user's
    // choice, and the canvas writes over it again. Each goes only while it is the file
    // this cut made: another program's put at its name meanwhile stays.
    const made = [];
    try {
      for (const [index, window] of windows.entries()) {
        const savePath = savePaths[index];
        // Lossless to the writer, which encodes it to the panel's format (as save-image).
        const png = await sharp(data, { raw, limitInputPixels: false }).extract(window).png().toBuffer();
        addAllowedMediaDir?.(path.dirname(savePath));
        const saved = await writeImageWithSourceMetadata(savePath, png, sourcePath, {
          quality, ...mode, ...(parts ? { parts } : { exifPath: metadataPath }),
        });
        const own = saved?.created ? await madeHere(saved.path) : null;
        if (own) made.push(own);
        const file = saved?.path ?? savePath;
        panels.push({ path: file, ...(await writtenAs(file, window)), index, window });
      }
    } catch (error) {
      await Promise.all(made.map(removeIfMade));
      throw error;
    }
    const widths = [...new Set(windows.map(({ width }) => width))].sort((a, b) => a - b).join("–");
    console.log(`[process-and-save-panels] ${count} × ${widths}×${windows[0].height} from ${cut.w}×${cut.h} in ${Date.now() - t0}ms → ${path.dirname(savePaths[0])}`);
    return { size: cut, panels };
  }

  ipcMain.handle("workspace:process-and-save", (_event, options) => processAndSave(options));
  ipcMain.handle("workspace:process-and-save-panels", (_event, options) => processAndSavePanels(options));

  return { processAndSave, encodeRegion, encodeCopy, oldRoundings: () => oldRoundings };
}

// uprightSize: crop_assets' box is worked out of it (../mcp/saveGeometry.js).
// rotatedBounds: for saveFile.test.js, which checks it against sharp itself.
module.exports = { register, uprightSize, uprightSizeOf, rotatedBounds };
