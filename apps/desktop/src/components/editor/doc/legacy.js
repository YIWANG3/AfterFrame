// The document (shared/editDocument.mjs) and what the editor runs on today:
// editorState and its array of layers ("v1" here). docs/edit-document.md, 3.13.
//
// A v1 layer is at a fraction of the turned photo (S2) and its sizes are 1/1920
// of that photo's width; a save only shifts it by the crop, so an angle does not
// turn it. Attached to the photo in a document, it has an anchor on the photo
// itself (S1n) and sizes of 1/1920 of its width, and is where it was at the
// moment it is converted.

import { DEFAULT_FEATHER, createImageLayer, createShapeLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import {
  d4Invert, d4MapNorm, geometryFromLegacy, legacyFromGeometry, makeFrames,
} from "../../../../shared/editGeometry.mjs";
import { scaledSizes } from "../layerSizeFields";
import { isFrameLayer, isOverlayLayer, isStickerLayer } from "../layerStack";
import { isPersonalLogoRef } from "../render/personalLogos";
import { BASE_STATE, cloneState } from "../state/editorStateModel";
import { scaledNodeSizes } from "./nodeSizes";
import { PHOTO_ID, photoDoc } from "./photoDoc";

const LUT_ID = "lut";
const DEPTH_MASK_ID = "depth";

// What matteHandwriting (render/handwritingMatte.js) has always been called with.
const HANDWRITING_MATTE = { kind: "luminance", noiseCut: 18, gain: 1.1, alphaFloor: 8 };

// ── Position and size ────────────────────────────────────────────────────────

/** Where a v1 position is in the photo's content, in S3 px. */
export function contentPoint({ x, y }, { s2, s3, crop }) {
  return [x * s2.w - crop.cx + s3.w / 2, y * s2.h - crop.cy + s3.h / 2];
}

// Without an angle the crop has no say in it, and the numbers go through no
// matrix: on a photo that is not turned they come back to the last bit. A layer's
// keys come back in another order, which the history's comparison (layersEqual)
// takes for a change: compare two layers that both came back.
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

const isBehindSubject = ({ zPosition }) => zPosition != null && zPosition < 1;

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
  const { type: _type, x, y, zPosition, sourceLabel, fromPreset: _photo, ...rest } = layer;
  const occlusion = isBehindSubject(layer) ? { mask: DEPTH_MASK_ID, invert: false, z: zPosition } : null;
  const common = { id: layer.id ?? `legacy-${index}`, name: sourceLabel ?? null };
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
export function pictureFromLegacy({ stickerPath, logoRef, handwriting }, blobs) {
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
  if (logoRef) return { ...logoPicture(logoRef), pixels };
  return { source: pixels };
}

/** A logo's source and tint. */
export function logoPicture({ color, ...ref }) {
  return {
    source: isPersonalLogoRef(ref) ? { kind: "personal-logo", key: ref.id } : { kind: "brand-logo", logoRef: ref, bind: "driver" },
    ...(color ? { tint: { color } } : null),
  };
}

/** And back: the logoRef of an image that is one, else null. */
export function logoRefOfPicture({ source, tint }) {
  const color = tint?.color ?? null;
  if (source.kind === "personal-logo") return { source: "personal", id: source.key, color };
  return source.kind === "brand-logo" ? { ...source.logoRef, color } : null;
}

function pictureToLegacy({ source, pixels = source, tint, generation }, blobs) {
  const picture = { stickerPath: pixels.kind === "blob" ? blobs.get(pixels.sha1) : pixels.path };
  if (generation) {
    const { kind: _kind, refImage, ...made } = generation;
    picture.handwriting = { ...made, ...(refImage === undefined ? null : { refImagePath: refImage }), ...(tint?.fill ? { fill: tint.fill } : null) };
  }
  const logoRef = logoRefOfPicture({ source, tint });
  if (logoRef) picture.logoRef = logoRef;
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

// ── A whole edit ─────────────────────────────────────────────────────────────
// For now in the transition's form only (`frame: "legacy"`): what is on the
// photo is attached to it, what was dragged into a margin too (its anchor is off
// the photo), and the frame's layers, its camera and an old scrim stay as they
// are in `artboard.legacyFrame`, with the order of the whole array. The split
// stays today's as well, a region of the turned photo.

/**
 * Today's edit → a document.
 * @param {object} edit
 *   editorState: what it has of editorStateModel's BASE_STATE
 *   layers: v1, the whole array
 *   depth: null | { feather, modelKey }, of the depth the photo has
 * @param {object} options
 *   normalizedCrop: imageMath.getNormalizedCrop of the state; null is all of it
 *   s1: the photo's size { w, h }, of the full-size source: the preview's is
 *     rounded, and its shape would be the document's
 *   source: what else of the document's source is known
 *   blobs: as in attachedFromLegacy
 *   frame: "legacy"
 */
export function docFromLegacy({ editorState, layers, depth = null }, { normalizedCrop, s1, source = null, blobs, frame }) {
  if (frame !== "legacy") throw new RangeError(`No such form of a document: ${frame}`);
  const state = cloneState({ ...BASE_STATE, ...editorState });
  const geometry = geometryFromLegacy({ ...state, normalizedCrop });
  const frames = makeFrames(geometry, { s1 });
  const { canvas } = state;
  const named = withOwnIds(layers || []);

  return photoDoc({
    s1,
    source,
    photo: {
      geometry,
      adjustments: state.lut ? [lutFromLegacy(state.lut)] : [],
      masks: depth || named.some(isBehindSubject) ? [depthMaskFromLegacy(depth)] : [],
      style: canvas.photo,
      children: named.filter((layer) => !isFrameLayer(layer)).map((layer) => attachedFromLegacy(layer, frames, { blobs })),
    },
    size: { pad: canvas.pad, aspect: canvas.aspect },
    artboard: {
      fill: fillFromLegacy(canvas.bg),
      slices: slicesFromLegacy(state.split),
      legacyFrame: {
        layers: named.filter(isFrameLayer),
        order: named.map((layer) => layer.id),
        mockup: canvas.mockup,
        scrim: canvas.scrim,
      },
    },
  });
}

/**
 * And back, at once: no template to lay out, no text to measure.
 * @param {object} doc  as docFromLegacy makes it
 * @param {object} options  s1, blobs: as in docFromLegacy
 * @returns {{ state, normalizedCrop, layers, depth: { feather } }}
 *   state: BASE_STATE but for cropRect, the zoom and the offsets, which are
 *   screen pixels
 */
export function legacyFromDoc(doc, { s1, blobs }) {
  const [board] = doc.artboards;
  const photo = board.children.find((node) => node.id === board.driver);
  // Nodes on the artboard are only where they are once it is laid out.
  if (board.children.length !== 1) throw new RangeError("Only a document in the transition's form can be read back");
  const frames = makeFrames(photo.geometry, { s1 });
  const { normalizedCrop, ...turns } = legacyFromGeometry(photo.geometry);
  const frame = board.legacyFrame || { layers: [], order: [], mockup: null, scrim: null };
  const lut = photo.adjustments.find((item) => item.kind === "lut" && item.enabled);
  const depthMask = photo.masks.find((mask) => mask.id === DEPTH_MASK_ID);

  const byId = new Map([
    ...photo.children.map((node) => [node.id, legacyFromAttached(node, frames, { blobs })]),
    ...frame.layers.map((layer) => [layer.id, layer]),
  ]);
  const ids = new Set([...frame.order.filter((id) => byId.has(id)), ...byId.keys()]);
  return {
    state: {
      ...turns,
      canvas: {
        pad: { ...board.size.pad },
        bg: fillToLegacy(board.fill),
        scrim: frame.scrim,
        aspect: board.size.aspect,
        photo: photo.style,
        mockup: frame.mockup,
      },
      split: slicesToLegacy(board.slices),
      lut: lut ? { id: lut.lut.id, name: lut.lut.name, strength: lut.strength } : null,
    },
    normalizedCrop: isWhole(photo.geometry.crop) ? null : normalizedCrop,
    layers: [...ids].map((id) => byId.get(id)),
    depth: { feather: depthMask ? depthMask.feather : DEFAULT_FEATHER },
  };
}

// Every layer by an id of its own: one that has none, or that of a layer before
// it or of the photo, is named by its place in the array.
function withOwnIds(layers) {
  const given = new Set(layers.map((layer) => layer.id));
  const taken = new Set([PHOTO_ID]);
  return layers.map((layer, i) => {
    let { id } = layer;
    if (id == null || taken.has(id)) {
      let n = i;
      while (given.has(`legacy-${n}`) || taken.has(`legacy-${n}`)) n += 1;
      id = `legacy-${n}`;
    }
    taken.add(id);
    return id === layer.id ? layer : { ...layer, id };
  });
}

const isWhole = ({ cx, cy, w, h }) => cx === 0.5 && cy === 0.5 && w === 1 && h === 1;

// The file's hash is only worked out for a recipe that is saved.
function lutFromLegacy({ id, name, strength }) {
  return { id: LUT_ID, kind: "lut", v: 1, enabled: true, mask: null, strength, lut: { id, name, hash: null, input: "display" } };
}

function depthMaskFromLegacy(depth) {
  return {
    id: DEPTH_MASK_ID,
    kind: "depth",
    v: 1,
    feather: depth?.feather ?? DEFAULT_FEATHER,
    model: depth?.modelKey ? { key: depth.modelKey, name: depth.modelName ?? null } : null,
  };
}

// The background. What a kind does not use stays on it: going back to a gradient
// finds the one the user had (BorderControls). { color } alone is the solid
// colour a template gave; it comes back written out.
function fillFromLegacy(bg) {
  if (!bg) return null;
  const { mode, ...rest } = bg;
  if (mode === "palette" || mode === "blur") return { ...rest, kind: "derived", from: PHOTO_ID, mode };
  return { ...rest, kind: mode === "gradient" ? "gradient" : "solid" };
}

function fillToLegacy(fill) {
  if (!fill) return null;
  const { kind, from: _from, mode, ...rest } = fill;
  return { ...rest, mode: kind === "derived" ? mode : kind };
}

// The split's region is of the turned photo, made for a preview of `basis`
// pixels, until slices are cut from the artboard (`legacy` says so).
function slicesFromLegacy({ aspectKey, custom, count, rect, basis, auto }) {
  return {
    kind: "row",
    aspectKey,
    custom: { w: custom.width, h: custom.height },
    count,
    region: rect ? { x: rect.x, y: rect.y, w: rect.width, h: rect.height } : null,
    basis,
    auto: !!auto,
    legacy: true,
  };
}

function slicesToLegacy(slices) {
  if (!slices) return cloneState(BASE_STATE).split;
  const { aspectKey, custom, count, region, basis, auto } = slices;
  return {
    aspectKey,
    custom: { width: custom.w, height: custom.h },
    count,
    rect: region ? { x: region.x, y: region.y, width: region.w, height: region.h } : null,
    basis,
    auto,
  };
}
