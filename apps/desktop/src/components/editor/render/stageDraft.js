// The stage's draft in a frame (R4's 丙 6): the photo as it is seen, cut, straightened and
// graded, with no margins and no nodes, of the picture pickPicture picks. The artboard is
// drawn around it (drawView.drawFramed), as the saved frame is around the export's cut. Of
// the preview it is the photo's plain layer (plainLayer.js); of the sharp raster of the
// crop (roiRaster.js), the raster turned as the photo is and cut as the preview is: both
// the block the file has (renderPlan.pictureCutOf).
//
// Under a LUT the cut without it and the cut with the whole of it are kept, and mixed at the
// strength (renderContent.mixContent): a step of the strength slider is one mix, and a
// margin dragged nothing at all.
//
// Pure: no React. state/useStageDraft.js keeps one for the editor.

import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { cutRotatedCrop, releaseCanvasImage } from "./canvasHelpers";
import { pickPicture } from "./pickPicture";
import { drawPlainLayer, plainLayerPlan, plainPartsKey } from "./plainLayer";
import { mixContent } from "./renderContent";
import { pictureCutOf } from "./renderPlan";
import { paintRoi, roiContentRect, roiPaint } from "./roiRaster";
import { createViewStore } from "./viewStore";

// A cut of a picture as a key, which says what the pixels are, and what makes it. `from` is
// the canvas it is cut out of.
const part = (key, from, cut) => ({ key, from, cut });

function previewParts(picture, { edit, s1, grade }) {
  const { base, graded, size } = picture.turned;
  const key = plainPartsKey(edit, { s1, base });
  const plan = () => plainLayerPlan(edit, { s1, tier: size });
  return {
    base: part(key, base, () => drawPlainLayer(plan(), picture, 0)),
    graded: grade && part(`${key}|${grade}`, graded, () => drawPlainLayer(plan(), picture, 1)),
  };
}

function roiParts(picture, { roi, frames, edit, grade }) {
  const freeAngle = edit.freeAngle || 0;
  const { q, flop } = frames.orient;
  const rect = pictureCutOf(geometryFromLegacy(edit), {
    s1: frames.s1, size: roiPaint(frames, roi).size, whole: roiContentRect(frames, roi, null),
  });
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
    base: part(key, picture.base, cutFrom(picture.base)),
    graded: grade && part(`${key}|${grade}`, picture.graded, cutFrom(picture.graded)),
  };
}

/**
 * What to make the draft of. Null without a picture, or without the one of `tier`.
 * @param {object} o
 *   pictures: pickPicture's input (EditorOverlay's)
 *   edit: the state's { quarterTurns, flipX, flipY, freeAngle, crop, overflow }
 *   strength: the LUT's, 0..1; gradedRevision: which version of the LUT's file it is graded
 *     by (a file replaced in place keeps its id)
 *   tier: "auto" (the stage's), "preview" or "roi"
 * @returns {{ tier, lutId, key, strength, shown, preview }}  key says what the pixels are:
 *   the picture, the rect cut of it, the angle, and the LUT and its strength if there is
 *   one. Moving or zooming the view leaves it alone
 */
export function planDraft({ pictures, edit, strength = 1, gradedRevision = null, tier = "auto" }) {
  const picture = pickPicture(pictures, { tier });
  if (!picture) return null;
  const lut = !!picture.turned.graded && strength > 0;
  const grade = lut ? `${picture.lutId}:${gradedRevision}` : null;
  const s1 = pictures.s1 ?? pictures.frames?.s1;
  const previewPicture = picture.tier === "roi" ? picture.lower : picture;
  const preview = previewParts(previewPicture, { edit, s1, grade });
  const shown = picture.tier === "roi" ? roiParts(picture, { roi: pictures.roi, frames: pictures.frames, edit, grade }) : preview;
  const keyOf = (parts) => (grade ? `${parts.graded.key}|${strength}` : `${parts.base.key}|none`);
  return { tier: picture.tier, lutId: lut ? picture.lutId : null, key: keyOf(shown), strength, shown, preview };
}

/**
 * Cuts made so far by key, and one mix of two. A canvas it gave may be released by the next
 * call: draw it at once, and keep none.
 *   content(plan)  the draft of planDraft's plan; of the preview where the raster has been
 *                  let go of since
 *   clear()        releases all of it
 */
export function createDraftStore({ maxBytes, release = releaseCanvasImage } = {}) {
  const cuts = createViewStore({ ...(maxBytes ? { maxBytes } : {}), release });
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

  return {
    content(plan) {
      const { base, graded } = partsOf(plan);
      if (!graded) return cut(base)[0];
      if (plan.strength >= 1) return cut(graded)[0];
      const key = [base.key, graded.key, plan.strength].join("|");
      if (mix?.key !== key) {
        const made = mixContent(...cut(base, graded), plan.strength);
        if (mix) release(mix.canvas);
        mix = { key, canvas: made };
      }
      return mix.canvas;
    },
    clear() {
      cuts.clear();
      if (mix) release(mix.canvas);
      mix = null;
    },
    get bytes() { return cuts.bytes; },
  };
}
