// The photo saved as a new version of itself with what is on it, and the edit that goes on
// from there (docs/edit-document.md, 13.3 item 17): flattenedPart is the edit the new file is
// saved of, onFlattened the one there is once the photo is drawn from that file.
//
// What is made one picture is the photo as it is cut, turned and graded, with what is attached
// to it. The frame and what is on the artboard are not in it: they stay what they are, over the
// new picture, the very same nodes. Neither is what is attached to the photo and reaches past
// it, onto margins or a camera's body: the file ends at the photo's edge and would cut it off
// there. That stays on the photo, and all that is over it with it, or it would be under it.
//
// The edit is seen as it was, but for what the frame does to the photo as a whole: a rounded
// corner, a background or a colour that is made of the photo, and a template's words on the
// photo, which were under what is attached to it, are now of a picture that has that in it.

import { createArtboard, createDoc } from "../../../../shared/editDocument.mjs";
import { shadowReach } from "../render/layerShadows";
import { shadowsOf } from "../render/layerRaster";
import { outlinePxAt } from "../render/stickerOutline";
import { getBgPadding } from "../textState";
import { quadOfLayer, within } from "./boardLayers";
import { PX_PER_R } from "./boxes";
import { boardOf, patchBoard, patchPhoto, photoOf } from "./commands";
import { legacyFromAttached, withLaidOutWords } from "./legacyLayers";
import { leavesOf, shownLeaves, withChildren } from "./nodeTree";
import { addSource } from "./photoSources";
import { KEEP_WITHIN, isWholeCrop, resolveSlices, resolveSlicesOf, sliceInputsOf, slicesOf } from "./slices";
import { thumbnailBase } from "./thumbnailDoc";

// ── What reaches past the photo ──────────────────────────────────────────────

// How far a layer is drawn past the box of its words or its picture (quadOfLayer), at most, in
// px of a photo 1920 wide: its stroke or outline, its background, and its glow and shadows.
function reachOf(layer) {
  const shadows = shadowsOf(layer, PX_PER_R);
  const fallen = shadows.length ? shadowReach(shadows) : 0;
  if (layer.type === "sticker") return fallen + outlinePxAt(layer.outlineWidth || 0, layer.scale * PX_PER_R, layer.naturalWidth);
  const stroke = layer.strokeEnabled ? layer.strokeWidth || 0 : 0;
  const isBacked = layer.bgMode === "solid" || layer.bgMode === "gradient";
  const backing = isBacked ? (Math.max(...Object.values(getBgPadding(layer))) / 100) * layer.fontSize : 0;
  return fallen + Math.max(stroke, backing);
}

// Whether something of a text or a picture attached to the photo is drawn past the photo's
// edge. A wash covers the photo, and ends with it.
function reachesPast(node, ctx) {
  if (node.type === "shape") return false;
  const { frames: { s2, s3 }, layout, blobs } = ctx;
  const layer = legacyFromAttached(withLaidOutWords(node, layout.texts), ctx.frames, { blobs });
  const turn = ((layer.rotation || 0) * Math.PI) / 180;
  const reach = (reachOf(layer) / PX_PER_R) * (s2.w / Math.min(s3.w, s3.h)) * (Math.abs(Math.cos(turn)) + Math.abs(Math.sin(turn)));
  const { x, y, w, h } = layout.photo.box;
  return !within(quadOfLayer(layer, ctx), { x: x + reach, y: y + reach, w: w - 2 * reach, h: h - 2 * reach });
}

// ── The edit the file is saved of ────────────────────────────────────────────

const isAsItsFile = ({ geometry: { orient, angle, crop }, adjustments }) => isWholeCrop(crop) && !angle && !orient.q && !orient.flop
  && !adjustments.some(({ enabled, strength }) => enabled && strength > 0);
const isShown = (node) => shownLeaves([node]).length > 0;

// The photo's masks, where something of `nodes`, hidden or not, goes by one: the depth one is
// there for what is behind the subject.
const masksFor = (photo, nodes) => (leavesOf(nodes).some(({ occlusion }) => occlusion) ? photo.masks : []);

