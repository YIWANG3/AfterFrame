// The sharp raster of what the crop keeps (render/roiRaster.js), for the tools that
// show what is saved, in a frame or without: when there is one to make, and which
// one is the picture's. EditorOverlay lays it over the preview; in a frame the photo
// is drawn from it (useStageDraft). useLutTool grades it.
//
// Nothing is made while the crop or the view is moving, nor while the pointer holds
// either (`busy`): one is made once they have been still for a moment, and is not
// drawn if they move again while the photo decodes. Until then the preview is what
// is seen, or the raster there was, if the crop is still inside it. Panning the view
// or turning the photo makes nothing: the raster only goes somewhere else on screen.

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { decodeWithin, getSourceDimensions } from "../render/canvasHelpers";
import { createRoiStore, planRoi, renderRoi, roiCovers, roiServes } from "../render/roiRaster";

const SETTLE_MS = 150;

// `active`: the tool shows what is saved. `source` is the decoded photo,
// `previewSource` the preview made of it, `geometry` the photo's as the raster is cut
// (render/editOf.js clampedGeometry), the same object for as long as it says the same;
// `viewTransform` only says that the view moves.
//
// → { roi, frames }
//   roi     what stands in for the preview, the same object for as long as it is the
//           same pixels: { source, store, key, box, scale, size, canvas }, or null.
//           The store is for the copies made of it (graded by a LUT: useLutTool,
//           which also pins what is in use); it ends with the photo, and releases
//           all of them.
//   frames  the photo's geometry (shared/editGeometry.mjs), null unless active
//   kept    the last raster made of this photo, as `roi` is, whether active or not: the
//           split tool draws from it where it covers the content and is dense enough
//           (useSplitPicture). Null where there is none, or it has been let go of
export function useRoiRaster({ open, active, busy, source, previewSource, viewTransform, geometry }) {
  const frames = useMemo(() => {
    if (!active || !source) return null;
    const { width, height } = getSourceDimensions(source);
    if (!width || !height) return null;
    return makeFrames(geometry, { s1: { w: width, h: height } });
  }, [active, source, geometry]);
  const plan = useMemo(
    () => (frames && previewSource ? planRoi({ source, frames, previewScale: previewSource.width / frames.s1.w }) : null),
    [frames, source, previewSource],
  );

  // One store per photo opened, and per preview of it (another where the canvases were lost,
  // graphicsLoss.js: the rasters are blank then): made and cleared by the same effect.
  const storeRef = useRef(null);
  const [made, setMade] = useState(null);
  useLayoutEffect(() => {
    if (!open || !source) return undefined;
    const store = createRoiStore();
    storeRef.current = store;
    return () => {
      storeRef.current = null;
      store.clear();
      setMade(null);
    };
  }, [open, source, previewSource]);

  const roi = plan && made?.source === source && roiCovers(made, frames) ? made : null;
  const missing = plan && !(roi && roiServes(roi, plan)) ? plan : null;

  useLayoutEffect(() => {
    const store = storeRef.current;
    if (!missing || !store) return undefined;
    const show = (canvas) => setMade({ ...missing, source, store, canvas });
    const before = store.get(missing.key); // an undo back to another crop
    if (before) {
      show(before);
      return undefined;
    }
    if (busy) return undefined;
    let still = true; // until any of what this effect goes by changes
    const make = async () => {
      try {
        // The draw would decode it on the main thread.
        await decodeWithin(source, "roi");
        if (still) show(store.put(missing.key, renderRoi(source, missing)));
      } catch (error) {
        console.warn("[roi] not drawn:", error?.message || error); // the preview stays
      }
    };
    const timer = setTimeout(make, SETTLE_MS);
    return () => {
      still = false;
      clearTimeout(timer);
    };
  }, [open, missing, busy, viewTransform, source]);

  const kept = made?.source === source && made.canvas?.width > 0 ? made : null;
  return { roi, frames, kept };
}
