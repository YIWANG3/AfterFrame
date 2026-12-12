// The split tool's picture of the artboard: drawn by the plan the slices are cut by (the
// export at the photo's own size, renderPlan's `native`), only smaller, as large as the
// box the stage shows it in has device pixels. So what is on the stage, the panels'
// thumbnails and the files are of one drawing (D6).
//
// It is drawn from the preview where that is large enough, from the full-size picture
// where a crop leaves too little of the preview. Drawn again for another document but
// for the slices (an undo too), another layout, depth field, LUT or picture, and another
// size of box (after a pause); not for a drag of the region, nor for another ratio or
// count. The last one is kept while the editor is open: back in Split, it is there.

import { useEffect, useMemo, useRef, useState } from "react";
import { docEquals } from "../../../../shared/editDocument.mjs";
import { patchBoard, photoOf } from "../doc/commands";
import { lutToLegacy } from "../doc/legacy";
import { sliceInputsOf } from "../doc/slices";
import { loadMockupImage } from "../mockups";
import { getSourceDimensions, releaseCanvasImage } from "../render/canvasHelpers";
import { run } from "../render/executors/canvas2d";
import { imageOf, planDocument } from "../render/renderPlan";

/** How long another size of box waits before it is drawn at: a window being resized. */
export const RESIZE_WAIT_MS = 150;

/** The document as it is drawn: the slices are none of the picture. */
export const withoutSlices = (doc) => (doc ? patchBoard(doc, { slices: null }) : null);

/**
 * What the stage picture is drawn from and by: the plan of the export at the photo's own
 * size, made `long` px on its long edge. The preview (downsampled), but where the photo is
 * cropped and the preview's artboard is under half of that, the full-size picture.
 * @param {object} options  long, preview, source (the full-size picture, or null),
 *   measure, blobs, pictureSize (the layout's env's, as the save has them)
 * @returns {{ plan, picture } | null}  null without a size
 */
export function stagePlanOf(doc, layout, { long, preview, source = null, measure = null, blobs = null, pictureSize }) {
  if (!doc || !layout || !(long > 0)) return null;
  const { sid } = photoOf(doc).source;
  const planOf = (picture, shrink) => {
    const { width, height } = getSourceDimensions(picture);
    if (!(width > 0 && height > 0)) return null;
    const downsampled = picture === preview || !!picture.downsampled;
    return planDocument(doc, layout, { kind: "export", native: true }, {
      sources: { [sid]: { w: width, h: height, downsampled } }, shrink, measure, blobs, pictureSize,
    });
  };
  const longOf = (plan) => (plan?.size ? Math.max(plan.size.w, plan.size.h) : 0);
  let picture = preview ?? source;
  let whole = picture && planOf(picture, 1);
  if (source && source !== picture && sliceInputsOf(doc, layout).cropped && longOf(whole) < 0.5 * long) {
    const full = planOf(source, 1);
    if (full?.size) [picture, whole] = [source, full];
  }
  if (!whole?.size) return null;
  return { plan: planOf(picture, long / longOf(whole)), picture };
}

const sameShape = (size, of) => !!size && !!of && Math.abs((size.w / size.h) / (of.w / of.h) - 1) < 0.01;

/**
 * @param {object} options
 *   open: the editor is open (the picture kept is let go of when it closes)
 *   active: the split tool is in use (it is drawn only then)
 *   doc, layout: the live document and its layout
 *   box: the artboard's box on the stage ({ width, height }), dpr: device pixels per px
 *   preview, source: the photo's preview and its full-size picture
 *   env: depth (the photo's field, or null), grade (the LUT tool's grader), pictures
 *     (drawLayers.layerDrawer), blobs, measure, pictureSize; mockupImage, draw (canvas2d's run) and
 *     release (of a canvas) for the tests
 * @returns {{ canvas, status: "ready"|"drawing"|"failed"|null, generation, size }}  the
 *   canvas is null where there is none of the artboard's shape (a placeholder is shown)
 */
