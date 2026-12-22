// The save as it was before it went by the document's render plan (R2), frozen
// for the tests that hold the new one against it (saveDocument.parity.test.js):
// render/saveImage.js's saveEditedImage, render/saveArgs.js's savedEdit and
// saveArgs, and what agent/renderBridge.js's handleEdit gave saveEditedImage,
// copied as they were at e6009481; and the whole pixels of that save as the render
// plan once had them (render/renderPlan.js, latticeOf's rule "today", until R2's
// C10). Only tests import this. One name differs from the copied code: the
// artboard's scrim is `scrim` here, where the live code called it canvasScrim
// (gone since C10).
//
// The helpers it draws with (renderContent, composeArtboard, resolveCanvasPad,
// mockupOutputScale …) are the live ones, but depthMatrixForOutput and what the crop
// comes to in whole pixels (legacyCuts.js), which renderContent worked out itself then.
// What they do for these callers must not change; the parity test keeps a hash of
// the calls this file makes over the whole corpus and fails when one drifts.

import api from "../../../../api";
import { drawScrim, getSourceDimensions, inferMimeType, releaseCanvasImage, decodeWithin } from "../canvasHelpers";
import { applyDepthOcclusion, buildDepthOcclusion, depthPlacement } from "../depthProjection";
import { encodeCanvas } from "../encodeCanvas";
import { depthMatrixForOutput } from "./depthMatrixForOutput";
import { canvasActive, canvasMockupAsset, getNormalizedCrop, resolveCanvasPad } from "../../imageMath";
import { renderContent } from "../renderContent";
import { contentRect as cutRect, getOutputDimensions } from "./legacyCuts";
import { composeArtboard } from "../composeArtboard";
import { loadMockupImage } from "../../mockups";
import { mockupOutputScale } from "../mockupLayout";
import { drawLayersOnCanvas, layerDrawer, loadLayerFonts } from "../drawLayers";
import { scaledSizes } from "../../layerSizeFields";
import { OverwriteRefused } from "../../overwriteRefused";
import { isOffBoard } from "../../doc/boardLayers";
import { featherOf } from "../../doc/commands";
import { FRAME_ID } from "../../doc/legacy";
import { cameraOf } from "../../doc/layout";
import { isOverlayLayer, isStickerLayer, isTextLayer } from "../../layerStack";
import { createDefaultLayer, createStickerLayer, FONT_OPTIONS } from "../../textState";
import { affine, geometryFromLegacy, makeFrames, rotatedBounds } from "../../../../../shared/editGeometry.mjs";

// ── render/saveArgs.js ───────────────────────────────────────────────────────

const isLayerRenderable = (layer) => isTextLayer(layer) || isStickerLayer(layer) || isOverlayLayer(layer);

const offBoardOf = (layout, layers) => layers
  .filter(({ id }) => isOffBoard(layout, id) && !id.startsWith(`${FRAME_ID}/`))
  .map(({ id }) => id);

/** saveArgs.js's savedEdit. */
export function legacySavedEdit({ state, layers, depthFeather, layout = null }) {
  const { quarterTurns, freeAngle, flipX, flipY, canvas, lut } = state;
  return {
    quarterTurns,
    freeAngle,
    flipX,
    flipY,
    normalizedCrop: getNormalizedCrop(state),
    canvasPad: canvas.pad,
    layoutPad: layout?.pad ?? null,
    canvasBg: canvas.bg,
    scrim: canvas.scrim,
    canvasAspect: canvas.aspect,
    canvasPhoto: canvas.photo,
    canvasMockup: layout ? cameraOf(layout) : canvas.mockup,
    layers,
    isLayerRenderable,
    offBoard: layout ? offBoardOf(layout, layers) : [],
    depthFeather,
    lut,
  };
}

/** saveArgs.js's saveArgs: what the editor gave saveEditedImage. */
export function legacySaveArgs({ state, layers, depthFeather, layout, stickerImageCache, grader, ...photo }) {
  return {
    ...photo,
    ...legacySavedEdit({ state, layers, depthFeather, layout }),
    ...layerDrawer(stickerImageCache),
    gradeContent: grader(state.lut),
  };
}

