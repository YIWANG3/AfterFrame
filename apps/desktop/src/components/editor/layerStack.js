// AfterFrame layer stack — text, sticker and full-photo overlay layers.
// Scene depth is image-level metadata managed separately in EditorOverlay,
// not a layer.

import { englishLabels } from "./layers/layerLabels";

const LAYER_TYPES = {
  TEXT: "text",
  STICKER: "sticker",
  OVERLAY: "overlay",
};

export function isTextLayer(layer) {
  return layer && (!layer.type || layer.type === LAYER_TYPES.TEXT);
}

export function isStickerLayer(layer) {
  return layer && layer.type === LAYER_TYPES.STICKER;
}

export function isOverlayLayer(layer) {
  return layer && layer.type === LAYER_TYPES.OVERLAY;
}

export function moveLayerBy(layers, id, direction) {
  const idx = layers.findIndex((l) => l.id === id);
  if (idx < 0) return layers;
  const target = idx + direction;
  if (target < 0 || target >= layers.length) return layers;
  const next = layers.slice();
  const [moved] = next.splice(idx, 1);
  next.splice(target, 0, moved);
  return next;
}

// `t`: the editor's translation (layers/layerLabels.js); without one, English.
export function layerLabel(layer, t = englishLabels) {
  if (isTextLayer(layer)) return layer.text?.trim() || t("layers.names.empty");
  if (isStickerLayer(layer)) return layer.sourceLabel || t("layers.names.sticker");
  if (isOverlayLayer(layer)) return layer.sourceLabel || t("layers.names.overlay");
  return t("layers.names.layer");
}
