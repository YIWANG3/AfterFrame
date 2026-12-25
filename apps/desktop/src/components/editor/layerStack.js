// AfterFrame layer stack — text, sticker and full-photo overlay layers.
// Scene depth is image-level metadata managed separately in EditorOverlay,
// not a layer.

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
