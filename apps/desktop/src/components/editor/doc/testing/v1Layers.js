// A layer of the editor before the document ("v1" here), and the node of a document that stands
// for it: by such layers the tests' fixtures say theirs (v1Edit.js). Only tests import this.
//
// A v1 layer is at a fraction of the turned photo (S2) and its sizes are 1/1920 of that photo's
// width; an angle does not turn it. Attached to the photo in a document, it has an anchor on the
// photo itself (S1n) and sizes of 1/1920 of its width; on the artboard, pins to its edges and
// sizes of 1/1920 R. Either way it is where it was.

import { createImageLayer, createShapeLayer, createTextLayer } from "../../../../../shared/editDocument.mjs";
import { d4Invert, d4MapNorm } from "../../../../../shared/editGeometry.mjs";
import { scaledSizes } from "../../layerSizeFields";
import { nodeSize, pinsAt } from "../boxes";
import { DEPTH_MASK_ID } from "../commands";
import { contentPoint, turnedWidth } from "../newNodes";
import { inkFields, logoPicture, pictureRef } from "../pictures";

export const isStickerLayer = (layer) => layer?.type === "sticker";
export const isOverlayLayer = (layer) => layer?.type === "overlay";

// Without an angle the crop has no say in it, and the numbers go through no matrix.
function anchorAt(position, frames) {
  const [u, v] = frames.angle
    ? frames.P("S3", "S1n")(contentPoint(position, frames))
    : d4MapNorm(d4Invert(frames.orient), position.x, position.y);
  return { u, v };
}

// The turned photo's width in R: what the sizes of a v1 layer are against, on the artboard.
const turnedWidthInR = ({ s2, s3 }) => s2.w / Math.min(s3.w, s3.h);

// ── On the photo, or on the artboard ─────────────────────────────────────────

export const isBehindSubject = ({ zPosition }) => zPosition != null && zPosition < 1;

/** Whether a v1 layer is the frame's: it says so of itself (`fromPreset`). */
export const isOfFrame = (layer) => !!layer?.fromPreset;

/**
 * Whether a v1 layer is on the photo, or on the artboard around it: it belongs to what its centre
 * is on. Without margins there is no "around": it is the photo's, cut off by its edge, unless
 * its centre is not on the photo at all.
 */
export function isOnPhoto(layer, frames, { hasMargins }) {
  const { s3 } = frames;
  const [x, y] = contentPoint(layer, frames);
  if (x >= 0 && x <= s3.w && y >= 0 && y <= s3.h) return true;
  const { u, v } = anchorAt(layer, frames);
  return !hasMargins && [u, v].every((value) => value >= 0 && value <= 1);
}

// ── To a node ────────────────────────────────────────────────────────────────

// What a layer is, wherever it goes.
function nodeFields({ type: _type, x: _x, y: _y, zPosition: _z, sourceLabel, fromPreset: _frame, presetId: _tpl, presetKey: _key, ...rest }) {
  return { ...rest, name: sourceLabel ?? null };
}

/** What a v1 sticker's picture is: all of a node that is that picture, but for its size. */
function pictureFromLegacy({ stickerPath, logoRef, handwriting }, blobs) {
  if (handwriting) {
    const { natural: _natural, ...ink } = inkFields({ dataUrl: stickerPath, handwriting }, blobs);
    return ink;
  }
  const drawn = pictureRef(stickerPath, blobs);
  return logoRef ? { ...logoPicture(logoRef), pixels: drawn } : { source: drawn };
}

function pictureFields({ stickerPath, naturalWidth = 0, naturalHeight = 0, logoRef, handwriting, ...style }, blobs) {
  return { ...style, ...pictureFromLegacy({ stickerPath, logoRef, handwriting }, blobs), natural: { w: naturalWidth, h: naturalHeight } };
}

function textFields({ text = "", tokenSource, ...style }) {
  return { ...style, text, bind: tokenSource ? { ...tokenSource, from: "driver", resolved: text } : null };
}

/**
 * A v1 layer on the photo → a node attached to it: a text, a picture (stickers, handwriting,
 * logos) or a wash.
 * @param {object} layer   v1
 * @param {object} frames  makeFrames() of the photo, at any size
 * @param {object} ctx     blobs: { put(dataUrl) → key }, for the pixels a layer carries
 */
export function attachedFromLegacy(layer, frames, { blobs } = {}) {
  const occlusion = isBehindSubject(layer) ? { mask: DEPTH_MASK_ID, invert: false, z: layer.zPosition } : null;
  const fields = nodeFields(layer);
  if (isOverlayLayer(layer)) return createShapeLayer({ ...fields, ...(occlusion ? { occlusion } : null), rotation: 0 });

  const k = turnedWidth(frames);
  const attached = { ...(k === 1 ? null : scaledSizes(layer, k)), anchor: anchorAt(layer, frames), occlusion };
  return isStickerLayer(layer)
    ? createImageLayer({ ...pictureFields(fields, blobs), ...attached, scale: scaledSizes(layer, k).scale })
    : createTextLayer({ ...textFields(fields), ...attached });
}

/** Where the centre of a v1 layer is on the artboard of this layout, in R. */
export function centreOnBoard(layer, frames, { photo: { box } }) {
  const { s3 } = frames;
  const [x, y] = contentPoint(layer, frames).map((px) => px / Math.min(s3.w, s3.h));
  return { x: box.x + x, y: box.y + y };
}

/**
 * A v1 text or sticker on the artboard → a node pinned to the edges it is nearest, as a saved
 * template pins its layers. What is there is not behind a subject: that is the photo's.
 * @param {object} layout  resolveArtboard's
 * @param {object} ctx  measure: a text's width, as resolveArtboard's env has it; blobs
 */
export function placedFromLegacy(layer, frames, layout, { measure, blobs } = {}) {
  const { scale: width, ...fields } = nodeFields({ ...layer, ...scaledSizes(layer, turnedWidthInR(frames)) });
  const node = isStickerLayer(layer) ? { ...pictureFields(fields, blobs), type: "image" } : { ...textFields(fields), type: "text" };
  const { w = 0, h = 0 } = node.natural ?? {};
  const size = nodeSize({ ...node, width }, { measure, aspect: w && h ? w / h : 1 });
  const place = pinsAt(centreOnBoard(layer, frames, layout), size, layer.rotation, { x: 0, y: 0, ...layout.size });
  return node.type === "image" ? createImageLayer({ ...node, place, height: size.h }) : createTextLayer({ ...node, place });
}
