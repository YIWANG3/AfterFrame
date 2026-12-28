// The photo saved as a new version of itself with what is on it, and the edit that goes on
// from there (docs/edit-document.md, 8.10): flattenedPart is the edit the new file is saved
// of, onFlattened the one there is once the photo is drawn from that file. The edit may have
// gone on while the file was written: what was done to the frame and the artboard stays.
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

import { createArtboard, createDoc, isShape, isWash } from "../../../../shared/editDocument.mjs";
import { lookOfPicture, seenSizeOf } from "../render/editedPicture";
import { shadowReach } from "../render/layerShadows";
import { shadowsOf } from "../render/layerRaster";
import { outlinePxAt } from "../render/stickerOutline";
import { getBgPadding } from "../textState";
import { quadOfNode, sizedAsTurned, within } from "./boardLayers";
import { PX_PER_R } from "./boxes";
import { boardOf, patchBoard, patchPhoto, photoOf } from "./commands";
import { leavesOf, shownLeaves, withChildren } from "./nodeTree";
import { addSource } from "./photoSources";
import { KEEP_WITHIN, isWholeCrop, resolveSlices, resolveSlicesOf, sliceInputsOf, slicesOf } from "./slices";
import { thumbnailBase } from "./thumbnailDoc";

// ── What reaches past the photo ──────────────────────────────────────────────

// How far a text, a picture or a shape is drawn past the box of its words, its picture or its
// outline (quadOfNode), at most, in px of a photo 1920 wide as it is turned, which its sizes are
// against (sizedAsTurned): its stroke or outline (a shape's is inside), its background, and its
// glow and shadows.
function reachOf(node) {
  const shadows = shadowsOf(node, PX_PER_R);
  const fallen = shadows.length ? shadowReach(shadows) : 0;
  if (isShape(node)) return fallen;
  if (node.type === "image") return fallen + outlinePxAt(node.outlineWidth || 0, node.scale * PX_PER_R, seenSizeOf(lookOfPicture(node), node.natural)?.w ?? 0);
  const stroke = node.strokeEnabled ? node.strokeWidth || 0 : 0;
  const isBacked = node.bgMode === "solid" || node.bgMode === "gradient";
  const backing = isBacked ? (Math.max(...Object.values(getBgPadding(node))) / 100) * node.fontSize : 0;
  return fallen + Math.max(stroke, backing);
}

// Whether something of a text, a picture or a shape attached to the photo is drawn past the photo's
// edge. A wash covers the photo, and ends with it.
function reachesPast(node, ctx) {
  if (isWash(node)) return false;
  const { frames, layout } = ctx;
  const { s2, s3 } = frames;
  const turn = ((node.rotation || 0) * Math.PI) / 180;
  const reach = (reachOf(sizedAsTurned(node, frames)) / PX_PER_R) * (s2.w / Math.min(s3.w, s3.h)) * (Math.abs(Math.cos(turn)) + Math.abs(Math.sin(turn)));
  const { x, y, w, h } = layout.photo.box;
  return !within(quadOfNode(node, ctx), { x: x + reach, y: y + reach, w: w - 2 * reach, h: h - 2 * reach });
}

// ── The edit the file is saved of ────────────────────────────────────────────

const isGraded = ({ adjustments }) => adjustments.some(({ enabled, strength }) => enabled && strength > 0);
const isAsItsFile = (photo) => {
  const { orient, angle, crop } = photo.geometry;
  return isWholeCrop(crop) && !angle && !orient.q && !orient.flop && !isGraded(photo);
};
const isShown = (node) => shownLeaves([node]).length > 0;

// Those of the photo's children that have to stay on it (their ids): the lowest one that is
// shown past the photo's edge, onto what is around it, and those over that. With nothing around
// the photo nothing is seen of them there.
function staying(photo, ctx) {
  const shown = photo.children.filter(isShown);
  const hasRoom = Object.values(ctx.layout.pad).some((margin) => margin > 0);
  const lowest = hasRoom ? shown.findIndex((node) => shownLeaves([node]).some((leaf) => reachesPast(leaf, ctx))) : -1;
  return lowest < 0 ? [] : shown.slice(lowest).map(({ id }) => id);
}

// The photo's masks, where something of `nodes`, hidden or not, goes by one: the depth one is
// there for what is behind the subject.
const masksFor = (photo, nodes) => (leavesOf(nodes).some(({ occlusion }) => occlusion) ? photo.masks : []);

