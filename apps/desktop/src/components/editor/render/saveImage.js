// Export pipeline — turns the editor's current state into a saved file on disk.
// Pure function: every dependency is passed in. Used by both `handleQuickSave`
// and `handleExport` in EditorOverlay.

import api from "../../../api";
import {
  getSourceDimensions,
  buildTransformedCanvas, cutRotatedCrop,
  buildDepthAlphaMask,
  drawScrim,
  inferMimeType,
  releaseCanvasImage,
  decodeWithin,
} from "./canvasHelpers";
import { encodeCanvas } from "./encodeCanvas";
import { canvasActive, canvasMockupAsset, getOutputDimensions, resolveCanvasPad } from "../imageMath";
import { clipToPhoto, drawCanvasBackground, drawPhotoShadow } from "./frameBackdrop";
import { loadMockupImage } from "../mockups";
import { mockupOutputScale } from "./mockupLayout";
import { drawMockup, mockupHidesPhoto } from "./mockupRender";
import { loadLayerFonts } from "./drawLayers";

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

/**
 * Save the current editor composition to `savePath`. Tries native sharp first
 * (no overlay layers), falls back to canvas-based composition when text/sticker
 * layers exist.
 *
 * @param {object} ctx - all the editor state needed to render
 * @returns {Promise<{assetId: string|null}>} the catalog asset the file was
 *   registered as (null when registration was skipped); throws on failure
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
    originPath = sourcePath,
    sourceImage,
    transformedPreview,
    quarterTurns,
    freeAngle,
    flipX,
    flipY,
    normalizedCrop,
    canvasPad,
    canvasBg,
    canvasScrim,
    canvasAspect = null,
    canvasPhoto = null,
    canvasMockup = null,
    layers,
    depthFieldCanvas,
    depthFeather,
    drawLayersToCtx,
    nativeSaveSourcePath,
    isLayerRenderable,
    // The LUT step (docs/lut-plan.md): async (canvas) => graded canvas, or null.
    gradeContent = null,
  } = ctx;

  const log = nextSaveTrace;
  nextSaveTrace = null;
  const started = performance.now();
  const trace = (step) => log?.(`${step} +${Math.round(performance.now() - started)}ms`);
  trace("start");

  const padActive = canvasActive({ pad: canvasPad, aspect: canvasAspect, mockup: canvasMockup });
  const mockupAsset = canvasMockupAsset({ mockup: canvasMockup });

  // Native sharp fast-path: full source resolution, no canvas overhead. Only
  // valid when there are zero overlay layers AND no canvas margin/scrim (sharp
  // can't do the padded-canvas composite) AND no LUT (sharp has no 3D LUT).
  if (api.has("processAndSave") && nativeSaveSourcePath && layers.length === 0 && !padActive && !canvasScrim && !gradeContent) {
    try {
      await api.processAndSave({
        sourcePath: nativeSaveSourcePath,
        savePath,
        quarterTurns,
        freeAngle,
        flipX,
        flipY,
        crop: normalizedCrop,
        quality: 92,
      });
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
  // Text in its own font, not the fallback a canvas draws while the font
  // loads: nothing on screen may have loaded it (loadLayerFonts).
  await loadLayerFonts(layers.filter(isLayerRenderable));
  trace("fonts loaded");

  const { width: sourceWidth, height: sourceHeight } = getSourceDimensions(sourceImage);
  // The editor shows a preview, so by the time of a save the browser has
  // usually dropped the full-size photo's decoded pixels, and the first draw
  // below would decode them again on the main thread: 140 to 160 ms for 45 MP
  // on the first save after opening. decode() does it off the main thread.
  if (typeof HTMLImageElement !== "undefined" && sourceImage instanceof HTMLImageElement) {
    await decodeWithin(sourceImage);
  }
  trace("decoded");
  // Quarter turns + flips only: that is the basis the preview, the crop rect and
  // the layers are expressed in. The free angle is applied when the crop is cut
  // (photo turns under the axis-aligned crop box, about the box's centre).
  // With no turn, no flip and no free angle the crop is a plain 1:1 copy of
  // photo pixels, so it is cut straight from the photo, without a full-size
  // copy of it first: the same bytes come out. A free angle resamples, and
  // Chromium resamples a picture a little differently from a canvas copy of
  // it, so a straightened photo still goes through the copy.
  const direct = ((quarterTurns % 4) + 4) % 4 === 0 && !flipX && !flipY && !freeAngle;
  const transformedFull = direct
    ? null
    : buildTransformedCanvas(sourceImage, sourceWidth, sourceHeight, quarterTurns * 90, flipX, flipY);
  const basis = transformedFull || sourceImage;

  const fullW = transformedFull ? transformedFull.width : sourceWidth;
  const fullH = transformedFull ? transformedFull.height : sourceHeight;
  const isSticker = (layer) => layer?.type === "sticker";

  // The photo region cut out of the basis — the crop when one is
  // active, else the whole photo. Rounded exactly like the preview basis
  // (getOutputDimensions/getContentDims) so both pipelines share pixels.
  const contentSrc = normalizedCrop
    ? {
        x: Math.round(normalizedCrop.x * fullW),
        y: Math.round(normalizedCrop.y * fullH),
        width: Math.max(1, Math.round(normalizedCrop.width * fullW)),
        height: Math.max(1, Math.round(normalizedCrop.height * fullH)),
      }
    : { x: 0, y: 0, width: fullW, height: fullH };
  let content = cutRotatedCrop(basis, contentSrc, freeAngle);
  // The turned copy was only there to cut from.
  releaseCanvasImage(transformedFull);
  trace("cut");
  // The LUT grades the photo only: margins, washes and layers go on after.
  if (gradeContent) {
    const graded = await gradeContent(content);
    releaseCanvasImage(content);
    content = graded;
  }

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
    // The user's margins, widened to the canvas ratio when one is set.
    const userPad = { top: 0, right: 0, bottom: 0, left: 0, ...(canvasPad || {}) };
    const pad = resolveCanvasPad({ pad: userPad, aspect: canvasAspect, mockup: canvasMockup }, contentSrc.width, contentSrc.height);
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
    const outShort = short * outScale;
    drawCanvasBackground(outCtx, canvasBg, {
      W: compW, H: compH, source: content, contentRect, short: outShort, photoStyle: canvasPhoto,
      userPadPx: {
        top: userPad.top * outShort, right: userPad.right * outShort,
        bottom: userPad.bottom * outShort, left: userPad.left * outShort,
      },
    });
    if (mockupAsset) {
      const image = await loadMockupImage(canvasMockup.id);
      drawMockup(outCtx, { asset: mockupAsset, spec: canvasMockup, contentRect, photo: content, image });
    }
    // On a camera's "screen" the photo plays back on its display instead.
    if (!mockupAsset || !mockupHidesPhoto(canvasMockup)) {
      drawPhotoShadow(outCtx, contentRect, canvasPhoto, outShort);
      outCtx.save();
      clipToPhoto(outCtx, contentRect, canvasPhoto, outShort);
      outCtx.drawImage(
        content,
        0, 0, content.width, content.height,
        contentRect.x, contentRect.y, contentRect.width, contentRect.height,
      );
      outCtx.restore();
    }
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
    const resize = isSticker(layer)
      ? { scale: (layer.scale ?? 0.4) * k }
      : {
          fontSize: (layer.fontSize ?? 0) * k,
          shadowBlur: (layer.shadowBlur ?? 0) * k,
          shadowX: (layer.shadowX ?? 0) * k,
          shadowY: (layer.shadowY ?? 0) * k,
          strokeWidth: (layer.strokeWidth ?? 0) * k,
        };
    return {
      ...layer,
      x: (contentRect.x + (X - contentSrc.x) * outScale) / compW,
      y: (contentRect.y + (Y - contentSrc.y) * outScale) / compH,
      ...resize,
    };
  };

  // Overlay presets darken the photo edge so on-photo text stays legible.
  drawScrim(outCtx, canvasScrim, contentRect);

  // Depth mask on the OUTPUT canvas: the field maps onto the photo content
  // sub-rect; everything outside the photo (the margins) stays fully visible.
  const buildOutputDepthMask = (zPosition) => {
    const alpha = buildDepthAlphaMask(depthFieldCanvas, zPosition, depthFeather);
    const mask = document.createElement("canvas");
    mask.width = compW;
    mask.height = compH;
    const mCtx = mask.getContext("2d");
    mCtx.fillStyle = "#ffffff";
    mCtx.fillRect(0, 0, compW, compH);
    mCtx.clearRect(contentRect.x, contentRect.y, contentRect.width, contentRect.height);
    mCtx.imageSmoothingEnabled = true;
    mCtx.imageSmoothingQuality = "high";
    const kx = alpha.width / fullW;
    const ky = alpha.height / fullH;
    // The depth field belongs to the photo pixels, so it turns with them.
    const alphaCut = cutRotatedCrop(
      alpha,
      { x: contentSrc.x * kx, y: contentSrc.y * ky, width: contentSrc.width * kx, height: contentSrc.height * ky },
      freeAngle,
    );
    mCtx.drawImage(
      alphaCut,
      0, 0, alphaCut.width, alphaCut.height,
      contentRect.x, contentRect.y, contentRect.width, contentRect.height,
    );
    releaseCanvasImage(alphaCut);
    releaseCanvasImage(alpha);
    return mask;
  };

  // Composite layers in stack order. Each renderable layer is drawn to a temp
  // canvas, optionally masked by the depth field, then blitted to the output.
  for (const layer of layers) {
    if (!isLayerRenderable(layer)) continue;
    const mappedLayer = mapLayer(layer);
    const useDepth = depthFieldCanvas && layer.zPosition != null && layer.zPosition < 1;
    if (!useDepth) {
      drawLayersToCtx(outCtx, compW, compH, [mappedLayer]);
      continue;
    }
    const tmp = document.createElement("canvas");
    tmp.width = compW;
    tmp.height = compH;
    drawLayersToCtx(tmp.getContext("2d"), compW, compH, [mappedLayer]);
    const mask = buildOutputDepthMask(layer.zPosition);
    const t = tmp.getContext("2d");
    t.globalCompositeOperation = "destination-in";
    t.drawImage(mask, 0, 0);
    outCtx.drawImage(tmp, 0, 0);
    releaseCanvasImage(mask);
    releaseCanvasImage(tmp);
  }

  // Encoded off the main thread (encodeCanvas.js); the canvases go as soon as
  // the file's bytes exist, not after the write.
  trace("composed");
  const bytes = await encodeCanvas(outputCanvas, inferMimeType(savePath));
  trace("encoded");
  releaseCanvasImage(content);
  releaseCanvasImage(outputCanvas);
  await api.saveImage(savePath, bytes, sourcePath);
  trace("written");

  return { assetId: await registerSaved(savePath, originPath) };
}
