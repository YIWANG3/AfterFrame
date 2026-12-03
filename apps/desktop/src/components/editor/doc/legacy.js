// The document (shared/editDocument.mjs) and what the editor runs on today:
// editorState and its array of layers ("v1" here). docs/edit-document.md, 3.13.
//
// A v1 layer is at a fraction of the turned photo (S2) and its sizes are 1/1920
// of that photo's width; a save only shifts it by the crop, so an angle does not
// turn it. Attached to the photo in a document, it has an anchor on the photo
// itself (S1n) and sizes of 1/1920 of its width, and is where it was at the
// moment it is converted.

import { createImageLayer, createShapeLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import { d4Invert, d4MapNorm } from "../../../../shared/editGeometry.mjs";
import { scaledSizes } from "../layerSizeFields";
import { isOverlayLayer, isStickerLayer } from "../layerStack";
import { isPersonalLogoRef } from "../render/personalLogos";
import { scaledNodeSizes } from "./nodeSizes";

const DEPTH_MASK_ID = "depth";

// What matteHandwriting (render/handwritingMatte.js) has always been called with.
const HANDWRITING_MATTE = { kind: "luminance", noiseCut: 18, gain: 1.1, alphaFloor: 8 };

// ── Position and size ────────────────────────────────────────────────────────

/** Where a v1 position is in the photo's content, in S3 px. */
export function contentPoint({ x, y }, { s2, s3, crop }) {
  return [x * s2.w - crop.cx + s3.w / 2, y * s2.h - crop.cy + s3.h / 2];
}

// Without an angle the crop has no say in it, and the numbers go through no
// matrix: on a photo that is not turned they come back to the last bit, and a
// history that compares layers exactly does not see a change where there is none.
function anchorAt(position, frames) {
  const [u, v] = frames.angle
    ? frames.P("S3", "S1n")(contentPoint(position, frames))
    : d4MapNorm(d4Invert(frames.orient), position.x, position.y);
  return { u, v };
}

function positionOf({ u, v }, frames) {
  if (!frames.angle) {
    const [x, y] = d4MapNorm(frames.orient, u, v);
    return { x, y };
  }
  const { s2, s3, crop } = frames;
  const [px, py] = frames.P("S1n", "S3")([u, v]);
  return { x: (px - s3.w / 2 + crop.cx) / s2.w, y: (py - s3.h / 2 + crop.cy) / s2.h };
}

// The photo's width as it is turned, in widths of the photo. Sizes are only
// multiplied where it is not 1, as everywhere (imageMath.rescaleLayerSize): a
// size a layer leaves out is the renderers' default, in whichever unit it is in.
const turnedWidth = ({ s1, s2 }) => s2.w / s1.w;

// ── One layer ────────────────────────────────────────────────────────────────

/**
 * A v1 layer on the photo → a node attached to it: a text, a picture (stickers,
 * handwriting, logos) or a wash.
 * @param {object} layer   v1, not part of the frame (layerStack.isFrameLayer)
 * @param {object} frames  makeFrames() of the photo, at any size
 * @param {object} ctx
 *   blobs: { put(dataUrl) → key, get(key) }, for the pixels a layer carries
 *   index: its place in the array, which names a layer that has no id
 */
export function attachedFromLegacy(layer, frames, { blobs, index } = {}) {
  const { id = `legacy-${index}`, type: _type, x, y, zPosition, sourceLabel, fromPreset: _photo, ...rest } = layer;
  const occlusion = zPosition != null && zPosition < 1 ? { mask: DEPTH_MASK_ID, invert: false, z: zPosition } : null;
  const common = { id, name: sourceLabel ?? null };
  if (isOverlayLayer(layer)) return createShapeLayer({ ...rest, ...common, ...(occlusion ? { occlusion } : null), rotation: 0 });

  const k = turnedWidth(frames);
  const placed = { ...common, ...(k === 1 ? null : scaledSizes(layer, k)), anchor: anchorAt({ x, y }, frames), occlusion };
  if (isStickerLayer(layer)) {
    const { stickerPath, naturalWidth = 0, naturalHeight = 0, logoRef, handwriting, ...style } = rest;
    return createImageLayer({
      ...style,
      ...placed,
      ...pictureFromLegacy({ stickerPath, logoRef, handwriting }, blobs),
      scale: scaledSizes(layer, k).scale,
      natural: { w: naturalWidth, h: naturalHeight },
    });
  }
  const { text = "", tokenSource, ...style } = rest;
  return createTextLayer({
    ...style,
    ...placed,
    text,
    bind: tokenSource ? { ...tokenSource, from: "driver", resolved: text } : null,
  });
}

/** And back: the v1 layer a node attached to the photo stands for. */
export function legacyFromAttached(node, frames, { blobs } = {}) {
  const { type, name, visible: _v, locked: _l, blend: _b, anchor, occlusion, ...rest } = node;
  const depth = occlusion ? { zPosition: occlusion.z } : null;
  if (type === "shape") {
    const { shape: _shape, rotation: _rotation, ...wash } = rest;
    return { ...wash, type: "overlay", sourceLabel: name, ...depth };
  }

  const at = { ...positionOf(anchor, frames), zPosition: 1, ...depth };
  const k = 1 / turnedWidth(frames);
  if (type === "image") {
    const {
      source, sourceVersions: _versions, geometry: _geometry, fit: _fit, process: _process, adjustments: _adjustments,
      masks: _masks, style: _style, tint, matte: _matte, generation, pixels, natural, ...style
    } = rest;
    const layer = {
      ...style,
      type: "sticker",
      ...at,
      sourceLabel: name,
      naturalWidth: natural?.w ?? 0,
      naturalHeight: natural?.h ?? 0,
      ...pictureToLegacy({ source, pixels, tint, generation }, blobs),
    };
    return k === 1 ? layer : { ...layer, ...scaledSizes(layer, k) };
  }
  const { bind, autoColor: _auto, ...style } = rest;
  const layer = { ...style, type: "text", ...at, ...(name == null ? null : { sourceLabel: name }) };
  if (bind) {
    const { from: _from, resolved: _resolved, ...tokenSource } = bind;
    layer.tokenSource = tokenSource;
  }
  return k === 1 ? layer : { ...layer, ...scaledSizes(layer, k) };
}

// A v1 sticker's picture: one path or data: URL, which is the pixels as drawn,
// tint and all, whatever they were made from. In the document it is what it was
// made from; what was drawn stays beside it as `pixels`, for as long as today's
// renderers draw from that (the way back reads it).
function pictureFromLegacy({ stickerPath, logoRef, handwriting }, blobs) {
  const pixels = pixelsRef(stickerPath, blobs);
  if (handwriting) {
    const { fill, refImagePath, ...made } = handwriting;
    return {
      source: { kind: "file", path: made.rawPath },
      pixels,
      matte: { ...HANDWRITING_MATTE },
      ...(fill ? { tint: { fill } } : null),
      generation: { kind: "handwriting", ...made, ...(refImagePath === undefined ? null : { refImage: refImagePath }) },
    };
  }
  if (logoRef) {
    const { color, ...ref } = logoRef;
    return {
      source: isPersonalLogoRef(ref) ? { kind: "personal-logo", key: ref.id } : { kind: "brand-logo", logoRef: ref, bind: "driver" },
      pixels,
      ...(color ? { tint: { color } } : null),
    };
  }
  return { source: pixels };
}

function pictureToLegacy({ source, pixels = source, tint, generation }, blobs) {
  const picture = { stickerPath: pixels.kind === "blob" ? blobs.get(pixels.sha1) : pixels.path };
  if (generation) {
    const { kind: _kind, refImage, ...made } = generation;
    picture.handwriting = { ...made, ...(refImage === undefined ? null : { refImagePath: refImage }), ...(tint?.fill ? { fill: tint.fill } : null) };
  }
  const color = tint?.color ?? null;
  if (source.kind === "personal-logo") picture.logoRef = { source: "personal", id: source.key, color };
  if (source.kind === "brand-logo") picture.logoRef = { ...source.logoRef, color };
  return picture;
}

// A sticker of the library is kept under its hash (features/sticker/electron/
// stickers.js); any other path is a file. The path stays with it: there is
// nothing to look an id up in yet.
function pixelsRef(stickerPath, blobs) {
  if (typeof stickerPath === "string" && stickerPath.startsWith("data:")) return { kind: "blob", sha1: blobs.put(stickerPath) };
  const inLibrary = /(?:^|[\\/])([0-9a-f]{40})\.png$/.exec(stickerPath || "");
  return inLibrary ? { kind: "library", id: inLibrary[1], path: stickerPath } : { kind: "file", path: stickerPath };
}

// ── The geometry changing under them ─────────────────────────────────────────

// What of a geometry a v1 position depends on.
const basisOf = ({ orient, angle, crop }) => [orient.q, orient.flop, angle, ...(angle ? [crop.cx, crop.cy] : [])].join();

/**
 * Attached nodes with the anchors and sizes that give the same v1 layers on
 * another geometry: a turn, an angle or a crop moves the photo under a v1 layer,
 * which stays where it is in the turned photo. The same array when none moves.
 * @param {object[]} nodes
 * @param {object} before, after  makeFrames() of the photo, at the same size
 */
export function rebaseAttached(nodes, before, after) {
  if (basisOf(before) === basisOf(after)) return nodes;
  const k = turnedWidth(after) / turnedWidth(before);
  return nodes.map((node) => {
    if (!node.anchor) return node; // a wash covers the photo, whichever way up
    return { ...node, anchor: anchorAt(positionOf(node.anchor, before), after), ...(k === 1 ? null : scaledNodeSizes(node, k)) };
  });
}
