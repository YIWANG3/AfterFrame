// Things by where they are over the photo, whichever side they are on: { x, y }, fractions of it
// as it is turned, past 0 and 1 where that is beside it, and sizes of its width (W in
// newNodes.js). For a test of what goes from the photo to the artboard or back, or stays where it
// is while the photo is turned and cut. Only tests import this.

import { isWash } from "../../../../../shared/editDocument.mjs";
import { affine } from "../../../../../shared/editGeometry.mjs";
import { attachedAt, contentPoint, newPicture, placeOfAnchor, placeOfContent, turnedWidth } from "../newNodes";
import { scaledNodeSizes } from "../nodeSizes";
import { inkFields, logoPicture } from "../pictures";
import { seenNode } from "../seenNodes";
import { startGesture, transformed } from "../transformNodes";
import { put } from "./edit";

const docOf = (h) => (h.live ?? h.editRef.current).doc;
const shortEdge = ({ s3 }) => Math.min(s3.w, s3.h);
// The turned photo's width in R: what W's sizes are times, on the artboard.
const widthInR = (frames) => frames.s2.w / shortEdge(frames);

/** A picture not yet anywhere, as `put` takes it: `src`, what it is drawn of, by a path or a
 *  data: URL. `logo`: which logo it is (pictures.logoPicture); `handwriting`: how it was made. */
export function pictureOf({ src, natural, name = null, logo = null, handwriting = null }, look, { id }) {
  const { pixels: _pixels, ...ink } = handwriting ? inkFields({ dataUrl: src, natural, handwriting }, { put: () => null }) : {};
  return newPicture({ ...ink, ...(logo && logoPicture(logo)), src, natural, name }, look, { id });
}

/** A new node (newNodes.js) as `put` takes it, attached to the photo with its middle there, and
 *  as far behind the subject as `depth` says, 0 to 1. */
export const onPhoto = (h, node, at, depth = 1) => ({ ...attachedAt(node, at, h.contextOf(docOf(h)).frames), occlusion: depth });

/** The same on the artboard, its middle there and as large as it would be on the photo. */
export function onBoard(h, { scale, ...node }, at) {
  const { frames, layout } = h.contextOf(docOf(h));
  const k = widthInR(frames);
  return {
    ...node, ...scaledNodeSizes(node, k), at: onArtboard(at, frames, layout),
    ...(node.type === "image" ? { height: (scale * k * node.natural.h) / node.natural.w } : null),
  };
}

/** These over what there is on the photo, as one step. */
export const attach = (h, ...things) => put(h, things.map(({ node, at, depth }) => onPhoto(h, node, at, depth)));
/** And on the artboard. */
export const place = (h, ...things) => put(h, things.map(({ node, at }) => onBoard(h, node, at)));

// A place in W as a fraction of the artboard.
function onArtboard(at, frames, { size, photo: { box } }) {
  const [x, y] = contentPoint(at, frames).map((px) => px / shortEdge(frames));
  return [(box.x + x) / size.w, (box.y + y) / size.h];
}

// And back: where a point of the artboard, { x, y } in R, is over the photo.
function placeOn({ x, y }, frames, { photo: { box } }) {
  const R = shortEdge(frames);
  return placeOfContent([(x - box.x) * R, (y - box.y) * R], frames);
}
export function placeOver(h, point) {
  const { frames, layout } = h.contextOf(docOf(h));
  return placeOn(point, frames, layout);
}

/** A node, but where it is and how large as above: { ...node, x, y, its sizes, `scale` a
 *  picture's width, `depth` how far behind the subject, 1 for in front }. A wash has no place.
 *  `ctx`: the frames of its photo and, of one on the artboard, its layout. */
export function overPhoto(node, { frames, layout }) {
  const depth = node.occlusion?.z ?? 1;
  if (isWash(node)) return { ...node, depth };
  if (node.anchor) {
    const k = 1 / turnedWidth(frames);
    return { ...node, ...(k === 1 ? null : scaledNodeSizes(node, k)), ...placeOfAnchor(node.anchor, frames), depth };
  }
  const k = 1 / widthInR(frames);
  const { matrix } = layout.boxes[node.id];
  const [x, y] = affine.apply(matrix, [0.5, 0.5]);
  const [a, , , b] = matrix;
  return { ...node, ...scaledNodeSizes(node, k), ...(node.type === "image" ? { scale: Math.hypot(a, b) * k } : null), ...placeOn({ x, y }, frames, layout), depth };
}

/** One of an edit so, as it is seen (seenNodes.js). */
export function seenAt(h, id) {
  const ctx = h.contextOf(docOf(h));
  return overPhoto(seenNode(docOf(h), id, ctx.layout), ctx);
}

/**
 * A drag of one of them, begun where it is, as the stage has it (state/useLayerGestures.js). A
 * run of edits that waits is not made a step first, as the stage does: that is the test's to say.
 * @param {object} options  judges: what can take it to the other side (transformNodes.js
 *   transformed): "drag", or "panel" for what is written otherwise, the align bar or a place typed
 * @returns {{ to, drop }}
 *   to({ x, y }): it is there now, live; along an axis that is left out, where it was
 *   drop(): let go of, a step where it is elsewhere
 */
export function dragOf(h, id, { judges = "drag" } = {}) {
  const { doc } = h.live;
  const ctx = h.contextOf(doc);
  const gesture = startGesture(doc, [id], ctx);
  const was = seenAt(h, id);
  const wayTo = (at) => {
    const [[x0, y0], [x1, y1]] = [was, { x: at.x ?? was.x, y: at.y ?? was.y }].map((one) => onArtboard(one, ctx.frames, ctx.layout));
    return { dx: x1 - x0, dy: y1 - y0 };
  };
  return {
    to(at) {
      const before = h.live.doc;
      h.applyDoc((now) => transformed(now, gesture, { [id]: wayTo(at) }, { judges }));
      h.crossings.note(before, h.live.doc, { dragged: true });
    },
    drop: () => h.commitCurrent(),
  };
}
