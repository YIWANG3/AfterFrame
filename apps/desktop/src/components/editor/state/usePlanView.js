// What the stage's picture of the photo is drawn of (R4's 丙 5, 6): the plan, the picture,
// and what says it is to be drawn again. components/PlanCanvas.jsx draws it.
//
// In a frame ("artboard"): the document's own view plan at the photo's own size (scale 1),
// drawn stretched to the canvas, from the draft, the photo as it is seen (useStageDraft's
// get()). Without one, and in the crop, sticker and AI tools ("photo"): the whole photo
// turned and mirrored (photoView.js), drawn 1:1 from the picture pickPicture picks; the
// crop, the angle, the zoom and the pan are the CSS's.
//
// The plan is the same for a zoom, a pan, the window, the screen's density and the
// picture it is drawn from: none of them is in it, nor in the keys.

import { useMemo, useRef } from "react";
import { inSteps } from "../render/artboardBacking";
import { mockupRotation } from "../render/mockupLayout";
import { pickPicture } from "../render/pickPicture";
import { imageOf, planDocument } from "../render/renderPlan";
import { roiRectInS2n, sourceId } from "../render/roiRaster";
import { photoOf } from "../doc/commands";
import { photoViewOf } from "../doc/photoView";

const WHOLE = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });

/**
 * What a framed view's canvas shows, as a string (丙 5): the draft (the tier's key, the LUT
 * and its strength), the artboard's shape and where the photo is on it in shares of it, its
 * background, the photo's style and the camera. Not the layers, the pan, the zoom, the
 * window, nor the canvas's size (PlanCanvas keys that). Null without a plan.
 */
export function framedKeyOf(plan, draftKey, camera) {
  const place = plan?.size && imageOf(plan)?.place;
  if (!place) return null;
  const { w, h } = plan.size;
  return [
    draftKey,
    inSteps(h, w), inSteps(place.x, w), inSteps(place.y, h), inSteps(place.w, w), inSteps(place.h, h),
    JSON.stringify([plan.fill.bg || null, imageOf(plan).style || null, camera?.spec || null]),
  ].join("|");
}

/**
 * The camera of a plan, held upright or not as the margins were laid out for it
 * (`contentDims`, the layout's size of the content: by a size on screen, which is not in
 * whole pixels, a photo about as wide as high could go the other way). Null without one.
 */
export function cameraOf(plan, contentDims) {
  const op = plan?.ops?.find(({ op: kind }) => kind === "camera");
  if (!op?.asset || !contentDims) return null;
  return { asset: op.asset, spec: { ...op.spec, rotation: mockupRotation(op.asset, op.spec, contentDims.width, contentDims.height) } };
}

/**
 * A framed view of `plan`: { plan, draft, photo: null, camera, keys, ready, failed, alone }.
 * `draft` is useStageDraft's (key, tier, lutId, get()). `alone`: the plan is the photo's
 * alone, in place of the document's that failed with none before it (丙 18): it is drawn
 * where the layout has the photo, and nothing is placed by it.
 */
export function framedViewOf(plan, { draft, contentDims = null, failed = false, alone = false }) {
  const camera = cameraOf(plan, contentDims);
  return {
    mode: "artboard", plan, draft, photo: null, camera, alone,
    keys: { content: framedKeyOf(plan, draft?.key ?? null, camera) },
    ready: !!(plan?.size && draft?.key), failed,
  };
}

/**
 * The picture a view without a frame is drawn of (pickPicture's), with where it lies on the
 * photo as it is turned (`box`, fractions of it: all of it for the preview, the raster's
 * part of it) and the LUT's `strength`; and the one under it, to fall back on where it has
 * been let go of. Null without one.
 */
export function photoPictureOf(pictures, strength = 1) {
  const picked = pickPicture(pictures);
  if (!picked) return null;
  const graded = !!picked.turned.graded;
  const of = (picture) => picture && {
    turned: picture.turned, tier: picture.tier, key: picture.key,
    box: picture.tier === "roi" ? boxOf(roiRectInS2n(pictures.frames, pictures.roi.box)) : WHOLE,
  };
  return { ...of(picked), lutId: picked.lutId, strength: graded ? strength : 1, lower: of(picked.lower) };
}

