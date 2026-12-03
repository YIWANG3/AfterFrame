// AfterFrame layer stack — text, sticker and full-photo overlay layers.
// Scene depth is image-level metadata managed separately in EditorOverlay,
// not a layer.

const LAYER_TYPES = {
  TEXT: "text",
  STICKER: "sticker",
  OVERLAY: "overlay",
};

export function cloneLayers(layers) {
  return (layers || []).map((l) => ({ ...l }));
}

// Value equality for a layer array. Reference-equal short-circuits (the common
// case when only the transform changed); otherwise a per-layer compare. Runs
// at commit time (not per drag frame) and in the e2e backdoor's wait before a
// save (editorTestApi.js), so the stringify fallback is fine.
export function layersEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false;
  }
  return true;
}

export function isTextLayer(layer) {
  return layer && (!layer.type || layer.type === LAYER_TYPES.TEXT);
}

export function isStickerLayer(layer) {
  return layer && layer.type === LAYER_TYPES.STICKER;
}

// Part of the frame (the Frame tool): what a template made, and what was
// added from the Frame tool (photo info, my logo, frame text). A template
// saves only these; applying or clearing one replaces only these, so what is
// written on the photo itself (the Text tool) stays. Stored as fromPreset,
// the name it had when only templates made frame layers.
export function isFrameLayer(layer) {
  return !!layer?.fromPreset;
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

export function removeLayerById(layers, id) {
  return (layers || []).filter((l) => l.id !== id);
}

export function layerLabel(layer) {
  if (isTextLayer(layer)) return layer.text?.trim() || "Empty";
  if (isStickerLayer(layer)) return layer.sourceLabel || "Sticker";
  if (isOverlayLayer(layer)) return layer.sourceLabel || "Overlay";
  return "Layer";
}
