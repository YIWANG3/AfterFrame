// The crop tool's gestures, as functions of what they start from:
//   { crop, zoom, angle }
//     crop   the box as the state has it, { cx, cy, w, h } of the turned photo
//     zoom   of the crop tool's view: box and photo alike, 1 is the photo fitted to
//            the stage. Not an edit
//     angle  the free angle, the photo turned under the box about its centre
// and giving back the same, or `start` itself when nothing changed.
//
// The edit is in no window's pixels: only what a pointer says is (`placement`, where
// getBasePlacement puts the photo now), so a gesture without one comes out the same,
// to the bit, in every window. `preview` is the turned photo's { width, height }.

import {
  constrainCrop, d4Compose, d4Dims, d4FromLegacy, d4Invert, d4MapNorm, d4SwapsAxes,
  geometryFromLegacy, legacyFromGeometry, turnGeometry,
} from "../../../../shared/editGeometry.mjs";
import { clamp } from "../../../utils/math";
import { createCenteredCrop, getAspectRatio, MAX_FREE_ANGLE, MIN_CROP_SIZE, MIN_FREE_ANGLE, symmetricResize } from "../cropMath";
import { getBasePlacement, MAX_IMAGE_ZOOM, MIN_IMAGE_ZOOM } from "../imageMath";
import { cropEquals } from "./editorStateModel";

// What a gesture starts from, of the editor's state and the crop tool's view.
export const editOf = ({ crop, freeAngle }, { zoom }) => ({ crop, zoom, angle: freeAngle });

// A stage the photo is as large on as the preview, its middle at 0, 0: what the
// gestures are worked out on.
const HOME = { fitScale: 1, centerX: 0, centerY: 0 };

const boxAround = ({ centerX, centerY }, width, height) => ({ x: centerX - width / 2, y: centerY - height / 2, width, height });

// The crop on a stage: the box, in the middle of it, and the zoom and the pan of the
// photo under it (imageMath.getImageRect).
export function screenCrop({ crop, zoom, angle = 0 }, { width, height }, placement) {
  const scale = placement.fitScale * zoom;
  return {
    cropRect: boxAround(placement, crop.w * width * scale, crop.h * height * scale),
    imageZoom: zoom,
    imageOffsetX: (0.5 - crop.cx) * width * scale,
    imageOffsetY: (0.5 - crop.cy) * height * scale,
    freeAngle: angle,
  };
}

const near = (a, b) => Math.abs(a - b) <= 1e-9;
const snapped = (value, to) => (near(value, to) ? to : value);

// And back. The middle and the whole side are exactly that, whatever the pixels
// made of them.
export function cropFromScreen({ cropRect, imageZoom, imageOffsetX, imageOffsetY }, { width, height }, placement) {
  const scale = placement.fitScale * imageZoom;
  return {
    cx: snapped(0.5 - imageOffsetX / (width * scale), 0.5),
    cy: snapped(0.5 - imageOffsetY / (height * scale), 0.5),
    w: snapped(cropRect.width / (width * scale), 1),
    h: snapped(cropRect.height / (height * scale), 1),
  };
}

// How much of the preview a turned box keeps clear of on every side, in its px: a
// corner at the very edge samples half outside, and is saved part transparent. Less
// on a tiny picture, which would be all edge.
export const edgeOf = ({ width, height }) => Math.min(1.5, 0.01 * Math.min(width, height));

