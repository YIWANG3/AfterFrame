// Boxes on an artboard. Every length is in R (docs/edit-document.md, 3.3); sizes
// in a node's style are in R/1920, so 1920 px to the R is the scale they are
// measured at, whatever the photo's.

import { affine } from "../../../../shared/editGeometry.mjs";
import { extent, pinAxis, placeAxis, textBox } from "../frameUserTemplates";

export const PX_PER_R = 1920;

/** A text's or a picture's own size { w, h }, before it is turned. `aspect`: the picture's. */
export function nodeSize(node, { measure, aspect = 1 }) {
  if (node.type === "text") {
    const { w, h } = textBox(node, node.fontSize ?? 0, measure);
    return { w: w / PX_PER_R, h: h / PX_PER_R };
  }
  const w = node.width ?? node.scale ?? (node.height ?? 0) * aspect;
  return { w, h: w / aspect };
}

/** Where the pins of a node w × h put its centre, in the rectangle it is placed in. */
export function placedCentre({ place, rotation }, { w, h }, parent) {
  const { ew, eh } = extent(w, h, rotation);
  return {
    x: parent.x + placeAxis(place?.h, ew / 2, parent.w, 1),
    y: parent.y + placeAxis(place?.v, eh / 2, parent.h, 1),
  };
}

/** And back: the pins that keep a node w × h where it is, to the edges it is nearest. */
export function pinsAt({ x, y }, { w, h }, rotation, parent) {
  const { ew, eh } = extent(w, h, rotation);
  return {
    h: pinAxis(x - parent.x, ew / 2, parent.w, 1, ["left", "right"]),
    v: pinAxis(y - parent.y, eh / 2, parent.h, 1, ["top", "bottom"]),
    of: "parent",
  };
}

/** The box of a node w × h about a centre: the unit square's matrix, and its corners. */
export function boxAbout({ x, y }, { w, h }, rotation = 0) {
  return boxOf(affine.mul(affine.translate(x, y), affine.rotateDeg(rotation), affine.scale(w, h), affine.translate(-0.5, -0.5)));
}

export const boxOfRect = ({ x, y, w, h }) => boxOf(affine.mul(affine.translate(x, y), affine.scale(w, h)));

export function boxOf(matrix) {
  return { quad: affine.quad(matrix, { x: 0, y: 0, w: 1, h: 1 }), matrix };
}
