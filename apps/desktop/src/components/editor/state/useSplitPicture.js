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
// in (定10); none where the sharp one is at hand.
//
// Under a LUT each of them, the soft one too, is the photo as a panel is made of it: cut
// and straightened at that picture's own pixels, then graded by the save's step (its
// grader), then made the stage's size as it is drawn (canvas2d.cutPicture; #615). A LUT
// that is not linear makes another tone of a picture graded before it is straightened (a
// resample) than after, as the save does it. The cut is read back in a worker
// (inMemoryCopy) and graded by the LUT's workers: nothing is read back on the main thread.
// A straight cut at fractions of the picture's pixels is graded of the whole ones around
// it, and the cut drawn of them (its `rect`). What is cut and graded is kept by what it is
// of (a view store, per photo): the picture, the edit and the cut, the LUT, its strength
// and its file's version (lutVersion). A background of the photo's colours is then of the
// graded cut (composeArtboard samples it), as the panels' is; without a LUT both are of the
// window view's palette (saveDocument). Not the LUT tool's grade of the preview, which is
// of the whole photo before the cut.
//
// Drawn again for another document but for the slices (an undo too), another layout,
// depth field, LUT, version of its file or picture, and another size of box (after a pause);
// not for a drag of the region, nor for another ratio or count. The last one is kept
// while the editor is open: back in Split, it is there.

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { docEquals } from "../../../../shared/editDocument.mjs";
import { backgroundMode, lutOf } from "../doc/canvasCommands";
import { patchBoard, photoOf } from "../doc/commands";
import { lutsOfPictures } from "../doc/pictureEdits";
import { sliceInputsOf } from "../doc/slices";
import { loadMockupImage } from "../mockups";
import { blockToS1 } from "../render/blockDecode";
import { getSourceDimensions, releaseCanvasImage } from "../render/canvasHelpers";
import { cutContent, cutPicture, gradingInMemory, paint, prepare } from "../render/executors/canvas2d";
import { inMemoryCopy } from "../render/inMemoryCopy";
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
 *   measure, pictureSize (the layout's env's, as the save has them)
 * @returns {{ plan, scale, s1, sharp } | null}  null without a size
 */
