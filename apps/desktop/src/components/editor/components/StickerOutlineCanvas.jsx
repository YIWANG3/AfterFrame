// A sticker's outline on the stage: a canvas under the sticker's <img>, drawn as the
// save draws it (render/stickerOutline). It is as large as the outline reaches past the
// picture, and goes with it: moved, it is not drawn again; made larger or smaller, by
// the corner or by zooming, it is stretched, and drawn again at its new size SETTLE_MS
// after the size last changed, one outline a frame. Its pixels are those of the screen,
// up to what artboardBacking allows: past that it is only stretched, never drawn again.
//
// Not while the size is still changing (R4's P4 and ST, 2026-12-11): drawn again each
// time it was 1.25 or 2 times off, three outlines wheeled from the fit to 5 or 20 times
// took 0.7 to 1.1 ms more of the main thread a wheel event; drawn once the wheel stops,
// no more than the bench's noise, and no frame longer for it. While a zoom goes on an
// outline is soft, stretched.

import { useCallback, useLayoutEffect, useRef } from "react";
import { drawOutline, outlineBacking } from "../render/stickerOutline";

export const SETTLE_MS = 150;

// Outlines drawn again one a frame: a zoom that makes several larger at once does not
// draw them all in one.
const waiting = new Set();
let frame = 0;
function drawNext() {
  frame = 0;
  const [next] = waiting;
  if (!next) return;
  waiting.delete(next);
  next();
  if (waiting.size) frame = requestAnimationFrame(drawNext);
}
export const outlineFrames = {
  add(draw) {
    waiting.add(draw);
    if (!frame) frame = requestAnimationFrame(drawNext);
  },
  delete: (draw) => waiting.delete(draw),
  get size() { return waiting.size; },
};

// Whether what is drawn as `a` is, to the eye, what `b` would draw: the same picture,
// outline and colour, the picture's box in the canvas's pixels within a pixel or 0.2 %
// of it, as when a sticker past artboardBacking's cap is made larger still. Then what
// is drawn stays, stretched to the new size.
function samePixels(a, b) {
  const near = (x, y) => Math.abs(x - y) <= Math.max(1, 0.002 * y);
  return !!a && a.image === b.image && a.outlineWidth === b.outlineWidth && a.color === b.color
    && near(a.box.width, b.box.width) && near(a.box.height, b.box.height);
}

// Where the canvas drawn as `drawn` goes about a picture shown `width` px wide, in CSS px.
function place(canvas, drawn, width) {
  const k = width / drawn.width / drawn.scale;
  Object.assign(canvas.style, {
    left: `${-drawn.pad * k}px`,
    top: `${-drawn.pad * k}px`,
    width: `${drawn.W * k}px`,
    height: `${drawn.H * k}px`,
  });
}

/**
 * @param {object} props
 *   picture: the sticker's picture, decoded (an <img>, or null until it is)
 *   width, height: how large it is shown, CSS px
 *   outlineWidth: in the picture's own px
 *   color: the outline's CSS colour, with its opacity
 */
export default function StickerOutlineCanvas({ picture, width, height, outlineWidth, color }) {
  const canvasRef = useRef(null);
  const latest = useRef(null);
  latest.current = { picture, width, height, outlineWidth, color };
  // What the canvas has: outlineBacking's, and the width, picture, outline and colour
  // it was drawn for (not the width it is shown at, when only stretched since).
  const drawnRef = useRef(null);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const { picture: image, width: w, height: h, outlineWidth: o, color: c } = latest.current;
    if (!canvas || !(image?.naturalWidth > 0) || !(w > 0) || !(h > 0)) return;
    const made = outlineBacking({ width: w, height: h, outlineWidth: o, pictureWidth: image.naturalWidth, dpr: window.devicePixelRatio || 1 });
    const wanted = { ...made, width: w, image, outlineWidth: o, color: c };
    if (!samePixels(drawnRef.current, wanted)) {
      canvas.width = made.W;
      canvas.height = made.H;
      drawOutline(canvas.getContext("2d"), image, made.box, { px: made.px, color: c });
      drawnRef.current = wanted;
    }
    place(canvas, drawnRef.current, w);
  }, []);

  // What it shows changed: drawn again before it is seen. Not its height, which goes
  // with its width: the picture's shape is the picture's.
  useLayoutEffect(() => {
    draw();
    return () => outlineFrames.delete(draw);
  }, [draw, picture, outlineWidth, color]);

  // Its size changed: stretched, and drawn again once it is still. Several settle
  // together (a zoom makes every sticker larger): one a frame.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const drawn = drawnRef.current;
    if (!canvas || !drawn) return undefined;
    place(canvas, drawn, width);
    if (width === drawn.width) return undefined;
    const timer = setTimeout(() => outlineFrames.add(draw), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [draw, width]);

  return (
    <canvas
      ref={canvasRef}
      data-sticker-outline=""
      aria-hidden="true"
      style={{ position: "absolute", pointerEvents: "none" }}
    />
  );
}
