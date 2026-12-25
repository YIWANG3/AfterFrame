// What of the edit goes into the file, all of it at once, when it is asked for: what
// Overwrite compares with what the file already holds (state/savedOutput.js). What is
// rendered can be a step behind the edit, and while a save waits (for a font, a
// picture, a copy of the photo) the edit goes on.

import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { isOffBoard } from "../doc/boardLayers";
import { boardOf } from "../doc/commands";
import { cameraOf } from "../doc/layout";
import { shownLeaves } from "../doc/nodeTree";
import { getNormalizedCrop } from "../imageMath";
import { isOverlayLayer, isStickerLayer, isTextLayer } from "../layerStack";

const isLayerRenderable = (layer) => isTextLayer(layer) || isStickerLayer(layer) || isOverlayLayer(layer);

// What the user put on the artboard and moved wholly off it: nothing of it is drawn. A
// template's element is the template's, wherever it is.
const offBoardOf = (layout, layers) => layers
  .filter(({ id }) => isOffBoard(layout, id) && !id.startsWith(`${FRAME_ID}/`))
  .map(({ id }) => id);

const shownGroupsIn = (nodes) => nodes.filter(({ visible }) => visible).flatMap((node) => [
  ...(node.type === "group" ? [node] : []), ...shownGroupsIn(node.children ?? []),
]);

// The artboard, or a node of it, as it is stored; but for the ids of its groups, which a group
// taken apart and made again as it was has another of.
const asStored = (node) => (node.children
  ? { ...node, id: node.type === "group" ? null : node.id, children: node.children.map(asStored) } : node);

/** How the layers of an edit are grouped, for savedEdit, each group before those in it. A
 *  group changes the picture only by being seen through: those that are, with what is drawn in
 *  them. An edit made again from its original (`isAgain`) is kept with its file as the document
 *  it is, and closing it loses what was changed of that, seen or not (what is in a hidden
 *  group, a name, a template that says nothing on this photo): the artboard as it is stored,
 *  with its groups in it. `offBoard`: savedEdit's. */
export function savedGroups(doc, { offBoard, isAgain }) {
  if (isAgain) return [asStored(boardOf(doc))];
  return shownGroupsIn(boardOf(doc).children)
    .map(({ opacity, children: nodes }) => ({ opacity, leaves: shownLeaves(nodes).map(({ id }) => id).filter((id) => !offBoard.includes(id)) }))
    .filter(({ opacity, leaves }) => opacity < 100 && leaves.length > 0);
}

/** What of an edit goes into the file, by the names outputOf (savedOutput.js) has for it,
 *  the save's before the render plan. `layout`: the document's (doc/layout.js), whose
 *  margins and camera the preview is drawn with: the file has the same ones. `offBoard`:
 *  the ids of what is wholly off the artboard (transition.offBoardOf), what is attached to
 *  the photo with them; by the layout's boxes where it is not given, which have none of
 *  that. `groups`: savedGroups's. `exportScale`: the artboard's export scale as it is saved
 *  (renderPlan.savedScaleOf), not as it is stored: one asked past the photo's own size is that
 *  size, and no change. `lutRevision`: which version of its LUT's file it is graded by
 *  (useLutTool.versionOf). */
export function savedEdit({ state, layers, groups = [], depthFeather, layout = null, offBoard = null, exportScale = null, lutRevision = null }) {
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
    canvasAspect: canvas.aspect,
    canvasPhoto: canvas.photo,
    canvasMockup: layout ? cameraOf(layout) : canvas.mockup,
    layers,
    groups,
    isLayerRenderable,
    offBoard: offBoard ?? (layout ? offBoardOf(layout, layers) : []),
    depthFeather,
    lut,
    lutRevision,
    exportScale,
  };
}
