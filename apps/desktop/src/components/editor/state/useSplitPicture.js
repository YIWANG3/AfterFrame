// The split tool's picture of the artboard: drawn by a view of the plan the slices are cut
// by (renderPlan's `view`: the export at the photo's own size, times a scale), as large as
// the box the stage shows it in has device pixels. So what is on the stage, the panels'
// thumbnails and the files are of one drawing (D6).
//
// It is drawn from the preview where that is large enough. Where a crop leaves too little
// of it (R3's threshold, R4's 定5) it is drawn from a sharp picture of the photo: the
// window's raster of the crop where that covers it and is dense enough, one decoded from
// the file's bytes off the main thread (blockDecode.js, where the caller gives the way to),
// else the photo decoded whole. Until that one is there a soft one, of the preview, stands
// in (定10); none where the sharp one is at hand. Under a LUT the preview is the LUT tool's
// grade of it (only where it is of the plan's LUT), the sharp one is graded as the save
// grades (its grader) and kept by what it is (a view store, per photo).
//
// Drawn again for another document but for the slices (an undo too), another layout,
// depth field, LUT, preview grade or picture, and another size of box (after a pause);
// not for a drag of the region, nor for another ratio or count. The last one is kept
// while the editor is open: back in Split, it is there.

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { docEquals } from "../../../../shared/editDocument.mjs";
import { patchBoard, photoOf } from "../doc/commands";
import { fillToLegacy, lutToLegacy } from "../doc/legacy";
import { sliceInputsOf } from "../doc/slices";
import { loadMockupImage } from "../mockups";
import { blockToS1 } from "../render/blockDecode";
import { getSourceDimensions, releaseCanvasImage } from "../render/canvasHelpers";
import { cutContent, paint, prepare } from "../render/executors/canvas2d";
import { imageOf, planDocument } from "../render/renderPlan";
import { drawnWhole, noteDrawnWhole, planRoi, roiCovers, roiDense, sourceId } from "../render/roiRaster";
import { createViewStore } from "../render/viewStore";

/** How long another size of box waits before it is drawn at: a window being resized. */
export const RESIZE_WAIT_MS = 150;

/** The document as it is drawn: the slices are none of the picture. */
export const withoutSlices = (doc) => (doc ? patchBoard(doc, { slices: null }) : null);

const sizeOf = (picture) => {
  const { width, height } = picture ? getSourceDimensions(picture) : {};
  return width > 0 && height > 0 ? { w: width, h: height } : null;
};
const longOf = (plan) => (plan?.size ? Math.max(plan.size.w, plan.size.h) : 0);

/**
 * The plan the stage picture is drawn by: a view of the artboard at the photo's own size
 * (S1, the full-size picture's) times `scale`, `long` px on its long edge; and whether it
 * is drawn from a sharp picture of the photo, R3's threshold: the photo is cropped and the
 * preview, planned at its own size, would draw the artboard under half of `long`.
 * @param {object} options  long, preview, source (the full-size picture, or null),
 *   measure, blobs, pictureSize (the layout's env's, as the save has them)
 * @returns {{ plan, scale, s1, sharp } | null}  null without a size
 */
export function stagePlanOf(doc, layout, { long, preview, source = null, measure = null, blobs = null, pictureSize }) {
  if (!doc || !layout || !(long > 0)) return null;
  const s1 = sizeOf(source) ?? sizeOf(preview);
  if (!s1) return null;
  const { sid } = photoOf(doc).source;
  const env = { measure, blobs, pictureSize };
  const viewAt = (scale) => planDocument(doc, layout, { kind: "view", scale }, { sources: { [sid]: s1 }, ...env });
  const native = longOf(viewAt(1));
  if (!native) return null;
  const small = sizeOf(preview);
  let sharp = !small && !!source;
  if (small && source && source !== preview && sliceInputsOf(doc, layout).cropped) {
    const drawn = planDocument(doc, layout, { kind: "export", native: true }, { sources: { [sid]: { ...small, downsampled: true } }, ...env });
    sharp = longOf(drawn) < 0.5 * long;
  }
  const scale = long / native;
  return { plan: viewAt(scale), scale, s1, sharp };
}