/**
 * What the editor gave saveEditedImage for a document: EditorOverlay's buildSaveArgs, and
 * what useEditorSave adds for Save As or for Overwrite.
 * @param {object} edit
 *   doc; transition: doc/transition.js's createTransition for its photo
 *   photo: { sourceImage, transformedPreview, depthField, stickerImageCache, grader }, as
 *     EditorOverlay has them
 *   paths: { savePath, sourcePath (the file the pixels are of), saveBasePath (the photo's),
 *     sourceVersion (of the file the editor loaded) }
 *   overwrite: null, or { id, heldPath, restore, label } (useHeldOriginal's copy, whether
 *     every edit is undone, the overwriteTooLarge text)
 * @param {object} options
 *   saveArgs: this file's legacySaveArgs, or render/saveArgs.js's to hold it against
 */
export function legacyEditorArgs({ doc, transition, photo, paths, overwrite = null }, { saveArgs = legacySaveArgs } = {}) {
  const args = saveArgs({
    savePath: paths.savePath,
    sourcePath: paths.sourcePath,
    originPath: paths.saveBasePath,
    sourceImage: photo.sourceImage,
    transformedPreview: photo.transformedPreview,
    depthField: photo.depthField,
    state: transition.state(doc),
    layers: transition.layers(doc),
    depthFeather: featherOf(doc),
    layout: transition.layoutOf(doc),
    stickerImageCache: photo.stickerImageCache,
    grader: photo.grader,
  });
  if (!overwrite) return { ...args, sourceVersion: args.sourcePath === paths.saveBasePath ? paths.sourceVersion : null };
  return { ...args, sourcePath: overwrite.heldPath, overwriteId: overwrite.id, downsampledLabel: overwrite.label, restoreOriginal: overwrite.restore };
}

// ── render/saveImage.js ──────────────────────────────────────────────────────

async function registerSaved(savePath, originPath) {
  try {
    const registered = await api.quickRegister(savePath, originPath);
    return registered?.asset_id || null;
  } catch (e) {
    console.warn("[saveImage] quickRegister skipped:", e?.message || e);
    return null;
  }
}

async function isAsLoaded(path, version) {
  if (!version || !api.has("fileVersion")) return true;
  return (await api.fileVersion(path).catch(() => null)) === version;
}

/** saveImage.js's saveEditedImage. */
export async function legacySaveEditedImage(ctx) {
  const {
    savePath,
    sourcePath,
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
    layoutPad = null,
    canvasBg,
    scrim,
    canvasAspect = null,
    canvasPhoto = null,
    canvasMockup = null,
    layers,
    depthField,
    depthFeather,
    drawLayersToCtx,
    loadLayerPictures = null,
    isLayerRenderable: renderable,
    gradeContent = null,
    overwriteId = null,
    restoreOriginal = false,
    downsampledLabel = "The photo is too large to be drawn at its full size",
  } = ctx;

  const padActive = canvasActive({ pad: canvasPad, aspect: canvasAspect, mockup: canvasMockup });
  const mockupAsset = canvasMockupAsset({ mockup: canvasMockup });

  const overwrite = async (edit) => {
    const { refused, catalog } = await api.overwriteOriginal(overwriteId, edit);
    if (refused) throw new OverwriteRefused(refused);
    return { assetId: catalog?.asset_id ?? null, catalog };
  };
  if (overwriteId && restoreOriginal) return await overwrite({ original: true });

  if (
    api.has("processAndSave") && sourcePath && layers.length === 0 && !padActive && !scrim && !gradeContent
    && await isAsLoaded(sourcePath, sourceVersion)
  ) {
    const transform = { quarterTurns, freeAngle, flipX, flipY, crop: normalizedCrop };
    if (overwriteId) return await overwrite({ transform });
    try {
      await api.processAndSave({ sourcePath, savePath, ...transform, quality: 92 });
      return { assetId: await registerSaved(savePath, originPath) };
    } catch (nativeError) {
      console.error("[saveImage] Native sharp save failed, falling back to canvas:", nativeError);
    }
  }

  if (!sourceImage || !transformedPreview) {
    throw new Error("Image not loaded");
  }
  if (overwriteId && sourceImage.downsampled) throw new Error(downsampledLabel);
  const drawn = layers.filter(renderable);
  await Promise.all([loadLayerFonts(drawn), loadLayerPictures?.(drawn)]);

  if (typeof HTMLImageElement !== "undefined" && sourceImage instanceof HTMLImageElement) {
    await decodeWithin(sourceImage, "saveImage");
  }
  const { width, height } = getSourceDimensions(sourceImage);
  const { width: fullW, height: fullH } = rotatedBounds(width, height, quarterTurns * 90);
  const contentSrc = cutRect(normalizedCrop, fullW, fullH);
  const { canvas: content } = await renderContent({
    sourceImage, quarterTurns, flipX, flipY, freeAngle, cut: contentSrc, gradeContent,
  });

  let outputCanvas;
  let compW, compH, outCtx, contentRect;
  let outScale = 1;

  if (padActive) {
    const short = Math.min(contentSrc.width, contentSrc.height);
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
      W: compW, H: compH, contentRect, short: short * outScale, photo: content,
      bg: canvasBg, photoStyle: canvasPhoto,
      mockup: mockupAsset && { asset: mockupAsset, spec: canvasMockup, image },
    });
    releaseCanvasImage(content);
  } else if (!gradeContent) {
    compW = contentSrc.width;
    compH = contentSrc.height;
    contentRect = { x: 0, y: 0, width: compW, height: compH };
    outputCanvas = content;
    outCtx = outputCanvas.getContext("2d");
    outCtx.setTransform(1, 0, 0, 1, 0, 0);
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = "high";
  } else {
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

  drawScrim(outCtx, scrim, contentRect);

  let depthGeometry = null;
  const hideBehindPhoto = (ctx2, zPosition) => {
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
    applyDepthOcclusion(ctx2, buildDepthOcclusion(depthField, zPosition, depthFeather), placement, matrix, clip);
  };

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

  const bytes = await encodeCanvas(outputCanvas, inferMimeType(savePath));
  releaseCanvasImage(content);
  releaseCanvasImage(outputCanvas);
  if (overwriteId) return await overwrite({ bytes });
  await api.saveImage(savePath, bytes, sourcePath);

  return { assetId: await registerSaved(savePath, originPath) };
}

