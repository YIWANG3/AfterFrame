// How the artboard on screen is drawn on a canvas: how many pixels it gets, and what
// makes it be drawn again (components/PlanCanvas.jsx). Pure.

import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS } from "./canvasHelpers";

// The artboard zoomed in is larger than the stage, and the preview has no more than
// this to show. Past it the canvas is stretched.
const MAX_EDGE = MAX_CANVAS_EDGE;
const MAX_PIXELS = MAX_CANVAS_PIXELS;

// The canvas for an artboard shown at `rect` (on screen): { W, H }, its pixels. By the
// canvas's own size and not by the screen's density: it is stretched back over `rect`.
// Where the photo goes on it is the plan's (drawView.drawFramed, R5's C3), not the
// layout's.
export function artboardBacking({ rect, dpr = 1, maxEdge = MAX_EDGE, maxPixels = MAX_PIXELS }) {
  const width = rect.width * dpr;
  const height = rect.height * dpr;
  const k = Math.min(1, maxEdge / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
  return { W: Math.max(1, Math.round(width * k)), H: Math.max(1, Math.round(height * k)) };
}

// The layout is told apart in steps of this share of a side, less than a pixel of the
// canvas. Not a whole number of them, nor a fraction: the share a margin takes is a
// plain fraction, a half often, and must not fall half way between two steps, where a
// rounding error in the view would move it back and forth.
const LAYOUT_STEPS = 1e5 * Math.SQRT1_2;
export const inSteps = (part, whole) => Math.round((part / whole) * LAYOUT_STEPS);

// What the canvas shows, as two strings:
//   content  what is in it: the photo, what is around it, and where. Not where the
//            artboard is on screen, nor how large
//   size     how many pixels it has
export function artboardKeys({ rect, contentRect, backing, plainKey, bg, photoStyle, mockup }) {
  return {
    content: [
      plainKey,
      inSteps(rect.height, rect.width),
      inSteps(contentRect.x - rect.x, rect.width), inSteps(contentRect.y - rect.y, rect.height),
      inSteps(contentRect.width, rect.width), inSteps(contentRect.height, rect.height),
      JSON.stringify([bg || null, photoStyle || null, mockup || null]),
    ].join("|"),
    size: `${backing.W}x${backing.H}`,
  };
}
