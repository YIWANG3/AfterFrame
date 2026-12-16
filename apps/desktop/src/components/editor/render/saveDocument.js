// A document saved to a file (docs/edit-document.md, 6.5, R2): its render plan
// (renderPlan.js), saved by the main process where the plan is the photo's file turned and
// cut alone (sharpRoute.js), else drawn by an executor (executors/) and written; or, to
// overwrite a photo, handed to the main process, which writes it in the photo's place and
// brings its catalog record up to date. The gate before a save, its dialogs and what it
// says when it is done are the caller's (useEditorSave).
//
// The artboard's slices (R3) are this export, at the photo's own size whatever size the
// artboard is exported at (D5), cut into panels: by the main process, which cuts its own
// save of the file where the plan is that (sharpRoute.js) and holds it to the plan's whole
// pixels, else drawn once on a canvas and each panel's block of it encoded (encodeOutput's
// `rect`). Where the main process cannot, the canvas does (D9).

import api from "../../../api";
import { exportFormatForTarget } from "../../../../shared/formats.mjs";
import { boardOf, photoOf } from "../doc/commands";
import { isNativeScale } from "../doc/layout";
import { lutToLegacy } from "../doc/legacy";
import { loadMockupImage } from "../mockups";
import { OverwriteRefused } from "../overwriteRefused";
import { resolveSlices, sliceWindows } from "../doc/slices";
import { getSourceDimensions, releaseCanvasImage } from "./canvasHelpers";
import { fitFactor, fitsCanvas, takeCanvasLimit } from "./canvasLimit";
import { encodeOutput } from "./encodeOutput";
import { selectExecutor } from "./executors";
import { imageOf, planDocument } from "./renderPlan";
import { sharpArgsOf } from "./sharpRoute";

const TOO_LARGE = "The photo is too large to be drawn at its full size";
// How many times a plan drawn smaller is made again, each a little smaller, where its whole
// pixels still come to more than the canvas's limit.
const FIT_TRIES = 3;

// The e2e backdoor's saveAs (editorTestApi) asks for the steps of its next save to be
// logged. Twice on CI a save hung with not one of its own timers firing (55-personal-logos,
// 2026-12-01): the last step logged says where.
let nextSaveTrace = null;
export function traceNextSave(log) {
  nextSaveTrace = log;
}

// Is the file still the one the editor loaded? `version` is of that one (useEditorImage),
// null where it isn't known.
async function isAsLoaded(bridge, path, version) {
  if (!version || !bridge.has("fileVersion")) return true;
  return (await bridge.fileVersion(path).catch(() => null)) === version;
}

// The catalog's record of the file written. Where it is a nice-to-have (the editor's save)
// a failure is no failed save: no catalog loaded, the sidecar down. Where it is not (an
// agent's), a file that is not in the catalog is not handed back.
async function registered(bridge, savePath, originPath, register) {
  if (register === "required") {
    const asset = await bridge.quickRegister(savePath, originPath).catch((error) => {
      throw new Error(`${savePath} was written but is not in the catalog: ${error?.message || error}`);
    });
    if (!asset?.asset_id) throw new Error(`${savePath} was written but is not in the catalog`);
    return { assetId: asset.asset_id, asset };
  }
  try {
    const asset = await bridge.quickRegister(savePath, originPath);
    return { assetId: asset?.asset_id || null, asset: asset ?? null };
  } catch (e) {
    console.warn("[saveImage] quickRegister skipped:", e?.message || e);
    return { assetId: null, asset: null };
  }
}