// How many slices the artboard has, if it could come to fewer over the new picture: where
// nobody said how many, a cropped photo's count has some slack, which one that is whole has not,
// and its sides are whole pixels now.
function countToKeep(doc, layout) {
  const { count } = resolveSlices(doc, layout);
  const { aspect } = sliceInputsOf(doc, layout);
  const left = resolveSlicesOf(slicesOf(boardOf(doc)), { aspect: aspect * (1 - KEEP_WITHIN), cropped: false });
  return left.count === count ? null : count;
}

/** Why there is no new version to be made of the photo, or null, by what is known without
 *  laying it out: a key of editor.json's `newVersion`. That all there is on it reaches past it
 *  is flattenedPart's to tell.
 *  @param {object} picture  the one it is drawn from (useEditorImage's), smaller than its file
 *    where that is too large to be decoded: a file drawn of it would be smaller too */
export function whyNoVersion(doc, picture) {
  const photo = photoOf(doc);
  if (isAsItsFile(photo) && !photo.children.some(isShown)) return "nothing";
  return picture?.downsampled ? "tooLarge" : null;
}

/**
 * The photo with what is attached to it, alone on an artboard of its own size, and what of the
 * edit stays as it is. Null where there is nothing to make one picture of: the photo is as it is
 * on its file, and nothing that is shown would go into it.
 * @param {function} contextOf  the history's (editHistory.contextOf)
 * @returns {{ doc, layout, photo, live, count } | null}
 *   doc: the edit the file is saved of, and its layout. What is attached to the photo and hidden
 *     is in it too, as hidden, so that the file's own recipe has it: it goes nowhere else
 *   photo: the photo's node, which onFlattened is of: for the caller to tell whether it is still
 *     that one by the time the file is there
 *   live: the ids of the photo's children that stay on it, the lowest one that reaches past it
 *     onto the artboard and those over that
 *   count: how many slices the artboard is to go on having where it would not by itself, or null
 */
export function flattenedPart(doc, contextOf) {
  const ctx = contextOf(doc);
  const photo = photoOf(doc);
  const board = boardOf(doc);
  const shown = photo.children.filter(isShown);
  const hasRoom = Object.values(ctx.layout.pad).some((margin) => margin > 0);
  const lowest = hasRoom ? shown.findIndex((node) => shownLeaves([node]).some((leaf) => reachesPast(leaf, ctx))) : -1;
  const live = lowest < 0 ? [] : shown.slice(lowest).map(({ id }) => id);
  if (isAsItsFile(photo) && live.length === shown.length) return null;

  const children = photo.children.filter(({ id }) => !live.includes(id));
  const part = createDoc({
    sources: doc.sources,
    artboards: [createArtboard({
      id: board.id, name: board.name, driver: photo.id,
      children: [{ ...photo, style: null, masks: masksFor(photo, children), children }], // the style is the frame's
    })],
  });
  return { doc: part, layout: contextOf(part).layout, photo, live, count: countToKeep(doc, ctx.layout) };
}

// ── The edit that goes on ────────────────────────────────────────────────────

/**
 * The edit with its photo drawn from the file flattenedPart's was saved as: for
 * editHistory.changeSource, which has a camera's margins follow. All that is in the file is off
 * the document, and what stays attached to the photo is where it was on what is seen, and as
 * large.
 * @param {object} made
 *   sid, source, at: the file, as photoSources.addSource takes one
 *   live, count: flattenedPart's
 */
export function onFlattened(doc, { sid, source, at, live, count }) {
  const photo = photoOf(doc);
  // The photo whole, neither turned nor graded, and what is attached moved with what is seen: as
  // for a thumbnail, whose photo is a picture of that too.
  const { geometry, adjustments, children } = photoOf(thumbnailBase(doc, { width: source.s1Aspect, height: 1 }));
  const left = children.filter(({ id }) => live.includes(id));
  const out = patchPhoto(withChildren(addSource(doc, { sid, source, via: "flatten", at }), photo.id, left), {
    source: { kind: "source", sid }, geometry, adjustments, masks: masksFor(photo, left),
  });
  return count === null ? out : patchBoard(out, { slices: { ...slicesOf(boardOf(out)), count } });
}
