// Geometry for the seamless split tool (docs/split-carousel-plan.md). Pure
// functions over plain rects so the interaction hook and the export path share
// one definition of "the region" and "the panels".
//
// Two coordinate frames appear here:
//  • VIEWPORT px rects — `bounds` is the photo rect on screen (zoom-free), and
//    the region rect is dragged/resized in that frame.
//  • NORMALIZED rects — fractions of the transformed photo; what the editor
//    state stores and what the export sends to the main process.

import { getAspectRatio, MIN_CROP_SIZE, resizeCropRect } from "./cropMath";
import { cropExtentForAngle } from "./imageMath";
import { panelBoundaries } from "../../../shared/splitGeometry.mjs";
import { clamp } from "../../utils/math";

// The presets are the document's (a slice's aspectKey is one of them, or custom).
export { SLICE_ASPECT_KEYS as SPLIT_ASPECT_KEYS } from "../../../shared/editDocument.mjs";
const DEFAULT_SPLIT_ASPECT_KEY = "3:4";
export const MIN_SPLIT_COUNT = 2;
export const MAX_SPLIT_COUNT = 10;

export const CUSTOM_SPLIT_ASPECT_KEY = "custom";
export const MIN_CUSTOM_ASPECT_SIDE = 1;
export const MAX_CUSTOM_ASPECT_SIDE = 100;

export function isValidCustomAspect(custom) {
  return !!custom && Number.isFinite(custom.width) && Number.isFinite(custom.height)
    && custom.width >= MIN_CUSTOM_ASPECT_SIDE && custom.height >= MIN_CUSTOM_ASPECT_SIDE
    && custom.width <= MAX_CUSTOM_ASPECT_SIDE && custom.height <= MAX_CUSTOM_ASPECT_SIDE;
}

// `custom` = { width, height } used when aspectKey is "custom" (any W:H the
// user types, like a manual crop ratio). Falls back to the default preset.
export function getSplitPanelAspect(aspectKey, custom) {
  if (aspectKey === CUSTOM_SPLIT_ASPECT_KEY) {
    return isValidCustomAspect(custom) ? custom.width / custom.height : getAspectRatio(DEFAULT_SPLIT_ASPECT_KEY, 1);
  }
  return getAspectRatio(aspectKey, 1) || getAspectRatio(DEFAULT_SPLIT_ASPECT_KEY, 1);
}

// Automatic panel count: as many panels of `panelAspect` as fit across the
// photo, or the crop, at full height, clamped to the supported range. A
// user-chosen count is clamped the same way. `slack`: how far short of one more
// panel still counts as one (CROP_COUNT_SLACK for a crop).
export function resolveSplitCount(imageWidth, imageHeight, panelAspect, count, slack = 0) {
  if (Number.isInteger(count)) return clamp(count, MIN_SPLIT_COUNT, MAX_SPLIT_COUNT);
  if (!imageWidth || !imageHeight || !panelAspect) return MIN_SPLIT_COUNT;
  const fit = (imageWidth / (imageHeight * panelAspect)) * (1 + slack);
  return clamp(Math.floor(fit), MIN_SPLIT_COUNT, MAX_SPLIT_COUNT);
}

// A crop has the shape it was given to a pixel of the screen or the preview at
// best: one that is four panels wide must not be cut into three for that.
export const CROP_COUNT_SLACK = 0.005;

// The automatic count of a region the user dragged: the one it was made with,
// whatever the crop is by now.
export function splitCountOfRegion(rect, panelAspect) {
  return clamp(Math.round(rect.width / rect.height / panelAspect), MIN_SPLIT_COUNT, MAX_SPLIT_COUNT);
}

