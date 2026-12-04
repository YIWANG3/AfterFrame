// The document (shared/editDocument.mjs) and what the editor runs on today:
// editorState and its array of layers ("v1" here). docs/edit-document.md, 3.13.
// One layer is legacyLayers.js.
//
// A document of today's edit has one of two forms:
// - the transition's (`frame: "legacy"`), for as long as the editor's frame is
//   layers: what is on the photo is attached to it, what was dragged into a margin
//   too (its anchor is off the photo), and the frame's layers, its camera and an
//   old scrim stay as they are in `artboard.legacyFrame`, with the order of the
//   whole array;
// - the final one (`frame: "instance"`): the frame is a template instance, and
//   what is off the photo is on the artboard. An artboard draws the photo, what
//   the template has on it and what is attached to it, then what is on the
//   artboard: the order of the array is kept in each of these.
// In both, the split stays today's, a region of the turned photo.

import { DEFAULT_FEATHER, createInstance, createShapeLayer, isSoundId } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, legacyFromGeometry, makeFrames } from "../../../../shared/editGeometry.mjs";
import { canvasActive, hasPad } from "../imageMath";
import { isFrameLayer, isOverlayLayer } from "../layerStack";
import { normalizeScrim } from "../render/canvasHelpers";
import { BASE_STATE, cloneState } from "../state/editorStateModel";
import { componentId } from "./components";
import { resolveArtboard } from "./layout";
import { changesOfFrame, componentOfFrame } from "./legacyFrame";
import { DEPTH_MASK_ID, attachedFromLegacy, boardOf, isBehindSubject, isOnPhoto, legacyFromAttached, legacyFromNode, placedFromLegacy } from "./legacyLayers";
import { PHOTO_ID, photoDoc } from "./photoDoc";

const LUT_ID = "lut";
const FRAME_ID = "frame";
const SCRIM_ID = "scrim";

/**
 * Today's edit → a document.
 * @param {object} edit
 *   editorState: what it has of editorStateModel's BASE_STATE
 *   layers: v1, the whole array
 *   depth: null | { feather, modelKey }, of the depth the photo has
 * @param {object} options
 *   normalizedCrop: the crop's corner and size (imageMath.getNormalizedCrop), or
 *     null for all of the photo; without it the crop is the state's own
 *   s1: the photo's size { w, h }, of the full-size source: the preview's is
 *     rounded, and its shape would be the document's
 *   source: what else of the document's source is known
 *   blobs: as in attachedFromLegacy
 *   frame: "legacy" | "instance"
 *   and for an instance
 *   env: resolveArtboard's, with all the layers were made from (the photo is "s1",
 *     the logos are loaded): a layer of an element that is not made is a node of
 *     its own
 *   layoutShort: the short edge, in px, of the preview the layers were laid out
 *     on: a template's were at whole pixels of it
 *   userTemplates: the user's, as they are now
 */
export function docFromLegacy({ editorState, layers, depth = null }, { normalizedCrop, frame, ...options }) {
  const formOf = { legacy: transitionParts, instance: finalParts }[frame];
  if (!formOf) throw new RangeError(`No such form of a document: ${frame}`);
  const state = cloneState({ ...BASE_STATE, ...editorState });
  const geometry = geometryFromLegacy({ ...state, normalizedCrop });
  const { s1, source = null } = options;
  const docOf = ({ attached = [], behind = attached.some((node) => node.occlusion), size, components, ...artboard }) => photoDoc({
    s1,
    source,
    photo: {
      geometry,
      adjustments: adjustmentsFromLegacy(state.lut),
      masks: depth || behind ? [depthMaskFromLegacy(depth)] : [],
      style: state.canvas.photo,
      children: attached,
    },
    size: { pad: state.canvas.pad, aspect: state.canvas.aspect, ...size },
    artboard: { fill: fillFromLegacy(state.canvas.bg), slices: slicesFromLegacy(state.split), ...artboard },
    components,
  });
  return docOf(formOf(layers || [], { ...options, canvas: state.canvas, frames: makeFrames(geometry, { s1 }), docOf }));
}

function transitionParts(layers, { canvas, frames, blobs }) {
  const named = withOwnIds(layers, [PHOTO_ID]);
  return {
    attached: named.filter((layer) => !isFrameLayer(layer)).map((layer) => attachedFromLegacy(layer, frames, { blobs })),
    behind: named.some(isBehindSubject),
    legacyFrame: {
      layers: named.filter(isFrameLayer),
      order: named.map((layer) => layer.id),
      mockup: canvas.mockup,
      scrim: canvas.scrim,
    },
  };
}

