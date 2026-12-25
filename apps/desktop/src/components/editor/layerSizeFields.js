// The sizes in a text or sticker layer's style, all in one unit: 1/1920 of the
// width of what the layer is laid out on (the photo as stored, the composed
// output as shown or saved). Whatever changes that width rescales every one of
// them, or a glow drifts away from the text it is around. Everything that
// moves a layer between bases (imageMath, saveImage, doc/legacyLayers) or keeps it
// in a template (frameUserTemplates) reads this one table, which is the
// document's: a sticker is an image layer there.

import { LAYER_SIZE_FIELDS as DOC_SIZE_FIELDS } from "../../../shared/editDocument.mjs";

export const LAYER_SIZE_FIELDS = {
  text: DOC_SIZE_FIELDS.text,
  // A sticker's own size is `scale`, a fraction of that width; its outline is
  // in pixels of the sticker's picture and needs no rescaling.
  sticker: DOC_SIZE_FIELDS.image,
};

// What the renderers draw for a layer without the field.
const DEFAULT_SIZE = { glowBlur: 24 };
/** How wide a picture is drawn that says nothing of it: a fraction of the photo's width. */
export const DEFAULT_PICTURE_SCALE = 0.4;

/** The size fields of a layer's style (none for an overlay). */
export function sizeFieldsOf(layer) {
  if (layer?.type === "overlay") return [];
  return layer?.type === "sticker" ? LAYER_SIZE_FIELDS.sticker : LAYER_SIZE_FIELDS.text;
}

export function layerSize(layer, field) {
  return layer[field] ?? DEFAULT_SIZE[field] ?? 0;
}

/** A layer's sizes times k, as a patch for the layer: for moving it to a basis
 *  1/k as wide, where it looks the same. */
export function scaledSizes(layer, k) {
  const patch = {};
  for (const field of sizeFieldsOf(layer)) patch[field] = layerSize(layer, field) * k;
  if (layer.type === "sticker") patch.scale = (layer.scale ?? DEFAULT_PICTURE_SCALE) * k;
  return patch;
}