/**
 * Saves a document.
 * @param {object} doc
 * @param {object} env
 *   layout: doc/layout.js's of it, as the editor lays it out (transition.layoutOf)
 *   sources: { [sid]: { picture, pixelPath, version } } of each photo: the picture it is
 *     drawn from (useEditorImage's, `downsampled` where it is smaller than the file, null
 *     where it is not loaded), the file it is the pixels of, and that file's version
 *     where it is the one the editor loaded (null: not asked)
 *   depth: { [sid]: the photo's depth field }; blobs: the document's pixels (blobStore)
 *   pictures: { loadLayerPictures, drawLayersToCtx } (drawLayers.layerDrawer)
 *   grade: ({ id, name, strength }) => the LUT's step or null (useLutTool's grader)
 *   mockupImage: (id) => Promise of a camera's picture; api: the bridge (src/api)
 *   capabilities: this build's flags, by default the bridge's
 *   measure: a text's width, as the layout's env has it: what is attached to the photo
 *     and wholly off the artboard is left out by it (planDocument); pictureSize: the
 *     layout's env's too, by which a sticker attached to the photo is the shape it is
 *     drawn in there, as on the stage: its picture's, but handwriting's is its ink
 * @param {object} target
 *   savePath; format: "jpeg" | "png" | "webp", by default the one the path calls for;
 *   quality: 1..100, by default the document's
 *   originPath: the file the saved one is a version of (quickRegister), by default the
 *     pixels' own; metadataPath: the file its EXIF is read from, likewise (its XMP is
 *     the pixels' file's: a RAW's holds another program's develop settings)
 *   register: "best-effort" (the editor's) or "required" (an agent's)
 *   overwrite: null, or { id, restore, tooLargeLabel }: write over the photo of the held
 *     copy `id` (useHeldOriginal; the photo's pixelPath is the copy's), with the copy
 *     itself where `restore`; tooLargeLabel: why a smaller picture of it is not written.
 *     An export of another size than the photo's own (the artboard's export scale, as it
 *     is saved) is not written over it: OverwriteRefused("size")
 *   slices: null, or { savePaths, onProgress }: the artboard's slices instead of the one
 *     file (savePath is not read), one path a panel, left to right, the format the first
 *     one's; onProgress(n) after the nth is written and registered. Not with overwrite
 * @returns {Promise<object>} { assetId, asset, catalog, path, width, height, route, encode,
 *   smaller }: the catalog's record of the file (null where it was not registered), for an
 *   overwrite what came of the photo's record; what was written; route "sharp", "canvas"
 *   or "original"; encode { format, quality }; smaller { w, h }, the file's size where it
 *   is smaller than the photo's own pixels make it (drawn on a canvas, which is not that
 *   large, or at the photo's own size of a smaller picture of it), else null. Throws where
 *   it was not saved. Of the slices, saveSlices's
 */
