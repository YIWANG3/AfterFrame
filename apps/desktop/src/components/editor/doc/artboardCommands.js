// Which of the ratios there are the artboard's is, the photo's own one the other way round as
// the photo changes, and the size the artboard is exported at. As in commands.js a command that
// changes nothing returns the document itself, and asking for what cannot be done throws a
// RangeError.

import { valueEquals } from "../../../../shared/editDocument.mjs";
import { CANVAS_ASPECTS, aspectRatioOf } from "../imageMath";
import { boardOf, patchBoard } from "./commands";
import { NOMINAL_SHORT_EDGE } from "./layout";

const EDGES = ["top", "right", "bottom", "left"];

// The same ratio but for the last digits, which a ratio of R loses.
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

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
  if (board.size.mode !== "hug" || !layout?.photo) throw new RangeError("Only an artboard that hugs its photo has a ratio");
  const bare = bareSize(doc, layout);
  const own = aspectRatioOf(board.size.aspect);
  return { board, bare, ratio: own > 0 ? own : bare.w / bare.h };
}

const presetOf = (ratio) => CANVAS_ASPECTS.find((preset) => near(aspectRatioOf(preset), ratio)) ?? null;

// Square to the pixel, at the size the layout takes a photo to be (its short edge
// NOMINAL_SHORT_EDGE px): a square crop of a 6000 × 4000 photo is 4001 × 4000, which with no
// ratio is laid out the same either way round (imageMath.resolveCanvasPad).
const squareToAPixel = ({ w, h }) => Math.abs(w - h) * NOMINAL_SHORT_EDGE <= 1;

// The bare one the other way round: none where it is square to the pixel.
const turnedOf = (bare) => (squareToAPixel(bare) ? null : { w: bare.h, h: bare.w });

// Is the artboard's ratio its photo's own the other way round (orientationOf)?
function isTurnedPhoto(doc, layout) {
  if (boardOf(doc).size.mode !== "hug" || !layout?.photo) return false;
  const { cell, inverted } = orientationOf(doc, layout);
  return cell === "photo" && inverted;
}

/**
 * The photo's own ratio the other way round follows the photo. An edit has one where its
 * artboard was turned in an app that had a button for it: `after`, written from what one of `known`
 * had (the document before the write, the history's current step), with that one's ratio,
 * where that one's was its photo's own turned, has its own photo's turned, whatever a crop
 * or a margin made of it. Else `after` as it is. Kept in numbers, a stored ratio would else
 * stay that of the photo from before (the review of 2026-12-06).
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
  const ratio = aspectRatioOf(size.aspect);
  const sameRatio = (doc) => doc && boardOf(doc).size.aspect != null && near(aspectRatioOf(boardOf(doc).size.aspect), ratio);
  const from = known.find(sameRatio);
  if (!from || !isTurnedPhoto(from, layoutOf(from))) return after;
  const layout = layoutOf(after);
  if (!layout?.photo) return after;
  // The same ratio, as numbers or as a string, is left as it is: else a write of nothing would
  // be a step.
  const next = turnedOf(bareSize(after, layout));
  if (next && near(aspectRatioOf(next), ratio)) return after;
  return patchBoard(after, { size: { ...size, aspect: next } });
}

/**
 * Which of the ratios there are to pick ("photo", the photo's own, and CANVAS_ASPECTS) the
 * artboard's is: { cell, inverted }. One in words is the one it names, one in numbers what it
 * comes to, the photo's own first. `inverted`: the photo's own the other way round (followTurn).
 * One that is none of them (an agent's, loadDocument's) is { cell: null, inverted: false }.
 * @param {object} layout  resolveArtboard's of `doc`
 */
export function orientationOf(doc, layout) {
  const { board, bare, ratio } = hugged(doc, layout);
  const { aspect } = board.size;
  if (aspect == null) return { cell: "photo", inverted: false };
  if (CANVAS_ASPECTS.includes(aspect)) return { cell: aspect, inverted: false };
  const photo = bare.w / bare.h;
  if (near(ratio, photo)) return { cell: "photo", inverted: false };
  if (near(1 / ratio, photo)) return { cell: "photo", inverted: true };
  return { cell: presetOf(ratio), inverted: false };
}

// The scales the editor sets (components/ExportSize.jsx). An agent's may be any (validateDoc).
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
