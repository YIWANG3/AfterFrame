// The arithmetic of dragging, scaling and turning by the pointer: TextCanvas's, of the photo's
// and the artboard's layers and a template's elements alike.

import { affine } from "../../../shared/editGeometry.mjs";

const ROT_SNAPS = [0, 90, 180, 270, -90, -180, -270];

// Snap a rotation (deg) to the nearest cardinal within `thresh` degrees.
export function snapAngle(deg, thresh = 3) {
  for (const s of ROT_SNAPS) if (Math.abs(deg - s) < thresh) return s;
  return deg;
}

// Resize ratio: how far the pointer is from the element center now vs. at the
// drag start. Multiplying the original size by this grows/shrinks symmetrically
// regardless of which handle was grabbed. Returns 1 if the start was at center.
export function resizeRatio(center, start, cur) {
  const sd = Math.hypot(start.x - center.x, start.y - center.y);
  if (!sd) return 1;
  return Math.hypot(cur.x - center.x, cur.y - center.y) / sd;
}

/** The upright box about these points: { x, y, width, height }. */
export function boundsOf(points) {
  const { x, y, w, h } = affine.bbox(points);
  return { x, y, width: w, height: h };
}

/** How many times as large a box is with its corner taken from `from` to `to`, [x, y] each,
 *  while `fixed` stays: by how far along the line through both that is, so that it keeps its
 *  shape. Past `fixed`, less than none. */
export function boxScale(to, from, fixed) {
  const [dx, dy] = [from[0] - fixed[0], from[1] - fixed[1]];
  return ((to[0] - fixed[0]) * dx + (to[1] - fixed[1]) * dy) / (dx * dx + dy * dy);
}

/** `k`, or as near to it as all of these can be made as many times as large: { size, min, max }
 *  each, a limit as far as the size where that is past it already. The first to come to its own
 *  stops them all, for they are scaled as one. */
export function commonLimit(sizes, k) {
  let [least, most] = [0, Infinity];
  for (const { size, min, max } of sizes) {
    if (!(size > 0)) continue;
    least = Math.max(least, Math.min(min / size, 1));
    most = Math.min(most, Math.max(max / size, 1));
  }
  return Math.min(most, Math.max(least, k));
}

// Smart-guide snap for one axis: try the dragged element's [left, center, right]
// (center ± half) against each target line; when one is within `thresh`, return
// the adjusted center + the guide line. Used for element-to-element alignment.
export function snapAxis(center, half, targets, thresh) {
  const cands = [
    { pos: center - half, adj: half },
    { pos: center, adj: 0 },
    { pos: center + half, adj: -half },
  ];
  let best = null;
  for (const c of cands) {
    for (const t of targets) {
      const dist = Math.abs(c.pos - t);
      if (dist < thresh && (!best || dist < best.dist)) best = { dist, center: t + c.adj, line: t };
    }
  }
  return best;
}

// [x, y] turned by `deg`.
const turnedBy = ([x, y], deg) => affine.apply(affine.rotateDeg(deg), [x, y]);

/**
 * What a handle of a shape's own box makes of it, as doc/transformNodes.js takes a move but for
 * `dx` and `dy`, px here: how many times as wide and as high it is, and how far its middle goes for
 * the side across from the handle to stay where it is.
 * @param {{ w, h, rotation }} box  as it was pressed, px, before it is turned
 * @param {[number, number]} side  which handle: -1, 0 or 1 across and down
 * @param {[number, number]} by  how far the pointer has gone, px
 * @param {object} how
 *   keepsShape: it is as many times as wide as it is high
 *   aboutMiddle: its middle stays, and both sides move
 *   least: no side of it is made shorter than this, px
 */
export function boxDrag({ w, h, rotation = 0 }, [sx, sy], by, { keepsShape = false, aboutMiddle = false, least = 1 } = {}) {
  const [x, y] = turnedBy(by, -rotation).map((v) => (aboutMiddle ? 2 * v : v));
  const sized = (size, side, along) => (side && size > 0 ? Math.max(Math.min(least, size), size + side * along) / size : 1);
  let [kw, kh] = [sized(w, sx, x), sized(h, sy, y)];
  if (keepsShape) {
    const grown = sx && sy ? boxScale([sx * w + x, sy * h + y], [sx * w, sy * h], [0, 0]) : sx ? kw : kh;
    const shorter = Math.min(w, h);
    kw = Math.max(grown, Math.min(1, shorter > 0 ? least / shorter : 0));
    kh = kw;
  }
  const [dx, dy] = aboutMiddle ? [0, 0] : turnedBy([(sx * (kw - 1) * w) / 2, (sy * (kh - 1) * h) / 2], rotation);
  return { kw, kh, dx, dy };
}

const LINE_SNAP = 45;

/**
 * What one end of a line taken `by` px makes of it, the other end staying: as boxDrag's, `kw` how
 * many times as long, `turn` by how many degrees. `end`: 1 for the one it goes to, -1 for the one
 * it comes from. snaps: it lies at a whole 45°.
 */
export function endDrag({ w, rotation = 0 }, end, by, { snaps = false, least = 1 } = {}) {
  const half = turnedBy([(end * w) / 2, 0], rotation);
  const fixed = half.map((v) => -v);
  const way = half.map((v, i) => v + by[i] - fixed[i]);
  // Along the line, from the end it comes from.
  let angle = (Math.atan2(end * way[1], end * way[0]) * 180) / Math.PI;
  let length = Math.hypot(...way);
  if (snaps) {
    const to = Math.round(angle / LINE_SNAP) * LINE_SNAP;
    length *= Math.cos(((angle - to) * Math.PI) / 180);
    angle = to;
  } else angle = snapAngle(angle, 1);
  length = Math.max(least, length);
  const [mx, my] = turnedBy([(end * length) / 2, 0], angle);
  // The way round that is the shorter.
  const turn = ((((angle - rotation) % 360) + 540) % 360) - 180;
  return { kw: w > 0 ? length / w : 1, turn, dx: fixed[0] + mx, dy: fixed[1] + my };
}
