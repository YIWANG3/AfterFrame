// edit_asset's recipe saved as a document (R2's C7): docFromAgentRecipe, laid out as the
// editor lays a document out, and saved by saveDocument, the editor's own save. What it
// draws is the editor's of the same document (e2e 159); how it differs from the save
// before it is render/saveDocument.parity.test.js's K5, K6 and K7.

import { createBlobStore } from "../components/editor/doc/blobStore";
import { docFromAgentRecipe, recipeLayers } from "../components/editor/doc/agentRecipe";
import { photoOf } from "../components/editor/doc/commands";
import { createMeasure } from "../components/editor/doc/measure";
import { createTransition } from "../components/editor/doc/transition";
import { textBox } from "../components/editor/frameUserTemplates";
import { getSourceDimensions } from "../components/editor/render/canvasHelpers";
import { layerDrawer, loadLayerFonts } from "../components/editor/render/drawLayers";
import { saveDocument } from "../components/editor/render/saveDocument";
import { measureTextWidthDOM } from "../components/editor/textState";

// add_text uses the upright photo's height for its font, and whole pixels
// for the stroke. Convert once, after decoding (EXIF can swap the axes).
// Keep Pillow's minimum sizes and nearest-even rounding at half pixels.
function pixels(value) {
  const rounded = Math.round(value);
  return rounded - value === 0.5 && rounded % 2 ? rounded - 1 : rounded;
}

function textOverlayLayer(overlay, width, height) {
  const font = Math.max(8, pixels((overlay.size ?? 0.05) * height));
  const stroke = overlay.strokeWidth ?? Math.max(1, pixels(font * 0.05));
  return {
    type: "text", text: overlay.text, x: overlay.x ?? 0.5, y: overlay.y ?? 0.9,
    size: font / width, color: overlay.color || "#FFFFFF",
    align: overlay.align || "center", opacity: Math.max(0, Math.min(1, overlay.opacity ?? 1)),
    ...(stroke > 0 ? { outline: { width: stroke * 1920 / width, color: overlay.strokeColor || "#000000" } } : {}),
  };
}

/**
 * A recipe's document, and what it is laid out with: the photo's pixels and the stickers'
 * sizes, nothing of a camera or a template.
 * @param {object} recipe  { geometry, canvas, layers }, as edit_asset takes them
 * @param {object} options
 *   s1: the picture's size { w, h }; source: what is known of the photo (assetId, path)
 *   measure: a text's width, as resolveArtboard's env has it
 *   stickers: Map path → the sticker's picture, loaded
 *   blobs: the document's pixels (createBlobStore), a new store by default
 * @returns {{ doc, transition, blobs }} transition: whose layoutOf(doc) is the editor's
 */
export function recipeDocument(recipe, { s1, source = null, measure, stickers = new Map(), blobs = createBlobStore() }) {
  const sizeOf = (path) => {
    const picture = stickers.get(path);
    return picture ? { width: picture.naturalWidth, height: picture.naturalHeight } : null;
  };
  const doc = docFromAgentRecipe(recipe, { s1, source, measure, stickerSize: sizeOf, blobs });
  const pictureSize = (from) => {
    const size = from?.kind === "file" ? sizeOf(from.path) : null;
    return size ? { w: size.width, h: size.height } : null;
  };
  const env = Object.freeze({ measure, renditions: { [photoOf(doc).source.sid]: s1 }, pictureSize, version: 1 });
  return { doc, transition: createTransition({ s1, blobs, env: () => env }), blobs };
}

/**
 * Saves a recipe of edit_asset's: a new file, a version of `originPath`'s with its EXIF,
 * registered in the catalog or an error.
 * @param {object} payload  the bridge's: { pixelPath, originPath, assetId, savePath,
 *   geometry, canvas, layers (or add_text's textOverlay), quality }. pixelPath: the file the photo's pixels are read
 *   from (a RAW's rendition, electron/rawEditSource.js editSourceFor); originPath: the
 *   asset's own file, the one the result is a version of and whose EXIF it has
 * @param {object} options
 *   picture: pixelPath's picture, loaded; loadImage(path) → a sticker's picture, loaded
 *   measure: a text's width (a new createMeasure of the DOM's by default: one save's
 *     words are measured as the next one's are); fonts(layers): loads the layers' fonts
 *     (loadLayerFonts); api: the bridge, src/api by default
 * @returns {Promise<object>} saveDocument's: { assetId, asset, path, width, height, route, … }
 */
export async function saveRecipe(payload, { picture, loadImage, measure = createMeasure(measureTextWidthDOM).measure, fonts = loadLayerFonts, api }) {
  const { pixelPath, originPath = pixelPath, assetId = null, savePath, quality, geometry, canvas, textOverlay } = payload;
  const { width, height } = getSourceDimensions(picture);
  const layers = textOverlay ? [textOverlayLayer(textOverlay, width, height)] : payload.layers;
  const recipe = { geometry, canvas, layers };
  // What is refused, before anything is loaded: a layer that is no layer.
  const editorLayers = recipeLayers(recipe);
  const stickers = new Map();
  for (const spec of layers ?? []) {
    if (spec.type === "sticker" && !stickers.has(spec.path)) stickers.set(spec.path, await loadImage(spec.path));
  }
  // A text in a margin is measured as the document is made: in its own font.
  await fonts(editorLayers);
  if (textOverlay && layers[0].align !== "center") {
    // drawTextLayer shifts the pen by half a line width in the direction
    // of the text, then draws from that edge. add_text always centres the
    // block at x, even when its lines are left- or right-aligned.
    const layer = editorLayers[0];
    const { w } = textBox(layer, layer.fontSize, measure);
    layers[0].x += (layer.align === "left" ? -w : w) / 1920;
  }
  const s1 = { w: width, h: height };
  const { doc, transition, blobs } = recipeDocument(recipe, { s1, source: { assetId, path: originPath }, measure, stickers });
  const { sid } = photoOf(doc).source;
  return saveDocument(doc, {
    layout: transition.layoutOf(doc),
    sources: { [sid]: { picture, pixelPath, version: null } },
    blobs,
    pictures: layerDrawer(stickers),
    measure,
    ...(api ? { api } : null),
  }, { savePath, originPath, metadataPath: originPath, register: "required", quality });
}