/**
 * The block of the photo the sharp picture is drawn from where it is cut or decoded for
 * the split tool: roiRaster.planRoi's, as dense as the stage picture wants (`scale`, target
 * px per S1 px, no more than the photo's own). Null for a picture that is not the photo
 * decoded whole, or where the preview is as good.
 */
export function splitBlockOf(source, frames, preview, scale) {
  const small = sizeOf(preview);
  if (!source || !small) return null;
  const contentEdge = Math.max(frames.s3.w, frames.s3.h);
  return planRoi({ source, frames, previewScale: small.w / frames.s1.w, targetEdge: Math.ceil(contentEdge * Math.min(1, scale)) });
}

// The soft picture's long edge, of the stage's: where the sharp one is wanted the preview
// gives the artboard under half the stage's px along it (R3's threshold, stagePlanOf), so at
// half of them the soft one loses none of the photo's, takes a quarter of the memory of one
// as large as the stage, and is shown as large (SplitSoft). It is there while the photo is
// drawn whole, the most memory the split tool takes (S1's peak, R4 plan 9).
export const SOFT_SCALE = 0.5;

const sameShape = (size, of) => !!size && !!of && Math.abs((size.w / size.h) / (of.w / of.h) - 1) < 0.01;

// A canvas of the plan's size with the plan painted on it, from `picture`.
function paintOnCanvas(plan, assets, picture, { palette }) {
  const canvas = document.createElement("canvas");
  canvas.width = plan.size.w;
  canvas.height = plan.size.h;
  paint(plan, assets, canvas.getContext("2d"), { layers: true, picture, palette });
  return canvas;
}

// Until a frame with what was just shown on it has been put on the screen: what follows
// holds the main thread.
const paintedFrame = () => new Promise((resolve) => {
  requestAnimationFrame(() => setTimeout(resolve, 0));
});

// A raster of a block of the photo ({ box, size }) as a picture of it.
const rasterPicture = (block, canvas) => ({ base: canvas, graded: null, toS1: blockToS1(block) });
const alive = (canvas) => !!canvas?.width;

/**
 * @param {object} options
 *   open: the editor is open (the picture kept is let go of when it closes)
 *   active: the split tool is in use (it is drawn only then)
 *   doc, layout: the live document and its layout
 *   box: the artboard's box on the stage ({ width, height }), dpr: device pixels per px
 *   preview, source: the photo's preview and its full-size picture
 *   env: depth (the photo's field, or null), grade (the LUT tool's grader), pictures
 *     (drawLayers.layerDrawer), blobs, measure, pictureSize; graded: the LUT tool's grade
 *     of the preview { canvas, id, bytes, current } (gradedPreview, gradedId, gradedBytes,
 *     gradeCurrent); palette: a palette background's colours { key, ready, get() }, the window
 *     view's (丙 9); roi: the window's last raster (useRoiRaster's `kept`); decodeBlock:
 *     blockDecode.decodeBlock where blocks are decoded off the main thread, else null.
 *     For the tests: mockupImage, prepare, paint (plan, assets, picture, { palette }) → a
 *     canvas, cut (canvas2d.cutContent), nextFrame, release (of a canvas), store (a view
 *     store's maker)
 * @returns {{ canvas, status: "ready"|"drawing"|"failed"|null, generation, size, from,
 *   soft, softMs }}  the canvas is null where there is none of the artboard's shape (a
 *   placeholder is shown); `from` what it was drawn from ("preview", "roi", "block",
 *   "whole", "stored"); `soft` { canvas, generation } of the preview while the sharp one is
 *   on its way (定10), else null; softMs how long the last soft one took to paint
 */
