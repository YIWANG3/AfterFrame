// The sizes in the header, after the file's name: of what is saved, and in Crop and Split of
// the photo and what is cut of it.

import { panelSizeLabel } from "../splitMath";

// Split: the artboard at the photo's own size, which the panels are cut at whatever
// the export's size (D5), and each panel in its whole pixels.
function splitDims({ board, isNative, windows, count }, dims, t) {
  if (!board) return `· ${dims}`;
  const whole = `${isNative ? "" : `${t("artboard.exportNative")} `}${board.w} × ${board.h}`;
  const panels = panelSizeLabel(windows);
  return panels ? `· ${whole} · ${t("overlay.tools.split")} ${count} × ${panels}` : `· ${whole}`;
}

function cropDims({ added, photo, imageRect, cropRect, crop }, dims, t) {
  if (added) return `· ${t("overlay.tools.crop")} ${[added.w, added.h].map(Math.round).join(" × ")}`;
  // The free angle is a rotation about the crop's centre and does not change the scale.
  const scale = imageRect && photo.width / imageRect.width;
  const box = scale ? [cropRect.width * scale, cropRect.height * scale] : [crop.w * photo.width, crop.h * photo.height];
  return `· ${dims} · ${t("overlay.tools.crop")} ${box.map(Math.round).join(" × ")}`;
}

/**
 * @param {object} options
 *   mode: useRightCard's; s1: the photo's own size; exportSize: what is saved, in words
 *     (layers/exportSize.js), or null
 *   split: { board: the artboard at the photo's own size, isNative: it is exported at that size
 *     too, windows, count: useSplitTool's }
 *   crop: { added: what is kept of the added picture that is cropped, or null; photo: the photo
 *     as Crop turns it, { width, height }; imageRect: all of it on the stage, or null; cropRect:
 *     what is kept, there; crop: what is kept, in fractions }
 *   t
 */
export function dimsLabelOf({ mode, s1, exportSize, split, crop, t }) {
  const dims = `${s1.w} × ${s1.h}`;
  if (mode === "split") return splitDims(split, dims, t);
  // Crop and Split are of the photo; Properties of what is saved.
  if (mode !== "crop") return `· ${exportSize ?? dims}`;
  return cropDims(crop, dims, t);
}
