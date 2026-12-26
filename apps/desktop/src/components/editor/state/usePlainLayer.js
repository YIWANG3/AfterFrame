// The photo's plain layer of the preview, for the editor (render/plainLayer.js): what the
// photo's row in the layers panel, the layout's samples and the templates' thumbnails are
// made of, and the colours of a palette background.
//
// The colours are of two samples of it, at the LUT's strength 0 and 1, each read back once
// for a picture, a cut and a LUT, in a worker (inMemoryCopy), and mixed at the strength: a
// step of the strength reads nothing. Each is kept by what it is of, the graded one whether
// or not the LUT is seen: holding Compare, or a strength through 0, takes the one without,
// read already. Read where they are `wanted`: at once for another picture, a LUT or a cut on
// its own (an undo), and for a cut that goes on changing (the crop's box or the ruler
// dragged) once it has been still a moment. Until they are read there are none, never those
// of another picture: one that is about to be shown can have them read before (`prepare`).
// A save has the file made in them too (`colorsOf`), where they were read.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { releaseCanvasImage } from "../render/canvasHelpers";
import { paletteOfSamples, paletteSampleOf } from "../render/frameBackdrop";
import { inMemoryCopy } from "../render/inMemoryCopy";
import { pickPicture } from "../render/pickPicture";
import { drawPlainLayer, plainLayerPlan, plainPartsKey } from "../render/plainLayer";
import { sourceId } from "../render/roiRaster";

// How long a cut that goes on changing has to be still before its colours are read (as
// sampleBase and useSettledPalette wait), and how many samples are kept of each picture.
const SETTLE_MS = 150;
const KEPT_SAMPLES = 6;

// The samples that were read, null where one could not be. The last few asked for of each
// picture (the turned preview), so that none read of one takes the place of another's, and
// they go with it.
function createSamples() {
  const pictures = new WeakMap(); // turned preview → Map, key → sample, the last asked for at the end
  const put = ({ key, picture: { turned } }, value) => {
    const kept = pictures.get(turned.base) ?? new Map();
    pictures.set(turned.base, kept);
    kept.delete(key);
    kept.set(key, value);
    if (kept.size > KEPT_SAMPLES) kept.delete(kept.keys().next().value);
  };
  return {
    put,
    /** What was read, undefined where it was not. */
    get(sample) {
      const value = pictures.get(sample.picture.turned.base)?.get(sample.key);
      if (value !== undefined) put(sample, value);
      return value;
    },
  };
}

// The samples the colours of a picture of the photo are mixed of, { key, picture, strength }:
// it without the LUT, then its graded copy where there is one. None without a picture.
// `turned`: { base, s1, grade }, see prepare.
function samplesOf({ base, s1, grade = null }, geometry) {
  const picture = pickPicture({
    preview: base, transformedPreview: base, s1,
    gradedPreview: grade?.canvas, gradedTransformed: grade?.canvas, gradedId: grade?.id, lutShown: !!grade,
  }, { tier: "preview" });
  if (!picture) return [];
  const key = plainPartsKey(geometry, { s1, base });
  const without = { key, picture, strength: 0 };
  return picture.turned.graded ? [without, { key: `${key}|${grade.id}:${grade.revision}`, picture, strength: 1 }] : [without];
}

/**
 * @param {object} o
 *   open: whether the editor is
 *   pictures: pickPicture's input (EditorOverlay's); its preview tier is drawn
 *   geometry: the photo's
 *   strength, gradedRevision, gradeCurrent: useLutTool's
 *   paletteWanted: whether the colours are asked for (the frame's panels, a palette background)
 * @returns {object}
 *   key: what its pixels are now, null without a picture
 *   ready: there is one, graded by the LUT chosen
 *   draw(): it as it is now, on a canvas the caller releases; null without a picture
 *   palette: { key, ready, get() } its colours ({ top, bottom }), null until they are read
 *   prepare(turned, geometry) → Promise: reads the colours of a picture that is about to be
 *     shown, by that geometry of the photo. `turned`: { base, s1, grade }, it turned and mirrored, the size
 *     of the photo it is of, and the turned copy under the LUT, useLutTool's gradeOf():
 *     { canvas, id, revision }, null without one. Never rejects
 *   isReady(turned, geometry): whether there is nothing of them left to read
 *   colorsOf(turned, geometry, strength): the colours of that picture by that geometry, at
 *     that strength of its LUT, which are `palette`'s where it is the one shown; null where
 *     they were not read, or could not be. Nothing is read for it
 */