/** Why there is no new version to be made of the photo, or null, by what is known without
 *  laying it out: a key of editor.json's `newVersion`. That all there is on it reaches past it
 *  is flattenedPart's to tell.
 *  @param {object} picture  the one the photo is drawn from, `downsampled` where its file is too
 *    large to be decoded whole. What is drawn on it, or graded, is drawn of that one, and would
 *    come out smaller than the photo; one that is only turned and cut is cut from the file */
export function whyNoVersion(doc, picture) {
  const photo = photoOf(doc);
  const isDrawn = isGraded(photo) || photo.children.some(isShown);
  if (isAsItsFile(photo) && !isDrawn) return "nothing";
  return isDrawn && picture?.downsampled ? "tooLarge" : null;
}

/**
 * The photo with what is attached to it, alone on an artboard of its own size. Null where there
 * is nothing to make one picture of: the photo is as it is on its file, and nothing that is
 * shown would go into it.
 * @param {function} contextOf  the history's (editHistory.contextOf)
 * @returns {{ doc, layout, photo, live } | null}
 *   doc: the edit the file is saved of, and its layout. What is attached to the photo and hidden
 *     is in it too, as hidden, so that the file's own recipe has it: it goes nowhere else
 *   photo: the photo's node, and live: the ids of its children that are not in the file:
 *     onFlattened's
 */
export function flattenedPart(doc, contextOf) {
  const photo = photoOf(doc);
  const board = boardOf(doc);
  const live = staying(photo, contextOf(doc));
  if (isAsItsFile(photo) && photo.children.filter(isShown).every(({ id }) => live.includes(id))) return null;

  const children = photo.children.filter(({ id }) => !live.includes(id));
  const part = createDoc({
    sources: doc.sources,
    artboards: [createArtboard({
      id: board.id, name: board.name, driver: photo.id,
      children: [{ ...photo, style: null, masks: masksFor(photo, children), children }], // the style is the frame's
    })],
  });
  return { doc: part, layout: contextOf(part).layout, photo, live };
}

// ── The edit that goes on ────────────────────────────────────────────────────

// What the file is of, of the photo's node: not its style, which is the frame's, nor what else
// it can be drawn from.
const IN_FILE = ["source", "geometry", "fit", "process", "adjustments", "masks", "children"];

// How many slices the artboard has, if it could come to fewer over the new picture: where
// nobody said how many, a cropped photo's count has some slack, which one that is whole has not,
// and its sides are whole pixels now.
function countToKeep(doc, layout) {
  const { count } = resolveSlices(doc, layout);
  const { aspect } = sliceInputsOf(doc, layout);
  const left = resolveSlicesOf(slicesOf(boardOf(doc)), { aspect: aspect * (1 - KEEP_WITHIN), cropped: false });
  return left.count === count ? null : count;
}

/**
 * The edit there is by now with its photo drawn from the file flattenedPart's was saved as: for
 * editHistory.changeSource, which has a camera's margins follow. All that is in the file is off
 * the document, and what stays attached to the photo is where it was on what is seen, and as
 * large. `doc` itself where that would be another picture than the one there is: the photo or
 * what is on it was changed since, or there is room around it now for what the file cuts off.
 * @param {object} made
 *   sid, source, at: the file, as photoSources.addSource takes one
 *   photo, live: flattenedPart's
 * @param {function} contextOf  the history's
 */
export function onFlattened(doc, { sid, source, at, photo: was, live }, contextOf) {
  const photo = photoOf(doc);
  if (IN_FILE.some((field) => photo[field] !== was[field])) return doc;
  const ctx = contextOf(doc);
  if (staying(photo, ctx).length > live.length) return doc; // each has all that is over its lowest

  // The photo whole, neither turned nor graded, and what is attached moved with what is seen: as
  // for a thumbnail, whose photo is a picture of that too.
  const { geometry, adjustments, children } = photoOf(thumbnailBase(doc, { width: source.s1Aspect, height: 1 }));
  const left = children.filter(({ id }) => live.includes(id));
  const out = patchPhoto(withChildren(addSource(doc, { sid, source, via: "flatten", at }), photo.id, left), {
    source: { kind: "source", sid }, geometry, adjustments, masks: masksFor(photo, left),
  });
  const count = countToKeep(doc, ctx.layout);
  return count === null ? out : patchBoard(out, { slices: { ...slicesOf(boardOf(out)), count } });
}
