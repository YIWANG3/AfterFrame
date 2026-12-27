// The shapes that can be put on a photo and on the artboard (docs/edit-document.md 3.7): what a
// new one looks like, how large each kind is, and its outline. All of it numbers, of a box w × h
// about 0, 0 with y going down, in whatever unit the sizes are in; render/drawShape.js draws it.
//
// As Figma has them: a polygon and a star are of the ellipse in their box, so that in a square
// one they are regular whatever their corners; a rectangle, an ellipse and a triangle fill it.
// A stroke is inside the outline, and the box is what is seen. A line is a box as long as it is
// and as high as its stroke, its arrow's head too.

import { SHAPE_CORNERS, isLine } from "../../../shared/editDocument.mjs";

/** How wide the stroke of a shape is that says nothing of it, a line's too. */
export const SHAPE_STROKE = 6;

// What every kind has.
const COMMON = {
  rotation: 0,
  opacity: 100,
  shadow: false,
  shadowX: 0,
  shadowY: 8,
  shadowBlur: 20,
  shadowColor: "#000000",
  shadowOpacity: 60,
};

/** A shape with an inside: filled, and no stroke until it is given one. The names are a text's,
 *  so that one paint row does for both. */
export const SHAPE_LOOK = Object.freeze({
  ...COMMON,
  fillEnabled: true,
  fillMode: "solid",
  fillColor: "#ffffff",
  fillOpacity: 100,
  gradientFrom: "#ffffff",
  gradientFromOpacity: 100,
  gradientTo: "#d2a05a",
  gradientToOpacity: 100,
  gradientAngle: 90,
  strokeEnabled: false,
  strokeWidth: SHAPE_STROKE,
  strokeColor: "#111111",
  strokeOpacity: 100,
});

/** A line, with an arrow's head or without: its stroke. */
export const LINE_LOOK = Object.freeze({ ...COMMON, strokeWidth: SHAPE_STROKE, strokeColor: "#ffffff", strokeOpacity: 100 });

// What each kind has besides.
const OWN = {
  rect: { cornerRadius: 0 },
  triangle: { cornerRadius: 0 },
  polygon: { cornerRadius: 0, sides: 6 },
  star: { cornerRadius: 0, points: 5, inner: 0.38 },
};
// How high a new one is for its width: a triangle's sides are of one length.
const NEW_HEIGHT = { triangle: Math.sqrt(3) / 2 };

/** All that a new shape of this kind says of itself, `width` wide. */
export function lookOfKind(shape, width) {
  if (isLine({ type: "shape", shape })) return { ...LINE_LOOK, width };
  return { ...SHAPE_LOOK, ...OWN[shape], width, height: width * (NEW_HEIGHT[shape] ?? 1) };
}

/** Whether a kind has corners that can be rounded. */
export const hasCorners = ({ shape }) => OWN[shape]?.cornerRadius !== undefined;

/** The stroke a shape is drawn with: how wide, 0 for none. A line is one. */
export const strokeOf = (node) => (isLine(node) || node.strokeEnabled ? Math.max(0, node.strokeWidth ?? SHAPE_STROKE) : 0);

// An arrow's head, as Figma's: two strokes at 45°, back from the tip. How far back and to each
// side their middle goes, in strokes, and never more than half the line.
const HEAD = 3.5;
const headOf = (w, stroke) => Math.min(HEAD * stroke, w / 2);

/** How large it is, { w, h }, before it is turned, in the unit of its sizes. */
export function shapeSize(node) {
  const w = Math.max(0, node.width ?? 0);
  if (!isLine(node)) return { w, h: Math.max(0, node.height ?? 0) };
  const stroke = strokeOf(node);
  // The ends of the head's strokes are cut square, at 45°.
  return { w, h: node.shape === "arrow" ? 2 * headOf(w, stroke) + stroke * Math.SQRT1_2 : stroke };
}

const clampedCount = (count, otherwise) => {
  const [least, most] = SHAPE_CORNERS;
  return Number.isFinite(count) ? Math.min(most, Math.max(least, Math.round(count))) : otherwise;
};

// The corners of `count` points about the ellipse in the box, the first at the top; `inner`: of
// another between each two, how far out it is, a fraction.
function aroundEllipse(count, w, h, inner = null) {
  const steps = inner === null ? count : count * 2;
  return Array.from({ length: steps }, (_, i) => {
    const out = inner !== null && i % 2 ? inner : 1;
    const angle = (i / steps) * 2 * Math.PI - Math.PI / 2;
    return [(Math.cos(angle) * out * w) / 2, (Math.sin(angle) * out * h) / 2];
  });
}

/** The corners of a shape w × h, [x, y] each, round it: a rectangle's, a triangle's, a polygon's
 *  and a star's. Null for an ellipse and a line, which have none. */
export function cornersOf(node, w, h) {
  const [x, y] = [w / 2, h / 2];
  switch (node.shape) {
    case "rect": return [[-x, -y], [x, -y], [x, y], [-x, y]];
    case "triangle": return [[0, -y], [x, y], [-x, y]];
    case "polygon": return aroundEllipse(clampedCount(node.sides, OWN.polygon.sides), w, h);
    case "star": return aroundEllipse(clampedCount(node.points, OWN.star.points), w, h, Math.min(1, Math.max(0, node.inner ?? OWN.star.inner)));
    default: return null;
  }
}

/** How far each corner can be rounded, up to `radius`: its arc ends no further along a side than
 *  its middle, where the next one's may begin. */
export function cornerRadii(corners, radius) {
  const n = corners.length;
  return corners.map((at, i) => {
    const [a, b] = [corners[(i + n - 1) % n], corners[(i + 1) % n]].map(([x, y]) => [x - at[0], y - at[1]]);
    const [la, lb] = [Math.hypot(...a), Math.hypot(...b)];
    if (!(radius > 0) || !la || !lb) return 0;
    const half = Math.acos(Math.min(1, Math.max(-1, (a[0] * b[0] + a[1] * b[1]) / (la * lb)))) / 2;
    return Math.min(radius, (Math.min(la, lb) / 2) * Math.tan(half));
  });
}

/** The strokes of a line `w` long, `stroke` wide: { from, to } of what is drawn along it, and of
 *  an arrow `head`, its three points, the tip in the middle. The tip of its corner is at the
 *  line's end: the stroke's middle is as far before it as a corner of 45° sticks out. */
export function lineStrokes(node, w, stroke) {
  const [from, end] = [[-w / 2, 0], [w / 2, 0]];
  if (node.shape !== "arrow") return { from, to: end, head: null };
  const head = headOf(w, stroke);
  const tip = w / 2 - stroke * Math.SQRT1_2;
  return { from, to: [tip, 0], head: [[tip - head, -head], [tip, 0], [tip - head, head]] };
}