const boxOf = ({ x, y, w, h }) => ({ x, y, w, h });

/**
 * What a view without a frame's canvas shows, as a string: the picture (its tier's key), the
 * turn and the mirror (`turn`, photoView's key), the LUT, its graded copy and its strength.
 */
export function photoKeyOf(photo, turn) {
  if (!photo) return null;
  const graded = photo.turned.graded;
  return [turn, photo.key, photo.lutId ?? "-", graded ? `${sourceId(graded)}@${photo.strength}` : "-"].join("|");
}

/**
 * The stage's view of the photo.
 * @param {object} o
 *   mode       "artboard" (a frame, the split tool's stand-in) or "photo"
 *   active     false: no view (all of it null)
 *   doc, layout  the edit's document and its layout
 *   s1         the photo's own size { w, h }, null before it is decoded
 *   draft      useStageDraft's: what a framed view's photo is drawn from
 *   contentDims  the size the layout put the content at (the camera's turn)
 *   pictures   pickPicture's input (the preview, its turned copy, the raster, their graded
 *              copies, whether the LUT is seen, the geometry)
 *   strength   the LUT's
 * @returns {{ mode, plan, draft, photo, camera, keys, ready, failed }}
 */
export function usePlanView({ mode, active = true, doc, layout, s1, draft = null, contentDims = null, pictures = null, strength = 1 }) {
  const framed = mode === "artboard";
  const sid = doc && photoOf(doc).source.sid;
  const photoView = active && !framed && doc ? photoViewOf(doc) : null;
  // The last good plan, and whether a failure was told of: a plan that throws (a photo off
  // its lattice, past the limits, a group) leaves the stage as it was; before there was a
  // good one, the stage draws the whole photo's plan (丙 18).
  const goodRef = useRef({ artboard: null, photo: null, warned: false });
  const planned = useMemo(() => {
    if (!active || !doc || !s1 || (framed && !layout)) return { plan: null, failed: false };
    const sources = { [sid]: { w: s1.w, h: s1.h } };
    try {
      const plan = framed
        ? planDocument(doc, layout, { kind: "view", scale: 1 }, { sources })
        // The preview's px per the photo's own: the backing in S2, whatever is drawn on it.
        : planDocument(photoView.doc, photoView.layout, { kind: "view", scale: pictures?.preview?.width ? pictures.preview.width / s1.w : 1 }, { sources });
      return { plan, failed: false };
    } catch (error) {
      return { plan: null, failed: true, error };
    }
  }, [active, framed, doc, layout, sid, s1?.w, s1?.h, photoView, pictures?.preview?.width]); // eslint-disable-line react-hooks/exhaustive-deps
  const good = goodRef.current;
  let { plan } = planned;
  let alone = false;
  if (planned.failed) {
    // With no last plan, the whole photo's at its own size: in a frame it is drawn where the
    // layout has the photo (PlanCanvas's contentRect), and the stage is not empty.
    const last = good[mode];
    plan = last ?? safePhotoPlan(photoView ?? (doc ? photoViewOf(doc) : null), sid, s1);
    alone = !last && !!plan;
    if (!good.warned) {
      const what = last ? "the stage keeps its last plan" : "the stage draws the photo alone";
      console.warn(`[plan] ${what}:`, planned.error?.message || planned.error);
    }
    good.warned = true;
  } else if (plan) {
    good[mode] = plan;
  }
  if (!active) return { mode, plan: null, draft: null, photo: null, camera: null, keys: { content: null }, ready: false, failed: false };
  if (framed) return framedViewOf(plan, { draft, contentDims, failed: planned.failed, alone });
  const photo = pictures ? photoPictureOf(pictures, strength) : null;
  return {
    mode, plan, draft: null, photo, camera: null,
    keys: { content: photoKeyOf(photo, photoView?.key ?? "") },
    ready: !!photo, failed: planned.failed,
  };
}

// photoView's plan at the photo's own size, or null where even that throws.
function safePhotoPlan(photoView, sid, s1) {
  if (!photoView || !s1) return null;
  try {
    return planDocument(photoView.doc, photoView.layout, { kind: "view", scale: 1 }, { sources: { [sid]: { w: s1.w, h: s1.h } } });
  } catch {
    return null;
  }
}
