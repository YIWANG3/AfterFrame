// The photo's row's picture in the layers panel (docs/edit-document.md 8.2): the photo as
// it is seen, cut, turned and graded, 20 px. Made as the Frame tool's template thumbnails
// are (state/useFrameTool.js): the plain preview made smaller on the GPU, read back in a
// worker (inMemoryCopy), and only that copy in memory drawn here, so the main thread never
// waits for the GPU for it. Made again only when the photo as it is seen changes, once
// that has settled: not while a slider drags, nor for a layer typed in or dragged. The
// row's icon until there is one. Only drawn while its row is: the panel open.

import { useEffect, useRef, useState } from "react";
import { releaseCanvasImage } from "../render/canvasHelpers";
import { inMemoryCopy } from "../render/inMemoryCopy";
import { thumbPhoto } from "../render/thumbPhoto";

// 20 css px, drawn at twice that.
export const PHOTO_THUMB_PX = 40;
// As the template thumbnails': a change that comes again at once (a slider, an undo) is
// one picture, of the last.
export const PHOTO_THUMB_SETTLE_MS = 200;
const CORNER = 3;

/** Where a picture `width` × `height` goes in a square of `size`: all of it, centred. */
export function containRect(width, height, size = PHOTO_THUMB_PX) {
  const scale = size / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return { x: Math.floor((size - w) / 2), y: Math.floor((size - h) / 2), w, h };
}

// `small`, a canvas in memory, onto the row's canvas.
function paint(canvas, small) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const { x, y, w, h } = containRect(small.width, small.height, canvas.width);
  ctx.save();
  if (typeof ctx.roundRect === "function") {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, CORNER);
    ctx.clip();
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, x, y, w, h);
  ctx.restore();
}

/**
 * @param {object} props
 *   source: { key, ready, make() }: key says what the photo is as it is seen (null without
 *     a picture), ready that it is graded by the LUT chosen; make() gives a canvas of it
 *     that is this one's to let go of (usePlainPreview's layoutKey, ready, layoutPlain)
 *   onDrawn(): once for each picture drawn (the test backdoor's getLayerThumbsMade)
 *   fallback: shown until there is a picture (the row's icon)
 *   dimmed: drawn faintly, as the row's name is
 */
export default function PhotoThumb({ source, onDrawn, fallback = null, dimmed = false }) {
  const canvasRef = useRef(null);
  // The latest, for a picture made after the props it was asked for.
  const latest = useRef(null);
  latest.current = { make: source?.make, onDrawn };
  const drawnKey = useRef(null);
  const [drawn, setDrawn] = useState(false);
  const key = source?.key ?? null;
  const ready = !!source?.ready;

  useEffect(() => {
    if (!key || !ready || drawnKey.current === key) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      (async () => {
        const content = latest.current.make?.();
        if (!content) return;
        const scaled = thumbPhoto(content);
        releaseCanvasImage(content);
        const small = await inMemoryCopy(scaled);
        releaseCanvasImage(scaled);
        const canvas = canvasRef.current;
        if (alive && canvas) {
          paint(canvas, small);
          drawnKey.current = key;
          setDrawn(true);
          latest.current.onDrawn?.();
        }
        releaseCanvasImage(small);
      })().catch((error) => console.warn("[PhotoThumb] not drawn:", error?.message || error));
    }, PHOTO_THUMB_SETTLE_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, ready]);

  return (
    <>
      <canvas
        ref={canvasRef}
        data-testid="layer-thumb"
        width={PHOTO_THUMB_PX}
        height={PHOTO_THUMB_PX}
        aria-hidden="true"
        className={`h-5 w-5 flex-none${drawn ? "" : " hidden"}${dimmed ? " opacity-40" : ""}`}
      />
      {!drawn && fallback}
    </>
  );
}