export async function saveDocument(doc, env, target) {
  const {
    layout, sources = {}, depth = {}, blobs = null, pictures, grade: grader = () => null,
    mockupImage = loadMockupImage, api: bridge = api, capabilities = bridge.capabilities ?? null, measure = null,
    pictureSize,
  } = env;
  const { savePath, overwrite = null, register = "best-effort", slices = null } = target;
  // How a new file meets one of its name (the main process's writeMode): `unique` never
  // writes over it, `replace` writes over the files the user chose to in the folder
  // `replaceIn` (exports/exportSet.js), `create` makes its folder first.
  const output = {
    ...(target.unique ? { unique: true } : null), ...(target.replace ? { replace: target.replace, replaceIn: target.replaceIn } : null),
    ...(target.create ? { create: true } : null),
  };
  if (slices && overwrite) throw new RangeError("saveDocument: the slices are new files, not an overwrite");

  const log = nextSaveTrace;
  nextSaveTrace = null;
  const limit = takeCanvasLimit();
  const started = performance.now();
  const trace = (step) => log?.(`${step} +${Math.round(performance.now() - started)}ms`);
  trace("start");

  const overwritten = async (edit, made) => {
    const { refused, catalog } = await bridge.overwriteOriginal(overwrite.id, edit);
    if (refused) throw new OverwriteRefused(refused);
    return { assetId: catalog?.asset_id ?? null, asset: null, catalog, path: savePath, ...made };
  };
  if (overwrite?.restore) return await overwritten({ original: true }, { width: null, height: null, route: "original", encode: null, smaller: null });

  const { sid } = photoOf(doc).source;
  const { picture = null, pixelPath = null, version = null } = sources[sid] ?? {};
  const known = picture && getSourceDimensions(picture);
  // The slices at the photo's own size, whatever the export's (D5).
  const planOf = (shrink) => planDocument(doc, layout, { kind: "export", native: !!slices }, {
    sources: known ? { [sid]: { w: known.width, h: known.height, downsampled: !!picture.downsampled } } : {},
    shrink, measure, blobs, pictureSize,
  });
  const plan = planOf(1);
  // Overwrite is the photo again, at its own size: one made smaller is a Save As (U2).
  if (overwrite && !isNativeScale(plan.exportScale)) throw new OverwriteRefused("size");
  const image = imageOf(plan);
  const encode = { format: target.format ?? exportFormatForTarget(slices ? slices.savePaths[0] : savePath), quality: target.quality ?? plan.encode.quality };
  const metadataPath = target.metadataPath ?? pixelPath;
  const originPath = target.originPath ?? pixelPath;
  const lut = lutToLegacy(image.adjust);
  const grade = lut ? grader(lut) : null;
  if (slices) {
    return await saveSlices({
      doc, layout, slices, output, plan, planOf, picture, pixelPath, version, metadataPath, originPath, encode, grade, register, limit, trace,
      bridge, capabilities, res: { picture, grade, depth: depth[sid] ?? null, pictures, mockupImage, blobs, trace, limit },
    });
  }

  // The main process, where it can: the photo's own pixels, colours and metadata. Not where
  // another program wrote the file meanwhile: the edit is of the picture on screen. Nor for a
  // new file of a width or a long edge held to a smaller picture's size (heldToPicture): the
  // main process cuts the whole file, larger than asked. Overwrite is the photo at its own
  // size whatever was asked.
  const sharp = !overwrite && heldToPicture(doc, plan) ? null : sharpArgsOf(plan, { api: bridge, pixelPath, metadataPath, grade, quality: encode.quality });
  if (sharp && await isAsLoaded(bridge, pixelPath, version)) {
    // No canvas where that fails: the canvas has less of the photo (its colours in sRGB,
    // the metadata the catalog knows), and an overwrite has no other copy.
    const made = { width: null, height: null, route: "sharp", encode, smaller: null };
    if (overwrite) return await overwritten({ transform: sharp.transform, quality: sharp.quality }, made);
    let written = false;
    let saved = null;
    try {
      saved = await bridge.processAndSave({
        sourcePath: pixelPath, savePath, ...output, ...sharp.transform, quality: sharp.quality,
        ...(sharp.metadataPath ? { metadataPath: sharp.metadataPath } : null),
      });
      written = true;
    } catch (nativeError) {
      if (nativeError?.spaceError) throw nativeError;
      console.error("[saveImage] Native sharp save failed, falling back to canvas:", nativeError);
    }
    if (written) {
      const record = await registered(bridge, saved?.path ?? savePath, originPath, register);
      return { ...record, catalog: null, path: saved?.path ?? savePath, ...made, width: saved?.width ?? null, height: saved?.height ?? null };
    }
  }

  // On a canvas: the picture the editor has of the photo, which may be smaller than the
  // file, and no larger than a canvas draws (canvasLimit.js). A photo is not written over
  // with less of it; a new file is, and says so.
  if (!picture) throw new Error("Image not loaded");
  const fits = !plan.size || fitsCanvas(plan.size, limit);
  if (overwrite && (picture.downsampled || !fits)) throw new Error(overwrite.tooLargeLabel ?? TOO_LARGE);
  const drawn = fits ? plan : fitted(planOf, plan.size, limit);
  const { executor, reason } = selectExecutor(drawn.need, { capabilities });
  if (!executor) throw new Error(`This edit cannot be drawn by this app (${reason})`);
  // What fails on the way fails the save: there is no other way to draw it. The main
  // process writes the file, and encodes a WebP itself (encodeOutput).
  const sink = { kind: "encoded", ...encode, mainEncodes: bridge.has("processAndSave") };
  const { bytes } = await executor.run(drawn, { picture, grade, depth: depth[sid] ?? null, pictures, mockupImage, blobs, trace, limit }, sink);
  // A smaller picture of the photo (useEditorImage's fallback) is planned at its own pixels:
  // at the photo's own size the file is smaller than the photo, at a size in px it is not.
  const smaller = drawn !== plan || (picture.downsampled && isNativeScale(plan.exportScale)) ? { w: drawn.size.w, h: drawn.size.h } : null;
  const made = { width: drawn.size.w, height: drawn.size.h, route: "canvas", encode, smaller };
  if (overwrite) {
    const saved = await overwritten({ bytes, quality: encode.quality }, made);
    trace("written");
    return saved;
  }
  // The EXIF of the file it is a version of (a RAW's), the XMP the pixels' file's: as the
  // main process's own save has them (saveFile's exifOf).
  const saved = await bridge.saveImage(savePath, bytes, pixelPath, {
    ...output, quality: encode.quality, ...(metadataPath && metadataPath !== pixelPath ? { exifPath: metadataPath } : null),
  });
  trace("written");
  const path = saved?.path ?? savePath;
  return { ...(await registered(bridge, path, originPath, register)), catalog: null, path, ...made };
}

