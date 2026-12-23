// The document (shared/editDocument.mjs) and what the editor runs on today:
// editorState and its array of layers ("v1" here). docs/edit-document.md, 3.13.
// One layer is legacyLayers.js.
//
// In a document of today's edit the frame is a template instance, and what is off
// the photo is on the artboard. An artboard draws the photo, what the template has
// on it and what is attached to it, then what is on the artboard: the order of the
// array is kept in each of these. The slices are no part of today's edit: the split tool
// writes them into the document (doc/slices.js).

import { DEFAULT_FEATHER, createInstance, createShapeLayer, isSoundId } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, legacyFromGeometry, makeFrames } from "../../../../shared/editGeometry.mjs";
import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { canvasActive, hasPad } from "../imageMath";
import { isOverlayLayer } from "../layerStack";
import { normalizeScrim } from "../render/canvasHelpers";
import { BASE_STATE, cloneState } from "../state/editorStateModel";
import { isLayer, layersOnBoard } from "./boardLayers";
import { componentId } from "./components";
import { resolveArtboard } from "./layout";
import { changesOfFrame, componentOfFrame } from "./legacyFrame";
import {
  DEPTH_MASK_ID, attachedFromLegacy, boardOf, isBehindSubject, isOfFrame, isOnPhoto, legacyFromNode, placedFromLegacy,
} from "./legacyLayers";
import { groupsAround, shownLeaves } from "./nodeTree";
import { PHOTO_ID, photoDoc } from "./photoDoc";
import { isWholeCrop } from "./slices";

/** A template's instance on the artboard. */
export { FRAME_ID };
const LUT_ID = "lut";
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
 *   env: resolveArtboard's, with all the layers were made from (the photo is "s1",
 *     the logos are loaded): a layer of an element that is not made is a node of
 *     its own
 *   layoutShort: the short edge, in px, of the preview the layers were laid out
 *     on: a template's were at whole pixels of it
 *   userTemplates: the user's, as they are now
 *   slices: the artboard's (doc/slices.js), or null: those a photo opens with when they
 *     are read
 */
export function docFromLegacy({ editorState, layers, depth = null }, { normalizedCrop, ...options }) {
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
    artboard: { fill: fillFromLegacy(state.canvas.bg), slices: options.slices ?? null, ...artboard },
    components,
  });
  return docOf(finalParts(layers || [], { ...options, canvas: state.canvas, frames: makeFrames(geometry, { s1 }), docOf }));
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
  const isAttached = (layer) => isOverlayLayer(layer) || ((!isOfFrame(layer) || isBehindSubject(layer)) && isOnPhoto(layer, frames, { hasMargins }));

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
      children.push(node.type === "text" && isOfFrame(layer) ? { ...node, autoColor: true } : node);
    }
  }
  if (instance && !children.includes(instance)) children.unshift(instance);
  return { ...parts, attached, children };
}

