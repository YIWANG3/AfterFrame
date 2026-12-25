// The document of an edit said as the editor had one before the document: a state and an
// array of layers ("v1" here), by which the tests' fixtures say theirs. No edit was ever
// stored in that form, so the app never makes one of it. Only tests import this.
//
// In it the frame is a template instance (legacyFrame.js), and what is off the photo is on the
// artboard. An artboard draws the photo, what the template has on it and what is attached to
// it, then what is on the artboard: the order of the array is kept in each of these.

import { createInstance, createShapeLayer } from "../../../../../shared/editDocument.mjs";
import { geometryFromLegacy, makeFrames } from "../../../../../shared/editGeometry.mjs";
import { FRAME_ID } from "../../../../../shared/editRecipe.mjs";
import { canvasActive, hasPad } from "../../imageMath";
import { isOverlayLayer } from "../../layerStack";
import { normalizeScrim } from "../../render/canvasHelpers";
import { carryCrop } from "../../state/cropGestures";
import { BASE_STATE, cloneState } from "../../state/editorStateModel";
import { depthMask } from "../commands";
import { componentId } from "../components";
import { fillOfBg } from "../frameCommands";
import { resolveArtboard } from "../layout";
import { adjustmentsFromLegacy, withOwnIds } from "../legacy";
import { attachedFromLegacy, boardOf, isBehindSubject, isOfFrame, isOnPhoto, placedFromLegacy } from "../legacyLayers";
import { PHOTO_ID, photoDoc } from "../photoDoc";
import { changesOfFrame, componentOfFrame } from "./legacyFrame";

export { BASE_STATE, adjustmentsFromLegacy, cloneState };

/** cropGestures.carryCrop, of a v1 state: the same one where its crop stays. */
export function carryState(state, ...renditions) {
  const geometry = geometryFromLegacy(state);
  const carried = carryCrop(geometry, ...renditions);
  return carried === geometry ? state : { ...state, crop: carried.crop };
}

const SCRIM_ID = "scrim";

/**
 * An edit of v1's → a document.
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
    artboard: { fill: fillOfBg(state.canvas.bg), slices: options.slices ?? null, ...artboard },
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
      instance: FRAME_ID, layoutWith, designFill: fillOfBg(component.def.canvas?.bg), frames, slack: Math.max(1e-4, 2 / layoutShort), measure,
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

const depthMaskFromLegacy = (depth) => depthMask({
  feather: depth?.feather,
  model: depth?.modelKey ? { key: depth.modelKey, name: depth.modelName ?? null } : null,
});
