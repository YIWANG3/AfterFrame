// What a save takes of the edit: all of it at once, when it is asked for. What is
// rendered can be a step behind the edit, and while a save waits (for a font, a
// picture, a copy of the photo) the edit goes on.

import { getNormalizedCrop } from "../imageMath";
import { isOverlayLayer, isStickerLayer, isTextLayer } from "../layerStack";
import { layerDrawer } from "./drawLayers";

const isLayerRenderable = (layer) => isTextLayer(layer) || isStickerLayer(layer) || isOverlayLayer(layer);

/** What of an edit goes into the file, by the names saveEditedImage and outputOf
 *  (savedOutput.js) have for it. */
export function savedEdit({ state, layers, depthFeather }) {
  const { quarterTurns, freeAngle, flipX, flipY, canvas, lut } = state;
  return {
    quarterTurns,
    freeAngle,
    flipX,
    flipY,
    normalizedCrop: getNormalizedCrop(state),
    canvasPad: canvas.pad,
    canvasBg: canvas.bg,
    canvasScrim: canvas.scrim,
    canvasAspect: canvas.aspect,
    canvasPhoto: canvas.photo,
    canvasMockup: canvas.mockup,
    layers,
    isLayerRenderable,
    depthFeather,
    lut,
  };
}

/**
 * What saveEditedImage is called with.
 * @param {object} of
 * @param {object} of.state  the editor's state (editorStateModel.js)
 * @param {Array} of.layers
 * @param {number} of.depthFeather
 * @param {Map} of.stickerImageCache  useStickerImageCache's
 * @param {Function} of.grader  (lut) => the step that grades a picture, or null
 *   The rest is of the photo, and passed on: where it is read and written, its
 *   picture, its depth.
 */
export function saveArgs({ state, layers, depthFeather, stickerImageCache, grader, ...photo }) {
  return {
    ...photo,
    ...savedEdit({ state, layers, depthFeather }),
    ...layerDrawer(stickerImageCache),
    gradeContent: grader(state.lut),
  };
}