// ── agent/renderBridge.js's handleEdit ───────────────────────────────────────

/**
 * What handleEdit gave saveEditedImage for an edit_asset recipe.
 * @param {object} payload  the bridge's: { imagePath, savePath, geometry, canvas, layers, quality }
 * @param {object} image  the photo at imagePath, loaded
 * @param {object} options
 *   loadImage(path) → a sticker's picture, loaded (handleEdit's loadImage)
 */
export async function legacyEditArgs(payload, image, { loadImage }) {
  const { imagePath, savePath, geometry = {}, canvas = {}, layers = [], quality } = payload;
  const sourceImage = image;

  const stickerCache = new Map();
  const builtLayers = [];
  for (const spec of layers) {
    if (spec.type === "text") {
      if (!spec.text) throw new Error("text layer requires text");
      const overrides = {
        text: String(spec.text),
        x: spec.x ?? 0.5,
        y: spec.y ?? 0.5,
        fontSize: (spec.size ?? 0.06) * 1920,
        align: spec.align || "center",
        rotation: spec.rotation ?? 0,
        opacity: spec.opacity != null ? Math.round(spec.opacity * 100) : 100,
      };
      if (spec.font) {
        const known = FONT_OPTIONS.find((f) => f.family === spec.font || f.label === spec.font);
        overrides.fontFamily = known ? known.family : String(spec.font);
      }
      if (spec.color) overrides.fillColor = String(spec.color);
      if (spec.bold != null) { overrides.bold = !!spec.bold; overrides.fontWeight = spec.bold ? 700 : 400; }
      if (spec.italic != null) overrides.italic = !!spec.italic;
      if (spec.outline) {
        overrides.strokeEnabled = true;
        overrides.strokeColor = spec.outline.color || "#000000";
        overrides.strokeWidth = spec.outline.width ?? 2;
      }
      if (spec.glow) {
        overrides.glow = true;
        overrides.glowColor = spec.glow.color || "#ffd76a";
        overrides.glowBlur = spec.glow.radius ?? 24;
        overrides.glowOpacity = spec.glow.opacity != null ? Math.round(spec.glow.opacity * 100) : 80;
      }
      if (spec.shadow) {
        overrides.shadow = true;
        overrides.shadowX = spec.shadow.x ?? 0;
        overrides.shadowY = spec.shadow.y ?? 4;
        overrides.shadowBlur = spec.shadow.blur ?? 8;
        overrides.shadowColor = spec.shadow.color || "#000000";
        overrides.shadowOpacity = spec.shadow.opacity != null ? Math.round(spec.shadow.opacity * 100) : 60;
      }
      builtLayers.push(createDefaultLayer(overrides));
    } else if (spec.type === "sticker") {
      const path = spec.path;
      if (!path) throw new Error("sticker layer requires path (absolute file path of a PNG)");
      const img = await loadImage(path);
      const src = img.src;
      stickerCache.set(src, img);
      builtLayers.push(createStickerLayer(
        { stickerPath: src, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight },
        {
          x: spec.x ?? 0.5, y: spec.y ?? 0.5,
          scale: spec.scale ?? 0.4,
          rotation: spec.rotation ?? 0,
          opacity: spec.opacity != null ? Math.round(spec.opacity * 100) : 100,
        },
      ));
    } else {
      throw new Error(`unsupported layer type: ${spec.type} (supported: text, sticker)`);
    }
  }

  const quarterTurns = Number(geometry.quarter_turns) || 0;
  const freeAngle = Number(geometry.free_angle) || 0;
  const rect = geometry.crop;
  const pad = canvas.pad
    ? { top: canvas.pad.top || 0, right: canvas.pad.right || 0, bottom: canvas.pad.bottom || 0, left: canvas.pad.left || 0 }
    : { top: 0, right: 0, bottom: 0, left: 0 };

  return {
    savePath,
    sourcePath: imagePath,
    sourceImage,
    transformedPreview: sourceImage,
    rotationDeg: quarterTurns * 90 + freeAngle,
    quarterTurns,
    freeAngle,
    flipX: !!geometry.flip_x,
    flipY: !!geometry.flip_y,
    normalizedCrop: rect
      ? { x: Number(rect.x) || 0, y: Number(rect.y) || 0, width: Number(rect.w), height: Number(rect.h) }
      : null,
    canvasPad: pad,
    canvasBg: canvas.bg ? { mode: "solid", color: String(canvas.bg) } : { mode: "solid", color: "#ffffff" },
    scrim: canvas.scrim || null,
    layers: builtLayers,
    depthField: null,
    depthFeather: 0,
    drawLayersToCtx: (ctx, w, h, ls) => drawLayersOnCanvas(ctx, w, h, ls, stickerCache),
    isLayerRenderable,
    quality,
  };
}

