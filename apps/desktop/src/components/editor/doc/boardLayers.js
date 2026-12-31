// What the user has on the artboard, and where: which nodes are layers of it, where one attached
// to the photo is on it, and which of them are wholly off it (docs/edit-document.md, 3.13).

import { isShape, isWash } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { DEFAULT_PICTURE_SCALE } from "../layerSizeFields";
import { applyTextCase } from "../textState";
import { withLaidOutWords } from "./bindings";
import { boxAbout, nodeSize } from "./boxes";
import { pictureShapeOf, seenAspect } from "./layout";
import { scaledNodeSizes } from "./nodeSizes";
import { leavesOn } from "./nodeTree";
import { logoRefOfPicture } from "./pictures";

/** Is this node of an artboard a text, a picture or a shape of the user's? */
export const isLayer = ({ type, place, source, shape }) => !!place && (type === "text" || isShape({ type, shape }) || (type === "image" && source?.kind !== "source"));

/** The ids of the logos of a layout (its wantedLogos) that could not be had by now. `logoError`: its env's. */
export const lostLogosOf = ({ wantedLogos = {} }, logoError) => (
  Object.keys(wantedLogos).filter((id) => !wantedLogos[id] || !!logoError?.(wantedLogos[id]))
);

/** Is nothing of its box on the artboard? The box is of the words as they are typed: what
 *  capitals, a background, an outline, a shadow or a glow draw past it is not counted. */
export function isOffBoard(layout, id) {
  const box = layout.boxes[id];
  return !!box && apart(box.quad, quadOfBox({ x: 0, y: 0, ...layout.size }));
}

/** Is nothing of a text, a picture or a shape attached to the photo on the artboard? Where the photo puts
 *  it (quadOfNode), by its words as they are shown and as they are typed: the history lays the
 *  artboard out without what is attached (boardLayout.js layoutOf), so it has no box there to go
 *  by (isOffBoard). A wash covers the photo. */
function isAttachedOffBoard(node, ctx) {
  const { layout, measure } = ctx;
  if (!layout?.photo || typeof measure !== "function" || node.type === "group" || isWash(node)) return false;
  const board = quadOfBox({ x: 0, y: 0, ...layout.size });
  const typed = node.type === "text" && node.textCase ? { ...node, textCase: null } : node;
  return apart(quadOfNode(node, ctx), board) && apart(quadOfNode(typed, ctx), board);
}

/** The ids of what the user moved wholly off the artboard: nothing of it is drawn, and a save
 *  leaves it out (R2's question 8). What the artboard holds, by its box there (isOffBoard);
 *  what is attached to the photo, by its box where the layout has one, else where the photo
 *  puts it (isAttachedOffBoard), which `measure` is needed for. What is in a group goes each
 *  by itself: the others in it may be on the artboard. A template's element is the
 *  template's, wherever it is.
 * @param {object} ctx  the history's (boardLayout.js contextOf), or of it
 *   frames: makeFrames() of the photo, at any size; layout: resolveArtboard's of the
 *   document, with what is attached or without it; measure, pictureSize: as resolveArtboard's
 *   env has them, a text's width and a picture's size as decoded */
export function offBoardIds(doc, ctx) {
  const { layout } = ctx;
  const placed = leavesOn(doc, "board").filter((node) => isLayer(node) && isOffBoard(layout, node.id));
  const attached = leavesOn(doc, "photo").filter((node) => (layout.boxes[node.id] ? isOffBoard(layout, node.id) : isAttachedOffBoard(node, ctx)));
  return [...placed, ...attached].map(({ id }) => id);
}

// R in widths of the photo as it is turned.
const widthInR = ({ s2, s3 }) => s2.w / Math.min(s3.w, s3.h);

function timesAsLarge(node, k) {
  const sized = { ...node, ...scaledNodeSizes(node, k) };
  return node.type === "image" ? { ...sized, scale: (node.scale ?? DEFAULT_PICTURE_SCALE) * k } : sized;
}