// What has to be inside the photo: seen from it the box is turned by -angle, and this
// is the box around that.
function extentOf({ width, height }, angle) {
  if (!angle) return { width, height };
  const rad = (angle * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return { width: width * cos + height * sin, height: width * sin + height * cos };
}

// The zoom from which the photo holds a box of this size (at HOME).
function minZoomFor(box, angle, preview) {
  const extent = extentOf(box, angle);
  const edge = angle ? edgeOf(preview) : 0;
  return Math.max(extent.width / (preview.width - 2 * edge), extent.height / (preview.height - 2 * edge));
}

// The photo zoomed and pushed until the box is inside it (at HOME).
function clampPx(px, preview) {
  const { freeAngle } = px;
  let box = px.cropRect;
  let min = minZoomFor(box, freeAngle, preview);
  // It zooms in no further: the box gives way.
  if (min > MAX_IMAGE_ZOOM) {
    box = boxAround(HOME, (box.width * MAX_IMAGE_ZOOM) / min, (box.height * MAX_IMAGE_ZOOM) / min);
    min = MAX_IMAGE_ZOOM;
  }
  const imageZoom = clamp(px.imageZoom, min, MAX_IMAGE_ZOOM);
  const extent = extentOf(box, freeAngle);
  const edge = freeAngle ? edgeOf(preview) : 0;
  const reach = (side) => Math.max(0, ((preview[side] - 2 * edge) * imageZoom - extent[side]) / 2);
  return {
    ...px,
    cropRect: box,
    imageZoom,
    imageOffsetX: clamp(px.imageOffsetX, -reach("width"), reach("width")),
    imageOffsetY: clamp(px.imageOffsetY, -reach("height"), reach("height")),
  };
}

// What a gesture comes to, in the photo. What it did not change is as it was, to the
// bit: a crop pressed and let go of is no edit. And what it has brought back is as it
// was, where it goes on from `start` and began at `from`.
function land(start, px, preview, from = start) {
  const held = clampPx(px, preview);
  const to = cropFromScreen(held, preview, HOME);
  const crop = {};
  for (const key of Object.keys(to)) crop[key] = snapped(snapped(to[key], from.crop[key]), start.crop[key]);
  const zoom = [start, from].find((edit) => near(held.imageZoom / edit.zoom, 1))?.zoom ?? held.imageZoom;
  const same = cropEquals(crop, start.crop);
  return same && zoom === start.zoom ? start : { ...start, crop: same ? start.crop : crop, zoom };
}

// A crop made without a gesture, held inside the photo.
const settle = (edit, preview) => land(edit, screenCrop(edit, preview, HOME), preview);

// ── Gestures ─────────────────────────────────────────────────────────────────

// The photo moved under the box by these screen pixels. The box keeps its size.
export function panCrop(start, dx, dy, preview, { fitScale }) {
  const px = screenCrop(start, preview, HOME);
  return land(start, { ...px, imageOffsetX: px.imageOffsetX + dx / fitScale, imageOffsetY: px.imageOffsetY + dy / fitScale }, preview);
}

// A handle ("n", "se", …) pulled to `point`. The box grows about the middle of the
// stage, the photo going with it so that the opposite edge stays where it is on it,
// and zoomed in when it does not fill the box any more.
export function resizeCrop(start, handle, point, aspectKey, preview, placement) {
  const { cropRect } = screenCrop(start, preview, placement);
  const rect = symmetricResize(cropRect, handle, point, getAspectRatio(aspectKey, cropRect.width / cropRect.height));
  const box = boxAround(HOME, rect.width / placement.fitScale, rect.height / placement.fitScale);
  const px = screenCrop(start, preview, HOME);
  const was = px.cropRect;
  const zoom = clamp(Math.max(start.zoom, minZoomFor(box, start.angle, preview)), MIN_IMAGE_ZOOM, MAX_IMAGE_ZOOM);
  const factor = zoom / start.zoom;
  let dx = 0;
  let dy = 0;
  if (handle.includes("w")) dx = (box.width - factor * was.width) / 2;
  if (handle.includes("e")) dx = (factor * was.width - box.width) / 2;
  if (handle.includes("n")) dy = (box.height - factor * was.height) / 2;
  if (handle.includes("s")) dy = (factor * was.height - box.height) / 2;
  return land(start, {
    ...px, cropRect: box, imageZoom: zoom, imageOffsetX: px.imageOffsetX * factor + dx, imageOffsetY: px.imageOffsetY * factor + dy,
  }, preview);
}

// The crop panel's zoom: of the photo under a box that stays as it is on the stage.
// `from`: where its slider was taken hold of. It goes on from where it is (`edit`), and
// back where it began nothing has changed.
export function zoomCrop(edit, zoom, preview, from = edit) {
  return land(edit, { ...screenCrop(edit, preview, HOME), imageZoom: zoom }, preview, from);
}

// The smallest one there is.
export function minZoomOf(edit, preview) {
  return minZoomFor(screenCrop(edit, preview, HOME).cropRect, edit.angle, preview);
}

// The ruler: the photo turned under the box, and zoomed in if it does not hold it then.
export function straighten(start, angle, preview) {
  const to = { ...start, angle: clamp(angle, MIN_FREE_ANGLE, MAX_FREE_ANGLE) };
  return to.angle === start.angle ? start : settle(to, preview);
}

// The largest box of the ratio (null for "free": the photo's), where the crop is.
export function aspectCrop(start, aspectKey, preview) {
  const aspect = getAspectRatio(aspectKey, preview.width / preview.height);
  const cropRect = createCenteredCrop(preview.width * start.zoom, preview.height * start.zoom, aspect, 0, 0);
  const to = land(start, { ...screenCrop(start, preview, HOME), cropRect }, preview);
  // At an angle a box as large as the photo zooms in until it fits. Not again when
  // that is the box there is already.
  return to.crop === start.crop ? start : to;
}

// The zoom after a turn of the wheel in the crop tool: no nearer than the photo goes,
// no further than leaves a box to take hold of. The crop stays what it is.
export function wheelZoom({ crop, zoom }, factor, preview, { fitScale }) {
  const smallest = MIN_CROP_SIZE / (Math.min(crop.w * preview.width, crop.h * preview.height) * fitScale);
  return clamp(zoom * factor, Math.min(zoom, smallest), Math.max(zoom, MAX_IMAGE_ZOOM));
}

// ── Turns and mirrors ────────────────────────────────────────────────────────
// Of the editor's state and the crop tool's zoom: { state, zoom } with `patch`
// applied. `source` is the preview's size as it is not turned.

export function turnedSize(state, source) {
  const { w, h } = d4Dims(d4FromLegacy(state), source.width, source.height);
  return { width: w, height: h };
}

// The crop put back to a centred one, as large as the photo, and the zoom with it. For
// a photo that has layers: those do not follow a turn yet (F9, D3), and one over a
// kept crop could end up outside it and missing from the saved file.
export function centreTurn({ state }, patch, source) {
  const next = { ...state, ...patch };
  const preview = turnedSize(next, source);
  const box = createCenteredCrop(preview.width, preview.height, getAspectRatio(next.aspectKey, preview.width / preview.height), 0, 0);
  const crop = cropFromScreen({ cropRect: box, imageZoom: 1, imageOffsetX: 0, imageOffsetY: 0 }, preview, HOME);
  const to = settle({ crop, zoom: 1, angle: next.freeAngle }, preview);
  return { state: { ...next, crop: to.crop }, zoom: to.zoom };
}

// How much to scale the workspace (box and photo alike) to show a box that a
// quarter turn has just laid on its side: down, to keep one that grew past the
// stage in it; up, if there is room, to keep one at the resize minimum.
function refitFactor({ width, height }, zoom, viewport) {
  const fit = getBasePlacement(viewport, { width, height }).fitScale;
  if (fit < 0.999) return fit;
  if (fit < 1.001) return 1; // a box that just fits, whatever the rounding
  return Math.max(1, Math.min(fit, MIN_CROP_SIZE / Math.min(width, height), MAX_IMAGE_ZOOM / zoom));
}

// The crop box kept: it goes with the part of the photo under it, and a quarter turn
// swaps its ratio (3:2 becomes 2:3). What the patch does to the photo, or to the free
// angle, is its own affair; a box that no longer fits the photo at that angle shrinks
// about its centre. The zoom stays, unless the turned box has to be refitted to the
// stage.
export function keepTurn({ state, zoom }, patch, source, viewport) {
  const next = { ...state, ...patch };
  const turn = d4Compose(d4FromLegacy(next), d4Invert(d4FromLegacy(state))); // of what was on screen
  const swaps = d4SwapsAxes(turn);
  const preview = turnedSize(next, source);
  const before = geometryFromLegacy(state);
  const { w, h } = before.crop;
  const [cx, cy] = d4MapNorm(turn, before.crop.cx, before.crop.cy);
  const { crop } = constrainCrop(
    { angle: next.freeAngle, crop: { cx, cy, w: swaps ? h : w, h: swaps ? w : h } },
    { w: preview.width, h: preview.height },
  );
  const { cropRect } = screenCrop({ crop, zoom }, preview, getBasePlacement(viewport, preview));
  const refit = swaps ? refitFactor(cropRect, zoom, viewport) : 1;
  // Multiplied back, the factor up to the largest zoom can be a bit past it.
  const to = settle({ crop, zoom: Math.min(zoom * refit, MAX_IMAGE_ZOOM), angle: next.freeAngle }, preview);
  return {
    state: {
      ...next,
      // 2.35:1 on its side is no preset, so that one is freed.
      aspectKey: swaps ? legacyFromGeometry(turnGeometry(before, 1)).aspectKey : next.aspectKey,
      crop: to.crop,
    },
    zoom: to.zoom,
  };
}

// ── Another rendition of the photo ───────────────────────────────────────────

// The state with its crop over the same of the picture in another rendition of it,
// whose preview is `to` and not `from` (neither turned): a RAW's own render can be of
// another shape than the camera's JPEG, and fractions of the one are not those of the
// other. `first`: `from` is the one the photo was opened with, all of which is in the
// others; that makes the way back the same way.
export function carryCrop(state, from, to, first) {
  const was = turnedSize(state, from);
  const preview = turnedSize(state, to);
  const { cx, cy, w, h } = state.crop;
  let { crop } = state;
  // As good as the same shape, the fractions are the same ones. At an angle they can
  // still reach past the edge of it.
  if (Math.abs((was.width / was.height) / (preview.width / preview.height) - 1) >= 0.005) {
    // Px of `to` to a px of `from`, the middle of one on the middle of the other.
    const scale = first
      ? Math.min(preview.width / was.width, preview.height / was.height)
      : 1 / Math.min(was.width / preview.width, was.height / preview.height);
    const x = (was.width * scale) / preview.width;
    const y = (was.height * scale) / preview.height;
    crop = { cx: 0.5 + (cx - 0.5) * x, cy: 0.5 + (cy - 0.5) * y, w: w * x, h: h * y };
  }
  crop = settle({ crop, zoom: 1, angle: state.freeAngle }, preview).crop;
  return crop === state.crop ? state : { ...state, crop };
}
