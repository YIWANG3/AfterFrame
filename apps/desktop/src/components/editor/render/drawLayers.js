// Layer renderer — turns drawn nodes (drawables.js: texts, pictures, shapes and washes) into pixels
// on a canvas context. Pure: takes everything it needs as args, no React, no globals
// (loadLayerFonts, which a caller awaits before drawing, and missingFonts read
// document.fonts, and layerDrawer's loadLayerPictures loads pictures).
// The render plan's canvas executor draws a document's nodes with it (drawables.js,
// executors/canvas2d.js): the saves and the templates' thumbnails. Each layer is drawn
// in layerRaster.js's three steps, one after the other (R5's C2). A text's or a sticker's
// picture past what a canvas draws is drawn as the part of it that lands on the canvas, or
// not at all (layerCut.js): never as a canvas that draws nothing.

import { isWash } from "../../../../shared/editDocument.mjs";
import { fontFamilyAvailable } from "../fontFamilies";
import { applyTextCase } from "../textState";
import { beginLayer, drawWash, fileCutOf, finishLayer, layerFont, pictureOf, rasterLayer } from "./layerRaster";
import { drawShape } from "./drawShape";
import { isEmptyCut } from "./layerCut";
import { asForFile, loadStickers } from "./stickerPictures";

export { TEXT_RENDERING, lineBaselines } from "./layerRaster";

/**
 * Draw a list of layers, drawn nodes (drawables.js), onto a canvas context.
 * Throws LayerTooLarge (layerCut.js) for a layer whose part on the canvas is itself past
 * what a canvas draws.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} canvasWidth - in destination pixels
 * @param {number} canvasHeight - in destination pixels
 * @param {Array} layersToRender
 * @param {Map<string, HTMLImageElement>} stickerImageCache - pre-loaded pictures, by the `src` they are drawn by
 * @returns {Array} the stickers left out, their picture not there
 */
export function drawLayersOnCanvas(ctx, canvasWidth, canvasHeight, layersToRender, stickerImageCache) {
  const target = { width: canvasWidth, height: canvasHeight };
  const leftOut = [];
  for (const layer of layersToRender) {
    if (layer.type === "shape") {
      if (isWash(layer)) drawWash(ctx, layer, canvasWidth, canvasHeight);
      else drawShape(ctx, layer, canvasWidth, layer.x * canvasWidth, layer.y * canvasHeight);
      continue;
    }
    const picture = layer.type === "image" ? pictureOf(layer, stickerImageCache) : null;
    if (layer.type === "image" && !picture) {
      leftOut.push(layer);
      continue;
    }
    const px = layer.x * canvasWidth;
    const py = layer.y * canvasHeight;
    // Past what a canvas draws, the part that lands on the target; none of it there,
    // nothing (a text's background alone). A sticker's worked out before anything is drawn,
    // a text's by beginLayer once it is measured, before its background.
    const stickerCut = picture ? fileCutOf(layer, canvasWidth, px, py, target, { picture }) : null;
    if (isEmptyCut(stickerCut)) continue;
    // The three steps in order, nothing kept.
    const head = beginLayer(ctx, layer, canvasWidth, px, py, { cutTo: target });
    const cut = picture ? stickerCut : head.cut;
    if (isEmptyCut(cut)) {
      ctx.restore();
      continue;
    }
    const raster = rasterLayer(layer, canvasWidth, { ...head, pictures: stickerImageCache, cut });
    finishLayer(ctx, raster, layer, px, py, { release: true });
  }
  return leftOut;
}

/** drawLayersOnCanvas for a save that may be drawn later: with the stickers'
 *  pictures as they are now. One leaves the cache with the last layer that
 *  shows it (useStickerImageCache), and the save may still have that layer. One
 *  that was just added, or whose layer an undo brought back, may not be in the
 *  cache yet, or not loaded: what is drawn is waited for (loadLayerPictures),
 *  the cache's where it has come to it since, else loaded for this alone.
 *  A picture's LUT is applied to all of its pixels for this, and kept by it
 *  (editedPicture.forFile): it is to be let go of with the file.
 *  missing() is what all of it so far was drawn without: { stickers: the ids of
 *  those left out }. another(): one more of the same, for another file, or
 *  drawing, by itself. */
export function layerDrawer(stickerImageCache) {
  const pictures = new Map();
  for (const [src, picture] of stickerImageCache) pictures.set(src, asForFile(picture));
  const leftOut = new Set(); // by their ids: a layer is drawn once for each strip or slice
  return {
    loadLayerPictures(layers) {
      for (const { src } of layers) {
        if (!pictures.has(src) && stickerImageCache.has(src)) pictures.set(src, asForFile(stickerImageCache.get(src)));
      }
      return loadStickers(layers, pictures, { full: true });
    },
    drawLayersToCtx(ctx, width, height, layers) {
      for (const { id } of drawLayersOnCanvas(ctx, width, height, layers, pictures)) leftOut.add(id);
    },
    missing: () => ({ stickers: [...leftOut] }),
    another: () => layerDrawer(stickerImageCache),
  };
}

const isText = (layer) => layer?.type === "text";

/**
 * The font families these texts are in that are not here, each once: a text in one is drawn
 * in another font. Of the computer's own fonts it goes by the last listing
 * (fontFamilies.loadSystemFontFamilies): before there is any, none is missing.
 * @param {Array} layers  as loadLayerFonts takes them
 * @returns {string[]}
 */
export function missingFonts(layers) {
  const families = new Set(layers.filter(isText).map(({ fontFamily }) => fontFamily));
  const unlisted = [...families].filter((family) => family && !fontFamilyAvailable(family));
  if (!unlisted.length) return [];
  // The frames' fonts are the page's, and in no list.
  const onPage = new Set();
  const fonts = typeof document !== "undefined" ? document.fonts : null;
  fonts?.forEach?.((face) => onPage.add(plainName(face.family)));
  return unlisted.filter((family) => !onPage.has(plainName(family)));
}

// A page's face has its family's name as its stylesheet wrote it, quotes and all.
const plainName = (family) => family.replace(/["']/g, "").toLowerCase();

/**
 * Load the font faces the text layers need, for their own characters, before
 * they are drawn. A canvas draws text whose face has not loaded in a system
 * fallback and only starts the load: a save from Crop straight after a text was put
 * on (no layer on screen to load the font) or an agent's edit_asset
 * render came out in the fallback font (2026-11-29). Settles even when a face
 * fails to load; gives up after `timeoutMs` (a font on a network that hangs)
 * and the text is drawn with what has loaded, as before.
 * @param {Array} layers
 * @param {{ timeoutMs?: number }} [opts]
 */
export async function loadLayerFonts(layers, { timeoutMs = 5000 } = {}) {
  const fonts = typeof document !== "undefined" ? document.fonts : null;
  if (!fonts?.load) return;
  const jobs = [];
  for (const layer of layers || []) {
    if (!isText(layer)) continue;
    const text = applyTextCase(layer.text, layer.textCase) || " ";
    try {
      jobs.push(fonts.load(layerFont(layer, 16), text).catch(() => {}));
    } catch { /* a family name the font syntax can't take: drawn as before */ }
  }
  if (jobs.length === 0) return;
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); });
  await Promise.race([Promise.all(jobs), timeout]);
  clearTimeout(timer);
}
