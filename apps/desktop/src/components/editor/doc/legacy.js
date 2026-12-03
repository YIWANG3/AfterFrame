// The document (shared/editDocument.mjs) and what the editor runs on today:
// editorState and its array of layers ("v1" here). docs/edit-document.md, 3.13.
// One layer is legacyLayers.js.
//
// For now in the transition's form only (`frame: "legacy"`): what is on the
// photo is attached to it, what was dragged into a margin too (its anchor is off
// the photo), and the frame's layers, its camera and an old scrim stay as they
// are in `artboard.legacyFrame`, with the order of the whole array. The split
// stays today's as well, a region of the turned photo.

import { DEFAULT_FEATHER } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, legacyFromGeometry, makeFrames } from "../../../../shared/editGeometry.mjs";
import { isFrameLayer } from "../layerStack";
import { BASE_STATE, cloneState } from "../state/editorStateModel";
import { DEPTH_MASK_ID, attachedFromLegacy, isBehindSubject, legacyFromAttached } from "./legacyLayers";
import { PHOTO_ID, photoDoc } from "./photoDoc";

const LUT_ID = "lut";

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