function scaleAboutCenter(rect, factor) {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const width = rect.width * factor;
  const height = rect.height * factor;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

// Keep the region inside the photo. With a free angle the photo turns under
// the axis-aligned region about the region's centre, so what must fit is the
// region's ROTATED extent — shrink about the centre first, then shift.
export function fitSplitRect(rect, bounds, freeAngle = 0) {
  if (!rect || !bounds) return rect;
  let next = { ...rect };
  let extent = cropExtentForAngle(next, freeAngle);
  const factor = Math.min(1, bounds.width / extent.width, bounds.height / extent.height);
  if (factor < 1) {
    next = scaleAboutCenter(next, factor);
    extent = cropExtentForAngle(next, freeAngle);
  }
  let dx = 0;
  let dy = 0;
  if (extent.x < bounds.x) dx = bounds.x - extent.x;
  else if (extent.x + extent.width > bounds.x + bounds.width) dx = bounds.x + bounds.width - (extent.x + extent.width);
  if (extent.y < bounds.y) dy = bounds.y - extent.y;
  else if (extent.y + extent.height > bounds.y + bounds.height) dy = bounds.y + bounds.height - (extent.y + extent.height);
  return { x: next.x + dx, y: next.y + dy, width: next.width, height: next.height };
}

// The crop as a rect in the region's frame. One that takes the whole photo (but
// for rounding) is `bounds` itself, the very object: what is made in it then is
// made in the photo.
export function splitCropBox(normalizedCrop, bounds) {
  if (!normalizedCrop || !bounds) return bounds;
  const { x, y, width, height } = normalizedCrop;
  if ([x, y, 1 - width, 1 - height].every((gap) => Math.abs(gap) < 1e-6)) return bounds;
  return denormalizeSplitRect(normalizedCrop, bounds);
}

// The rect, its size kept, with its centre turned about the box's. The photo
// turns about the centre of whatever is cut from it, region or crop alike, so
// this is where a region lies in the crop's own upright frame. The negative
// angle puts it back.
function turnAboutBox(rect, box, angle) {
  if (!angle) return rect;
  const rad = (angle * Math.PI) / 180;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const dx = rect.x + rect.width / 2 - cx;
  const dy = rect.y + rect.height / 2 - cy;
  return {
    ...rect,
    x: cx + dx * Math.cos(rad) - dy * Math.sin(rad) - rect.width / 2,
    y: cy + dx * Math.sin(rad) + dy * Math.cos(rad) - rect.height / 2,
  };
}

// What a dragged region is reshaped in: the crop if it lies in there, else the
// photo. To 1.5 px: the 2px fitSplitRect keeps a turned region clear of the
// photo's edge can move one that fills the crop by up to 1 px each way. `cropBox`
// is splitCropBox's.
export function splitRegionBox(rect, cropBox, bounds, freeAngle = 0) {
  if (cropBox === bounds) return bounds;
  const { x, y, width, height } = turnAboutBox(rect, cropBox, freeAngle);
  const inside = x > cropBox.x - 1.5 && x + width < cropBox.x + cropBox.width + 1.5
    && y > cropBox.y - 1.5 && y + height < cropBox.y + cropBox.height + 1.5;
  return inside ? cropBox : bounds;
}

// The largest size of this shape that fits the box: its full height, or where
// that is wider than the box, its width.
function largestIn(box, aspect) {
  let height = box.height;
  let width = height * aspect;
  if (width > box.width) {
    width = box.width;
    height = width / aspect;
  }
  return { width, height };
}

// Whether a turned crop lies in the photo. The crop tool keeps it clear of the
// edge by some pixels of the preview (cropGestures.edgeOf), which can be less here
// than cropExtentForAngle's 1px a side: hence 1px more, each side.
function turnedCropFits(box, bounds, freeAngle) {
  const extent = cropExtentForAngle(box, freeAngle);
  return extent.x > bounds.x - 1 && extent.x + extent.width < bounds.x + bounds.width + 1
    && extent.y > bounds.y - 1 && extent.y + extent.height < bounds.y + bounds.height + 1;
}

// Default region: the largest that fits the box (the crop, or the whole photo),
// in its middle. At an angle the photo turns about that same middle for the crop
// and for the region, so one that fits the crop shows a part of it, and fits the
// photo where the crop does.
export function createDefaultSplitRect(box, regionAspect, freeAngle = 0, bounds = box) {
  const { width, height } = largestIn(box, regionAspect);
  const rect = {
    x: box.x + (box.width - width) / 2,
    y: box.y + (box.height - height) / 2,
    width,
    height,
  };
  if (freeAngle && box !== bounds && turnedCropFits(box, bounds, freeAngle)) return rect;
  return fitSplitRect(rect, bounds, freeAngle);
}

// Re-aim an existing region at a new aspect (panel ratio or count changed):
// keep its centre, take the largest size that fits the box (like the crop
// tool's aspect change), then fit. The box is splitRegionBox's: the crop, or
// the photo (`bounds`).
export function reshapeSplitRect(rect, box, regionAspect, freeAngle = 0, bounds = box) {
  if (!rect) return createDefaultSplitRect(box, regionAspect, freeAngle, bounds);
  const { width, height } = largestIn(box, regionAspect);
  const next = { x: rect.x + rect.width / 2 - width / 2, y: rect.y + rect.height / 2 - height / 2, width, height };
  if (box === bounds) return fitSplitRect(next, bounds, freeAngle);
  const inCrop = fitSplitRect(turnAboutBox(next, box, freeAngle), box);
  return fitSplitRect(turnAboutBox(inCrop, box, -freeAngle), bounds, freeAngle);
}

export function moveSplitRect(rect, bounds, deltaX, deltaY, freeAngle = 0) {
  return fitSplitRect({ ...rect, x: rect.x + deltaX, y: rect.y + deltaY }, bounds, freeAngle);
}

// Corner drag with the aspect locked. cropMath's fixed-aspect resize already
// anchors the opposite corner and clamps to a {width,height} box, so run it in
// bounds-local coordinates and translate back. A region made in a small crop may
// be under its minimum, which would make it jump to that, and lose its aspect
// where that is wider than the photo: such a one is resized enlarged, so that
// the minimum is the size it has.
export function resizeSplitRect(rect, handle, point, bounds, regionAspect, freeAngle = 0) {
  const scale = Math.max(1, MIN_CROP_SIZE / Math.min(rect.width, rect.height));
  const local = {
    x: (rect.x - bounds.x) * scale, y: (rect.y - bounds.y) * scale, width: rect.width * scale, height: rect.height * scale,
  };
  const localPoint = { x: (point.x - bounds.x) * scale, y: (point.y - bounds.y) * scale };
  const localBounds = { width: bounds.width * scale, height: bounds.height * scale };
  const resized = resizeCropRect(local, handle, localPoint, localBounds, regionAspect);
  return fitSplitRect(
    {
      x: resized.x / scale + bounds.x,
      y: resized.y / scale + bounds.y,
      width: resized.width / scale,
      height: resized.height / scale,
    },
    bounds,
    freeAngle,
  );
}

// Without an angle the region lies inside the photo and the clamp takes off
// float noise. With one, what lies inside is the turned region; the upright one
// of a long region may reach past the photo, and is kept (getNormalizedCrop
// does the same for the crop).
export function normalizeSplitRect(rect, bounds, freeAngle = 0) {
  if (!rect || !bounds || !bounds.width || !bounds.height) return null;
  const normalized = {
    x: (rect.x - bounds.x) / bounds.width,
    y: (rect.y - bounds.y) / bounds.height,
    width: rect.width / bounds.width,
    height: rect.height / bounds.height,
  };
  if (freeAngle) return normalized;
  for (const side of Object.keys(normalized)) normalized[side] = clamp(normalized[side], 0, 1);
  return normalized;
}

export function denormalizeSplitRect(normalized, bounds) {
  if (!normalized || !bounds) return null;
  return {
    x: bounds.x + normalized.x * bounds.width,
    y: bounds.y + normalized.y * bounds.height,
    width: normalized.width * bounds.width,
    height: normalized.height * bounds.height,
  };
}

// Seamless boundaries: cumulative rounding, so adjacent panels share an edge
// pixel-exactly (no gap, no overlap); widths differ by at most 1px. The main
// process (electron/ipc/saveFile.js) uses the identical formula.
// Lives in shared/ because the main process cuts pixels with the same
// boundaries (ipc/saveFile.js). Imported (not just forwarded) because the
// helpers below use it too; re-exported so editor code keeps one import for
// all split geometry.
export { panelBoundaries };

// One side of the region in whole pixels of a raster `size` long. Rounding puts
// no part of it outside; one that reaches past a turned photo does so here too.
function toPixels(start, length, size) {
  const at = Math.round(start * size);
  const pixels = Math.max(1, Math.round(length * size));
  if (start < -1e-6 || start + length > 1 + 1e-6) return [at, pixels];
  const from = Math.max(0, at);
  return [from, Math.min(Math.round(size) - from, pixels)];
}

// The region as a pixel rect of a W×H raster, rounded like the sharp path.
export function regionToPixels(normalized, sourceWidth, sourceHeight) {
  const [x, width] = toPixels(normalized.x, normalized.width, sourceWidth);
  const [y, height] = toPixels(normalized.y, normalized.height, sourceHeight);
  return { x, y, width, height };
}

// The N panel rects, in pixels of a W×H raster (source or preview).
export function splitRectToPanels(normalized, count, sourceWidth, sourceHeight) {
  if (!normalized || !count) return [];
  const region = regionToPixels(normalized, sourceWidth, sourceHeight);
  const bounds = panelBoundaries(region.width, count);
  const panels = [];
  for (let i = 0; i < count; i++) {
    panels.push({
      x: region.x + bounds[i],
      y: region.y,
      width: bounds[i + 1] - bounds[i],
      height: region.height,
    });
  }
  return panels;
}