export function stagePlanOf(doc, layout, { long, preview, source = null, measure = null, pictureSize }) {
  if (!doc || !layout || !(long > 0)) return null;
  const s1 = sizeOf(source) ?? sizeOf(preview);
  if (!s1) return null;
  const { sid } = photoOf(doc).source;
  const env = { measure, pictureSize };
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
// A picture cut and graded (canvas2d.cutPicture's { content, rect }), as the store keeps it.
const gradedOf = ({ content, rect = null }) => ({ content, rect });

/**
 * @param {object} options
 *   open: the editor is open (the picture kept is let go of when it closes)
 *   active: the split tool is in use (it is drawn only then)
 *   doc, layout: the live document and its layout
 *   box: the artboard's box on the stage ({ width, height }), dpr: device pixels per px
 *   preview, source: the photo's preview and its full-size picture
 *   env: depth (the photo's field, or null), grade (the LUT tool's grader: lut → the save's
 *     step, or null), lutVersion (id → the version of the LUT's file, useLutTool's
 *     versionOf), pictures (drawLayers.layerDrawer; another of them for each drawing: what is
 *     made of the pictures for one goes with it), blobs, measure, pictureSize; palette: a
 *     palette background's colours { key, ready, get() }, the window view's (丙 9), used
 *     where nothing is graded; roi: the window's last raster (useRoiRaster's `kept`);
 *     decodeBlock: blockDecode.decodeBlock where blocks are decoded off the main thread,
 *     else null.
 *     For the tests: mockupImage, prepare, paint (plan, assets, picture, { palette }) → a
 *     canvas, cut (canvas2d.cutContent), cutPicture (canvas2d.cutPicture), copy
 *     (inMemoryCopy), nextFrame, release (of a canvas), store (a view store's maker)
 * @returns {{ canvas, status: "ready"|"drawing"|"failed"|null, generation, size, from,
 *   soft, softMs }}  the canvas is null where there is none of the artboard's shape (a
 *   placeholder is shown); `from` what it was drawn from ("preview", "roi", "block",
 *   "whole", "stored"); `soft` { canvas, generation } of the preview while the sharp one is
 *   on its way (定10), else null; softMs how long the last soft one took to paint
 */
export function useSplitPicture({ open, active, doc, layout, box, dpr = 1, preview, source, env }) {
  const {
    depth = null, grade: grader = null, lutVersion = null, pictures, blobs = null, measure = null, pictureSize,
    palette = null, roi = null, decodeBlock = null,
    mockupImage = loadMockupImage, prepare: prepareAssets = prepare, paint: paintStage = paintOnCanvas, cut = cutContent,
    cutPicture: cutGraded = cutPicture, copy = inMemoryCopy,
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

  // The pictures made of this photo, sharp and plain or cut and graded, and the blocks being
  // decoded: one store a photo opened, and a preview of it (as useRoiRaster's), made and
  // cleared by the same effect.
  const storeRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const held = { store: makeStore({ release: (canvas) => letGo(canvas) }), decoding: new Map() };
    storeRef.current = held;
    return () => {
      if (storeRef.current === held) storeRef.current = null;
      held.store.clear();
    };
  }, [open, source, preview]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // What it is drawn of: another of these is another picture. Under a LUT, which one, at
  // what strength, of which version of its file (lutVersion); graded where there is the
  // save's step to grade with, as the save is. The window view's palette only where the
  // background is of it and the picture is not graded: a graded picture's are its own.
  const lutNow = bare ? lutOf(photoOf(bare).adjustments ?? []) : null;
  const lutKey = lutNow && lutNow.strength > 0 && grader
    ? `${lutNow.id}:${lutVersion?.(lutNow.id) ?? "?"}@${lutNow.strength}`
    : null;
  // And of which version of its file each LUT of the pictures added to it is.
  const pictureLuts = useMemo(() => (bare ? lutsOfPictures(bare) : []), [bare]);
  const picturesKey = pictureLuts.map((id) => `${id}:${lutVersion?.(id) ?? "?"}`).join("|");
  const usesPalette = !!bare && backgroundMode(bare.artboards[0]?.fill) === "palette";
  const shownPalette = usesPalette && !lutKey ? palette : null;
  const key = useMemo(
    () => (bare && layout && long ? { bare, layout, long, preview, source, depth, grader, pictures, palette: shownPalette, lutKey, picturesKey } : null),
    [bare, layout, long, preview, source, depth, grader, pictures, shownPalette, lutKey, picturesKey],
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
      const made = stagePlanOf(key.bare, key.layout, { long: key.long, preview: key.preview, source: key.source, measure, pictureSize });
      if (!made) throw new Error("the artboard has no size to draw");
      const { plan, s1 } = made;
      const image = imageOf(plan);
      // Under a LUT every picture is of the photo cut and straightened at that picture's own
      // pixels, then graded by the save's step (cutPicture), as each panel is (#615): kept by
      // what it is of, the edit, the cut and the LUT, in the view store.
      const gradeStep = key.lutKey ? key.grader(lutOf(image.adjust)) : null;
      const previewPicture = key.preview ? {
        base: key.preview, graded: null, toS1: affine.scale(s1.w / key.preview.width, s1.h / key.preview.height),
      } : null;
      const res = { depth: key.depth, pictures: key.pictures.another?.() ?? key.pictures, mockupImage, blobs, trace: null };
      // Its colours are read in a worker; the key changes as they come. Under a LUT there
      // are none: the background is of the picture's own (composeArtboard samples it).
      if (key.palette?.ready === false) return;
      const paletteNow = key.palette?.get?.() ?? undefined;
      const drawWith = (picture, assets, on = plan) => paintStage(on, assets, picture, { palette: paletteNow });
      const held = storeRef.current;
      const cutKey = JSON.stringify([image.source.edit, image.source.cut]);
      const gradedKey = (pictureKey) => `graded|${pictureKey}|${cutKey}|${key.lutKey}`;
      const stored = (k) => {
        const canvas = k && held ? held.store.get(k) : null;
        return alive(canvas) ? canvas : null;
      };
      // What is kept cut and graded: { content, rect }, paint()'s picture as it is.
      const storedCut = (k) => {
        const cut = k && held ? held.store.get(k) : null;
        return alive(cut?.content) ? cut : null;
      };
      // The picture cut, straightened and graded, kept: by the time it is back the step may
      // be done. Of the plan's edit and cut, at any size of the box.
      const gradedCut = async (pictureKey, picture) => {
        const kept = storedCut(gradedKey(pictureKey));
        if (kept) return kept;
        if (!held) throw new Error("the photo is not open");
        const since = held.store.generation;
        const made = await cutGraded(plan, picture, { grade: gradeStep });
        const cut = held.store.put(gradedKey(pictureKey), gradedOf(made), since);
        if (!alive(cut?.content)) throw new Error("the photo was closed");
        return cut;
      };
      const previewKey = key.preview ? `preview|${sourceId(key.preview)}` : null;

      if (!made.sharp) {
        if (!previewPicture) throw new Error("there is no preview to draw from");
        const [assets, graded] = await Promise.all([
          prepareAssets(plan, res, { layers: true }),
          gradeStep ? gradedCut(previewKey, previewPicture) : null,
        ]);
        if (cancelled) return;
        const canvas = drawWith(graded ?? previewPicture, assets);
        held?.store.evict();
        finish(canvas, "preview");
        return;
      }

      // ── the sharp picture ──
      if (!held) throw new Error("the photo is not open");
      const { store, decoding } = held;
      const { roi: windowRoi, decodeBlock: decode } = atHandRef.current;
      const frames = makeFrames(image.geometry, { s1: image.s1 });
      const roiNow = windowRoi && windowRoi.source === key.source && alive(windowRoi.canvas)
        && roiCovers(windowRoi, frames) && roiDense(windowRoi, made.scale) ? windowRoi : null;
      const block = splitBlockOf(key.source, frames, key.preview, made.scale);
      const blockKey = block && `raster|${block.key}`;
      const roiKey = roiNow && `roi|${roiNow.key}`;
      const contentKey = `content|${sourceId(key.source)}`;

      // At hand: kept already, a block decoded before, or the window's raster. Under a LUT
      // what is kept cut and graded is of this cut; a block or the window's raster is cut and
      // graded first (`gradeKey`: what it is kept by), so a block decoded for another cut in
      // it is not decoded again.
      let hand = null;
      if (gradeStep) {
        const kept = (roiNow && storedCut(gradedKey(roiKey))) || (block && storedCut(gradedKey(blockKey))) || storedCut(gradedKey(contentKey));
        if (kept) hand = { picture: kept, from: "stored" };
      }
      if (!hand) {
        const blockRaster = block && stored(blockKey);
        if (blockRaster) hand = { picture: rasterPicture(block, blockRaster), from: "stored", gradeKey: blockKey };
      }
      if (!hand && roiNow) hand = { picture: rasterPicture(roiNow, roiNow.canvas), from: "roi", gradeKey: roiKey };
      if (hand) {
        const [assets, graded] = await Promise.all([
          prepareAssets(plan, res, { layers: true }),
          hand.gradeKey && gradeStep ? gradedCut(hand.gradeKey, hand.picture) : null,
        ]);
        if (cancelled) return;
        const canvas = drawWith(graded ?? hand.picture, assets);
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
      // The soft one, of the preview: under a LUT cut and graded too, as small as the preview
      // leaves the crop. One that could not be graded is not shown.
      const softCut = gradeStep && previewPicture ? gradedCut(previewKey, previewPicture).catch((error) => {
        console.warn("[split] the soft picture was not graded:", error?.message || error);
        return null;
      }) : null;
      const assets = await prepareAssets(plan, res, { layers: true });
      if (cancelled) return;
      let softPicture = previewPicture;
      if (softCut) {
        softPicture = await softCut;
        if (cancelled) return;
      }
      if (softPicture) {
        const t0 = performance.now();
        const softPlan = stagePlanOf(key.bare, key.layout, {
          long: Math.max(1, Math.round(key.long * SOFT_SCALE)), preview: key.preview, source: key.source, measure, pictureSize,
        })?.plan ?? plan;
        const canvas = drawWith(softPicture, assets, softPlan);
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
          picture = await gradedCut(blockKey, picture);
          if (cancelled) return;
        }
      }
      if (!picture) {
        // The photo decoded whole, as before: the soft one on the screen first, as this holds
        // the main thread while all of the photo is drawn (decoded, uploaded) once.
        if (softPicture) await nextFrame();
        if (cancelled) return;
        if (gradeStep) {
          const since = store.generation;
          const made = await cut(plan, key.source, { grade: gradingInMemory(gradeStep, copy) });
          const kept = store.put(gradedKey(contentKey), gradedOf(made), since);
          if (cancelled) {
            store.evict();
            return;
          }
          if (!alive(kept?.content)) throw new Error("the photo was closed");
          picture = kept;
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
