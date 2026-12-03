// The Sticker tool's selection, and what its overlay draws, as plain geometry.
//
// A selection is a crop box of its own: { cx, cy, w, h } in S2n
// (shared/editGeometry.mjs), upright on screen, the photo turned under it by
// the straighten angle. It may leave the crop box, not the photo: outside it
// there is nothing, and a picture with empty corners is found as one subject,
// the photo itself.
//
// The tool shows the whole photo turned about the crop box's centre: space W,
// in preview px (`frames` are the preview's). Where W is on screen is a move
// and a scale (stageMatrix).

import { affine, stableHash } from "../../../shared/editGeometry.mjs";

// What a selection depends on. Not the crop box nor its ratio: those move it on
// screen but not what is in it, and the wheel changes them.
export function selectionKey({ orient, angle }) {
  return stableHash({ orient, angle });
}

// Less than the whole photo is kept. The box is a fraction of it, with float
// noise.
export function isCropped({ crop }) {
  return crop.w < 1 - 1e-4 || crop.h < 1 - 1e-4;
}

// The photo's corners in W, top-left, top-right, bottom-right, bottom-left as
// they are before the angle, `inset` px inside it.
export function photoQuad({ M, s2 }, inset = 0) {
  return affine.quad(M("S2", "W"), { x: inset, y: inset, w: s2.w - 2 * inset, h: s2.h - 2 * inset });
}

// The part of the photo a drag keeps to. Straightened, a box with a corner on
// the very edge takes in some of the outside there (half-transparent pixels),
// so it stops a pixel short; otherwise the whole photo can be selected.
export function dragQuad(frames) {
  const { s2, angle } = frames;
  return photoQuad(frames, angle ? Math.min(1, s2.w / 4, s2.h / 4) : 0);
}

// Each side of a quad with its inward normal, and how far inside it a point is
// (in the normal's lengths).
function sides(quad) {
  return quad.map((a, i) => {
    const b = quad[(i + 1) % quad.length];
    return { a, b, normal: [a[1] - b[1], b[0] - a[0]] };
  });
}
const roomAt = ({ a, normal }, [x, y]) => (x - a[0]) * normal[0] + (y - a[1]) * normal[1];

// How much of `move` can be made from a point inside, 0..1.
function reach(edges, from, move) {
  let part = 1;
  for (const edge of edges) {
    const loss = -(move[0] * edge.normal[0] + move[1] * edge.normal[1]);
    if (loss > 0) part = Math.min(part, Math.max(0, roomAt(edge, from)) / loss);
  }
  return part;
}

// The point itself when it is inside, else the nearest of the outline.
function pulledInside(edges, point) {
  if (edges.every((edge) => roomAt(edge, point) >= 0)) return point;
  let nearest = null;
  for (const { a, b } of edges) {
    const along = [b[0] - a[0], b[1] - a[1]];
    const length = along[0] ** 2 + along[1] ** 2;
    const t = length ? ((point[0] - a[0]) * along[0] + (point[1] - a[1]) * along[1]) / length : 0;
    const k = Math.min(1, Math.max(0, t));
    const at = [a[0] + along[0] * k, a[1] + along[1] * k];
    const distance = Math.hypot(at[0] - point[0], at[1] - point[1]);
    if (!nearest || distance < nearest.distance) nearest = { at, distance };
  }
  return nearest.at;
}

// A drag kept inside the photo: { start, current }, the upright box between
// them having all four corners in `quad` (dragQuad). The start stays, moved
// only if it is outside; the other corner stops at the edge, first sideways and
// upright, as far as the edge is from the start in either direction, then back
// along the diagonal. Without an angle it is a clamp to the photo, each way.
export function clampDrag(quad, start, point) {
  const edges = sides(quad);
  const from = pulledInside(edges, start);
  const dx = point[0] - from[0];
  const dy = point[1] - from[1];
  const across = dx * reach(edges, from, [dx, 0]);
  const down = dy * reach(edges, from, [0, dy]);
  const part = reach(edges, from, [across, down]);
  return { start: from, current: [from[0] + across * part, from[1] + down * part] };
}

// A drag's box, in W.
export function dragRect({ start, current }) {
  return affine.bbox([start, current]);
}

