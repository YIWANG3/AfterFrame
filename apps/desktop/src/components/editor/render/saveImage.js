// Export pipeline — turns the editor's current state into a saved file on disk.
// Pure function: every dependency is passed in. Used by Save As and Overwrite
// (useEditorSave). The photo is renderContent's and what is around it
// composeArtboard's, which draws the editor's preview of it too.

import api from "../../../api";
import {
  drawScrim,
  inferMimeType,
  releaseCanvasImage,
  decodeWithin,
} from "./canvasHelpers";
import { applyDepthOcclusion, buildDepthOcclusion, depthMatrixForOutput, depthPlacement } from "./depthProjection";
import { encodeCanvas } from "./encodeCanvas";
import { canvasActive, canvasMockupAsset, getOutputDimensions, resolveCanvasPad } from "../imageMath";
import { renderContent } from "./renderContent";
import { composeArtboard } from "./composeArtboard";
import { loadMockupImage } from "../mockups";
import { mockupOutputScale } from "./mockupLayout";
import { loadLayerFonts } from "./drawLayers";
import { scaledSizes } from "../layerSizeFields";
import { OverwriteRefused } from "../overwriteRefused";
import { geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";

// Catalog registration is a nice-to-have — if it fails (no catalog loaded,
// sidecar down) we still consider the save successful.
async function registerSaved(savePath, originPath) {
  try {
    const registered = await api.quickRegister(savePath, originPath);
    return registered?.asset_id || null;
  } catch (e) {
    console.warn("[saveImage] quickRegister skipped:", e?.message || e);
    return null;
  }
}

// Is the file still the one the editor loaded? `version` is of that one
// (useEditorImage), null where it isn't known.
async function isAsLoaded(path, version) {
  if (!version || !api.has("fileVersion")) return true;
  return (await api.fileVersion(path).catch(() => null)) === version;
}

/**
 * Save the current editor composition to `savePath`. Tries native sharp first
 * (no overlay layers), falls back to canvas-based composition when text/sticker
 * layers exist.
 *
 * With `overwriteId` (useHeldOriginal's copy, which `sourcePath` is the path of)
 * the photo at `savePath` is overwritten instead: the same rendering, written in
 * its place by the main process, which brings its catalog record up to date too.
 * With `restoreOriginal` as well, what is written is the copy itself.
 *
 * @param {object} ctx - all the editor state needed to render
 * @returns {Promise<{assetId: string|null, catalog?: object|null}>} the catalog
 *   asset the file is (null when registration was skipped), and for an overwrite
 *   what came of its record (null: not up to date yet); throws on failure
 */
// The e2e backdoor's saveAs (editorTestApi) asks for the steps of its next
// save to be logged. Twice on CI a save hung with not one of its own timers
// firing (55-personal-logos, 2026-12-01): the last step logged says where.
let nextSaveTrace = null;
export function traceNextSave(log) {
  nextSaveTrace = log;
}

export async function saveEditedImage(ctx) {
  const {
    savePath,
    sourcePath,
    // Of the file at `sourcePath`, when that is what the editor loaded.
    sourceVersion = null,
    originPath = sourcePath,
    sourceImage,
    transformedPreview,
    quarterTurns,
    freeAngle,
    flipX,
    flipY,
    normalizedCrop,
    canvasPad,
    // The margins as the preview has them laid out, in the content's short edges: the
    // user's, the camera's body, the ratio's. Else they are worked out here.
    layoutPad = null,
    canvasBg,
    canvasScrim,
    canvasAspect = null,
    canvasPhoto = null,
    canvasMockup = null,
    layers,
    // The photo's depth field ({ canvas, fw, fh }) or null, and its softness.
    depthField,
    depthFeather,
    // Draws layers, once loadLayerPictures(layers) has settled where there is one.
    drawLayersToCtx,
    loadLayerPictures = null,
    isLayerRenderable,
    // The LUT step (docs/lut-plan.md): async (canvas) => graded canvas, or null.
    gradeContent = null,
    overwriteId = null,
    restoreOriginal = false,
    // Why a picture smaller than the photo is not written over it.
    downsampledLabel = "The photo is too large to be drawn at its full size",
  } = ctx;

  const log = nextSaveTrace;
  nextSaveTrace = null;
  const started = performance.now();
  const trace = (step) => log?.(`${step} +${Math.round(performance.now() - started)}ms`);
  trace("start");

  const padActive = canvasActive({ pad: canvasPad, aspect: canvasAspect, mockup: canvasMockup });
  const mockupAsset = canvasMockupAsset({ mockup: canvasMockup });

  const overwrite = async (edit) => {
    const { refused, catalog } = await api.overwriteOriginal(overwriteId, edit);
    if (refused) throw new OverwriteRefused(refused);
    return { assetId: catalog?.asset_id ?? null, catalog };
  };
  if (overwriteId && restoreOriginal) return await overwrite({ original: true });

  // Native sharp fast-path: full source resolution, no canvas overhead. Only
  // valid when there are zero overlay layers AND no canvas margin/scrim (sharp
  // can't do the padded-canvas composite) AND no LUT (sharp has no 3D LUT).
  // Nor when another program wrote the file meanwhile: the edit is of the
  // picture on screen.
  if (
    api.has("processAndSave") && sourcePath && layers.length === 0 && !padActive && !canvasScrim && !gradeContent
    && await isAsLoaded(sourcePath, sourceVersion)
  ) {
    const transform = { quarterTurns, freeAngle, flipX, flipY, crop: normalizedCrop };
    // No canvas where that fails: the canvas has less of the photo (its colours
    // in sRGB, the metadata the catalog knows), and it has no other copy.
    if (overwriteId) return await overwrite({ transform });
    try {
      await api.processAndSave({ sourcePath, savePath, ...transform, quality: 92 });
      return { assetId: await registerSaved(savePath, originPath) };
    } catch (nativeError) {
      console.error("[saveImage] Native sharp save failed, falling back to canvas:", nativeError);
    }
  }

  // Canvas fallback — limited to `sourceImage` resolution (which may have been
  // downsampled for preview), but supports overlay layers.
  if (!sourceImage || !transformedPreview) {
    throw new Error("Image not loaded");
  }
  // useEditorImage: not the photo's own size. A copy of it may be smaller, the
  // photo itself is not made so.
  if (overwriteId && sourceImage.downsampled) throw new Error(downsampledLabel);
  // Text in its own font, not the fallback a canvas draws while the font
  // loads: nothing on screen may have loaded it (loadLayerFonts). A sticker
  // whose picture is still loading is not drawn at all.
  const drawn = layers.filter(isLayerRenderable);
  await Promise.all([loadLayerFonts(drawn), loadLayerPictures?.(drawn)]);
  trace("fonts loaded");

  // The editor shows a preview, so by the time of a save the browser has
  // usually dropped the full-size photo's decoded pixels, and the first draw
  // below would decode them again on the main thread: 140 to 160 ms for 45 MP
  // on the first save after opening. decode() does it off the main thread.
  if (typeof HTMLImageElement !== "undefined" && sourceImage instanceof HTMLImageElement) {
    await decodeWithin(sourceImage, "saveImage");
  }
  trace("decoded");
  // The photo region the output shows (the crop when one is active, else the
  // whole photo), graded, and where it was cut out of the turned photo.
  const { canvas: content, rect: contentSrc, fullW, fullH } = await renderContent({
    sourceImage, quarterTurns, flipX, flipY, freeAngle, normalizedCrop, gradeContent, trace,
  });

  // Two output shapes:
  //  • pad active → output = cropped photo + margins (bg-filled)
  //  • else       → output = the crop rect
  // Layers are STORED in full-photo coords; a single mapLayer (below) projects
  // them into whichever output shape this is — no per-shape branching.
  let outputCanvas;
  let compW, compH, outCtx, contentRect;
  // The output's px per photo px: 1, except around a camera, where a big
  // photo plays back at the camera picture's resolution (mockupOutputScale).
  let outScale = 1;

  if (padActive) {
    const short = Math.min(contentSrc.width, contentSrc.height);
    // The user's margins, widened to the canvas ratio when one is set. Those the preview is
    // laid out with where it says: worked out on the file's pixels, a ratio's can come out
    // half a pixel or more otherwise.
    const userPad = { top: 0, right: 0, bottom: 0, left: 0, ...(canvasPad || {}) };
    const pad = layoutPad ?? resolveCanvasPad({ pad: userPad, aspect: canvasAspect, mockup: canvasMockup }, contentSrc.width, contentSrc.height);
    const dims = getOutputDimensions({ width: fullW, height: fullH }, pad, normalizedCrop);
    if (mockupAsset) outScale = mockupOutputScale(mockupAsset, canvasMockup, contentSrc.width, contentSrc.height);
    compW = Math.max(1, Math.round(dims.width * outScale));
    compH = Math.max(1, Math.round(dims.height * outScale));
    contentRect = {
      x: pad.left * short * outScale,
      y: pad.top * short * outScale,
      width: contentSrc.width * outScale,
      height: contentSrc.height * outScale,
    };
    outputCanvas = document.createElement("canvas");
    outputCanvas.width = compW;
    outputCanvas.height = compH;
    outCtx = outputCanvas.getContext("2d");
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = "high";
    const image = mockupAsset ? await loadMockupImage(canvasMockup.id) : null;
    composeArtboard(outCtx, {
      W: compW, H: compH, contentRect, short: short * outScale, pad, photo: content,
      bg: canvasBg, photoStyle: canvasPhoto,
      mockup: mockupAsset && { asset: mockupAsset, spec: canvasMockup, image },
    });
    // Composed: nothing below reads the photo again.
    releaseCanvasImage(content);
  } else if (!gradeContent) {
    // The output is the crop itself: the layers go straight onto the cut
    // instead of onto a same-size copy of it. Its context still holds the
    // cut's turn, so start from the identity, as a new canvas would.
    compW = contentSrc.width;
    compH = contentSrc.height;
    contentRect = { x: 0, y: 0, width: compW, height: compH };
    outputCanvas = content;
    outCtx = outputCanvas.getContext("2d");
    outCtx.setTransform(1, 0, 0, 1, 0, 0);
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = "high";
  } else {
    // A graded photo is a CPU canvas (gradeCanvas reads and writes its
    // pixels); the layers are drawn on a new canvas, as before, so they come
    // out the same as on an ungraded save.
    compW = contentSrc.width;
    compH = contentSrc.height;
    contentRect = { x: 0, y: 0, width: compW, height: compH };
    outputCanvas = document.createElement("canvas");
    outputCanvas.width = compW;
    outputCanvas.height = compH;
    outCtx = outputCanvas.getContext("2d");
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = "high";
    outCtx.drawImage(content, 0, 0, content.width, content.height, 0, 0, compW, compH);
    releaseCanvasImage(content);
  }

  // Project a full-photo-coord layer into the output canvas: the photo content
  // is drawn at native scale inside contentRect, so a photo pixel (X,Y) lands at
  // contentRect + (photo pixel − crop origin). Sizes are photo-width-relative,
  // rescaled to the output's 1920-ref (k = fullW / compW) so the saved layer
  // keeps the size shown relative to the photo. One mapping for both shapes.
  const mapLayer = (layer) => {
    if (layer.type === "overlay") {
      return {
        ...layer,
        overlayRect: {
          x: contentRect.x / compW,
          y: contentRect.y / compH,
          width: contentRect.width / compW,
          height: contentRect.height / compH,
        },
      };
    }
    const X = layer.x * fullW;
    const Y = layer.y * fullH;
    const k = (fullW * outScale) / compW;
    return {
      ...layer,
      x: (contentRect.x + (X - contentSrc.x) * outScale) / compW,
      y: (contentRect.y + (Y - contentSrc.y) * outScale) / compH,
      ...scaledSizes(layer, k),
    };
  };

  // Overlay presets darken the photo edge so on-photo text stays legible.
  drawScrim(outCtx, canvasScrim, contentRect);

  // Takes from a layer, alone on `ctx`, what of it is behind the photo's nearer
  // parts. The depth goes with the photo's own pixels: turned, mirrored,
  // straightened and cut as they are. The margins are always in front. The
  // geometry is worked out for the first layer that needs it: an agent's edit
  // has no depth, nor always whole quarter turns.
  let depthGeometry = null;
  const hideBehindPhoto = (ctx, zPosition) => {
    if (!depthGeometry) {
      const s1 = quarterTurns % 2 ? { w: fullH, h: fullW } : { w: fullW, h: fullH };
      const frames = makeFrames(geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop }), { s1 });
      depthGeometry = {
        placement: depthPlacement(depthField, frames.s1),
        matrix: depthMatrixForOutput({ frames, contentRect }),
        clip: padActive ? contentRect : null,
      };
    }
    const { placement, matrix, clip } = depthGeometry;
    applyDepthOcclusion(ctx, buildDepthOcclusion(depthField, zPosition, depthFeather), placement, matrix, clip);
  };

  // Composite layers in stack order. One that goes behind something is drawn to
  // a canvas of its own first, and what the photo hides of it taken away there.
  for (const layer of drawn) {
    const mappedLayer = mapLayer(layer);
    const useDepth = depthField && layer.zPosition != null && layer.zPosition < 1;
    if (!useDepth) {
      drawLayersToCtx(outCtx, compW, compH, [mappedLayer]);
      continue;
    }
    const tmp = document.createElement("canvas");
    tmp.width = compW;
    tmp.height = compH;
    const tmpCtx = tmp.getContext("2d");
    drawLayersToCtx(tmpCtx, compW, compH, [mappedLayer]);
    hideBehindPhoto(tmpCtx, layer.zPosition);
    outCtx.drawImage(tmp, 0, 0);
    releaseCanvasImage(tmp);
  }

  // Encoded off the main thread (encodeCanvas.js); the canvases go as soon as
  // the file's bytes exist, not after the write.
  trace("composed");
  const bytes = await encodeCanvas(outputCanvas, inferMimeType(savePath));
  trace("encoded");
  releaseCanvasImage(content);
  releaseCanvasImage(outputCanvas);
  if (overwriteId) {
    const saved = await overwrite({ bytes });
    trace("written");
    return saved;
  }
  await api.saveImage(savePath, bytes, sourcePath);
  trace("written");

  return { assetId: await registerSaved(savePath, originPath) };
}
