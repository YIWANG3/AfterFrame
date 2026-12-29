// Parts of a context, as [x0, y0, x1, y1] in the px it is drawn in: which part of something is on
// its canvas at all, so that no canvas is made of the rest.

/** What of the context's own px there are, in the px it is drawn in now: a group's canvas, or a
 *  layer's that was cut, is drawn on in the stage's (moved, and nothing else). */
export function areaOf(ctx) {
  const { e = 0, f = 0 } = ctx.getTransform?.() ?? {};
  return [-e, -f, ctx.canvas.width - e, ctx.canvas.height - f];
}
export const grown = ([x0, y0, x1, y1], by) => [x0 - by, y0 - by, x1 + by, y1 + by];
export const wholePx = ([x0, y0, x1, y1]) => [Math.floor(x0), Math.floor(y0), Math.ceil(x1), Math.ceil(y1)];
export const meet = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
export const isEmpty = ([x0, y0, x1, y1]) => !(x1 > x0 && y1 > y0);
