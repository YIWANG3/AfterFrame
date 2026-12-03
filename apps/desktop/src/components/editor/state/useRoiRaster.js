// The sharp raster of what the crop keeps (render/roiRaster.js), for the tools that
// show the crop through a window: when there is one to make, and which one is the
// picture's. EditorOverlay lays it over the preview, useLutTool grades it.
//
// Nothing is made while the crop or the view is moving, nor while the pointer holds
// either (`busy`): one is made once they have been still for a moment, and until
// then the preview is what is seen, or the raster there was, if the crop is still
// inside it. Panning the view or turning the photo makes nothing: the raster only
// goes somewhere else on screen.

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { decodeWithin, getSourceDimensions } from "../render/canvasHelpers";
import { createRoiStore, planRoi, renderRoi, roiCovers, roiServes } from "../render/roiRaster";

const SETTLE_MS = 150;

// `active`: the photo is shown through the crop's window. `source` is the decoded
// photo, `previewSource` the preview made of it; the rest is the edit, and
// `viewTransform` only says that the view moves.
//
// → { roi, frames }
//   roi     what to lay over the preview, the same object for as long as it is the
//           same pixels: { source, store, key, box, scale, size, canvas }, or null.
//           The store is for the copies made of it (graded by a LUT); it ends with
//           the photo, and releases all of them.
//   frames  the photo's geometry (shared/editGeometry.mjs), null unless active
export function useRoiRaster({
  open, active, busy, source, previewSource, viewTransform,
  quarterTurns, flipX, flipY, freeAngle, normalizedCrop,
}) {
  const frames = useMemo(() => {
    if (!active || !source) return null;
    const { width, height } = getSourceDimensions(source);
    if (!width || !height) return null;
    return makeFrames(
      geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop }),
      { s1: { w: width, h: height } },
    );
  }, [active, source, quarterTurns, flipX, flipY, freeAngle, normalizedCrop]);
  const plan = useMemo(
    () => (frames && previewSource ? planRoi({ source, frames, previewScale: previewSource.width / frames.s1.w }) : null),
    [frames, source, previewSource],
  );

  // One store per photo opened: made and cleared by the same effect.
  const storeRef = useRef(null);
  const makingRef = useRef(null); // the key of the one being made
  const [made, setMade] = useState(null);
  useLayoutEffect(() => {
    if (!open || !source) return undefined;
    const store = createRoiStore();
    storeRef.current = store;
    return () => {
      storeRef.current = null;
      makingRef.current = null;
      store.clear();
      setMade(null);
    };
  }, [open, source]);

  const roi = plan && made?.source === source && roiCovers(made, frames) ? made : null;
  const missing = plan && !(roi && roiServes(roi, plan)) ? plan : null;
  // What a raster being made may still be wanted as, once its photo has decoded.
  const wantedRef = useRef(null);
  wantedRef.current = missing && !busy ? missing.key : null;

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
    const make = async () => {
      const { key } = missing;
      if (makingRef.current === key) return;
      makingRef.current = key;
      try {
        // The draw would decode it on the main thread.
        await decodeWithin(source, "roi");
        if (wantedRef.current !== key || storeRef.current !== store) return;
        show(store.put(key, renderRoi(source, missing)));
      } catch (error) {
        console.warn("[roi] not drawn:", error?.message || error); // the preview stays
      } finally {
        if (makingRef.current === key) makingRef.current = null;
      }
    };
    const timer = setTimeout(make, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [missing, busy, viewTransform, source]);

  return { roi, frames };
}
