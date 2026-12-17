// How the stage draws a text while it is typed in (R5's C5c; the owner's decision of
// 2026-12-16, 「打字的时候可以完全不用显示效果，确认了再显示？」, its details as Sketch and Figma
// have them): from the moment its editing begins until it ends, without its shadow, its glow
// and its stroke, as Sketch draws it. One of them changed meanwhile is in the document at
// once, and drawn once the editing ends. Its fill (solid or gradient), its background, its
// underline and strike-through, its opacity and the rest are drawn as they are. A text whose
// fill is (near) transparent keeps its stroke, as Figma draws it (Sketch draws nothing of it
// then): else nothing of its words would be seen.
//
// Only the stage's layer canvas draws it so (layerCompositor's `view.editing`): the saved
// file, the layers panel, thumbnails and every other reader of the document have the text as
// it is.
//
// Pure: no React, no DOM.

/** The highest opacity (0 to 100) a text's fill is drawn at, at most, for it to keep its
 *  stroke while it is typed in: an alpha of 0.1. */
export const CLEAR_FILL_MOST = 10;

/** Whether a text's fill is (near) transparent: drawn at an opacity of CLEAR_FILL_MOST or
 *  less (a gradient's: each of its two ends), each 100 where it has none, as layerRaster
 *  draws it. */
export function fillNearlyClear(layer) {
  const opacity = (value) => value ?? 100;
  const most = layer.fillMode === "gradient"
    ? Math.max(opacity(layer.gradientFromOpacity), opacity(layer.gradientToOpacity))
    : opacity(layer.fillOpacity);
  return most <= CLEAR_FILL_MOST;
}

/**
 * A text as the stage draws it while it is typed in: `layer` with its shadow, its glow and
 * its stroke off (its stroke on where its fill is nearly clear: fillNearlyClear). `layer`
 * itself where none of them is on.
 */
export function editedLook(layer) {
  const stroke = !!layer.strokeEnabled && !fillNearlyClear(layer);
  if (!layer.shadow && !layer.glow && !stroke) return layer;
  const look = { ...layer };
  if (layer.shadow) look.shadow = false;
  if (layer.glow) look.glow = false;
  if (stroke) look.strokeEnabled = false;
  return look;
}
