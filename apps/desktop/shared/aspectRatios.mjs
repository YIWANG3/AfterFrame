// The ratios there are to pick, and how one is read: the one list and the one reading of it, for
// the tools, the gallery's filter, a document (editDocument.mjs) and both processes. A ratio is
// words ("4:5"), or in a document numbers too ({ w, h }: an artboard's turned the other way
// round, doc/artboardCommands.js). A place that has some of them only has its own choice of them:
// a slice's are SLICE_ASPECT_KEYS, AI Repaint's what its models take.
//
// Plain ESM with no imports, as splitGeometry.mjs is and for the same reason.

/** The ratios, in the order they are always in: a square, then each upright and lying. */
export const ASPECTS = /* @__PURE__ */ Object.freeze(["1:1", "4:5", "5:4", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9"]);

/** The crop tool's: those, and the cinema's. */
export const CROP_ASPECTS = /* @__PURE__ */ Object.freeze([...ASPECTS, "2.35:1"]);

/** The two sides of a ratio in words: { w: 4, h: 5 } for "4:5"; null for what is not one. */
export function aspectSides(words) {
  const m = typeof words === "string" ? words.match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/) : null;
  if (!m) return null;
  const w = Number(m[1]), h = Number(m[2]);
  return w > 0 && h > 0 ? { w, h } : null;
}

/** What a ratio is called: "4:5" for { w: 4, h: 5 }, words as they are, null for none. Two
 *  ratios are the same by it. */
export function aspectWords(aspect) {
  if (aspect && typeof aspect === "object") return `${aspect.w}:${aspect.h}`;
  return typeof aspect === "string" ? aspect : null;
}

/** Its width over its height, of words and of numbers; null where it is no ratio. */
export function aspectRatioOf(aspect) {
  const sides = aspectSides(aspectWords(aspect));
  return sides ? sides.w / sides.h : null;
}
