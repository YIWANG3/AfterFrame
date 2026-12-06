// A document saved to a file (docs/edit-document.md, 6.5, R2): its render plan
// (renderPlan.js), saved by the main process where the plan is the photo's file turned and
// cut alone (sharpRoute.js), else drawn by an executor (executors/) and written; or, to
// overwrite a photo, handed to the main process, which writes it in the photo's place and
// brings its catalog record up to date. The gate before a save, its dialogs and what it
// says when it is done are the caller's (useEditorSave).

import api from "../../../api";
import { exportFormatForTarget } from "../../../../shared/formats.mjs";
import { photoOf } from "../doc/commands";
import { isNativeScale } from "../doc/layout";
import { lutToLegacy } from "../doc/legacy";
import { loadMockupImage } from "../mockups";
import { OverwriteRefused } from "../overwriteRefused";
import { getSourceDimensions } from "./canvasHelpers";
import { fitFactor, fitsCanvas, takeCanvasLimit } from "./canvasLimit";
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
 *     and wholly off the artboard is left out by it (planDocument)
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
 * @returns {Promise<object>} { assetId, asset, catalog, path, width, height, route, encode,
 *   smaller }: the catalog's record of the file (null where it was not registered), for an
 *   overwrite what came of the photo's record; what was written; route "sharp", "canvas"
 *   or "original"; encode { format, quality }; smaller { w, h }, the file's size where it
 *   is smaller than the photo's own pixels make it (drawn on a canvas, which is not that
 *   large, or at the photo's own size of a smaller picture of it), else null. Throws where
 *   it was not saved
 */
export async function saveDocument(doc, env, target) {
  const {
    layout, sources = {}, depth = {}, blobs = null, pictures, grade: grader = () => null,
    mockupImage = loadMockupImage, api: bridge = api, capabilities = bridge.capabilities ?? null, measure = null,
  } = env;
  const { savePath, overwrite = null, register = "best-effort" } = target;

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
  const planOf = (shrink) => planDocument(doc, layout, { kind: "export" }, {
    sources: known ? { [sid]: { w: known.width, h: known.height, downsampled: !!picture.downsampled } } : {},
    shrink, measure, blobs,
  });
  const plan = planOf(1);
  // Overwrite is the photo again, at its own size: one made smaller is a Save As (U2).
  if (overwrite && !isNativeScale(plan.exportScale)) throw new OverwriteRefused("size");
  const image = imageOf(plan);
  const encode = { format: target.format ?? exportFormatForTarget(savePath), quality: target.quality ?? plan.encode.quality };
  const metadataPath = target.metadataPath ?? pixelPath;
  const originPath = target.originPath ?? pixelPath;
  const lut = lutToLegacy(image.adjust);
  const grade = lut ? grader(lut) : null;

  // The main process, where it can: the photo's own pixels, colours and metadata. Not where
  // another program wrote the file meanwhile: the edit is of the picture on screen.
  const sharp = sharpArgsOf(plan, { api: bridge, pixelPath, metadataPath, grade, quality: encode.quality });
  if (sharp && await isAsLoaded(bridge, pixelPath, version)) {
    // No canvas where that fails: the canvas has less of the photo (its colours in sRGB,
    // the metadata the catalog knows), and an overwrite has no other copy.
    const made = { width: null, height: null, route: "sharp", encode, smaller: null };
    if (overwrite) return await overwritten({ transform: sharp.transform, quality: sharp.quality }, made);
    let written = false;
    let saved = null;
    try {
      saved = await bridge.processAndSave({
        sourcePath: pixelPath, savePath, ...sharp.transform, quality: sharp.quality,
        ...(sharp.metadataPath ? { metadataPath: sharp.metadataPath } : null),
      });
      written = true;
    } catch (nativeError) {
      console.error("[saveImage] Native sharp save failed, falling back to canvas:", nativeError);
    }
    if (written) {
      const record = await registered(bridge, savePath, originPath, register);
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
  await bridge.saveImage(savePath, bytes, pixelPath, {
    quality: encode.quality, ...(metadataPath && metadataPath !== pixelPath ? { exifPath: metadataPath } : null),
  });
  trace("written");
  return { ...(await registered(bridge, savePath, originPath, register)), catalog: null, path: savePath, ...made };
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
