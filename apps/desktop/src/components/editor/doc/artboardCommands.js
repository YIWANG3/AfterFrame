// What can be done to the artboard itself: its ratio turned the other way, and the size it
// is exported at. As in commands.js a command that changes nothing returns the document
// itself, and asking for what cannot be done throws a RangeError.

import { valueEquals } from "../../../../shared/editDocument.mjs";
import { CANVAS_ASPECTS, aspectRatioOf } from "../imageMath";
import { boardOf, patchBoard } from "./commands";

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

/**
 * The artboard turned between landscape and portrait: its ratio the other way. That is no
 * ratio where it is the photo's own (with its margins and camera), a preset where it is one,
 * else the one there is the other way, else the bare one's. A square is the document
 * itself. The photo stays as it is: it keeps an edge, and the margins make the rest.
 * @param {object} layout  resolveArtboard's of `doc`
 */
export function rotateArtboard(doc, layout) {
  const { board, bare, ratio } = hugged(doc, layout);
  if (near(ratio, 1)) return doc;
  const turned = 1 / ratio;
  const { aspect } = board.size;
  let next;
  if (near(turned, bare.w / bare.h)) next = null;
  else if (presetOf(turned)) next = presetOf(turned);
  else if (typeof aspect === "string") next = aspect.split(":").reverse().join(":");
  else if (aspect) next = { w: aspect.h, h: aspect.w };
  else next = { w: bare.h, h: bare.w };
  return valueEquals(next, aspect ?? null) ? doc : patchBoard(doc, { size: { ...board.size, aspect: next } });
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
 * (layout.js effectiveScale): what is asked is kept, and the export is capped.
 */
export function setExportScale(doc, scale) {
  if (!scale || typeof scale !== "object" || !Object.hasOwn(SCALES, scale.mode) || !SCALES[scale.mode](scale)) {
    throw new RangeError(`Not an export scale: ${JSON.stringify(scale)}`);
  }
  const board = boardOf(doc);
  if (valueEquals(board.export.scale, scale)) return doc;
  return patchBoard(doc, { export: { ...board.export, scale: { ...scale } } });
}