/**
 * And back.
 * @param {object} doc  with one photo on its artboard, what is attached to it,
 *   texts and pictures on the artboard, and template instances. v1 has no groups: what is in
 *   one is a layer by itself, seen through as much as it is in it
 * @param {object} options
 *   s1, blobs: as in docFromLegacy
 *   layout: resolveArtboard's. Without it only a photo with nothing on its
 *     artboard can be read: no template to lay out, no text to measure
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
  const { layers, mockup, scrim } = layersOfArtboard(doc, photo, frames, layout, blobs);
  return {
    state: {
      ...turns,
      crop: { ...photo.geometry.crop },
      canvas: canvasToLegacy(board, photo, { mockup, scrim }),
      lut: lutToLegacy(photo.adjustments),
    },
    normalizedCrop: isWholeCrop(photo.geometry.crop) ? null : normalizedCrop,
    layers,
    depth: { feather: depthMask ? depthMask.feather : DEFAULT_FEATHER },
  };
}

// In the order they are drawn: what a template has on the photo, what is attached
// to it, what is on the artboard. An old scrim is a wash like the others by now.
function layersOfArtboard(doc, photo, frames, layout, blobs) {
  const [board] = doc.artboards;
  const others = shownLeaves(board.children).filter((node) => node !== photo);
  if (others.length && !layout) throw new RangeError("What is on the artboard is only where it is once it is laid out");
  for (const node of others) {
    if (node.type !== "instance" && !isLayer(node)) throw new RangeError(`Today's editor has nothing like ${node.id}`);
  }
  const { onPhoto, onBoard } = layout ? layersOnBoard(doc, frames, layout, blobs) : { onPhoto: [], onBoard: [] };
  const attached = shownLeaves(photo.children).map((node) => legacyFromNode(node, frames, layout ?? { texts: {}, logos: {} }, { blobs }));
  const mockup = others.map(({ params }) => params?.mockup).findLast(Boolean) ?? null;
  const withRole = rolesOf(doc, others, layout);
  const layers = [...onPhoto.map(withRole), ...attached, ...onBoard.map(withRole)].map((layer) => outOfGroups(layer, groupsAround(doc, layer.id)));
  return { layers, mockup, scrim: null };
}

// A layer seen through as much as it is in these groups, a text's background with it, which is
// drawn by an opacity of its own. Between nothing and 1 % it is 1, as an opacity is written.
function outOfGroups(layer, groups) {
  if (!groups.length) return layer;
  const faded = (own) => {
    const opacity = groups.reduce((left, group) => (left * group.opacity) / 100, own ?? 100);
    return opacity > 0 ? Math.max(1, opacity) : 0;
  };
  const hasBackground = ["solid", "gradient"].includes(layer.bgMode);
  return { ...layer, opacity: faded(layer.opacity), ...(hasBackground ? { bgOpacity: faded(layer.bgOpacity) } : null) };
}

// A v1 layer of the frame says so (fromPreset), and one of a template's elements which
// template and which element it is (presetId, presetKey): v1 has nothing else to say it
// with. What is on the artboard is the frame's.
function rolesOf(doc, others, layout) {
  const roles = new Map();
  for (const node of others.filter(({ type }) => type === "instance")) {
    const { id: presetId } = doc.components[node.component];
    for (const part of layout.resolved[node.id]) roles.set(part.id, { presetId, presetKey: part.element });
  }
  return (layer) => ({ ...layer, fromPreset: true, ...roles.get(layer.id) });
}

// Every layer by an id of its own: one that has none a document can have, or that
// of a layer before it or of something else in the document (what starts with
// `prefix` is), is named by its place in the array. A name it is given is none of
// `avoid` either: the document's nodes that no layer is of keep theirs.
export function withOwnIds(layers, reserved, prefix = null, avoid = []) {
  const given = new Set(layers.map((layer) => layer.id));
  const taken = new Set(reserved);
  const others = new Set(avoid);
  return layers.map((layer, i) => {
    let { id } = layer;
    if (!isSoundId(id) || taken.has(id) || (prefix && id.startsWith(prefix))) {
      let n = i;
      while (given.has(`legacy-${n}`) || taken.has(`legacy-${n}`) || others.has(`legacy-${n}`)) n += 1;
      id = `legacy-${n}`;
    }
    taken.add(id);
    return id === layer.id ? layer : { ...layer, id };
  });
}

// The file's hash is only worked out for a recipe that is saved. One that was opened has it,
// and keeps it as its strength changes: the LUT is found by it where its id is another's.
export function adjustmentsFromLegacy(lut) {
  if (!lut) return [];
  const { id, name, strength, hash = null } = lut;
  return [{ id: LUT_ID, kind: "lut", v: 1, enabled: true, mask: null, strength, lut: { id, name, hash, input: "display" } }];
}

export function lutToLegacy(adjustments) {
  const found = adjustments.find((item) => item.kind === "lut" && item.enabled && item.lut);
  if (!found) return null;
  const { id, name, hash } = found.lut;
  return { id, name, strength: found.strength, ...(hash ? { hash } : null) };
}

// `mockup` is the template's, and `scrim` today's old one, which a document has as a
// wash (null).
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
// finds the one the user had (ArtboardSection). { color } alone is the solid
// colour a template gave; it comes back written out.
export function fillFromLegacy(bg) {
  if (!bg) return null;
  const { mode, ...rest } = bg;
  if (mode === "palette" || mode === "blur") return { ...rest, kind: "derived", from: PHOTO_ID, mode };
  return { ...rest, kind: mode === "gradient" ? "gradient" : "solid" };
}

/** And back. */
export function fillToLegacy(fill) {
  if (!fill) return null;
  const { kind, from: _from, mode, ...rest } = fill;
  return { ...rest, mode: kind === "derived" ? mode : kind };
}

