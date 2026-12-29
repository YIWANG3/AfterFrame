// What of the edit goes into the file, all of it at once, when it is asked for: what
// Overwrite compares with what the file already holds (state/savedOutput.js). What is
// rendered can be a step behind the edit, and while a save waits (for a font, a
// picture, a copy of the photo) the edit goes on.

import { isWash } from "../../../../shared/editDocument.mjs";
import { lutOf } from "../doc/canvasCommands";
import { boardOf, photoOf } from "../doc/commands";
import { cameraOf } from "../doc/layout";
import { shownLeaves } from "../doc/nodeTree";
import { handwritingOf, logoRefOfPicture } from "../doc/pictures";
import { saidOf, seenLeaves } from "../doc/seenNodes";
import { drawnNode } from "./drawables";
import { lookOfPicture } from "./editedPicture";
import { editOf } from "./editOf";

const shownGroupsIn = (nodes) => nodes.filter(({ visible }) => visible).flatMap((node) => [
  ...(node.type === "group" ? [node] : []), ...shownGroupsIn(node.children ?? []),
]);

// The artboard, or a node of it, as it is stored; but for the ids of its groups, which a group
// taken apart and made again as it was has another of.
const asStored = (node) => (node.children
  ? { ...node, id: node.type === "group" ? null : node.id, children: node.children.map(asStored) } : node);

/** How the leaves of an edit are grouped, for savedEdit, each group before those in it. A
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

const WHOLE = Object.freeze({ x: 0, y: 0, width: 1, height: 1 });

// A leaf as it is told from another: the drawn node of it on the whole photo as it is turned
// (render/drawables.js), whatever the crop, the margins and the size it is saved at, which
// count by themselves. So one that stays where it is on the photo is the same one under a crop
// that is, and a wash is on all of the photo. Beside it what an edit is changed by though it is
// drawn the same: what its words are bound to, the look it is of, which logo it is and how
// its handwriting was made. And of a picture that is graded, which version of its LUT's file by
// (`lutRevision`), which none of its fields say.
function savedLeaf(node, { frames, layout, blobs, lutRevision }) {
  const { type } = node;
  const { bind, preset } = saidOf(node);
  const leaf = drawnNode(node, {
    frames, toTarget: frames.M("S3", "W"), target: frames.s2, layout, blobs, rect: WHOLE, k: 1,
    asStored: frames.s2.w === frames.s1.w,
  });
  // A text, a picture or a shape without a depth is in front, as at 1. A wash says only the one it has.
  if (!isWash(node)) leaf.z ??= 1;
  if (bind !== undefined) leaf.bind = bind;
  if (preset !== undefined) leaf.preset = preset;
  if (type === "image") {
    leaf.logo = logoRefOfPicture(node);
    if (node.generation) leaf.handwriting = handwritingOf(node);
    if (lutRevision) leaf.lutRevision = lutRevision;
  }
  return leaf;
}

// This is asked for in every render, and a leaf is of its node, the photo's geometry, its LUT's file
// and, on the artboard, the layout: it is worked out again for those, and not for a pan, a zoom or
// another leaf's drag. A node as it is seen is the same object while it says the same.
const leavesLast = new WeakMap(); // node as it is seen → { of, leaf }

function leafOf(node, geometry, { frames, layout, blobs, versionOf }) {
  const lut = node.type === "image" ? lookOfPicture(node)?.lut : null;
  const lutRevision = lut ? versionOf(lut.id) : null;
  const of = [geometry, frames.s1.w, frames.s1.h, blobs, node.place ? layout : null, lutRevision];
  const last = leavesLast.get(node);
  if (last && last.of.every((one, i) => one === of[i])) return last.leaf;
  const leaf = savedLeaf(node, { frames, layout, blobs, lutRevision });
  leavesLast.set(node, { of, leaf });
  return leaf;
}

/** What of an edit goes into the file, by the names outputOf (savedOutput.js) has for it.
 *  `layout`, `frames`, `blobs`: the history's contextOf(doc). The layout has the camera the
 *  preview is drawn with: the file has the same one. `offBoard`: the ids of what is wholly off
 *  the artboard (the history's offBoardOf), which is not seen, what is attached to the photo
 *  with them. `groups`: savedGroups's. `exportScale`: the artboard's export scale as it is
 *  saved (renderPlan.savedScaleOf), not as it is stored: one asked past the photo's own size is
 *  that size, and no change. `versionOf(id)`: which version of its file a LUT is
 *  (useLutTool.versionOf): that of the photo's, and of each added picture's, it is graded by. */
export function savedEdit({ doc, layout, frames, blobs, offBoard, groups = [], depthFeather, exportScale = null, versionOf = () => null }) {
  const { size: { pad, aspect }, fill } = boardOf(doc);
  const { geometry, adjustments, style } = photoOf(doc);
  const lut = lutOf(adjustments);
  return {
    orient: geometry.orient,
    angle: geometry.angle,
    crop: editOf(geometry).normalizedCrop,
    pad,
    aspect,
    fill,
    style,
    camera: cameraOf(layout),
    leaves: seenLeaves(doc, layout).filter(({ id }) => !offBoard.includes(id)).map((node) => leafOf(node, geometry, { frames, layout, blobs, versionOf })),
    groups,
    depthFeather,
    lut,
    lutRevision: lut ? versionOf(lut.id) : null,
    exportScale,
  };
}
