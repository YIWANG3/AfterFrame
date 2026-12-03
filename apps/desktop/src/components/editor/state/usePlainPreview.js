// The content as it is seen, cut, straightened and graded (render/plainPreview.js),
// for the frame's preview, its colours, the template thumbnails and whatever asks
// how light the photo is.

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPlainCache, planPlain } from "../render/plainPreview";
import { previewContent, previewContentRect } from "../render/renderContent";

// `base` is the turned preview; `graded`, `gradedId`, `gradedBytes`, `strength`,
// `lutShown`, `gradeCurrent` and `gradedRoi` are useLutTool's, `roi` and `frames`
// useRoiRaster's; the rest is the edit.
//
// → key         what get() is of; null without a picture
//   layoutKey   the same for layoutPlain: it stays while the sharp raster comes and goes
//   tier        "roi" | "preview" | null
//   lutId       the LUT it is under, null for none
//   ready       there is a picture, and it is under the LUT that is chosen
//   get()       the plain preview, for drawing at once: not to be kept nor drawn on.
//               Null without a picture
//   palette()   the colours a background takes from it, null without a picture
//   layoutPlain(base, crop, freeAngle)
//               the plain preview of a turned preview the caller has, always of the
//               preview's own pixels, in a canvas that is the caller's. What is laid
//               out on it must not move with the sharp raster, and an await may not
//               leave it released. Graded only if what is graded now is that preview
//
// The functions stay the same ones, and go by the latest render: after an await too.
export function usePlainPreview({
  open, base, graded = null, gradedId = null, gradedBytes = null, strength = 1, lutShown = false, gradeCurrent = true,
  crop = null, freeAngle = 0, roi = null, gradedRoi = null, frames = null,
}) {
  const plan = open
    ? planPlain({ base, graded, gradedId, gradedBytes, strength, lutShown, crop, freeAngle, roi, gradedRoi, frames })
    : null;
  // While rendering, not in an effect: the frame's canvas asks in a layout effect of
  // its own, which comes before its parents'.
  const latest = useRef(null);
  latest.current = { plan, base, graded: plan?.preview.graded ? graded : null, strength };

  // Let go of with the picture, and in use again with the next.
  const [cache] = useState(() => createPlainCache());
  useLayoutEffect(() => () => cache.clear(), [cache, open, base]);

  const get = useCallback(() => {
    const { plan: now } = latest.current;
    return now && cache.content(now);
  }, [cache]);
  const palette = useCallback(() => {
    const { plan: now } = latest.current;
    return now && cache.palette(now);
  }, [cache]);
  const layoutPlain = useCallback((source, sourceCrop = null, angle = 0) => {
    if (!source) return null;
    const { base: shown, graded: shownGraded, strength: at } = latest.current;
    return previewContent({
      base: source,
      graded: source === shown ? shownGraded : null,
      strength: at,
      rect: previewContentRect(sourceCrop, source.width, source.height, angle),
      freeAngle: angle,
    });
  }, []);

  return {
    key: plan?.key ?? null,
    layoutKey: plan?.layoutKey ?? null,
    tier: plan?.tier ?? null,
    lutId: plan?.lutId ?? null,
    ready: !!plan && gradeCurrent,
    get, palette, layoutPlain,
  };
}
