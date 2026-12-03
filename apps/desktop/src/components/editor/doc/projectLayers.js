import { affine } from "../../../../shared/editGeometry.mjs";
import { scaledNodeSizes } from "./nodeSizes";

/**
 * A node attached to a photo (docs/edit-document.md, 3.5), where the photo's
 * content is drawn: in the form the renderers take a layer in. Its place is a
 * fraction of the target and its sizes are against the target's width
 * (drawLayersOnCanvas), and a wash gets the rectangle it covers. It is at its
 * point of the photo and as big against it; a turn, a mirror or the straighten
 * angle moves it and never turns it.
 * @param {object} node
 * @param {object} options
 *   frames: makeFrames() of the photo it is on
 *   toTarget: M(S3 → target px). Of an artboard, M(A → target) · M(S3 → A).
 *   target: the target's size in px { w, h }
 */
export function projectAttached(node, { frames, toTarget, target }) {
  if (node.type === "shape") {
    const box = affine.bbox(affine.quad(toTarget, { x: 0, y: 0, w: frames.s3.w, h: frames.s3.h }));
    return { ...node, overlayRect: { x: box.x / target.w, y: box.y / target.h, width: box.w / target.w, height: box.h / target.h } };
  }
  const [x, y] = affine.apply(toTarget, frames.P("S1n", "S3")([node.anchor.u, node.anchor.v]));
  const [a, , , b] = toTarget;
  return {
    ...node,
    x: x / target.w,
    y: y / target.h,
    rotation: node.rotation + (Math.atan2(b, a) * 180) / Math.PI,
    ...scaledNodeSizes(node, (frames.unit.attached * Math.hypot(a, b)) / target.w),
  };
}
