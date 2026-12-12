// The photo's plain layer of the preview, for the editor (render/plainLayer.js): what the
// photo's row in the layers panel, the layout's samples and the Frame tool's thumbnails are
// made of, and the colours of a palette background (R4's 丙 9).
//
// The colours are of two samples of it, at the LUT's strength 0 and 1, each read back once
// for a picture, a cut and a LUT, in a worker (inMemoryCopy), and mixed at the strength: a
// step of the strength reads nothing. Read where they are `wanted`, at once; until they are,
// there are none, never those of another picture.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { releaseCanvasImage } from "../render/canvasHelpers";
import { paletteOfSamples, paletteSampleOf } from "../render/frameBackdrop";
import { inMemoryCopy } from "../render/inMemoryCopy";
import { pickPicture } from "../render/pickPicture";
import { drawPlainLayer, plainLayerPlan, plainPartsKey } from "../render/plainLayer";

/**
 * @param {object} o
 *   open: whether the editor is
 *   pictures: pickPicture's input (EditorOverlay's); its preview tier is drawn
 *   edit: { quarterTurns, flipX, flipY, freeAngle, normalizedCrop }
 *   strength, gradedBytes, gradeCurrent: useLutTool's
 *   paletteWanted: whether the colours are asked for (the Frame tool, a palette background)
 * @returns {object}
 *   key: what its pixels are now, null without a picture
 *   ready: there is one, graded by the LUT chosen
 *   draw(): it as it is now, on a canvas the caller releases; null without a picture
 *   palette: { key, ready, get() } its colours ({ top, bottom }), null until they are read
 */
export function usePlainLayer({
  open, pictures, edit, strength = 1, gradedBytes = null, gradeCurrent = true, paletteWanted = false,
}) {
  const picture = open ? pickPicture(pictures, { tier: "preview" }) : null;
  const s1 = pictures.s1 ?? null;
  const grade = picture?.turned.graded ? `${picture.lutId}:${gradedBytes}` : null;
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

  // The two samples, of `parts`: { key, base, graded }.
  const [samples, setSamples] = useState(null);
  const wanted = !!(open && paletteWanted && parts);
  const read = samples?.key === parts ? samples : null;
  useEffect(() => {
    if (!wanted || read) return undefined;
    const { picture: now, edit: e, s1: size } = latest.current;
    let alive = true;
    let drawn = [];
    try {
      const plan = plainLayerPlan(e, { s1: size, tier: now.turned.size });
      drawn = [drawPlainLayer(plan, now, 0), now.turned.graded ? drawPlainLayer(plan, now, 1) : null];
    } catch (error) {
      console.warn("[usePlainLayer] the photo could not be drawn for its colours:", error?.message || error);
    }
    Promise.all(drawn.map((canvas) => (canvas ? inMemoryCopy(canvas) : null)))
      .then((copies) => {
        const [base = null, graded = null] = copies.map((copy) => copy && paletteSampleOf(copy));
        copies.forEach((copy) => copy && releaseCanvasImage(copy));
        if (alive) setSamples({ key: parts, base, graded });
      }, (error) => {
        console.warn("[usePlainLayer] the photo's colours could not be read:", error?.message || error);
        if (alive) setSamples({ key: parts, base: null, graded: null });
      })
      .finally(() => drawn.forEach((canvas) => canvas && releaseCanvasImage(canvas)));
    return () => { alive = false; };
  }, [wanted, parts, read]);

  const palette = useMemo(() => {
    let colors;
    return {
      key: parts && `${parts}|${read ? (lutOn ? strength : "") : "reading"}`,
      ready: !!read,
      get() {
        if (!read) return null;
        colors ??= paletteOfSamples(read.base, lutOn ? read.graded : null, strength);
        return colors;
      },
    };
  }, [parts, read, lutOn, strength]);

  return { key, ready: !!picture && !!s1 && gradeCurrent, draw, palette };
}
