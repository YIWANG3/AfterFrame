// The crop as the editor kept it until its state had it in fractions of the photo: a
// box, a zoom and a pan in the pixels of the stage ({ cropRect, imageZoom,
// imageOffsetX, imageOffsetY }). As it was, for the tests only: the gestures of
// cropGestures.js are compared with it. Goes once they are meant to differ
// (docs/edit-document.md, section 8.13).

import {
  constrainCrop, d4Compose, d4Invert, d4MapNorm, d4SwapsAxes, d4Dims, d4FromLegacy,
  geometryFromLegacy, legacyFromGeometry, turnGeometry,
} from "../../../../../shared/editGeometry.mjs";
import { clamp } from "../../../../utils/math";
import { createCenteredCrop, getAspectRatio, MIN_CROP_SIZE } from "../../cropMath";
import { getBasePlacement, getImageRect, MAX_IMAGE_ZOOM } from "../../imageMath";

// The photo turns under the axis-aligned crop box about the box's centre, so
// the box, seen from the photo, is a rectangle rotated by -angle. Its bounding
// box (same centre) is what must stay inside the photo — otherwise a corner of
// the crop pokes past the photo's edge and exports transparent. Angle 0 → the
// box itself.
function cropExtentForAngle(cropRect, freeAngle = 0) {
  if (!cropRect) return null;
  if (!freeAngle) return cropRect;
  const rad = (freeAngle * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  // +2px: with the extent touching the photo edge exactly, the two touching
  // corners sample half-outside and export a transparent pixel or two.
  const width = cropRect.width * c + cropRect.height * s + 2;
  const height = cropRect.width * s + cropRect.height * c + 2;
  return {
    x: cropRect.x + cropRect.width / 2 - width / 2,
    y: cropRect.y + cropRect.height / 2 - height / 2,
    width,
    height,
  };
}

export function getNormalizedCrop(state, imageRect) {
  const cropRect = state?.cropRect;
  if (!cropRect || !imageRect) return null;
  const x = (cropRect.x - imageRect.x) / imageRect.width;
  const y = (cropRect.y - imageRect.y) / imageRect.height;
  const width = cropRect.width / imageRect.width;
  const height = cropRect.height / imageRect.height;
  if (state.freeAngle) return { x, y, width, height };
  return { x: clamp(x, 0, 1), y: clamp(y, 0, 1), width: clamp(width, 0, 1), height: clamp(height, 0, 1) };
}

export function getMinZoomForCrop(cropRect, transformedPreview, placement, freeAngle = 0) {
  if (!cropRect || !transformedPreview || !placement) return 0;
  const extent = cropExtentForAngle(cropRect, freeAngle);
  return Math.max(
    extent.width / (transformedPreview.width * placement.fitScale),
    extent.height / (transformedPreview.height * placement.fitScale),
  );
}

export function clampImagePlacement(state, transformedPreview, placement) {
  if (!state.cropRect || !transformedPreview || !placement) return state;
  const minZoom = getMinZoomForCrop(state.cropRect, transformedPreview, placement, state.freeAngle);
  const imageZoom = clamp(state.imageZoom, minZoom, MAX_IMAGE_ZOOM);
  const width = transformedPreview.width * placement.fitScale * imageZoom;
  const height = transformedPreview.height * placement.fitScale * imageZoom;
  // Clamp the photo's offset against the rotated box's extent, not the box.
  const box = cropExtentForAngle(state.cropRect, state.freeAngle);
  const minOffsetX = box.x + box.width - (placement.centerX + width / 2);
  const maxOffsetX = box.x - (placement.centerX - width / 2);
  const minOffsetY = box.y + box.height - (placement.centerY + height / 2);
  const maxOffsetY = box.y - (placement.centerY - height / 2);
  return {
    ...state,
    imageZoom,
    imageOffsetX: clamp(state.imageOffsetX, minOffsetX, maxOffsetX),
    imageOffsetY: clamp(state.imageOffsetY, minOffsetY, maxOffsetY),
  };
}

// The photo as the state turns it: its orientation, size and place in the stage.
function turnedPhoto(state, sourceSize, viewportSize) {
  const orient = d4FromLegacy(state);
  const { w, h } = d4Dims(orient, sourceSize.width, sourceSize.height);
  const size = { width: w, height: h };
  return { orient, size, placement: getBasePlacement(viewportSize, size) };
}

// How much to scale the workspace (box and photo alike) to show a box that a
// quarter turn has just laid on its side: down, to keep one that grew past the
// stage in it; up, if there is room, to keep one at the resize minimum.
function refitFactor({ width, height }, imageZoom, viewportSize) {
  const fit = getBasePlacement(viewportSize, { width, height }).fitScale;
  if (fit < 0.999) return fit;
  if (fit < 1.001) return 1; // a box that just fits, whatever the rounding
  return Math.max(1, Math.min(fit, MIN_CROP_SIZE / Math.min(width, height), MAX_IMAGE_ZOOM / imageZoom));
}

// The state with a turn or mirror (`patch`) applied and the crop put back to a
// centred one, as large as the photo, with the zoom and the pan. For a photo in a
// frame: its layers do not follow a turn yet (D4), and one over a kept crop could
// end up outside it and missing from the saved file.
export function centreCrop(state, patch, sourceSize, viewportSize) {
  const next = { ...state, ...patch, imageZoom: 1, imageOffsetX: 0, imageOffsetY: 0 };
  const { size, placement } = turnedPhoto(next, sourceSize, viewportSize);
  const photo = getImageRect(next, size, placement);
  const aspect = getAspectRatio(next.aspectKey, photo.width / photo.height);
  return { ...next, cropRect: createCenteredCrop(photo.width, photo.height, aspect, placement.centerX, placement.centerY) };
}

// The state with a turn or mirror (`patch`) applied and the crop box kept: the
// box goes with the part of the photo under it, and a quarter turn swaps its
// ratio (3:2 becomes 2:3). What the patch does to the photo, or to the free
// angle, is its own affair; a box that no longer fits the photo at that angle
// shrinks about its centre. The zoom stays, unless the turned box has to be
// refitted to the stage.
export function transformCrop(state, patch, sourceSize, viewportSize) {
  const next = { ...state, ...patch };
  const from = turnedPhoto(state, sourceSize, viewportSize);
  const to = turnedPhoto(next, sourceSize, viewportSize);
  const turn = d4Compose(to.orient, d4Invert(from.orient)); // of what was on screen
  const swaps = d4SwapsAxes(turn);
  const before = geometryFromLegacy({
    ...state, normalizedCrop: getNormalizedCrop(state, getImageRect(state, from.size, from.placement)),
  });
  const [cx, cy] = d4MapNorm(turn, before.crop.cx, before.crop.cy);
  const { crop } = constrainCrop(
    { angle: next.freeAngle, crop: { cx, cy, w: swaps ? before.crop.h : before.crop.w, h: swaps ? before.crop.w : before.crop.h } },
    { w: to.size.width, h: to.size.height },
  );

  const photo = getImageRect(next, to.size, to.placement);
  const box = { width: crop.w * photo.width, height: crop.h * photo.height };
  const k = swaps ? refitFactor(box, next.imageZoom, viewportSize) : 1;
  const width = box.width * k;
  const height = box.height * k;
  return clampImagePlacement({
    ...next,
    // 2.35:1 on its side is no preset but a ratio of its own.
    aspectKey: swaps ? legacyFromGeometry(turnGeometry(before, 1)).aspectKey : next.aspectKey,
    imageZoom: next.imageZoom * k,
    imageOffsetX: (0.5 - crop.cx) * photo.width * k,
    imageOffsetY: (0.5 - crop.cy) * photo.height * k,
    cropRect: { x: to.placement.centerX - width / 2, y: to.placement.centerY - height / 2, width, height },
  }, to.size, to.placement);
}
