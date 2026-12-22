// The stage's draft in a frame as the editor made it before R4's C6 (render/plainPreview.js,
// usePlainPreview's get()), frozen: what stageDraft.test.js holds the draft to, pixel for
// pixel. Only tests import this.

import { cutRotatedCrop, releaseCanvasImage } from "../canvasHelpers";
import { pickTier } from "../pickPicture";
import { mixContent } from "../renderContent";
import { paintRoi, roiContentRect, roiPaint, sourceId } from "../roiRaster";
import { previewContentRect, previewCutRect } from "./legacyCuts";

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

/** What it was made of: { tier, lutId, key, strength, shown }. */
export function todaysPlan({
  base, graded = null, gradedId = null, gradedRevision = null, strength = 1, lutShown = false,
  crop = null, freeAngle = 0, roi = null, gradedRoi = null, frames = null,
}) {
  if (!base) return null;
  const lut = lutShown && strength > 0 && graded && graded.width === base.width && graded.height === base.height;
  const lutId = lut ? gradedId : null;
  const grade = lut ? `${gradedId}:${gradedRevision}` : null;
  const tier = pickTier({ roi: frames && roi, lutId, gradedRoi });
  const preview = previewParts({ base, graded, grade, crop, freeAngle });
  const shown = tier === "roi" ? roiParts({ roi, gradedRoi, grade, frames, crop, freeAngle }) : preview;
  const keyOf = (parts) => (grade ? `${parts.graded.key}|${strength}` : `${parts.base.key}|none`);
  return { tier, lutId, key: keyOf(shown), strength, shown };
}

/** The draft of it, made afresh (nothing kept). */
export function todaysDraft(plan) {
  const { base, graded } = plan.shown;
  if (!graded) return base.cut();
  if (plan.strength >= 1) return graded.cut();
  return mixContent(base.cut(), graded.cut(), plan.strength);
}
