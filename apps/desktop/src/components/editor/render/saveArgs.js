// What of the edit goes into the file, all of it at once, when it is asked for: what
// Overwrite compares with what the file already holds (state/savedOutput.js). What is
// rendered can be a step behind the edit, and while a save waits (for a font, a
// picture, a copy of the photo) the edit goes on.

import { isOffBoard } from "../doc/boardLayers";
import { boardOf } from "../doc/commands";
import { FRAME_ID } from "../doc/legacy";
import { cameraOf } from "../doc/layout";
import { leavesOf, leavesOn, shownLeaves } from "../doc/nodeTree";
import { getNormalizedCrop } from "../imageMath";
import { isOverlayLayer, isStickerLayer, isTextLayer } from "../layerStack";

const isLayerRenderable = (layer) => isTextLayer(layer) || isStickerLayer(layer) || isOverlayLayer(layer);

// What the user put on the artboard and moved wholly off it: nothing of it is drawn. A
// template's element is the template's, wherever it is.
const offBoardOf = (layout, layers) => layers
  .filter(({ id }) => isOffBoard(layout, id) && !id.startsWith(`${FRAME_ID}/`))
  .map(({ id }) => id);

const groupsIn = (nodes, isIn) => nodes.filter(isIn).flatMap((node) => [
  ...(node.type === "group" ? [node] : []), ...groupsIn(node.children ?? [], isIn),
]);

/** How the layers of an edit are grouped, for savedEdit, each group before those in it. A
 *  group changes the picture only by being seen through: those that are, with what is drawn in
 *  them. An edit made again from its original (`isAgain`) is kept with its file as it is
 *  grouped, and is another edit where it looks the same: every group then, with all that is in
 *  it and all that the layers panel says of it; and first what is on the photo, which goes with
 *  that and what is beside it does not. `offBoard`: savedEdit's. */
export function savedGroups(doc, { offBoard, isAgain }) {
  const { children } = boardOf(doc);
  const idsOf = (leaves) => leaves.map(({ id }) => id);
  if (isAgain) {
    const onPhoto = idsOf(leavesOn(doc, "photo"));
    return [
      ...(onPhoto.length ? [{ side: "photo", leaves: onPhoto }] : []),
      ...groupsIn(children, () => true)
        .map(({ name, opacity, visible, locked, children: nodes }) => ({ name, opacity, visible, locked, leaves: idsOf(leavesOf(nodes)) })),
    ];
  }
  return groupsIn(children, ({ visible }) => visible)
    .map(({ opacity, children: nodes }) => ({ opacity, leaves: idsOf(shownLeaves(nodes)).filter((id) => !offBoard.includes(id)) }))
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
