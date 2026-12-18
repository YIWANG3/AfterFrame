// What the stage's picture of the photo is drawn of (R4's 丙 5, 6): the plan, the picture,
// and what says it is to be drawn again. components/PlanCanvas.jsx draws it.
//
// In a frame ("artboard"): the document's own view plan at the stage's width (`width`, R5's
// C5b: the export's lattice at the artboard's width on screen, drawn one to one), or, without
// one or past the photo's own width, at the photo's own size (scale 1), drawn stretched to the
// canvas; past the canvas's caps (R5's C6b-2) the lattice's and, `under`, the plan at the
// photo's own size, what the canvas stretched under the window is drawn of (the same at every
// width: not drawn again for a zoom); from the draft, the photo as it is seen
// (useStageDraft's get()). Without one, and in the crop, sticker and AI tools ("photo"): the whole photo
// turned and mirrored (photoView.js), drawn 1:1 from the picture pickPicture picks; the
// crop, the angle, the zoom and the pan are the CSS's. There the same plan is made where it
// is asked for (`planned`: the layers and the window are placed by it, R5's 4.1), not drawn.
//
// The plan is the same for a pan and the picture it is drawn from: neither is in it, nor in
// the keys; a zoom, the window and the screen's density change it only through the width the
// stage settles at (useStageWidth). It is made once for the stage, and what places the
// layers is it (EditorOverlay's layerPlan): one plan, one fallback where it throws, told of
// once a photo.

import { useMemo, useRef } from "react";
import { inSteps } from "../render/artboardBacking";
import { mockupRotation } from "../render/mockupLayout";
import { pickPicture } from "../render/pickPicture";
import { imageOf, planDocument, stageOwnWidthOf } from "../render/renderPlan";
import { roiRectInS2n, sourceId } from "../render/roiRaster";
import { latticeStretched, latticeWidthOf, stagePlanOf } from "../render/stageLattice";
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
 * A framed view of `plan`: { plan, draft, photo: null, camera, keys, ready, failed, alone,
 * under }. `draft` is useStageDraft's (key, tier, lutId, get()). `alone`: the plan is the
 * photo's alone, in place of the document's that failed with none before it (丙 18): it is
 * drawn where the layout has the photo, and nothing is placed by it. `under`: past the
 * canvas's caps, the framed view of the plan at the photo's own size (`underPlan`), what the
 * canvas under the window is drawn of; else null.
 */
export function framedViewOf(plan, { draft, contentDims = null, failed = false, alone = false, underPlan = null }) {
  const camera = cameraOf(plan, contentDims);
  return {
    mode: "artboard", plan, draft, photo: null, camera, alone,
    keys: { content: framedKeyOf(plan, draft?.key ?? null, camera) },
    ready: !!(plan?.size && draft?.key), failed,
    under: underPlan ? framedViewOf(underPlan, { draft, contentDims }) : null,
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
 *   planned    "photo": whether the plan is made (it is drawn in a frame, always made there)
 *   item       the photo the editor is on: a last good plan is kept, and a failure told of,
 *              for the same photo only
 *   doc, layout  the edit's document and its layout
 *   s1         the photo's own size { w, h }, null before it is decoded
 *   draft      useStageDraft's: what a framed view's photo is drawn from
 *   contentDims  the size the layout put the content at (the camera's turn)
 *   pictures   pickPicture's input (the preview, its turned copy, the raster, their graded
 *              copies, whether the LUT is seen, the geometry)
 *   strength   the LUT's
 *   width      "artboard": the width the stage is planned at (useStageWidth's, the screen's
 *              px), or null for the photo's own size: so too at or past the photo's own
 *              width (latticeWidthOf)
 * @returns {{ mode, plan, draft, photo, camera, keys, ready, failed, alone, under }}
 */
export function usePlanView({
  mode, active = true, planned: asked = true, item = null, doc, layout, s1, draft = null, contentDims = null, pictures = null, strength = 1,
  width = null,
}) {
  const framed = mode === "artboard";
  const sid = doc && photoOf(doc).source.sid;
  const photoView = active && !framed && doc ? photoViewOf(doc) : null;
  const making = active && (framed || asked);
  // The last good plan of this photo, and whether a failure was told of: a plan that throws
  // (a photo off its lattice, past the limits, a group) leaves the stage as it was; before
  // there was a good one, the stage draws the whole photo's plan (丙 18), and the layers go
  // by the layout (`alone`). Another photo's is never kept: the overlay stays mounted from
  // one photo to the next, and that plan would put the boxes where that photo had them.
  const goodRef = useRef({ item: null, plan: null, warned: false });
  // By the photo's sides: a new object of the same size is the same plan.
  const [w, h] = [s1?.w, s1?.h];
  // The width the plan is made at: none past the photo's own (a zoom there makes no new plan).
  const atWidth = framed && width !== null;
  const ownW = useMemo(() => (atWidth && doc && w && h && layout ? stageOwnWidthOf(doc, layout, { w, h }) : null), [atWidth, doc, layout, w, h]);
  const wKey = framed ? latticeWidthOf(width, { ownW }) : null;
  const planned = useMemo(() => {
    if (!making || !doc || !w || !h || !layout) return { plan: null, failed: false };
    try {
      const sources = { [sid]: { w, h } };
      const atW = stagePlanOf(doc, layout, { sources, W: wKey });
      // Past the canvas's caps, the plan at the photo's own size too: its keys are the same
      // at every width, so the canvas under the window is not drawn again for a zoom.
      const under = wKey !== null && latticeStretched(atW.size) ? stagePlanOf(doc, layout, { sources, W: null }) : null;
      return { plan: atW, under, failed: false };
    } catch (error) {
      return { plan: null, failed: true, error };
    }
  }, [making, doc, layout, sid, w, h, wKey]);
  const good = goodRef.current;
  if (good.item !== item) Object.assign(good, { item, plan: null, warned: false });
  let { plan } = planned;
  let alone = false;
  if (planned.failed) {
    // With no last plan, the whole photo's at its own size: in a frame it is drawn where the
    // layout has the photo (PlanCanvas's contentRect), and the stage is not empty.
    const last = good.plan;
    plan = last ?? safePhotoPlan(photoView ?? (doc ? photoViewOf(doc) : null), sid, s1);
    alone = !last && !!plan;
    if (!good.warned) {
      const what = last ? "the stage keeps its last plan" : "the stage draws the photo alone";
      console.warn(`[plan] ${what}:`, planned.error?.message || planned.error);
    }
    good.warned = true;
  } else if (plan) {
    good.plan = plan;
  }
  if (!active) return { mode, plan: null, draft: null, photo: null, camera: null, keys: { content: null }, ready: false, failed: false, alone: false, under: null };
  if (framed) return framedViewOf(plan, { draft, contentDims, failed: planned.failed, alone, underPlan: planned.failed ? null : planned.under });
  const photo = pictures ? photoPictureOf(pictures, strength) : null;
  return {
    mode, plan, draft: null, photo, camera: null,
    keys: { content: photoKeyOf(photo, photoView?.key ?? "") },
    ready: !!photo, failed: planned.failed, alone, under: null,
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