export function useSplitPicture({ open, active, doc, layout, box, dpr = 1, preview, source, env }) {
  const {
    depth = null, grade: grader = null, pictures, blobs = null, measure = null, pictureSize,
    graded = null, palette = null, roi = null, decodeBlock = null,
    mockupImage = loadMockupImage, prepare: prepareAssets = prepare, paint: paintStage = paintOnCanvas, cut = cutContent,
    nextFrame = paintedFrame, release = releaseCanvasImage, store: makeStore = createViewStore,
  } = env;
  const [shown, setShown] = useState({ canvas: null, status: null, generation: 0, size: null, key: null, from: null });
  const [soft, setSoft] = useState(null); // { canvas, generation, size }
  const keptRef = useRef(null);
  const generationRef = useRef(0);
  const softGenerationRef = useRef(0);
  const softMsRef = useRef(null);
  // Each canvas is let go of once: what is shown and what is kept are let go of apart.
  const releasedRef = useRef(new WeakSet());
  const letGo = (canvas) => {
    if (!canvas || releasedRef.current.has(canvas)) return;
    releasedRef.current.add(canvas);
    release(canvas);
  };
  // What is at hand as it is drawn, not what it is a picture of: none of them in the key.
  const atHandRef = useRef(null);
  atHandRef.current = { roi, decodeBlock };

  // The sharp pictures made of this photo, plain and graded, and the blocks being decoded:
  // one store a photo opened, made and cleared by the same effect.
  const storeRef = useRef(null);
  useEffect(() => {
    if (!open || !source) return undefined;
    const held = { store: makeStore({ release: (canvas) => letGo(canvas) }), decoding: new Map() };
    storeRef.current = held;
    return () => {
      if (storeRef.current === held) storeRef.current = null;
      held.store.clear();
    };
  }, [open, source]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // What it is drawn of: another of these is another picture. The palette only where the
  // background is of it.
  const usesPalette = !!bare && fillToLegacy(bare.artboards[0]?.fill)?.mode === "palette";
  const shownPalette = usesPalette ? palette : null;
  const gradedCanvas = graded?.canvas ?? null;
  const gradedId = graded?.id ?? null;
  const gradedBytes = graded?.bytes ?? null;
  const gradeCurrent = graded?.current ?? true;
  const key = useMemo(
    () => (bare && layout && long ? {
      bare, layout, long, preview, source, depth, grader, pictures, gradedCanvas, gradedId, gradedBytes, gradeCurrent, palette: shownPalette,
    } : null),
    [bare, layout, long, preview, source, depth, grader, pictures, gradedCanvas, gradedId, gradedBytes, gradeCurrent, shownPalette],
  );

  useEffect(() => {
    if (!active || !key) return undefined;
    const kept = keptRef.current;
    if (kept?.key === key) {
      setShown((now) => (now.key === key ? now : { ...now, canvas: kept.canvas, status: "ready", size: kept.size, key, from: kept.from }));
      setSoft(null);
      return undefined;
    }
    let cancelled = false;
    setShown((now) => ({ ...now, status: "drawing" }));
    const finish = (canvas, from) => {
      if (cancelled) {
        letGo(canvas);
        return;
      }
      const size = { w: canvas.width, h: canvas.height };
      keptRef.current = { key, canvas, size, from };
      generationRef.current += 1;
      setShown({ canvas, status: "ready", generation: generationRef.current, size, key, from });
      setSoft(null);
    };
    (async () => {
      const made = stagePlanOf(key.bare, key.layout, { long: key.long, preview: key.preview, source: key.source, measure, blobs, pictureSize });
      if (!made) throw new Error("the artboard has no size to draw");
      const { plan, s1 } = made;
      const image = imageOf(plan);
      const lut = lutToLegacy(image.adjust);
      const grades = !!lut && lut.strength > 0;
      // The preview under the plan's LUT, the LUT tool's grade of it: only that one. Just
      // after another LUT is chosen the last one's stands in on the stage for a moment;
      // here it is waited for (the key changes as it comes), unless it could not be made.
      const previewGraded = grades && key.gradedId === lut.id ? key.gradedCanvas : null;
      const previewUngraded = grades && !previewGraded;
      if (previewUngraded && !key.gradeCurrent) return;
      const previewPicture = key.preview && !previewUngraded ? {
        base: key.preview,
        graded: previewGraded,
        toS1: affine.scale(s1.w / key.preview.width, s1.h / key.preview.height),
      } : null;
      const res = { depth: key.depth, pictures: key.pictures, mockupImage, blobs, trace: null };
      // Its colours are read in a worker; the key changes as they come.
      if (key.palette?.ready === false) return;
      const paletteNow = key.palette?.get?.() ?? undefined;
      const drawWith = (picture, assets) => paintStage(plan, assets, picture, { palette: paletteNow });

      if (!made.sharp) {
        if (!previewPicture) throw new Error("the preview is not graded by the document's LUT");
        const assets = await prepareAssets(plan, res, { layers: true });
        if (!cancelled) finish(drawWith(previewPicture, assets), "preview");
        return;
      }

      // ── the sharp picture ──
      const held = storeRef.current;
      if (!held) throw new Error("the photo is not open");
      const { store, decoding } = held;
      const { roi: windowRoi, decodeBlock: decode } = atHandRef.current;
      const gradeStep = grades && key.grader ? key.grader(lut) : null;
      const lutKey = gradeStep ? `${lut.id}:${previewGraded ? key.gradedBytes : "?"}@${lut.strength}` : null;
      const gradedKey = (pictureKey) => `graded|${pictureKey}|${lutKey}`;
      const frames = makeFrames(image.geometry, { s1: image.s1 });
      const roiNow = windowRoi && windowRoi.source === key.source && alive(windowRoi.canvas)
        && roiCovers(windowRoi, frames) && roiDense(windowRoi, made.scale) ? windowRoi : null;
      const block = splitBlockOf(key.source, frames, key.preview, made.scale);
      const blockKey = block && `raster|${block.key}`;
      const contentKey = `content|${sourceId(key.source)}|${JSON.stringify([image.source.edit, image.source.cut])}`;
      const stored = (k) => {
        const canvas = k ? store.get(k) : null;
        return alive(canvas) ? canvas : null;
      };
      // Graded with the save's step, and kept: by the time it is back the step may be done.
      const graded = async (pictureKey, base) => {
        const since = store.generation;
        return store.put(gradedKey(pictureKey), await gradeStep(base), since);
      };

      // At hand: kept already, or the window's raster (graded first under a LUT).
      let hand = null;
      if (gradeStep) {
        const roiGraded = roiNow && stored(gradedKey(roiNow.key));
        const blockGraded = block && stored(gradedKey(blockKey));
        const contentGraded = stored(gradedKey(contentKey));
        if (roiGraded) hand = { picture: rasterPicture(roiNow, roiGraded), from: "stored" };
        else if (blockGraded) hand = { picture: rasterPicture(block, blockGraded), from: "stored" };
        else if (contentGraded) hand = { picture: { content: contentGraded, place: image.place }, from: "stored" };
      } else {
        const blockRaster = block && stored(blockKey);
        if (blockRaster) hand = { picture: rasterPicture(block, blockRaster), from: "stored" };
      }
      if (!hand && roiNow) hand = { roi: roiNow, from: "roi" };
      if (hand) {
        const assets = await prepareAssets(plan, res, { layers: true });
        if (cancelled) return;
        let { picture } = hand;
        if (hand.roi) {
          picture = rasterPicture(hand.roi, hand.roi.canvas);
          if (gradeStep) {
            const canvas = await graded(hand.roi.key, hand.roi.canvas);
            if (cancelled) return;
            if (!alive(canvas)) throw new Error("the photo was closed");
            picture = rasterPicture(hand.roi, canvas);
          }
        }
        const canvas = drawWith(picture, assets);
        store.evict();
        finish(canvas, hand.from);
        return;
      }

      // Not at hand. A block of the file decoded off the main thread, for the first one of a
      // photo none of which has been drawn whole yet (P1: later ones are quicker cut of that),
      // begun now, while what is drawn on it loads and the soft one is drawn.
      const fromFile = !!decode && !!block && !drawnWhole(key.source);
      let decoded = null;
      if (fromFile) {
        decoded = decoding.get(blockKey);
        if (!decoded) {
          const since = store.generation;
          decoded = decode(key.source, block).then((canvas) => store.put(blockKey, canvas, since));
          decoding.set(blockKey, decoded);
          decoded.then(() => decoding.delete(blockKey), () => decoding.delete(blockKey));
        }
      }
      const assets = await prepareAssets(plan, res, { layers: true });
      if (cancelled) return;
      if (previewPicture) {
        const t0 = performance.now();
        const softPlan = stagePlanOf(key.bare, key.layout, {
          long: Math.max(1, Math.round(key.long * SOFT_SCALE)), preview: key.preview, source: key.source, measure, blobs, pictureSize,
        })?.plan ?? plan;
        const canvas = paintStage(softPlan, assets, previewPicture, { palette: paletteNow });
        softMsRef.current = performance.now() - t0;
        softGenerationRef.current += 1;
        // On the stage now, not with the sharp one should it follow at once (a long task
        // after the next frame, below): what a frame shows is this.
        flushSync(() => setSoft({ canvas, generation: softGenerationRef.current, size: { w: canvas.width, h: canvas.height } }));
      }

      let picture = null;
      let from = null;
      if (decoded) {
        try {
          const canvas = await decoded;
          if (cancelled) return;
          if (!alive(canvas)) throw new Error("the block was let go of");
          picture = rasterPicture(block, canvas);
          from = "block";
        } catch (error) {
          if (cancelled) return;
          console.warn("[split] the block was not decoded from the file; the photo is drawn whole:", error?.message || error);
        }
        if (picture && gradeStep) {
          const canvas = await graded(blockKey, picture.base);
          if (cancelled) return;
          if (!alive(canvas)) throw new Error("the photo was closed");
          picture = rasterPicture(block, canvas);
        }
      }
      if (!picture) {
        // The photo decoded whole, as before: the soft one on the screen first, as this holds
        // the main thread while all of the photo is drawn (decoded, uploaded) once.
        if (previewPicture) await nextFrame();
        if (cancelled) return;
        if (gradeStep) {
          const since = store.generation;
          const { content } = await cut(plan, key.source, { grade: gradeStep });
          const canvas = store.put(gradedKey(contentKey), content, since);
          if (cancelled) {
            store.evict();
            return;
          }
          if (!alive(canvas)) throw new Error("the photo was closed");
          picture = { content: canvas, place: image.place };
        } else {
          picture = { base: key.source, graded: null, toS1: null, size: s1 };
        }
        from = "whole";
      }
      const canvas = drawWith(picture, assets);
      // Once drawn, a picture past what the store keeps goes: a graded content of a large
      // photo, which the store keeps as long as it is the last one given, until the photo
      // closes. Drawn again (another size of box), it is cut again, as in R3.
      store.evict();
      if (from === "whole") noteDrawnWhole(key.source);
      finish(canvas, from);
    })().catch((error) => {
      if (cancelled) return;
      console.warn("[split] the stage picture was not drawn:", error);
      setShown((now) => ({ ...now, status: "failed", key }));
      setSoft(null);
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

  // The soft one goes once the sharp one, or another soft one, is in its place, or Split is
  // left.
  useEffect(() => {
    const canvas = soft?.canvas;
    if (!canvas) return undefined;
    return () => letGo(canvas);
  }, [soft?.canvas]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active) setSoft(null);
  }, [active]);

  // Closed, or another photo: what was kept goes. (Again on the next open, as StrictMode
  // mounts it twice: nothing is kept past a cleanup.)
  const photo = doc ? photoOf(doc).source.sid : null;
  useEffect(() => () => {
    const kept = keptRef.current;
    keptRef.current = null;
    if (kept) letGo(kept.canvas);
    setShown((now) => ({ ...now, canvas: null, status: null, size: null, key: null, from: null }));
    setSoft(null);
  }, [open, photo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Of the artboard there is: one of another shape (a crop, a template while it draws) is
  // no picture of it.
  const of = layout?.size ? { w: layout.size.w, h: layout.size.h } : null;
  const fits = shown.canvas && sameShape(shown.size, of);
  const softFits = active && !fits && soft && sameShape(soft.size, of);
  return {
    canvas: fits ? shown.canvas : null,
    status: active ? shown.status : null,
    generation: shown.generation,
    size: fits ? shown.size : null,
    from: fits ? shown.from : null,
    soft: softFits ? { canvas: soft.canvas, generation: soft.generation } : null,
    softMs: softMsRef.current,
  };
}
