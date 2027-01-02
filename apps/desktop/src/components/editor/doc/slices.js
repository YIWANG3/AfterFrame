// The slices of the artboard (docs/edit-document.md 3.3): a row of panels of one ratio,
// cut from a region of it. The split tool sets them, its stage and its panel show them,
// and an export cuts by them, all through resolveSlices: one count and one region for
// everyone. The panels in whole pixels are shared/splitGeometry.mjs's, which the main
// process cuts by too.
//
// The region is normalized to the artboard and upright. The default one (`auto`) is not
// stored: it is worked out of the artboard whenever it is read, so looking at it is no
// edit, and it is whatever the artboard has become. One the user dragged is stored, and
// read as exactly the shape of its panels on the artboard there is; a step that puts it
// more than KEEP_WITHIN off that makes it the default again (keepSlices).

import { CUSTOM_SLICE_ASPECT, SLICE_ASPECT_KEYS, SLICE_COUNTS, isSliceRatio, valueEquals } from "../../../../shared/editDocument.mjs";
import { boxToPx } from "../../../../shared/editGeometry.mjs";
import { windowsOf } from "../../../../shared/splitGeometry.mjs";
import { clamp } from "../../../utils/math";
import { CROP_COUNT_SLACK, DEFAULT_SPLIT_ASPECT_KEY, getSplitPanelAspect, resolveSplitCount, splitCountOfRegion } from "../splitMath";
import { boardOf, patchBoard } from "./commands";

const DEFAULT_CUSTOM = { w: 3, h: 4 };

// What a ratio or a normalized side worked out in R loses to float: a 3:1 artboard can be
// 2.9999999999999996 of it, which is still four 3:4 panels, and a 9:16 one 0.5625 or
// 0.5625000000000001 from one step to the next, which is the same region.
const FLOAT = 1e-9;

/** 3.3: a dragged region stays while its own shape on the artboard is within this of its
 *  panels'. The crop tool's change of shape (cropGestures) and CROP_COUNT_SLACK are it too. */
export const KEEP_WITHIN = 0.005;

const isDragged = (slices) => !slices.auto && slices.region != null;

/** Whether a crop ({ cx, cy, w, h }) is all of the photo. */
export const isWholeCrop = ({ cx, cy, w, h }) => cx === 0.5 && cy === 0.5 && w === 1 && h === 1;

/**
 * The slices a photo opens with: the ratio remembered, else 3:4; as many panels as fit,
 * over the default region.
 * @param {object} remembered  the split.aspect setting as the split tool writes it,
 *   { aspectKey, custom: { width, height } }, or anything else (none)
 */
export function initialSlices(remembered) {
  const known = !!remembered && typeof remembered === "object"
    && (remembered.aspectKey === CUSTOM_SLICE_ASPECT || SLICE_ASPECT_KEYS.includes(remembered.aspectKey));
  const custom = known ? { w: remembered.custom?.width, h: remembered.custom?.height } : null;
  return {
    kind: "row", aspectKey: known ? remembered.aspectKey : DEFAULT_SPLIT_ASPECT_KEY, custom: isSliceRatio(custom) ? custom : { ...DEFAULT_CUSTOM },
    count: null, auto: true, region: null,
  };
}

/** A board's slices. One that has none (an agent's) has those a photo opens with. */
export const slicesOf = (board) => board.slices ?? initialSlices(null);

/** A panel's width over its height: a custom ratio's own, else the preset's, else 3:4's. */
export const panelAspectOf = ({ aspectKey, custom }) => getSplitPanelAspect(aspectKey, custom);

/**
 * What the count and the default region go by, the same wherever they are read: the
 * artboard's shape (`layout.size`, in R; null without a layout) and whether the photo is
 * cropped, whose automatic count is given CROP_COUNT_SLACK as the split tool gives it.
 * @param {object} layout  doc/layout.js's of `doc`
 */
export function sliceInputsOf(doc, layout) {
  const board = boardOf(doc);
  const photo = board.children.find((node) => node.id === board.driver);
  const { w, h } = layout?.size ?? {};
  return { aspect: w > 0 && h > 0 ? w / h : null, cropped: !!photo?.geometry && !isWholeCrop(photo.geometry.crop) };
}

// How many panels of `p` the artboard takes, or the count asked for, clamped.
function countOn(aspect, p, requested, cropped) {
  return resolveSplitCount(aspect, 1, p, requested, cropped ? CROP_COUNT_SLACK : FLOAT);
}