// A drag as a selection.
export function selectionFromDrag(frames, drag) {
  const { s2 } = frames;
  const { x, y, w, h } = dragRect(drag);
  const [cx, cy] = frames.P("W", "S2n")([x + w / 2, y + h / 2]);
  return { cx, cy, w: w / s2.w, h: h / s2.h };
}

// And back: where a selection is in W.
export function selectionRect(frames, region) {
  const { s2 } = frames;
  const [x, y] = frames.P("S2n", "W")([region.cx, region.cy]);
  const w = region.w * s2.w;
  const h = region.h * s2.h;
  return { x: x - w / 2, y: y - h / 2, w, h };
}

// W → stage px. `imageRect` is where the photo would be without its angle.
export function stageMatrix({ s2 }, imageRect) {
  return affine.mul(
    affine.translate(imageRect.x, imageRect.y),
    affine.scale(imageRect.width / s2.w, imageRect.height / s2.h),
  );
}

// ── What the overlay shows ───────────────────────────────────────────────────

// What lies outside the lit rect is darkened by this.
export const DIM = "rgba(0, 0, 0, 0.4)";
// A drag under this much of the photo, either way, is still a press.
const SEEN = 0.001;

// What detection will look at, when that is less than the whole photo:
// { rect (W), outlined }, or null. The drag under way, else the selection, both
// outlined; without one the crop box, the rest darkened the same but nothing
// drawn around it, as it is not a selection. A press drops the selection, so
// while it is not yet a drag the crop box is what counts.
export function litRect(frames, { region = null, drag = null, cropped = false }) {
  const { s2, crop } = frames;
  if (drag) {
    const rect = dragRect(drag);
    if (rect.w > SEEN * s2.w && rect.h > SEEN * s2.h) return { rect, outlined: true };
  } else if (region) {
    return { rect: selectionRect(frames, region), outlined: true };
  }
  if (!cropped) return null;
  // W leaves the crop box where it is in S2.
  return { rect: { x: crop.cx - crop.w / 2, y: crop.cy - crop.h / 2, w: crop.w, h: crop.h }, outlined: false };
}

// The overlay on stage, px:
//   box       the element: what the turned photo reaches { x, y, w, h }
//   photo     the photo's corners in it (a clip path: the box's empty corners
//             are neither darkened nor taken for the photo by the pointer)
//   lit       litRect's rect in it, or null
//   outlined  whether that has an outline and handles
//   dim       what is left around it: up to four rects of the box
export function overlayLayout(frames, imageRect, marks) {
  const { toStage, corners, box } = photoOnStage(frames, imageRect);
  const shown = litRect(frames, marks);
  let lit = null;
  if (shown) {
    const at = affine.bbox(affine.quad(toStage, shown.rect));
    lit = { x: at.x - box.x, y: at.y - box.y, w: at.w, h: at.h };
  }
  return {
    box,
    photo: corners.map(([x, y]) => [x - box.x, y - box.y]),
    lit,
    outlined: !!shown?.outlined,
    dim: lit ? around(lit, box) : [],
  };
}

function photoOnStage(frames, imageRect) {
  const toStage = stageMatrix(frames, imageRect);
  const corners = photoQuad(frames).map((corner) => affine.apply(toStage, corner));
  return { toStage, corners, box: affine.bbox(corners) };
}

function around(lit, { w, h }) {
  const inside = (value, max) => Math.min(max, Math.max(0, value));
  const top = inside(lit.y, h);
  const bottom = inside(lit.y + lit.h, h);
  const left = inside(lit.x, w);
  const right = inside(lit.x + lit.w, w);
  return [
    { x: 0, y: 0, w, h: top },
    { x: 0, y: bottom, w, h: h - bottom },
    { x: 0, y: top, w: left, h: bottom - top },
    { x: right, y: top, w: w - right, h: bottom - top },
  ].filter((rect) => rect.w > 0 && rect.h > 0);
}

// Where in W the pointer is: `fx`, `fy` are its place in the overlay's box,
// 0..1 (of the element as it is on screen, so a transform around it does no
// harm).
export function overlayPoint(frames, imageRect, [fx, fy]) {
  const { toStage, box } = photoOnStage(frames, imageRect);
  return affine.apply(affine.invert(toStage), [box.x + fx * box.w, box.y + fy * box.h]);
}
