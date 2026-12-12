// The plain preview: the content as it is seen, cut, straightened and graded, with
// no margins and no layers. The frame's preview is drawn from it, as the saved frame
// is from renderContent's. It is cut out of what the editor has on screen already:
// the sharp raster of the crop (roiRaster.js) where that stands in for the preview,
// the preview otherwise.
//
// Pure: no React. state/usePlainPreview.js keeps one for the editor.

import { cutRotatedCrop, releaseCanvasImage } from "./canvasHelpers";
import { mixedPalette } from "./frameBackdrop";
import { mixContent, previewContentRect, previewCutRect } from "./renderContent";
import { createRoiStore, paintRoi, roiContentRect, roiPaint, sourceId } from "./roiRaster";

const MAX_CUT_BYTES = 64 * 1024 * 1024; // two at their largest, graded and not

// What the photo is seen from: the raster as long as it is graded as the preview is,
// the preview wherever there is none.
//   roi       the raster, or null
//   lutId     the LUT the preview is shown under, or null
//   gradedRoi the raster's copy graded by a LUT, { id }, or null
export function pickTier({ roi, lutId = null, gradedRoi = null }) {
  if (!roi) return "preview";
  return lutId === null || gradedRoi?.id === lutId ? "roi" : "preview";
}

// A cut of a raster as a key, which says what the pixels are, and what makes it.
// `from` is the canvas it is cut out of.
const part = (key, from, cut) => ({ key, from, cut });

function previewParts({ base, graded, grade, crop, freeAngle }) {
  const rect = previewContentRect(crop, base.width, base.height, freeAngle);
  const key = [sourceId(base), Object.values(rect).join(), freeAngle].join("|");
  return {
    base: part(key, base, () => cutRotatedCrop(base, rect, freeAngle)),
    graded: grade && part(`${key}|${grade}`, graded, () => cutRotatedCrop(graded, rect, freeAngle)),
  };
}

function roiParts({ roi, gradedRoi, grade, frames, crop, freeAngle }) {
  const { q, flop } = frames.orient;
  const { w, h } = roiPaint(frames, roi).size;
  const rect = previewCutRect(roiContentRect(frames, roi, crop), w, h, freeAngle);
  const key = [roi.key, `${q}${flop ? "m" : ""}`, Object.values(rect).join(), freeAngle].join("|");
  // The raster lies as the photo was decoded; the cut is of the photo as it is turned.
  const cutFrom = (canvas) => () => {
    if (!q && !flop) return cutRotatedCrop(canvas, rect, freeAngle);
    const turned = document.createElement("canvas");
    paintRoi(turned, frames, { ...roi, canvas });
    const cut = cutRotatedCrop(turned, rect, freeAngle);
    releaseCanvasImage(turned);
    return cut;
  };
  return {
    base: part(key, roi.canvas, cutFrom(roi.canvas)),
    graded: grade && part(`${key}|${grade}`, gradedRoi.canvas, cutFrom(gradedRoi.canvas)),
  };
}

// What to make the plain preview of. Null without a picture.
//
//   base, graded      the preview, turned and mirrored, and its copy under the whole
//                     of the LUT { gradedId, gradedBytes } (the LUT file's size, as a
//                     file replaced in place keeps its id)
//   strength          the LUT's, 0..1
//   lutShown          whether the LUT is seen: not while comparing, nor at 0
//   crop              fractions of the turned photo, null for all of it
//   roi, gradedRoi, frames   the sharp raster (useRoiRaster), its copy under the LUT
//                     (useLutTool) and the photo's geometry
//
//   key               says what the pixels are: the source, the rect in whole pixels,
//                     the angle, and the LUT and its strength if there is one. Moving
//                     or zooming the view leaves it alone
//   layoutKey         the same of the preview's own, whatever the raster does
//   tier              "roi" or "preview"
//   lutId             the LUT it is under, null for none
export function planPlain({
  base, graded = null, gradedId = null, gradedBytes = null, strength = 1, lutShown = false,
  crop = null, freeAngle = 0, roi = null, gradedRoi = null, frames = null,
}) {
  if (!base) return null;
  const lut = lutShown && strength > 0 && graded && graded.width === base.width && graded.height === base.height;
  const lutId = lut ? gradedId : null;
  const grade = lut ? `${gradedId}:${gradedBytes}` : null;
  const tier = pickTier({ roi: frames && roi, lutId, gradedRoi });
  const preview = previewParts({ base, graded, grade, crop, freeAngle });
  const shown = tier === "roi" ? roiParts({ roi, gradedRoi, grade, frames, crop, freeAngle }) : preview;
  const keyOf = (parts) => (grade ? `${parts.graded.key}|${strength}` : `${parts.base.key}|none`);
  return { tier, lutId, key: keyOf(shown), layoutKey: keyOf(preview), strength, shown, preview };
}

// Cuts made so far, and one mix of two: what makes a step of the strength slider one
// mix, and a margin dragged nothing at all. A canvas it gave may be released by the
// next call: draw it at once, and keep none.
//
//   content(plan)     the plain preview
//   palette(plan)     its colours, as the frame's background takes them. Cuts are read
//                     back once each; a strength costs no more
//   clear()           releases all of it
export function createPlainCache({ maxBytes = MAX_CUT_BYTES, release = releaseCanvasImage } = {}) {
  const cuts = createRoiStore({ maxBytes, release });
  let mix = null; // { key, canvas }

  function cut(...parts) {
    cuts.pin(...parts.map(({ key }) => key));
    return parts.map(({ key, cut: make }) => cuts.get(key) ?? cuts.put(key, make()));
  }

  // A raster can be gone by now (released with its photo); the preview never is.
  function partsOf({ shown, preview }) {
    const there = shown.base.from.width && (!shown.graded || shown.graded.from.width);
    return there ? shown : preview;
  }

  // The cuts a strength needs: [cut] when it is one of them alone.
  function cutsOf(plan) {
    const { base, graded } = partsOf(plan);
    if (!graded) return cut(base);
    return plan.strength >= 1 ? cut(graded) : cut(base, graded);
  }

  return {
    content(plan) {
      const { base, graded } = partsOf(plan);
      if (!graded || plan.strength >= 1) return cutsOf(plan)[0];
      const key = [base.key, graded.key, plan.strength].join("|");
      if (mix?.key !== key) {
        const made = mixContent(...cutsOf(plan), plan.strength);
        if (mix) release(mix.canvas);
        mix = { key, canvas: made };
      }
      return mix.canvas;
    },
    palette(plan) {
      const [first, graded = null] = cutsOf(plan);
      return mixedPalette(first, graded, plan.strength);
    },
    clear() {
      cuts.clear();
      if (mix) release(mix.canvas);
      mix = null;
    },
    get bytes() { return cuts.bytes; },
  };
}
