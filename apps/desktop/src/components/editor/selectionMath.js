// Shared interaction math for on-canvas selection handles (text layers + frame
// elements). Kept framework-free so both TextCanvas and FrameEditOverlay use
// ONE implementation of "resize by distance-from-center" and "rotate with snap".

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
  const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]));
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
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