// The count of a dragged region, by its own shape on an artboard of `aspect`.
const countOfRegion = (region, aspect, p) => splitCountOfRegion({ width: region.w * aspect, height: region.h }, p);

/** The largest region of `ratio` (its width over its height in pixels) on an artboard of
 *  `aspect`, in its middle: the whole width, or the whole height. */
export function defaultRegion(aspect, ratio) {
  if (ratio >= aspect) {
    const h = aspect / ratio;
    return { x: 0, y: (1 - h) / 2, w: 1, h };
  }
  const w = ratio / aspect;
  return { x: (1 - w) / 2, y: 0, w, h: 1 };
}

// A box of this size about (cx, cy), moved onto the artboard where it is past an edge.
function centredAt(cx, cy, w, h) {
  return { x: clamp(cx, w / 2, 1 - w / 2) - w / 2, y: clamp(cy, h / 2, 1 - h / 2) - h / 2, w, h };
}

// A dragged region as exactly `ratio` on an artboard of `aspect`, about its centre: the
// side that is too long cut short. Within a float of it, the very region stored.
function trimmed(region, aspect, ratio) {
  const { x, y, w, h } = region;
  const own = (w * aspect) / h;
  if (Math.abs(own / ratio - 1) < FLOAT) return region;
  const [width, height] = own > ratio ? [(h * ratio) / aspect, h] : [w, (w * aspect) / ratio];
  return centredAt(x + w / 2, y + h / 2, width, height);
}

/** A dragged region given another shape (another ratio or count): the largest of `ratio`
 *  on an artboard of `aspect` about the region's centre, and on the artboard. */
export function reshapeRegion(region, ratio, aspect) {
  const { w, h } = defaultRegion(aspect, ratio);
  return centredAt(region.x + region.w / 2, region.y + region.h / 2, w, h);
}

/**
 * Where the slices are and how many: { region, count }, the region normalized to the
 * artboard (null without a layout). The default region, or the dragged one as exactly
 * the shape of its panels. Nothing is written.
 * @param {object} layout  doc/layout.js's of `doc`
 */
export const resolveSlices = (doc, layout) => resolveSlicesOf(slicesOf(boardOf(doc)), sliceInputsOf(doc, layout));

/** resolveSlices', of the slices and what sliceInputsOf gives. For the tests, and for a shape no
 *  document has yet (flattened.js): whoever has a document reads resolveSlices, so that no two
 *  work out another count. */
export function resolveSlicesOf(slices, { aspect, cropped }) {
  const p = panelAspectOf(slices);
  if (!(aspect > 0)) return { region: null, count: resolveSplitCount(0, 0, p, slices.count) };
  if (!isDragged(slices)) {
    const count = countOn(aspect, p, slices.count, cropped);
    return { region: defaultRegion(aspect, p * count), count };
  }
  const count = slices.count == null ? countOfRegion(slices.region, aspect, p) : countOn(aspect, p, slices.count, cropped);
  return { region: trimmed(slices.region, aspect, p * count), count };
}

/** The slices with a dragged region as it is read (resolveSlicesOf): exactly the shape of
 *  its panels on the artboard there is. What another rendition of the photo, of another
 *  shape, keeps of them: that is no step, and takes none of the 0.5% a step may change the
 *  shape by (keepSlices). The slices themselves where they are that already, within a
 *  float, or are not dragged. */
export function slicesAsRead(slices, inputs) {
  if (!slices || !isDragged(slices)) return slices;
  const { region } = resolveSlicesOf(slices, inputs);
  return !region || sameRegion(region, slices.region) ? slices : { ...slices, region };
}

/** The panels in whole pixels of an artboard { w, h } px, left to right, each { left, top,
 *  width, height }: what is cut, and what is read out. Null where one would be under a
 *  pixel wide, and without a region or a size. */
export function sliceWindows(region, count, size) {
  if (!region || !(size?.w > 0 && size?.h > 0)) return null;
  return windowsOf(boxToPx(region, size.w, size.h), count);
}

