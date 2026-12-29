// Two fingers on a trackpad over the lightbox's photo, as pure functions. A
// view is { scale, tx, ty }, as in touchGesture.js.

import { clamp } from "../../utils/format";

// How far the fingers go for the swipe to count, in pixels, whatever the speed.
export const SWIPE_FAR = 110;
// Shorter than that it counts when it was quick (px/ms).
const FLICK_FAR = 40;
const FLICK = 0.5;

// Which way the fingers go: with "natural" scrolling the content follows them,
// without it the content goes the other way.
export function fingersMoved({ deltaX, deltaY }, natural) {
  return natural ? { x: 0 - deltaX, y: 0 - deltaY } : { x: deltaX, y: deltaY };
}

// Lifting the fingers after y pixels down (up is negative) in ms.
export function swipeEnd(y, ms) {
  const far = Math.abs(y);
  if (far < SWIPE_FAR && (far < FLICK_FAR || far / Math.max(ms, 1) < FLICK)) return null;
  return y > 0 ? "down" : "up";
}

// Whether there is more of the photo than the viewport shows.
export function reachesOut(view, size, viewport) {
  return size.width * view.scale > viewport.width + 1 || size.height * view.scale > viewport.height + 1;
}

// The view scrolled by a wheel event, to the photo's edges and no further. A
// photo dragged past an edge stays where it was dragged to.
export function scrolledView(view, size, viewport, { deltaX, deltaY }) {
  const axis = (offset, length, room, delta) => {
    const [least, most] = length > room ? [room - length, 0] : [offset, offset];
    return clamp(offset - delta, Math.min(least, offset), Math.max(most, offset));
  };
  return {
    scale: view.scale,
    tx: axis(view.tx, size.width * view.scale, viewport.width, deltaX),
    ty: axis(view.ty, size.height * view.scale, viewport.height, deltaY),
  };
}