function finalParts(layers, { canvas, frames, docOf, blobs, env, layoutShort = Infinity, userTemplates = [] }) {
  // legacyFromDoc gives a template's layers the ids of its nodes; one that is a node
  // of its own by now may not have it.
  const named = withOwnIds(layers, [PHOTO_ID, FRAME_ID, SCRIM_ID], `${FRAME_ID}/`);
  const component = componentOfFrame(named, canvas, userTemplates);
  const cid = component && componentId(component.def);
  const instanceWith = (changes) => component && createInstance({
    id: FRAME_ID, component: cid, slots: { photo: PHOTO_ID }, params: canvas.mockup ? { mockup: canvas.mockup } : {}, ...changes,
  });
  const parts = {
    size: { target: component && canvas.mockup ? FRAME_ID : PHOTO_ID },
    components: component ? { [cid]: component } : {},
    // Margins with no background of their own are white (composeArtboard).
    ...(!canvas.bg && canvasActive(canvas) ? { fill: { kind: "solid", color: "#ffffff" } } : null),
  };
  const layoutWith = (overrides, more) => resolveArtboard(docOf({ ...parts, ...more, children: component ? [instanceWith({ overrides })] : [] }), env);

  const { measure } = env;
  const { own, ...changes } = component
    ? changesOfFrame(named, component, {
      instance: FRAME_ID, layoutWith, designFill: fillFromLegacy(component.def.canvas?.bg), frames, slack: Math.max(1e-4, 2 / layoutShort), measure,
    })
    : { own: new Set() };
  const instance = instanceWith(changes);
  const layout = layoutWith({});
  const isOnBoard = (layer) => !!layout.resolved[FRAME_ID].find((part) => part.element === layer.presetKey).place;
  const hasMargins = hasPad(layout.pad);
  const isAttached = (layer) => isOverlayLayer(layer) || ((!isFrameLayer(layer) || isBehindSubject(layer)) && isOnPhoto(layer, frames, { hasMargins }));

  // A camera is under everything else on the artboard; words and logos are where
  // the first of them was.
  const attached = canvas.scrim ? [createShapeLayer({ id: SCRIM_ID, ...normalizeScrim(canvas.scrim) })] : [];
  const children = instance && canvas.mockup ? [instance] : [];
  for (const layer of named) {
    if (own.has(layer)) {
      if (isOnBoard(layer) && !children.includes(instance)) children.push(instance);
    } else if (isAttached(layer)) {
      attached.push(attachedFromLegacy(layer, frames, { blobs }));
    } else {
      const node = placedFromLegacy(layer, frames, boardOf(layout), { measure, blobs });
      children.push(node.type === "text" && isFrameLayer(layer) ? { ...node, autoColor: true } : node);
    }
  }
  if (instance && !children.includes(instance)) children.unshift(instance);
  return { ...parts, attached, children };
}

/**
 * And back.
 * @param {object} doc  in the transition's form, or with one photo on its
 *   artboard, what is attached to it, texts and pictures on the artboard, and
 *   template instances
 * @param {object} options
 *   s1, blobs: as in docFromLegacy
 *   layout: resolveArtboard's. Without it only the transition's form can be read,
 *     at once: no template to lay out, no text to measure
 * @returns {{ state, normalizedCrop, layers, depth: { feather } }}
 *   state: all of BASE_STATE. normalizedCrop is its crop by the corner, null when
 *   it is all of the photo
 */
export function legacyFromDoc(doc, { s1, blobs, layout = null }) {
  const [board] = doc.artboards;
  const photo = board.children.find((node) => node.id === board.driver);
  const frames = makeFrames(photo.geometry, { s1 });
  const { normalizedCrop, ...turns } = legacyFromGeometry(photo.geometry);
  const depthMask = photo.masks.find((mask) => mask.id === DEPTH_MASK_ID);
  const { layers, mockup, scrim } = board.legacyFrame
    ? layersOfTransition(board, photo, frames, blobs)
    : layersOfArtboard(doc, photo, frames, layout, blobs);
  return {
    state: {
      ...turns,
      crop: { ...photo.geometry.crop },
      canvas: canvasToLegacy(board, photo, { mockup, scrim }),
      split: slicesToLegacy(board.slices),
      lut: lutToLegacy(photo.adjustments),
    },
    normalizedCrop: isWhole(photo.geometry.crop) ? null : normalizedCrop,
    layers,
    depth: { feather: depthMask ? depthMask.feather : DEFAULT_FEATHER },
  };
}

