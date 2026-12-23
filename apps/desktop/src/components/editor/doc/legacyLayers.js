// A layer of the editor today ("v1" here) and the node of a document that stands
// for it (docs/edit-document.md, 3.13).
//
// A v1 layer is at a fraction of the turned photo (S2) and its sizes are 1/1920
// of that photo's width; a save only shifts it by the crop, so an angle does not
// turn it. Attached to the photo in a document, it has an anchor on the photo
// itself (S1n) and sizes of 1/1920 of its width; on the artboard, pins to its
// edges and sizes of 1/1920 R. Either way it is where it was at the moment it is
// converted.

import { createImageLayer, createShapeLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import { affine, d4Invert, d4MapNorm } from "../../../../shared/editGeometry.mjs";
import { scaledSizes } from "../layerSizeFields";
import { isOverlayLayer, isStickerLayer } from "../layerStack";
import { nodeSize, pinsAt } from "./boxes";
import { pictureShapeOf } from "./layout";
import { pictureFromLegacy, pictureToLegacy } from "./pictures";

export const DEPTH_MASK_ID = "depth";

// ── Position and size ────────────────────────────────────────────────────────

// Where a v1 position is in the photo's content, in S3 px.
function contentPoint({ x, y }, { s2, s3, crop }) {
  return [x * s2.w - crop.cx + s3.w / 2, y * s2.h - crop.cy + s3.h / 2];
}

function positionAt([px, py], { s2, s3, crop }) {
  return { x: (px - s3.w / 2 + crop.cx) / s2.w, y: (py - s3.h / 2 + crop.cy) / s2.h };
}

// Without an angle the crop has no say in it, and the numbers go through no
// matrix: on a photo that is not turned they come back to the last bit. A layer's
// keys come back in another order: compare layers with valueEquals.
function anchorAt(position, frames) {
  const [u, v] = frames.angle
    ? frames.P("S3", "S1n")(contentPoint(position, frames))
    : d4MapNorm(d4Invert(frames.orient), position.x, position.y);
  return { u, v };
}

function positionOf({ u, v }, frames) {
  if (frames.angle) return positionAt(frames.P("S1n", "S3")([u, v]), frames);
  const [x, y] = d4MapNorm(frames.orient, u, v);
  return { x, y };
}

// The photo's width as it is turned, in widths of the photo. Sizes are only
// multiplied where it is not 1, as everywhere (doc/shownBasis.js too): a
// size a layer leaves out is the renderers' default, in whichever unit it is in.
const turnedWidth = ({ s1, s2 }) => s2.w / s1.w;

// The same width in R: what the sizes of a v1 layer are against, on the artboard.
const turnedWidthInR = ({ s2, s3 }) => s2.w / Math.min(s3.w, s3.h);

// ── On the photo, or on the artboard ─────────────────────────────────────────

export const isBehindSubject = ({ zPosition }) => zPosition != null && zPosition < 1;

/** Whether a v1 layer is the frame's. A v1 layer says so of itself (`fromPreset`), as an
 *  old file and a user template have it; the editor goes by where a node is in the
 *  document instead. */
export const isOfFrame = (layer) => !!layer?.fromPreset;

/**
 * Whether a v1 layer is on the photo, or on the artboard around it: it belongs
 * to what its centre is on. Without margins there is no "around": it is the
 * photo's, cut off by its edge, unless its centre is not on the photo at all.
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
function nodeFields({ type: _type, x: _x, y: _y, zPosition: _z, sourceLabel, fromPreset: _frame, presetId: _tpl, presetKey: _key, ...rest }, index) {
  return { ...rest, id: rest.id ?? `legacy-${index}`, name: sourceLabel ?? null };
}

function pictureFields({ stickerPath, naturalWidth = 0, naturalHeight = 0, logoRef, handwriting, ...style }, blobs) {
  return { ...style, ...pictureFromLegacy({ stickerPath, logoRef, handwriting }, blobs), natural: { w: naturalWidth, h: naturalHeight } };
}

function textFields({ text = "", tokenSource, ...style }) {
  return { ...style, text, bind: tokenSource ? { ...tokenSource, from: "driver", resolved: text } : null };
}

/**
 * A v1 layer on the photo → a node attached to it: a text, a picture (stickers,
 * handwriting, logos) or a wash.
 * @param {object} layer   v1
 * @param {object} frames  makeFrames() of the photo, at any size
 * @param {object} ctx
 *   blobs: { put(dataUrl) → key, get(key) }, for the pixels a layer carries
 *   index: its place in the array, which names a layer that has no id
 */
export function attachedFromLegacy(layer, frames, { blobs, index } = {}) {
  const occlusion = isBehindSubject(layer) ? { mask: DEPTH_MASK_ID, invert: false, z: layer.zPosition } : null;
  const fields = nodeFields(layer, index);
  if (isOverlayLayer(layer)) return createShapeLayer({ ...fields, ...(occlusion ? { occlusion } : null), rotation: 0 });

  const k = turnedWidth(frames);
  const attached = { ...(k === 1 ? null : scaledSizes(layer, k)), anchor: anchorAt(layer, frames), occlusion };
  return isStickerLayer(layer)
    ? createImageLayer({ ...pictureFields(fields, blobs), ...attached, scale: scaledSizes(layer, k).scale })
    : createTextLayer({ ...textFields(fields), ...attached });
}

/** The artboard, and where the photo's content is on it, for the two below. */
export const boardOf = ({ size, photo: { box } }) => ({ ...size, left: box.x, top: box.y });

/** Where the centre of a v1 layer is on the artboard. */
export function centreOnBoard(layer, frames, { left, top }) {
  const { s3 } = frames;
  const [x, y] = contentPoint(layer, frames).map((px) => px / Math.min(s3.w, s3.h));
  return { x: left + x, y: top + y };
}

/**
 * A v1 text or sticker on the artboard → a node pinned to the edges it is
 * nearest, as a saved template pins its layers. What is there is not behind a
 * subject: that is the photo's.
 * @param {object} board  { w, h, left, top } in R (boardOf)
 * @param {object} ctx
 *   measure: a text's width, as resolveArtboard's env has it
 *   blobs, index: as in attachedFromLegacy
 *   pictureSize: as in placedAt
 */
export function placedFromLegacy(layer, frames, board, ctx = {}) {
  const sized = { ...layer, ...scaledSizes(layer, turnedWidthInR(frames)) };
  return placedAt(sized, centreOnBoard(layer, frames, board), board, ctx);
}

/**
 * The same of a v1 text or sticker made for the artboard: its sizes in R/1920 already, and a
 * sticker's `scale` in R. A node with its centre at `centre` (R) of the artboard { w, h }.
 * `pictureSize`: resolveArtboard's env's; with it a sticker is its picture's shape as
 * decoded, as the layout has it (pictureShapeOf), and without it the shape of its `natural`
 * (a logo's always, the layout's is the logo's; and handwriting's, its ink's).
 */
export function placedAt(layer, centre, { w, h }, { measure, blobs, index, pictureSize } = {}) {
  const { scale: width, ...fields } = nodeFields(layer, index);
  const node = isStickerLayer(layer) ? { ...pictureFields(fields, blobs), type: "image" } : { ...textFields(fields), type: "text" };
  // A logo's is the logo's, which `natural` is.
  const shape = node.type === "image" && pictureSize && !layer.logoRef ? pictureShapeOf(node, { pictureSize }) : node.natural;
  const aspect = shape?.w && shape.h ? shape.w / shape.h : 1;
  const size = nodeSize({ ...node, width }, { measure, aspect });
  const place = pinsAt(centre, size, layer.rotation, { x: 0, y: 0, w, h });
  return node.type === "image" ? createImageLayer({ ...node, place, height: size.h }) : createTextLayer({ ...node, place });
}

// ── And back ─────────────────────────────────────────────────────────────────

// The v1 layer a node stands for, but for where it is and its sizes.
function layerFields({ type, name, visible: _visible, locked: _locked, blend: _blend, ...rest }, blobs) {
  if (type === "shape") {
    const { shape: _shape, rotation: _rotation, ...wash } = rest;
    return { ...wash, type: "overlay", sourceLabel: name };
  }
  if (type === "image") {
    const {
      source, sourceVersions: _versions, geometry: _geometry, fit: _fit, process: _process, adjustments: _adjustments,
      masks: _masks, style: _style, tint, matte: _matte, generation, pixels, natural, autoColor: _auto, ...style
    } = rest;
    return {
      ...style,
      type: "sticker",
      sourceLabel: name,
      naturalWidth: natural?.w ?? 0,
      naturalHeight: natural?.h ?? 0,
      ...pictureToLegacy({ source, pixels, tint, generation }, blobs),
    };
  }
  const { bind, autoColor: _auto, ...style } = rest;
  const layer = { ...style, type: "text", ...(name == null ? null : { sourceLabel: name }) };
  if (!bind) return layer;
  const { from: _from, resolved: _resolved, ...tokenSource } = bind;
  return { ...layer, tokenSource };
}

/** A text attached to the photo and bound to its data, with the words `texts` (a layout's,
 *  boardTransition.js layoutOf) has for it: those it is laid out with, which the tools, the
 *  stage and the file read alike, not those it last stored (review N43). Any other node as
 *  it is. */
export function withLaidOutWords(node, texts) {
  const text = node.type === "text" && node.bind ? texts?.[node.id] : undefined;
  return text === undefined || text === node.text ? node : { ...node, text };
}

/** The v1 layer a node attached to the photo stands for. */
export function legacyFromAttached({ anchor, occlusion, ...node }, frames, { blobs } = {}) {
  const fields = layerFields(node, blobs);
  const depth = occlusion ? { zPosition: occlusion.z } : null;
  if (node.type === "shape") return { ...fields, ...depth };
  const layer = { ...fields, ...positionOf(anchor, frames), zPosition: 1, ...depth };
  const k = 1 / turnedWidth(frames);
  return k === 1 ? layer : { ...layer, ...scaledSizes(layer, k) };
}

// And one on the artboard.
function legacyFromPlaced({ place: _place, width: _width, height: _height, children: _children, ...node }, frames, layout, { blobs } = {}) {
  const { s3 } = frames;
  const { matrix } = layout.boxes[node.id];
  const { box } = layout.photo;
  const R = Math.min(s3.w, s3.h);
  const [x, y] = affine.apply(matrix, [0.5, 0.5]);
  const layer = { ...layerFields(node, blobs), ...positionAt([(x - box.x) * R, (y - box.y) * R], frames), zPosition: 1 };
  const k = 1 / turnedWidthInR(frames);
  const [a, , , b] = matrix;
  return { ...layer, ...scaledSizes(layer, k), ...(node.type === "image" ? { scale: Math.hypot(a, b) * k } : null) };
}

/**
 * And of any of them where a document is laid out: a stored node with the words, the
 * camera's logo and the colours it has on its photo, a template's with its logo's
 * picture. One that has no logo there (null in `layout.logos`) is no layer.
 * @param {object} layout  resolveArtboard's. It may have `colors`: { [nodeId]: what else the node is
 *   shown with }, of its colours (and the `src` of a picture in them)
 */
export function legacyFromNode({ element: _element, src: ownSrc, ...stored }, frames, layout, { blobs } = {}) {
  const text = layout.texts[stored.id];
  const logo = layout.logos[stored.id];
  const { src = logo?.src ?? ownSrc, ...colors } = layout.colors?.[stored.id] ?? {};
  const node = {
    ...stored,
    ...(text === undefined ? null : { text }),
    ...(logo ? { natural: logo.natural, height: logo.height } : null),
    ...colors,
  };
  const layer = node.place ? legacyFromPlaced(node, frames, layout, { blobs }) : legacyFromAttached(node, frames, { blobs });
  return src ? { ...layer, stickerPath: src } : layer;
}