// ── render/renderPlan.js's latticeOf, the rule "today" ───────────────────────

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The whole pixels of the save before the plan, as latticeOf's rule "today" had them:
 * the crop cut to whole pixels, each of its four numbers rounded on its own; with margins
 * the size is the content's (getContentDims, of steady lengths) and the margins rounded
 * as one, times the camera's limit, while the photo is at a fraction of a pixel, from the
 * cut.
 * @param {object} frames  makeFrames() of the photo
 * @param {object} layout  doc/layout.js's
 * @param {object} options
 *   normalizedCrop, the crop by its corner (imageMath.getNormalizedCrop), or null;
 *   canvas: { pad, aspect, mockup } as the editor's state has them
 * @returns {{ size, photo, k, cut, short, toTarget }} as latticeOf's
 */
export function legacyLattice(frames, layout, { normalizedCrop, canvas }) {
  const { w: fullW, h: fullH } = frames.s2;
  const cut = cutRect(normalizedCrop, fullW, fullH);
  const short = Math.min(cut.width, cut.height);
  const today = (size, photo, k, onTarget) => ({
    size, photo, k, cut, short: onTarget,
    toTarget: affine.mul(affine.translate(photo.x, photo.y), affine.scale(k), affine.translate(-cut.x, -cut.y), frames.M("S3", "W")),
  });
  if (!canvasActive(canvas)) {
    return today({ w: cut.width, h: cut.height }, { x: 0, y: 0, w: cut.width, h: cut.height }, 1, short);
  }
  const pad = layout.pad ?? resolveCanvasPad({ ...canvas, pad: { ...NO_PAD, ...canvas.pad } }, cut.width, cut.height);
  const dims = getOutputDimensions({ width: fullW, height: fullH }, pad, normalizedCrop);
  const asset = canvasMockupAsset(canvas);
  const k = asset ? mockupOutputScale(asset, canvas.mockup, cut.width, cut.height) : 1;
  return today(
    { w: Math.max(1, Math.round(dims.width * k)), h: Math.max(1, Math.round(dims.height * k)) },
    { x: pad.left * short * k, y: pad.top * short * k, w: cut.width * k, h: cut.height * k },
    k,
    short * k,
  );
}
