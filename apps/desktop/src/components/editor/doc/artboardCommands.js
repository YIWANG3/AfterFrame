// What can be done to the artboard itself: its ratio turned the other way, and the size it
// is exported at. As in commands.js a command that changes nothing returns the document
// itself, and asking for what cannot be done throws a RangeError.

import { valueEquals } from "../../../../shared/editDocument.mjs";
import { CANVAS_ASPECTS, aspectRatioOf } from "../imageMath";
import { boardOf, patchBoard } from "./commands";
import { NOMINAL_SHORT_EDGE } from "./layout";

const EDGES = ["top", "right", "bottom", "left"];

// The same ratio but for the last digits, which a ratio of R loses.
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

const ratioOf = (aspect) => (aspect && typeof aspect === "object" ? aspect.w / aspect.h : aspectRatioOf(aspect));

/**
 * The artboard's size with no ratio of its own, of its layout (doc/layout.js): the photo,
 * the margins the user gave, and the camera's body around it, which is all the margins
 * are but what a ratio widens (imageMath.resolveCanvasPad).
 */
function bareSize(doc, layout) {
  const { pad } = boardOf(doc).size;
  const { box } = layout.photo;
  const margin = (edge) => (pad?.[edge] || 0) + layout.pad[edge] - layout.bands[edge];
  const [top, right, bottom, left] = EDGES.map(margin);
  return { w: box.w + left + right, h: box.h + top + bottom };
}

// The ratio the artboard is laid out to: the one it has, else the bare one.
function hugged(doc, layout) {
  const board = boardOf(doc);
  if (board.size.mode !== "hug" || !layout?.photo) throw new RangeError("Only an artboard that hugs its photo has a ratio to turn");
  const bare = bareSize(doc, layout);
  const own = ratioOf(board.size.aspect);
  return { board, bare, ratio: own > 0 ? own : bare.w / bare.h };
}

const presetOf = (ratio) => CANVAS_ASPECTS.find((preset) => near(aspectRatioOf(preset), ratio)) ?? null;

// Square to the pixel, at the size the layout takes a photo to be (its short edge
// NOMINAL_SHORT_EDGE px): a square crop of a 6000 × 4000 photo is 4001 × 4000, which with no
// ratio is laid out the same either way round (imageMath.resolveCanvasPad).
const squareToAPixel = ({ w, h }) => Math.abs(w - h) * NOMINAL_SHORT_EDGE <= 1;

// The bare one turned, as rotateArtboard stores it: none where it is square to the pixel.
const turnedOf = (bare) => (squareToAPixel(bare) ? null : { w: bare.h, h: bare.w });

/**
 * The artboard turned between landscape and portrait: its ratio the other way. That is no
 * ratio where it is the photo's own (with its margins and camera), a preset where it is one,
 * else the one there is the other way, else the bare one's. A square is the document
 * itself, and so is one of no ratio a pixel from square (squareToAPixel). The photo stays
 * as it is: it keeps an edge, and the margins make the rest. The bare one's follows the
 * photo through what is written after (followTurn).
 * @param {object} layout  resolveArtboard's of `doc`
 */
export function rotateArtboard(doc, layout) {
  const { board, bare, ratio } = hugged(doc, layout);
  const { aspect } = board.size;
  if (near(ratio, 1) || (aspect == null && !turnedOf(bare))) return doc;
  const turned = 1 / ratio;
  let next;
  if (near(turned, bare.w / bare.h)) next = null;
  else if (presetOf(turned)) next = presetOf(turned);
  else if (typeof aspect === "string") next = aspect.split(":").reverse().join(":");
  else if (aspect) next = { w: aspect.h, h: aspect.w };
  else next = turnedOf(bare);
  return valueEquals(next, aspect ?? null) ? doc : patchBoard(doc, { size: { ...board.size, aspect: next } });
}

// Is the artboard's ratio its photo's own turned (orientationOf), as rotateArtboard turns
// one of no ratio?
function isTurnedPhoto(doc, layout) {
  if (boardOf(doc).size.mode !== "hug" || !layout?.photo) return false;
  const { cell, inverted } = orientationOf(doc, layout);
  return cell === "photo" && inverted;
}

