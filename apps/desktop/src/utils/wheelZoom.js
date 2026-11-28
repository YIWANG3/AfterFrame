// One rule for wheel zoom everywhere a photo zooms (lightbox, compare,
// collage, editor), so the same hand movement zooms the same amount.
//
// A mouse-wheel notch is a deltaY of about 100 on Windows and 40 on a Mac
// (more when the wheel is spun fast). A trackpad scroll is a stream of small
// deltas, dozens per swipe, so a fixed step per event zooms by how many events
// arrive rather than how far the fingers moved. A trackpad pinch comes as
// ctrlKey wheel events of a few pixels each.

// The most one wheel event zooms; the lightbox's + / − buttons use it too.
export const WHEEL_ZOOM_STEP = 1.35;
// 0.003 makes a Windows notch one step.
const WHEEL_ZOOM_PER_PIXEL = 0.003;
const PINCH_ZOOM_PER_PIXEL = 0.014;
const LINE_HEIGHT_PX = 33;

// The factor a wheel event zooms by: proportional to the delta, so a trackpad
// stays smooth, but never more than one step per event, so a notch, a fast
// spin or ctrl + wheel doesn't leap.
export function wheelZoomFactor({ deltaY = 0, deltaMode = 0, ctrlKey = false } = {}, pageHeight = 800) {
  const pixels = deltaMode === 1 ? deltaY * LINE_HEIGHT_PX : deltaMode === 2 ? deltaY * pageHeight : deltaY;
  const perPixel = ctrlKey ? PINCH_ZOOM_PER_PIXEL : WHEEL_ZOOM_PER_PIXEL;
  const maxStep = Math.log(WHEEL_ZOOM_STEP);
  return Math.exp(Math.min(maxStep, Math.max(-maxStep, -pixels * perPixel)));
}
