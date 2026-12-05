// The size the edit is saved at, for the artboard's row: the artboard's size in R times
// the export's px to the R (doc/layout.js, scaleOf). The layout knows that px only when it
// was laid out with the photo's pixels, which it is not while nothing but the photo is on
// the artboard (useLayoutEnv): then it is worked out here as the layout would, of the
// photo as it is cropped and turned, without a camera, which takes a template.

import { makeFrames, rasterize } from "../../../../shared/editGeometry.mjs";
import { boardOf } from "../doc/commands";

/**
 * @param doc the edit's document; layout: doc/layout.js's of it
 * @param s1 { w, h }: the photo's own pixels (the rendition edited), or null
 * → "6000 × 4000", or null where it is not known
 */
export function exportSizeOf(doc, layout, s1) {
  if (!layout?.size) return null;
  let pxPerR = layout.pxPerR ?? null;
  if (!pxPerR && s1?.w > 0 && s1?.h > 0) {
    const board = boardOf(doc);
    const driver = board.children.find(({ id }) => id === board.driver);
    if (driver?.geometry) {
      const saved = rasterize(makeFrames(driver.geometry, { s1 }), 1).size;
      const { mode, k } = board.export.scale;
      pxPerR = Math.min(saved.w, saved.h) * (mode === "factor" ? k : 1);
    }
  }
  if (!pxPerR) return null;
  return `${Math.round(layout.size.w * pxPerR)} × ${Math.round(layout.size.h * pxPerR)}`;
}
