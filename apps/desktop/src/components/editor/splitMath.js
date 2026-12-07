// Geometry for the split tool (docs/split-carousel-plan.md): the panels' ratio and
// count, and the region dragged on the artboard's box on screen. Pure functions over
// plain rects. The region itself, its count and its panels in pixels are the
// artboard's slices (doc/slices.js), which the export cuts by too.
//
// Two coordinate frames appear here:
//  • VIEWPORT px rects — `bounds` is the artboard's box on screen, and the region
//    rect is dragged/resized in that frame.
//  • NORMALIZED rects — fractions of the artboard, as the slices store them.

import { getAspectRatio, MIN_CROP_SIZE, resizeCropRect } from "./cropMath";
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

// Keep the region inside the artboard: shrink about the centre first, then shift.
export function fitSplitRect(rect, bounds) {
  if (!rect || !bounds) return rect;
  const factor = Math.min(1, bounds.width / rect.width, bounds.height / rect.height);
  const next = factor < 1 ? scaleAboutCenter(rect, factor) : { ...rect };
  const x = clamp(next.x, bounds.x, bounds.x + bounds.width - next.width);
  const y = clamp(next.y, bounds.y, bounds.y + bounds.height - next.height);
  return { x, y, width: next.width, height: next.height };
}

export function moveSplitRect(rect, bounds, deltaX, deltaY) {
  return fitSplitRect({ ...rect, x: rect.x + deltaX, y: rect.y + deltaY }, bounds);
}

// Corner drag with the aspect locked. cropMath's fixed-aspect resize already
// anchors the opposite corner and clamps to a {width,height} box, so run it in
// bounds-local coordinates and translate back. A region made in a small crop may
// be under its minimum, which would make it jump to that, and lose its aspect
// where that is wider than the artboard: such a one is resized enlarged, so that
// the minimum is the size it has.
export function resizeSplitRect(rect, handle, point, bounds, regionAspect) {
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
  );
}

// The region lies inside the artboard; the clamp takes off float noise.
export function normalizeSplitRect(rect, bounds) {
  if (!rect || !bounds || !bounds.width || !bounds.height) return null;
  const normalized = {
    x: (rect.x - bounds.x) / bounds.width,
    y: (rect.y - bounds.y) / bounds.height,
    width: rect.width / bounds.width,
    height: rect.height / bounds.height,
  };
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

/** What each panel is, in whole pixels: "1080 × 1440", or "1080–1081 × 1440" where the
 *  widths differ by the pixel the rounding gives one; null without panels. The panel's
 *  readout, the header's and the export's. */
export function panelSizeLabel(windows) {
  if (!windows?.length) return null;
  const widths = windows.map(({ width }) => width);
  const [least, most] = [Math.min(...widths), Math.max(...widths)];
  return `${least === most ? least : `${least}–${most}`} × ${windows[0].height}`;
}

// Seamless boundaries: cumulative rounding, so adjacent panels share an edge
// pixel-exactly (no gap, no overlap); widths differ by at most 1px. Lives in
// shared/ because the main process cuts pixels with the same boundaries
// (electron/ipc/saveFile.js); re-exported so editor code keeps one import for
// all split geometry.
export { panelBoundaries } from "../../../shared/splitGeometry.mjs";