/**
 * The photo's own ratio turned follows the photo: `after`, written from what one of `known`
 * had (the document before the write, the history's current step), with that one's ratio,
 * where that one's was its photo's own turned, has its own photo's turned, whatever a crop
 * or a margin made of it. Else `after` as it is. Kept as a number (rotateArtboard), a
 * stored ratio would else stay the photo's from before: no cell lit, and turned back, not
 * the photo's own ratio (the review of 2026-12-06).
 * The first of `known` with the ratio says which it is, so the current step comes before
 * the live document: a ratio of the step's own can be the photo's turned for as long as the
 * photo is turned on the way, and is that one again when the photo is turned back.
 * @param {(object|null)[]} known  the current step's document, if there is one, and the one
 *   before the write
 * @param {function} layoutOf  a document → its layout (resolveArtboard's)
 */
export function followTurn(after, known, layoutOf) {
  const { size } = boardOf(after);
  if (size.mode !== "hug" || size.aspect == null) return after;
  const ratio = ratioOf(size.aspect);
  const sameRatio = (doc) => doc && boardOf(doc).size.aspect != null && near(ratioOf(boardOf(doc).size.aspect), ratio);
  const from = known.find(sameRatio);
  if (!from || !isTurnedPhoto(from, layoutOf(from))) return after;
  const layout = layoutOf(after);
  if (!layout?.photo) return after;
  // The same ratio, as numbers or as a string (a write of the legacy state makes one of
  // the other), is left as it is: else a write of nothing would be a step.
  const next = turnedOf(bareSize(after, layout));
  if (next && near(ratioOf(next), ratio)) return after;
  return patchBoard(after, { size: { ...size, aspect: next } });
}

/**
 * Which of the ratio cells (ArtboardSection: "photo", the photo's own, and CANVAS_ASPECTS)
 * the artboard's ratio is, and whether it is that one the other way: { cell, inverted }.
 * A preset turned is called by its preset ("5:4" is 4:5's); a ratio in numbers by what it
 * comes to, the photo's own first, as rotateArtboard makes them. One of no cell (an agent's,
 * loadDocument's) is { cell: null, inverted: false }.
 * @param {object} layout  resolveArtboard's of `doc`
 */
export function orientationOf(doc, layout) {
  const { board, bare, ratio } = hugged(doc, layout);
  const { aspect } = board.size;
  if (aspect == null) return { cell: "photo", inverted: false };
  if (typeof aspect === "string") {
    if (CANVAS_ASPECTS.includes(aspect)) return { cell: aspect, inverted: false };
    const reversed = aspect.split(":").reverse().join(":");
    if (CANVAS_ASPECTS.includes(reversed)) return { cell: reversed, inverted: true };
  }
  const photo = bare.w / bare.h;
  if (near(ratio, photo)) return { cell: "photo", inverted: false };
  if (near(1 / ratio, photo)) return { cell: "photo", inverted: true };
  if (presetOf(ratio)) return { cell: presetOf(ratio), inverted: false };
  if (presetOf(1 / ratio)) return { cell: presetOf(1 / ratio), inverted: true };
  return { cell: null, inverted: false };
}

// The scales the editor's artboard section sets. An agent's may be any (validateDoc).
const SCALES = {
  native: (scale) => Object.keys(scale).length === 1,
  "long-edge": ({ px, ...rest }) => Object.keys(rest).length === 1 && Number.isInteger(px) && px >= 1,
};

/**
 * The size the artboard is exported at: its own ({ mode: "native" }), or its long edge in
 * whole px ({ mode: "long-edge", px }). It is not made larger than its own size for that
 * (render/renderPlan.js savedScaleOf): what is asked is kept, and the export is capped.
 */
export function setExportScale(doc, scale) {
  if (!scale || typeof scale !== "object" || !Object.hasOwn(SCALES, scale.mode) || !SCALES[scale.mode](scale)) {
    throw new RangeError(`Not an export scale: ${JSON.stringify(scale)}`);
  }
  const board = boardOf(doc);
  if (valueEquals(board.export.scale, scale)) return doc;
  return patchBoard(doc, { export: { ...board.export, scale: { ...scale } } });
}