export function usePlainLayer({
  open, pictures, geometry, strength = 1, gradedRevision = null, gradeCurrent = true, paletteWanted = false,
}) {
  const picture = open ? pickPicture(pictures, { tier: "preview" }) : null;
  const s1 = pictures.s1 ?? null;
  const grade = picture?.turned.graded ? `${picture.lutId}:${gradedRevision}` : null;
  const lutOn = !!grade && strength > 0;
  const parts = picture && s1
    ? plainPartsKey(geometry, { s1, base: picture.turned.base, grade })
    : null;
  // A drawing of it: at a strength where the LUT is seen.
  const key = parts && (lutOn ? `${parts}|${strength}` : parts);

  const latest = useRef(null);
  latest.current = { picture, geometry, s1, strength };
  const draw = useCallback(() => {
    const { picture: now, geometry: of, s1: size, strength: at } = latest.current;
    if (!now || !size) return null;
    return drawPlainLayer(plainLayerPlan(of, { s1: size, tier: now.turned.size }), now, at);
  }, []);

  // The two samples: of the picture without the LUT (`baseKey`), and of its graded copy
  // where there is one, seen or not (`gradedKey`).
  const { gradedTransformed, gradedId } = pictures;
  const grading = gradedTransformed && { canvas: gradedTransformed, id: gradedId, revision: gradedRevision };
  const own = picture ? samplesOf({ base: picture.turned.base, s1, grade: grading }, geometry) : [];
  const [baseKey = null, gradedKey = null] = own.map((sample) => sample.key);
  const [samples] = useState(createSamples);
  const [, sampled] = useReducer((count) => count + 1, 0);
  const [baseSample, gradedSample] = own.map(samples.get);
  const toRead = paletteWanted ? own.filter((sample) => samples.get(sample) === undefined) : [];

  // Draws them now and reads them in the worker, of one picture and geometry. Kept also where
  // that is not on screen any more by then: it may come back.
  const read = useCallback(async (wanted, { s1: size, geometry: of }) => {
    const drawn = [];
    let found = [];
    try {
      const plan = plainLayerPlan(of, { s1: size, tier: wanted[0].picture.turned.size });
      for (const sample of wanted) drawn.push(drawPlainLayer(plan, sample.picture, sample.strength));
      const copies = await Promise.all(drawn.map((canvas) => inMemoryCopy(canvas, "palette")));
      found = copies.map((copy) => copy && paletteSampleOf(copy));
      copies.forEach((copy) => copy && releaseCanvasImage(copy));
    } catch (error) {
      console.warn("[usePlainLayer] the photo's colours could not be read:", error?.message || error);
    }
    drawn.forEach((canvas) => releaseCanvasImage(canvas));
    wanted.forEach((sample, i) => samples.put(sample, found[i] ?? null));
    sampled();
  }, [samples]);

  // When the cut last changed, and whether that came on the heels of the change before it,
  // of the same picture: a drag of the crop's box or of the ruler, whose next step is a
  // moment away. Noted before the read below looks.
  const cutRef = useRef({ key: null, source: null, at: -Infinity, quick: false });
  const source = picture ? sourceId(picture.turned.base) : null;
  useEffect(() => {
    const was = cutRef.current;
    if (was.key === baseKey) return; // StrictMode's second run
    const at = performance.now();
    cutRef.current = { key: baseKey, source, at, quick: was.source === source && at - was.at < SETTLE_MS };
  }, [baseKey, source]);

  const asked = toRead.map((sample) => sample.key).join("\n");
  useEffect(() => {
    if (!asked) return undefined;
    // Of this render's picture and geometry, which the keys are of.
    const start = () => { void read(toRead, { s1, geometry }); };
    // A cut that goes on changing is read once it has been still: nothing shows the colours
    // while it does (the crop tool's stage has no frame), and they are read by the time it
    // is left. Anything else at once, a cut that changed quickly but has been still since
    // (dragged before the colours were wanted, a frame's panel shown after the crop) too.
    const { key: cut, quick, at } = cutRef.current;
    const settle = quick && cut === baseKey && performance.now() - at < SETTLE_MS && toRead[0].key === baseKey;
    const timer = settle ? setTimeout(start, SETTLE_MS) : null;
    if (!settle) start();
    return () => clearTimeout(timer);
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where the LUT is seen the graded one is mixed in (a LUT seen has a graded copy, so a
  // `gradedKey`); where it is not, the one without is all there is to read.
  const ready = baseSample !== undefined && (!lutOn || gradedSample !== undefined);
  const palette = useMemo(() => {
    let colors;
    return {
      key: baseKey && `${lutOn ? gradedKey : baseKey}|${ready ? (lutOn ? strength : "") : "reading"}`,
      ready,
      get() {
        if (!ready) return null;
        colors ??= paletteOfSamples(baseSample, lutOn ? gradedSample : null, strength);
        return colors;
      },
    };
  }, [baseKey, gradedKey, ready, lutOn, baseSample, gradedSample, strength]);

  const isReady = useCallback((turned, of) => samplesOf(turned, of).every((sample) => samples.get(sample) !== undefined), [samples]);
  const prepare = useCallback(async (turned, of) => {
    const missing = samplesOf(turned, of).filter((sample) => samples.get(sample) === undefined);
    if (missing.length) await read(missing, { s1: turned.s1, geometry: of });
  }, [samples, read]);

  const colorsOf = useCallback((turned, of, at) => {
    const [base, graded = null] = samplesOf(turned, of).map(samples.get);
    return base && (graded || !turned.grade) ? paletteOfSamples(base, graded, at) : null;
  }, [samples]);

  return { key, ready: !!picture && !!s1 && gradeCurrent, draw, palette, prepare, isReady, colorsOf };
}