/**
 * The slices over a step (3.3's 0.5% rule, in the step that changes the artboard, so that
 * one undo takes both back): `after`, the document the step makes of `before`, with a
 * dragged region that is now more than KEEP_WITHIN off the shape of its panels (the ratio,
 * times the count asked for or the one it had on `before`'s artboard) made the default
 * again, its ratio and count kept. Steps of less add up: it is the region's own shape that
 * is held to its panels'. A step that set the slices (they are another object: what leaves
 * them passes the same one on), or did not change the artboard's shape, is left as it is.
 * `after` itself where nothing changes.
 * @param {(doc: object) => object} layoutOf  doc/layout.js's of a document
 * @param {object} options
 *   openedAs: the document the edit was opened as, where its region was dragged on an artboard
 *     of another shape (editHistory.open), which was no step. The region counts as it reads on
 *     that one too, so that the 0.5% are the steps' own: it stays where either is within them.
 *     It is not written as that: an edit that is saved and goes back has it as it was dragged
 */
export function keepSlices(before, after, layoutOf, { openedAs = null } = {}) {
  const slices = boardOf(after).slices;
  if (!before || !slices || !isDragged(slices) || boardOf(before).slices !== slices) return after;
  const inputsOf = (doc) => sliceInputsOf(doc, layoutOf(doc));
  const was = inputsOf(before).aspect;
  const is = inputsOf(after).aspect;
  if (!(was > 0 && is > 0) || Math.abs(is / was - 1) < FLOAT) return after;
  const p = panelAspectOf(slices);
  const isOff = (region, aspect) => {
    const count = slices.count == null ? countOfRegion(region, aspect, p) : countOn(was, p, slices.count, false);
    return Math.abs((region.w * is) / region.h / (p * count) - 1) > KEEP_WITHIN + FLOAT;
  };
  const stays = !isOff(slices.region, was) || (openedAs && !isOff(slicesAsRead(slices, inputsOf(openedAs)).region, inputsOf(openedAs).aspect));
  return stays ? after : patchBoard(after, { slices: { ...slices, auto: true, region: null } });
}

// ── Commands ─────────────────────────────────────────────────────────────────
// As doc/commands.js's: the document itself where nothing changes, and a RangeError for
// what cannot be asked. Each sets the slices whole, another object.

function withSlices(doc, slices) {
  return valueEquals(slicesOf(boardOf(doc)), slices) ? doc : patchBoard(doc, { slices });
}

const sameRegion = (a, b) => ["x", "y", "w", "h"].every((side) => Math.abs(a[side] - b[side]) < FLOAT);

// A dragged region follows another ratio or count: the largest of its panels' new shape
// about its centre, so many of them as asked for, or as fit the artboard. (The default one
// is worked out when it is read.) A float from the one there is, that one.
function reshaped(slices, { aspect, cropped }) {
  if (!isDragged(slices) || !(aspect > 0)) return slices;
  const p = panelAspectOf(slices);
  const region = reshapeRegion(slices.region, p * countOn(aspect, p, slices.count, cropped), aspect);
  return sameRegion(region, slices.region) ? slices : { ...slices, region };
}

/** Panels of another ratio: one of SLICE_ASPECT_KEYS, or "custom" of `custom` ({ w, h }, 1
 *  to 100 each; left out, the one there is). A dragged region is given their shape. */
export function setSliceAspect(doc, aspectKey, custom, layout) {
  if (aspectKey !== CUSTOM_SLICE_ASPECT && !SLICE_ASPECT_KEYS.includes(aspectKey)) throw new RangeError(`Not a ratio of slices: ${aspectKey}`);
  if (custom != null && !isSliceRatio(custom)) throw new RangeError(`Not a ratio of slices: ${JSON.stringify(custom)}`);
  const slices = slicesOf(boardOf(doc));
  const next = { ...slices, aspectKey, custom: custom ? { w: custom.w, h: custom.h } : slices.custom };
  return withSlices(doc, reshaped(next, sliceInputsOf(doc, layout)));
}

/** So many panels, 2 to 10 (clamped), or null: as many as fit. A dragged region is given
 *  their shape. */
export function setSliceCount(doc, count, layout) {
  if (count != null && !Number.isInteger(count)) throw new RangeError(`Not a count of slices: ${count}`);
  const next = { ...slicesOf(boardOf(doc)), count: count == null ? null : clamp(count, ...SLICE_COUNTS) };
  return withSlices(doc, reshaped(next, sliceInputsOf(doc, layout)));
}

/** The region the user dragged, normalized to the artboard. */
export function setSliceRegion(doc, { x, y, w, h }) {
  return withSlices(doc, { ...slicesOf(boardOf(doc)), auto: false, region: { x, y, w, h } });
}

/** The default region again. */
export const resetSliceRegion = (doc) => withSlices(doc, { ...slicesOf(boardOf(doc)), auto: true, region: null });