/** What is attached to the photo with its sizes against the photo's width as it is turned, and
 *  not as it is stored: how far something is drawn past its box is rounded in px of that. */
export function sizedAsTurned(node, { s1, s2 }) {
  const k = 1 / (s2.w / s1.w);
  return k === 1 ? node : timesAsLarge(node, k);
}

/** The corners of what a text, a picture or a shape attached to the photo is drawn in on the artboard, in
 *  R, turned as it is, and not what a background, an outline or a shadow draws past them. The
 *  words are those it is laid out with, as they are shown, in capitals where they are (the layout
 *  measures them as they are typed, 4.7). A picture is as wide as its `scale`, which is what it is
 *  drawn at there, and of the shape of what is drawn, its own pixels where it has them, as the
 *  layout has it (pictureShapeOf): an old library entry's file, its outline baked around it, and
 *  of handwriting the ink. A logo is of the logo's, which its `natural` is.
 * @param {object} ctx  as offBoardIds has it */
export function quadOfNode(node, { frames, layout, measure, pictureSize }) {
  const inR = timesAsLarge(sizedAsTurned(node, frames), widthInR(frames));
  const shown = node.type === "text"
    ? { ...inR, text: applyTextCase(withLaidOutWords(node, layout.texts).text, node.textCase) }
    : node.type === "image" ? { ...inR, width: inR.scale } : inR;
  const shape = node.type === "image" && !logoRefOfPicture(node)
    ? pictureShapeOf({ ...node, source: node.pixels ?? node.source }, { pictureSize }) : node.natural;
  const size = nodeSize(shown, { measure, aspect: shape?.w > 0 && shape.h > 0 ? seenAspect(node, shape) : 1 });
  return boxAbout(attachedCentre(node, frames, layout), size, node.rotation).quad;
}

// Its point of the photo, on the artboard. By `frames`, as its sizes, and not by the layout's
// photo.toS1n: that can be of the photo at another size, and as sides are whole pixels the two
// are not quite of one shape.
function attachedCentre({ anchor }, frames, { photo: { box } }) {
  const { s3 } = frames;
  const [x, y] = frames.P("S1n", "S3")([anchor.u, anchor.v]).map((px) => px / Math.min(s3.w, s3.h));
  return { x: box.x + x, y: box.y + y };
}

/** Whether two rectangles, each by its corners in order and turned as it may be, have no
 *  point in common; a touch is none. */
export function apart(a, b) {
  return [...axesOf(a), ...axesOf(b)].some((axis) => {
    const [one, other] = [spanAlong(a, axis), spanAlong(b, axis)];
    const slack = 1e-9 * Math.hypot(...axis);
    return one.end <= other.start + slack || other.end <= one.start + slack;
  });
}

/** Whether a rectangle, by its corners, is all in the box { x, y, w, h }; its edge is in it. */
export function within(quad, { x, y, w, h }) {
  const slack = 1e-9 * Math.max(1, w, h);
  return quad.every(([px, py]) => px >= x - slack && px <= x + w + slack && py >= y - slack && py <= y + h + slack);
}

/** The corners of the box { x, y, w, h }, in order. */
export const quadOfBox = (box) => affine.quad(affine.identity(), box);

// The directions of its sides, by the longer one: words that were deleted have no width.
function axesOf([[x0, y0], [x1, y1], , [x3, y3]]) {
  const sides = [[x1 - x0, y1 - y0], [x3 - x0, y3 - y0]];
  const [dx, dy] = Math.hypot(...sides[0]) > Math.hypot(...sides[1]) ? sides[0] : sides[1];
  return dx || dy ? [[dx, dy], [-dy, dx]] : [];
}

function spanAlong(quad, [dx, dy]) {
  const along = quad.map(([x, y]) => x * dx + y * dy);
  return { start: Math.min(...along), end: Math.max(...along) };
}
