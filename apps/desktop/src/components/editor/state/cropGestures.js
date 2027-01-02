// The crop tool's gestures, as functions of what they start from:
//   { crop, zoom, angle }
//     crop   the box as the photo's geometry has it, { cx, cy, w, h } of the turned photo
//     zoom   of the crop tool's view: box and photo alike, 1 is the photo fitted to
//            the stage. Not an edit
//     angle  the free angle, the photo turned under the box about its centre
// and giving back the same, or `start` itself when nothing changed.
//
// The edit is in no window's pixels: only what a pointer says is (`placement`, where
// getBasePlacement puts the photo now), so a gesture without one comes out the same,
// to the bit, in every window. `preview` is the turned photo's { width, height }.

import { constrainCrop, cropExtent, d4Dims, d4SwapsAxes } from "../../../../shared/editGeometry.mjs";
import { clamp } from "../../../utils/math";
import { createCenteredCrop, getAspectRatio, MAX_FREE_ANGLE, MIN_CROP_SIZE, MIN_FREE_ANGLE, symmetricResize } from "../cropMath";
import { scaledCrop, scaledOnPhoto, shapeChange } from "../doc/carriedCrop";
import { sameCrop } from "../doc/same";
import { getBasePlacement, MAX_IMAGE_ZOOM, MIN_IMAGE_ZOOM } from "../imageMath";

// What a gesture starts from, of the photo's geometry and the crop tool's view.
export const editOf = ({ crop, angle }, { zoom }) => ({ crop, zoom, angle });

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
    angle,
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

// The edge of a gesture at this angle: none of an upright box, which is cut in whole pixels.
const edgeAt = (angle, preview) => (angle ? edgeOf(preview) : 0);

// What of the photo has to be inside it: the box around the box as the photo sees it.
function extentOf({ width, height }, angle) {
  const { w, h } = cropExtent({ cx: 0, cy: 0, w: width, h: height }, angle);
  return { width: w, height: h };
}

// The zoom from which the photo holds a box of this size (at HOME), `edge` px clear of it.
function minZoomFor(box, angle, preview, edge = edgeAt(angle, preview)) {
  const extent = extentOf(box, angle);
  return Math.max(extent.width / (preview.width - 2 * edge), extent.height / (preview.height - 2 * edge));
}

// The photo zoomed and pushed until the box is inside it (at HOME), `edge` px clear of it.
function clampPx(px, preview, edge = edgeAt(px.angle, preview)) {
  const { angle } = px;
  let box = px.cropRect;
  let min = minZoomFor(box, angle, preview, edge);
  // It zooms in no further: the box gives way.
  if (min > MAX_IMAGE_ZOOM) {
    box = boxAround(HOME, (box.width * MAX_IMAGE_ZOOM) / min, (box.height * MAX_IMAGE_ZOOM) / min);
    min = MAX_IMAGE_ZOOM;
  }
  const imageZoom = clamp(px.imageZoom, min, MAX_IMAGE_ZOOM);
  const extent = extentOf(box, angle);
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
  const same = sameCrop(crop, start.crop);
  return same && zoom === start.zoom ? start : { ...start, crop: same ? start.crop : crop, zoom };
}

// A crop made without a gesture, held inside the photo.
export const settle = (edit, preview) => land(edit, screenCrop(edit, preview, HOME), preview);

// ── Gestures ─────────────────────────────────────────────────────────────────

// The photo moved under the box by these screen pixels. The box keeps its size.
export function panCrop(start, dx, dy, preview, { fitScale }) {
  const px = screenCrop(start, preview, HOME);
  return land(start, { ...px, imageOffsetX: px.imageOffsetX + dx / fitScale, imageOffsetY: px.imageOffsetY + dy / fitScale }, preview);
}