export function useSplitPicture({ open, active, doc, layout, box, dpr = 1, preview, source, env }) {
  const {
    depth = null, grade: grader = null, pictures, blobs = null, measure = null, pictureSize, mockupImage = loadMockupImage, draw = run, release = releaseCanvasImage,
  } = env;
  const [shown, setShown] = useState({ canvas: null, status: null, generation: 0, size: null, key: null });
  const keptRef = useRef(null);
  const generationRef = useRef(0);
  // Each canvas is let go of once: what is shown and what is kept are let go of apart.
  const releasedRef = useRef(new WeakSet());
  const letGo = (canvas) => {
    if (!canvas || releasedRef.current.has(canvas)) return;
    releasedRef.current.add(canvas);
    release(canvas);
  };

  // The document but for its slices, as the same object while that is the same.
  const bareRef = useRef(null);
  const bare = useMemo(() => {
    const next = withoutSlices(doc);
    if (bareRef.current && next && docEquals(bareRef.current, next)) return bareRef.current;
    bareRef.current = next;
    return next;
  }, [doc]);

  // The long edge it is drawn at. With a picture of this document on screen, another size
  // of box (a window being resized) is drawn at after a pause; with none yet (Split just
  // opened, its box still settling as the panel comes in) at once, so that the picture
  // is not drawn at a box it no longer has and again a pause later.
  const wanted = box ? Math.max(1, Math.round(Math.max(box.width, box.height) * dpr)) : 0;
  const [held, setHeld] = useState(wanted);
  const waits = active && shown.status === "ready" && shown.key?.bare === bare && shown.key?.layout === layout;
  const long = waits ? held : wanted;
  useEffect(() => {
    if (held === wanted) return undefined;
    if (!waits) {
      setHeld(wanted);
      return undefined;
    }
    const timer = setTimeout(() => setHeld(wanted), RESIZE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waits, wanted, held]);

  // What it is drawn of: another of these is another picture.
  const key = useMemo(
    () => (bare && layout && long ? { bare, layout, long, preview, source, depth, grader, pictures } : null),
    [bare, layout, long, preview, source, depth, grader, pictures],
  );

  useEffect(() => {
    if (!active || !key) return undefined;
    const kept = keptRef.current;
    if (kept?.key === key) {
      setShown((now) => (now.key === key ? now : { ...now, canvas: kept.canvas, status: "ready", size: kept.size, key }));
      return undefined;
    }
    let cancelled = false;
    setShown((now) => ({ ...now, status: "drawing" }));
    (async () => {
      const made = stagePlanOf(key.bare, key.layout, { long: key.long, preview: key.preview, source: key.source, measure, blobs, pictureSize });
      if (!made) throw new Error("the artboard has no size to draw");
      const lut = lutToLegacy(imageOf(made.plan).adjust);
      const { canvas } = await draw(made.plan, {
        picture: made.picture, grade: lut && key.grader ? key.grader(lut) : null, depth: key.depth, pictures: key.pictures, mockupImage, blobs, trace: null,
      }, { kind: "raster" });
      if (cancelled) {
        letGo(canvas);
        return;
      }
      const size = { w: canvas.width, h: canvas.height };
      keptRef.current = { key, canvas, size };
      generationRef.current += 1;
      setShown({ canvas, status: "ready", generation: generationRef.current, size, key });
    })().catch((error) => {
      if (cancelled) return;
      console.warn("[split] the stage picture was not drawn:", error);
      setShown((now) => ({ ...now, status: "failed", key }));
    });
    return () => {
      cancelled = true;
    };
  }, [active, key]); // eslint-disable-line react-hooks/exhaustive-deps

  // The canvas shown is let go of once another is shown in its place, after that commit:
  // until then a render of more urgent work (a drag of the region) still shows it, and
  // draws the panels' thumbnails from it.
  useEffect(() => {
    const { canvas } = shown;
    if (!canvas) return undefined;
    return () => {
      if (keptRef.current?.canvas !== canvas) letGo(canvas);
    };
  }, [shown.canvas]); // eslint-disable-line react-hooks/exhaustive-deps

  // Closed, or another photo: what was kept goes. (Again on the next open, as StrictMode
  // mounts it twice: nothing is kept past a cleanup.)
  const photo = doc ? photoOf(doc).source.sid : null;
  useEffect(() => () => {
    const kept = keptRef.current;
    keptRef.current = null;
    if (kept) letGo(kept.canvas);
    setShown((now) => ({ ...now, canvas: null, status: null, size: null, key: null }));
  }, [open, photo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Of the artboard there is: one of another shape (a crop, a template while it draws) is
  // no picture of it.
  const of = layout?.size ? { w: layout.size.w, h: layout.size.h } : null;
  const fits = shown.canvas && sameShape(shown.size, of);
  return {
    canvas: fits ? shown.canvas : null,
    status: active ? shown.status : null,
    generation: shown.generation,
    size: fits ? shown.size : null,
  };
}