// A width or a long edge as large as the photo or larger is saved at its own size
// (renderPlan.savedScaleOf): the size of the picture the editor has of it, which the header
// says. Where that picture is smaller than the file (useEditorImage's, where the whole photo
// was not decoded), it is drawn from it: the size asked for, or smaller, and said so.
function heldToPicture(doc, plan) {
  const { mode } = boardOf(doc).export?.scale ?? {};
  return (mode === "width" || mode === "long-edge") && isNativeScale(plan.exportScale) && imageOf(plan).source.tier === "preview";
}

/**
 * The slices saved (saveDocument's target.slices): the main process's cut where it can, else
 * the canvas's.
 * @returns {Promise<object>} { files, route, windows, board, smaller, encode }: files, each
 *   panel's { path, width, height, index, assetId, asset } left to right; route "sharp" or
 *   "canvas"; board { w, h }, the artboard's whole pixels they are cut of, and windows, each
 *   panel's { left, top, width, height } in it: the main process's own where it cut them
 *   (of the file's own size, where the editor has a smaller picture of it), else the
 *   canvas's; smaller, where they are smaller than the photo's own pixels make them (drawn
 *   smaller on a canvas, or of a smaller picture of the photo): { w, h } the artboard
 *   drawn, panel { w: [narrowest, widest], h }; else null
 */
