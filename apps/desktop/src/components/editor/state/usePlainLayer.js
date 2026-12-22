// The photo's plain layer of the preview, for the editor (render/plainLayer.js): what the
// photo's row in the layers panel, the layout's samples and the Frame tool's thumbnails are
// made of, and the colours of a palette background (R4's 丙 9).
//
// The colours are of two samples of it, at the LUT's strength 0 and 1, each read back once
// for a picture, a cut and a LUT, in a worker (inMemoryCopy), and mixed at the strength: a
// step of the strength reads nothing. Each is kept by what it is of (the last few), the
// graded one whether or not the LUT is seen: holding Compare, or a strength through 0,
// takes the one without, read already. Read where they are `wanted`: at once for another
// picture, a LUT or a cut on its own (an undo), and for a cut that goes on changing (the
// crop's box or the ruler dragged) once it has been still a moment. Until they are read
// there are none, never those of another picture.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { releaseCanvasImage } from "../render/canvasHelpers";
import { paletteOfSamples, paletteSampleOf } from "../render/frameBackdrop";
import { inMemoryCopy } from "../render/inMemoryCopy";
import { pickPicture } from "../render/pickPicture";
import { drawPlainLayer, plainLayerPlan, plainPartsKey } from "../render/plainLayer";
import { sourceId } from "../render/roiRaster";

// How long a cut that goes on changing has to be still before its colours are read (as
// sampleBase and useSettledPalette wait), and how many samples are kept.
const SETTLE_MS = 150;
const KEPT_SAMPLES = 6;

/**
 * @param {object} o
 *   open: whether the editor is
 *   pictures: pickPicture's input (EditorOverlay's); its preview tier is drawn
 *   edit: { quarterTurns, flipX, flipY, freeAngle, normalizedCrop }
 *   strength, gradedRevision, gradeCurrent: useLutTool's
 *   paletteWanted: whether the colours are asked for (the Frame tool, a palette background)
 * @returns {object}
 *   key: what its pixels are now, null without a picture
 *   ready: there is one, graded by the LUT chosen
 *   draw(): it as it is now, on a canvas the caller releases; null without a picture
 *   palette: { key, ready, get() } its colours ({ top, bottom }), null until they are read
 */
export function usePlainLayer({
  open, pictures, edit, strength = 1, gradedRevision = null, gradeCurrent = true, paletteWanted = false,
}) {
  const picture = open ? pickPicture(pictures, { tier: "preview" }) : null;
  const s1 = pictures.s1 ?? null;
  const grade = picture?.turned.graded ? `${picture.lutId}:${gradedRevision}` : null;
  const lutOn = !!grade && strength > 0;
  const parts = picture && s1
    ? plainPartsKey({ base: picture.turned.base, crop: edit.normalizedCrop, freeAngle: edit.freeAngle, grade })
    : null;
  // A drawing of it: at a strength where the LUT is seen.
  const key = parts && (lutOn ? `${parts}|${strength}` : parts);

  const latest = useRef(null);
  latest.current = { picture, edit, s1, strength };
  const draw = useCallback(() => {
    const { picture: now, edit: e, s1: size, strength: at } = latest.current;
    if (!now || !size) return null;
    return drawPlainLayer(plainLayerPlan(e, { s1: size, tier: now.turned.size }), now, at);
  }, []);

  // The two samples: of the picture without the LUT (`baseKey`), and of its graded copy
  // where there is one, seen or not (`gradedKey`). Each kept by its key, the last few, a
  // sample or null where it could not be read.
  const graded = open && pictures.gradedTransformed ? pickPicture({ ...pictures, lutShown: true }, { tier: "preview" }) : null;
  const baseKey = picture && s1
    ? plainPartsKey({ base: picture.turned.base, crop: edit.normalizedCrop, freeAngle: edit.freeAngle })
    : null;
  const gradedKey = baseKey && graded?.turned.graded ? `${baseKey}|${graded.lutId}:${gradedRevision}` : null;
  const [samples, setSamples] = useState(() => new Map());
  const wanted = !!(open && paletteWanted && baseKey);
  const toRead = wanted ? [baseKey, gradedKey].filter((k) => k && !samples.has(k)) : [];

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

  const asked = toRead.join("\n");
  useEffect(() => {
    if (!asked) return undefined;
    const keys = asked.split("\n");
    let alive = true;
    // Of this render's picture and edit, which the keys are of.
    const read = () => {
      let drawn = [];
      try {
        const plan = plainLayerPlan(edit, { s1, tier: picture.turned.size });
        drawn = keys.map((k) => (k === baseKey ? drawPlainLayer(plan, picture, 0) : drawPlainLayer(plan, graded, 1)));
      } catch (error) {
        console.warn("[usePlainLayer] the photo could not be drawn for its colours:", error?.message || error);
      }
      const done = (read) => {
        if (!alive) return;
        setSamples((was) => {
          const next = new Map(was);
          for (const [i, k] of keys.entries()) {
            next.delete(k);
            next.set(k, read[i] ?? null);
          }
          // The oldest go, but never the two now in use (a LUT browsed reads graded ones only).
          for (const k of next.keys()) {
            if (next.size <= KEPT_SAMPLES) break;
            if (k !== baseKey && k !== gradedKey) next.delete(k);
          }
          return next;
        });
      };
      Promise.all(drawn.map((canvas) => inMemoryCopy(canvas, "palette")))
        .then((copies) => {
          const read = copies.map((copy) => copy && paletteSampleOf(copy));
          copies.forEach((copy) => copy && releaseCanvasImage(copy));
          done(read);
        }, (error) => {
          console.warn("[usePlainLayer] the photo's colours could not be read:", error?.message || error);
          done([]);
        })
        .finally(() => drawn.forEach((canvas) => releaseCanvasImage(canvas)));
    };
    // A cut that goes on changing is read once it has been still: nothing shows the colours
    // while it does (the crop tool's stage has no frame), and they are read by the time it
    // is left. Anything else at once, a cut that changed quickly but has been still since
    // (dragged before the colours were wanted, the Frame tool opened after the crop) too.
    const { key: cut, quick, at } = cutRef.current;
    const settle = quick && cut === baseKey && performance.now() - at < SETTLE_MS && keys.includes(baseKey);
    const timer = settle ? setTimeout(read, SETTLE_MS) : null;
    if (!settle) read();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where the LUT is seen the graded one is mixed in (a LUT seen has a graded copy, so a
  // `gradedKey`); where it is not, the one without is all there is to read.
  const baseSample = samples.get(baseKey) ?? null;
  const gradedSample = samples.get(gradedKey) ?? null;
  const ready = !!baseKey && samples.has(baseKey) && (!lutOn || samples.has(gradedKey));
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

  return { key, ready: !!picture && !!s1 && gradeCurrent, draw, palette };
}
