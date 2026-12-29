import { isWash } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { scaledNodeSizes } from "./nodeSizes";

/**
 * A node attached to a photo (docs/edit-document.md, 3.5), where the photo's
 * content is drawn. Its place and its sizes are in the form the renderers take
 * them (drawLayersOnCanvas): fractions of the target, and against its width. A
 * wash gets the rectangle it covers, which its rotation turns about its centre.
 * It is still a node: its type, its picture and its occlusion are the document's.
 * It is at its point of the photo and as big against it; a turn, a mirror or the
 * straighten angle moves it and never turns it.
 * @param {object} node
 * @param {object} options
 *   frames: makeFrames() of the photo it is on
 *   toTarget: M(S3 → target px). Of an artboard, M(A → target) · M(S3 → A). The
 *     photo as it is, bigger or smaller, and turned if it is turned as a layer.
 *   target: the target's size in px { w, h }
 */
export function projectAttached(node, { frames, toTarget, target }) {
  const [a, , , b] = toTarget;
  const k = Math.hypot(a, b);
  const rotation = node.rotation + affine.turnOf(toTarget);
  if (isWash(node)) {
    const { s3 } = frames;
    const [cx, cy] = affine.apply(toTarget, [s3.w / 2, s3.h / 2]);
    const [w, h] = [s3.w * k, s3.h * k];
    return { ...node, rotation, rect: { x: (cx - w / 2) / target.w, y: (cy - h / 2) / target.h, width: w / target.w, height: h / target.h } };
  }
  const [x, y] = affine.apply(toTarget, frames.P("S1n", "S3")([node.anchor.u, node.anchor.v]));
  return { ...node, rotation, x: x / target.w, y: y / target.h, ...scaledNodeSizes(node, (frames.unit.attached * k) / target.w) };
}