async function saveSlices(on) {
  const { doc, layout, output, slices: { savePaths, onProgress = null }, plan, planOf, picture, pixelPath, version, metadataPath, originPath, encode, grade, register, limit, trace, bridge, capabilities, res } = on;
  // What the caller greys out first (the Export button); here, so that no file is half a set.
  if (!picture) throw new Error("Image not loaded");
  const { region, count } = resolveSlices(doc, layout);
  const planned = sliceWindows(region, count, plan.size);
  if (!planned) throw new RangeError("saveDocument: the slices are not panels a pixel wide or more");
  if (savePaths?.length !== count) throw new RangeError(`saveDocument: ${savePaths?.length} paths for ${count} panels`);
  const files = [];
  const written = async (i, path, width, height) => {
    const record = await registered(bridge, path, originPath, register);
    files.push({ path, width, height, index: i, ...record });
    onProgress?.(i + 1);
  };

  // The main process cuts its own save of the file: the photo's own pixels, colours and
  // metadata. Where the picture is the file's (lattice.expected), it is held to the plan's
  // whole pixels, and refuses what is not (lattice-mismatch); where it is a smaller picture
  // of it, it cuts the file's own size (the one exception to D5's readout being the file).
  const sharp = sharpArgsOf(plan, { api: bridge, pixelPath, metadataPath, grade, quality: encode.quality, method: "processAndSavePanels" });
  if (sharp && await isAsLoaded(bridge, pixelPath, version)) {
    let cut = null;
    try {
      cut = await bridge.processAndSavePanels({
        sourcePath: pixelPath, savePaths, ...output, ...sharp.transform, region, count,
        size: sharp.transform.lattice.expected ? plan.size : null, quality: sharp.quality,
        ...(sharp.metadataPath ? { metadataPath: sharp.metadataPath } : null),
      });
      // A main process from before R3 (a dev window whose main process was not restarted)
      // takes `region` for the old split's and answers with a list: what it wrote is not the
      // slices, and the canvas writes them again.
      if (!(cut?.size && Array.isArray(cut.panels) && cut.panels.length === count)) {
        cut = null;
        throw new Error("the main process's answer is not the slices' (a main process older than the editor?)");
      }
    } catch (nativeError) {
      if (nativeError?.spaceError) throw nativeError;
      // D9: as Save As, the canvas, at the size it draws.
      console.error("[saveSlices] Native sharp cut failed, falling back to canvas:", nativeError);
    }
    if (cut) {
      trace("written");
      const panels = [...cut.panels].sort((a, b) => a.index - b.index);
      for (const [i, panel] of panels.entries()) await written(i, panel.path, panel.width, panel.height);
      return { files, route: "sharp", windows: panels.map(({ window }) => window), board: cut.size, smaller: null, encode };
    }
  }

  // On a canvas, drawn once: the panels are blocks of it. Drawn smaller where a canvas is not
  // that large, the same region and count cut on the smaller artboard.
  const fits = fitsCanvas(plan.size, limit);
  const drawn = fits ? plan : fitted(planOf, plan.size, limit);
  const windows = drawn === plan ? planned : sliceWindows(region, count, drawn.size);
  if (!windows) throw new Error(TOO_LARGE);
  const { executor, reason } = selectExecutor(drawn.need, { capabilities });
  if (!executor) throw new Error(`This edit cannot be drawn by this app (${reason})`);
  const widths = windows.map(({ width }) => width);
  const smaller = drawn !== plan || picture.downsampled
    ? { w: drawn.size.w, h: drawn.size.h, panel: { w: [Math.min(...widths), Math.max(...widths)], h: windows[0].height } }
    : null;
  const { canvas } = await executor.run(drawn, res, { kind: "raster" });
  try {
    for (const [i, rect] of windows.entries()) {
      // The main process writes each file, and encodes a WebP itself (encodeOutput); the
      // EXIF of the file it is a version of, as Save As.
      const bytes = await encodeOutput(canvas, { ...encode, mainEncodes: bridge.has("processAndSave"), rect });
      const saved = await bridge.saveImage(savePaths[i], bytes, pixelPath, {
        ...output, quality: encode.quality, ...(metadataPath && metadataPath !== pixelPath ? { exifPath: metadataPath } : null),
      });
      await written(i, saved?.path ?? savePaths[i], rect.width, rect.height);
    }
  } finally {
    releaseCanvasImage(canvas);
  }
  trace("written");
  return { files, route: "canvas", windows, board: { w: drawn.size.w, h: drawn.size.h }, smaller, encode };
}

// The plan drawn as large as a canvas draws it: its export scale times the square root of
// the limit over its area, made again a little smaller where its whole pixels round up past
// the limit. `planOf(shrink)` plans it so much smaller.
function fitted(planOf, size, limit) {
  let shrink = fitFactor(size, limit);
  for (let tries = 0; tries < FIT_TRIES; tries += 1) {
    const plan = planOf(shrink);
    if (fitsCanvas(plan.size, limit)) return plan;
    shrink *= 0.999;
  }
  throw new Error(TOO_LARGE);
}