// A handle ("n", "se", …) pulled to `point`. The box grows about the middle of the
// stage, the photo going with it so that the opposite edge stays where it is on it,
// and zoomed in when it does not fill the box any more. The ratio it is held to is the
// geometry's.
export function resizeCrop(start, handle, point, { aspect, customAspect }, preview, placement) {
  const { cropRect } = screenCrop(start, preview, placement);
  const rect = symmetricResize(cropRect, handle, point, getAspectRatio(aspect, cropRect.width / cropRect.height, customAspect));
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

// The ruler: the photo turned under the box, and zoomed in if it does not hold it then. Back
// upright the angle is 0, not -0, as a document has it.
export function straighten(start, angle, preview) {
  const to = { ...start, angle: clamp(angle, MIN_FREE_ANGLE, MAX_FREE_ANGLE) + 0 };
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

// The preview's size as a geometry has it turned, of its size as it is not.
export function turnedSize({ orient }, source) {
  const { w, h } = d4Dims(orient, source.width, source.height);
  return { width: w, height: h };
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

// What a turn or a mirror of what is on screen comes to: `turned` is turnGeometry's or
// mirrorGeometry's of `geometry`, whose crop box goes with the part of the photo under
// it. The zoom stays, unless the box has been laid on its side and has to be refitted
// to the stage. A crop that may leave the photo (`overflow`, an agent's) is the same crop,
// turned: turned back it is the one it was. `source` is the preview's size as it is not turned.
export function turnEdit({ geometry, zoom }, turned, source, viewport) {
  const preview = turnedSize(turned, source);
  // Inside the photo, as every gesture leaves it. What no gesture made need not be.
  const { crop } = turned.overflow ? turned : constrainCrop(turned, { w: preview.width, h: preview.height });
  const { cropRect } = screenCrop({ crop, zoom }, preview, getBasePlacement(viewport, preview));
  const swaps = d4SwapsAxes(turned.orient) !== d4SwapsAxes(geometry.orient);
  const refit = swaps ? refitFactor(cropRect, zoom, viewport) : 1;
  // Multiplied back, the factor up to the largest zoom can be a bit past it.
  const nearer = Math.min(zoom * refit, MAX_IMAGE_ZOOM);
  if (turned.overflow) return { geometry: turned, zoom: nearer };
  const to = settle({ crop, zoom: nearer, angle: turned.angle }, preview);
  return { geometry: to.crop === turned.crop ? turned : { ...turned, crop: to.crop }, zoom: to.zoom };
}

// ── Another rendition of the photo (doc/carriedCrop.js) ──────────────────────

// The geometry with its crop over the same of the picture in another rendition of it,
// whose preview is `to` and not `from` (neither turned): a RAW's own render can be of
// another shape than the camera's JPEG, and fractions of the one are not those of the
// other. It is held inside the photo, but one that may leave it (`overflow`, an agent's),
// which no one has touched. `preview`: where `to` is the picture at its full size.
export function carryCrop(geometry, from, to, first, preview = to) {
  // Of the picture as it is not turned, as for what is attached to it: worked out turned, they
  // could be another float.
  const change = shapeChange(from, to, first);
  let { crop } = geometry;
  if (change) crop = scaledCrop(crop, d4SwapsAxes(geometry.orient) ? [change[1], change[0]] : change);
  // Of the same shape too: at an angle it can still reach past the edge.
  if (!geometry.overflow) crop = settle({ crop, zoom: 1, angle: geometry.angle }, turnedSize(geometry, preview)).crop;
  return crop === geometry.crop ? geometry : { ...geometry, crop };
}

// And what is attached to the photo, with it: a function of a node, which is made another
// only once, so that the steps go on sharing it.
export function carriedNodes(from, to, first) {
  const change = shapeChange(from, to, first);
  if (!change) return (node) => node;
  const made = new WeakMap();
  return (node) => {
    if (!node.anchor) return node; // a wash covers the photo, whatever its shape
    if (!made.has(node)) made.set(node, { ...node, ...scaledOnPhoto(node, change) });
    return made.get(node);
  };
}

/**
 * An edit that was saved on a RAW's render of another shape than the picture of the RAW there is
 * here, over the same of that one: for editHistory.open.
 * @param {number} s1Aspect  what the edit says of the shape it was on
 * @param {{ w, h }} s1  the picture there is here at its full size, as the edit will say of it:
 *   a preview's sides are whole px, so that the way back would be by other factors
 * @param {{ width, height }} preview  its preview, not turned, which the crop is held inside
 * @param {boolean} isJpeg  it is the camera's JPEG, all of which is in a render. Of two
 *   renders it is not known which has all of the other. The squarer one is taken to have it: a
 *   sensor is 3:2 or 4:3, and what a camera cuts from it is mostly longer. That makes the way
 *   back the same way, so that an edit that goes from one computer to the other and back is
 *   where it was
 * @returns {{ mapGeometry, mapNode, by }}  as mapHistory's
 */
export function carriedFromRender(s1Aspect, s1, preview, { isJpeg }) {
  const [from, to] = [{ width: s1Aspect, height: 1 }, { width: s1.w, height: s1.h }];
  const lengthOf = ({ width, height }) => Math.max(width / height, height / width);
  const longer = lengthOf(from) / lengthOf(to) - 1;
  // As long as each other, the one on its side: the wide one, either way.
  const first = !isJpeg && (Math.abs(longer) < 1e-9 ? from.width > from.height : longer > 0);
  return {
    mapGeometry: (geometry) => carryCrop(geometry, from, to, first, preview),
    mapNode: carriedNodes(from, to, first),
    by: shapeChange(from, to, first) ?? [1, 1],
  };
}