function layersOfTransition({ children, legacyFrame: { layers, order, mockup, scrim } }, photo, frames, blobs) {
  if (children.length > 1) throw new RangeError("The transition's form has nothing but the photo on its artboard");
  const byId = new Map([
    ...photo.children.map((node) => [node.id, legacyFromAttached(node, frames, { blobs })]),
    ...layers.map((layer) => [layer.id, layer]),
  ]);
  const ids = new Set([...order.filter((id) => byId.has(id)), ...byId.keys()]);
  return { layers: [...ids].map((id) => byId.get(id)), mockup, scrim };
}

// In the order they are drawn: what a template has on the photo, what is attached
// to it, what is on the artboard. An old scrim is a wash like the others by now.
function layersOfArtboard(doc, photo, frames, layout, blobs) {
  const [board] = doc.artboards;
  const onPhoto = [];
  const onBoard = [];
  let mockup = null;
  const layerOf = (node) => legacyFromNode(node, frames, layout ?? { texts: {}, logos: {} }, { blobs });
  for (const node of board.children) {
    if (node === photo || !node.visible) continue;
    if (!layout) throw new RangeError("What is on the artboard is only where it is once it is laid out");
    if (layout.logos[node.id] === null) continue; // a logo this camera has none of
    if (node.type === "instance") {
      mockup = node.params.mockup ?? mockup;
      for (const part of layout.resolved[node.id]) {
        const layer = { ...layerOf(part), fromPreset: true, presetId: doc.components[node.component].id, presetKey: part.element };
        (part.place ? onBoard : onPhoto).push(layer);
      }
    } else if (node.place && (node.type === "text" || (node.type === "image" && node.source.kind !== "source"))) {
      onBoard.push(layerOf(node));
    } else {
      throw new RangeError(`Today's editor has nothing like ${node.id}`);
    }
  }
  const attached = photo.children.filter((node) => node.visible).map(layerOf);
  return { layers: [...onPhoto, ...attached, ...onBoard], mockup, scrim: null };
}

// Every layer by an id of its own: one that has none a document can have, or that
// of a layer before it or of something else in the document (what starts with
// `prefix` is), is named by its place in the array.
export function withOwnIds(layers, reserved, prefix = null) {
  const given = new Set(layers.map((layer) => layer.id));
  const taken = new Set(reserved);
  return layers.map((layer, i) => {
    let { id } = layer;
    if (!isSoundId(id) || taken.has(id) || (prefix && id.startsWith(prefix))) {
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
export function adjustmentsFromLegacy(lut) {
  if (!lut) return [];
  const { id, name, strength } = lut;
  return [{ id: LUT_ID, kind: "lut", v: 1, enabled: true, mask: null, strength, lut: { id, name, hash: null, input: "display" } }];
}

export function lutToLegacy(adjustments) {
  const lut = adjustments.find((item) => item.kind === "lut" && item.enabled && item.lut);
  return lut ? { id: lut.lut.id, name: lut.lut.name, strength: lut.strength } : null;
}

// `mockup` and `scrim` are the frame's, wherever that form of a document has them.
export function canvasToLegacy({ size: { pad, aspect }, fill }, { style }, { mockup, scrim }) {
  return {
    pad: { ...pad },
    bg: fillToLegacy(fill),
    scrim,
    aspect: aspect && typeof aspect === "object" ? `${aspect.w}:${aspect.h}` : aspect,
    photo: style,
    mockup,
  };
}

export function depthMaskFromLegacy(depth) {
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
export function fillFromLegacy(bg) {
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
export function slicesFromLegacy({ aspectKey, custom, count, rect, basis, auto }) {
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

export function slicesToLegacy(slices) {
  if (!slices) return cloneState(BASE_STATE).split;
  const { aspectKey, custom, count, region, basis, auto } = slices;
  return {
    aspectKey,
    custom: custom ? { width: custom.w, height: custom.h } : { ...BASE_STATE.split.custom },
    count,
    rect: region ? { x: region.x, y: region.y, width: region.w, height: region.h } : null,
    basis,
    auto,
  };
}
