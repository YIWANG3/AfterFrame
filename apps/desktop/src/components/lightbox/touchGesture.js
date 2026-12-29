// The lightbox under fingers, as pure functions of points and views. A view is
// { scale, tx, ty }: where the photo's top left corner is in the viewport, and
// how large a photo pixel is.

import { clamp } from "../../utils/format";

// Moved less than this, a finger was a tap.
export const TAP_SLOP = 8;
export const TAP_MS = 350;
export const DOUBLE_TAP_MS = 280;
const DOUBLE_TAP_SLOP = 40;
// A swipe counts past this share of the width, or faster than this (px/ms).
export const SWIPE_SHARE = 0.22;
export const FLICK = 0.45;
export const FLICK_MIN = 24;
const CLOSE_PX = 110;

const middle = ([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const spread = ([a, b]) => Math.hypot(a.x - b.x, a.y - b.y) || 1;

// Two fingers: the photo's points under them stay under them.
export function pinchView(view, from, to, { min, max }) {
  const scale = clamp(view.scale * (spread(to) / spread(from)), min, max);
  const ratio = scale / view.scale;
  const a = middle(from);
  const b = middle(to);
  return { scale, tx: b.x - ratio * (a.x - view.tx), ty: b.y - ratio * (a.y - view.ty) };
}

// The nearest view with no gap at the side the photo could fill, centred on a
// side it can't.
export function settledView(view, size, viewport) {
  const axis = (offset, length, room) => (length <= room ? (room - length) / 2 : clamp(offset, room - length, 0));
  return {
    scale: view.scale,
    tx: axis(view.tx, size.width * view.scale, viewport.width),
    ty: axis(view.ty, size.height * view.scale, viewport.height),
  };
}

// What one finger on a photo that fits does, from its first real movement.
export function swipeAxis(dx, dy) {
  if (Math.hypot(dx, dy) < TAP_SLOP) return null;
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

// Letting go: the next photo, the one before, out of the lightbox, or back.
export function swipeOutcome({ axis, dx, dy, ms, width }) {
  const flicked = (distance) => Math.abs(distance) > FLICK_MIN && Math.abs(distance) / Math.max(ms, 1) > FLICK;
  if (axis === "x" && (Math.abs(dx) > width * SWIPE_SHARE || flicked(dx))) return dx < 0 ? "next" : "previous";
  if (axis === "y" && dy > 0 && (dy > CLOSE_PX || flicked(dy))) return "close";
  return null;
}

export function isDoubleTap(last, tap) {
  return Boolean(last) && tap.t - last.t < DOUBLE_TAP_MS && Math.hypot(tap.x - last.x, tap.y - last.y) < DOUBLE_TAP_SLOP;
}
