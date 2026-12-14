// The numbers the editor shows of a layer, and the way back. A v1 layer is stored on the
// whole photo, turned: its place a fraction of it, its sizes in 1/1920 of its width
// (layerSizeFields). The canvas, the panels and the tools show it on the output: the crop
// with its margins, where its place is a fraction of the artboard and its sizes are of the
// artboard's width. Both are read of the document, the photo's geometry, its pixels `s1`
// (the history's, as the stored numbers are read with: transition.js) and the layout of the
// artboard: not of the preview, which is rounded to whole pixels, nor of the zoom, the pan,
// the screen or the window (R4's C2).
//
// For as long as the tools are v1's (TextCanvas, the panels, layerEdits): R5 draws the
// layers of the plan and does without these numbers.

import { makeFrames, placeDriver } from "../../../../shared/editGeometry.mjs";
import { scaledSizes } from "../layerSizeFields";

// The frames a v1 layer's stored numbers are read in: those of the geometry but for its
// crop's size, whose only say in them would be in the last digit, and of its centre, which
// has none unless the photo is straightened (it turns about it).
export function storedFramesOf(geometry, s1) {
  const { angle, crop } = geometry;
  const { cx, cy } = angle ? crop : { cx: 0.5, cy: 0.5 };
  return makeFrames({ ...geometry, crop: { cx, cy, w: 1, h: 1 } }, { s1 });
}

/** What of a geometry a v1 layer's stored numbers depend on, as a string: the same for two
 *  on which they read the same (transition.js's basisOf). The centre in pixels: two that
 *  are a last bit apart can be on the same ones. */
export function basisKeyOf(geometry, s1) {
  const { orient, angle } = geometry;
  const { crop } = storedFramesOf(geometry, s1);
  return [orient.q, orient.flop, angle, crop.cx, crop.cy].join();
}

// The bases asked for last, by their key: the same numbers give the same object, so what
// was shown of a layer is not worked out again while it is the same layer.
const bases = new Map();
const MOST_BASES = 64;

/**
 * The way between the stored numbers and those shown.
 * @param {object} of
 *   geometry: the photo's (the document's photo node)
 *   s1: its pixels { w, h }, upright, as the history reads the layers with
 *   layout: the artboard's (doc/layout.js resolveArtboard): its size and the photo's box,
 *     in R. Without the photo's (a fixed artboard) the numbers are shown as they are
 * @returns {{ toDisplay, fromDisplay, contentCentre, k, key }}
 *   toDisplay(stored[]) → shown[], fromDisplay(shown[]) → stored[]: arrays of v1 layers;
 *     the same array where they read the same, a wash as it is
 *   contentCentre: the middle of what the crop keeps, as a layer's place is stored
 *   k: how many times its stored size a layer's size is shown
 *   key: the same for the same way
 */
export function shownBasisOf({ geometry, s1, layout }) {
  const { crop } = geometry;
  const box = layout?.photo?.box;
  // The stored numbers' basis, and what the shown ones are of: the crop (its centre too,
  // unstraightened), the photo's pixels, the artboard.
  const key = [
    basisKeyOf(geometry, s1), crop.cx, crop.cy, crop.w, crop.h, s1.w, s1.h,
    ...(box ? [layout.size.w, layout.size.h, box.x, box.y] : ["as stored"]),
  ].join();
  let basis = bases.get(key);
  if (basis) bases.delete(key);
  else basis = box ? throughArtboard(geometry, s1, layout, key) : asStored(geometry, key);
  bases.set(key, basis); // most recently used last
  if (bases.size > MOST_BASES) bases.delete(bases.keys().next().value);
  return basis;
}

const centreOf = ({ crop }) => Object.freeze({ x: crop.cx, y: crop.cy });

function asStored(geometry, key) {
  const same = (layers) => layers;
  return Object.freeze({ toDisplay: same, fromDisplay: same, contentCentre: centreOf(geometry), k: 1, key });
}

function throughArtboard(geometry, s1, layout, key) {
  const { size, photo: { box } } = layout;
  const bare = makeFrames(geometry, { s1 });
  const frames = makeFrames(geometry, { s1, place: placeDriver({ s3: bare.s3, padTopLeft: { left: box.x, top: box.y } }) });
  const { s2, s3 } = frames;
  // The stored place is in W (the photo turned about the crop's centre), the shown one on
  // the artboard: one is the other scaled and moved, never turned.
  const shownAt = frames.P("W", "A");
  const storedAt = frames.P("A", "W");
  const toShown = ([x, y]) => {
    const [ax, ay] = shownAt([x * s2.w, y * s2.h]);
    return [ax / size.w, ay / size.h];
  };
  // What the sizes are shown at: the photo's width, in the artboard's.
  const k = s2.w / Math.min(s3.w, s3.h) / size.w;

  // Where the output is the photo, nothing to do: not even the last digit of a place, nor
  // a size a layer had none of.
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  if ([0, 1].every((f) => toShown([f, f]).every((v) => near(v, f)))) return asStored(geometry, key);

  const sized = (layer, by) => (by === 1 ? layer : { ...layer, ...scaledSizes(layer, by) });
  const shownOf = new WeakMap();
  function shown(layer) {
    let out = shownOf.get(layer);
    if (!out) {
      if (layer.type === "overlay") out = { ...layer };
      else {
        const [x, y] = toShown([layer.x, layer.y]);
        out = { ...sized(layer, k), x, y };
      }
      shownOf.set(layer, out);
    }
    return out;
  }
  function stored(layer) {
    if (layer.type === "overlay") return { ...layer };
    const [x, y] = storedAt([layer.x * size.w, layer.y * size.h]);
    return { ...sized(layer, 1 / k), x: x / s2.w, y: y / s2.h };
  }
  return Object.freeze({
    // Each layer as it was shown last on this basis: a drag of one works out that one.
    toDisplay: (layers) => layers.map(shown),
    fromDisplay: (layers) => layers.map(stored),
    contentCentre: centreOf(geometry),
    k,
    key,
  });
}
