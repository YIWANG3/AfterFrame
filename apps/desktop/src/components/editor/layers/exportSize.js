// The size the edit is saved at, for the artboard's row: the render plan's whole pixels
// (render/renderPlan.js, latticeOf), of the photo's pixels. Without them, the artboard's size
// in R times the export's px to the R (doc/layout.js, exportScaleOf).

import { exportScaleOf } from "../doc/layout";
import { exportPixelsOf } from "../render/renderPlan";

/**
 * @param doc the edit's document; layout: doc/layout.js's of it
 * @param s1 { w, h }: the photo's own pixels (the rendition edited), or null
 * → "6000 × 4000", or null where it is not known
 */
export function exportSizeOf(doc, layout, s1) {
  if (!layout?.size) return null;
  const saved = exportPixelsOf(doc, layout, s1);
  if (saved) return `${saved.w} × ${saved.h}`;
  const pxPerR = exportScaleOf(doc, layout, s1);
  if (!pxPerR) return null;
  return `${Math.round(layout.size.w * pxPerR)} × ${Math.round(layout.size.h * pxPerR)}`;
}
