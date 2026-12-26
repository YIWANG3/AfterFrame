// The document of an edit said as the editor had one before the document: a state and an
// array of layers ("v1" here, v1Layers.js), by which the tests' fixtures say theirs. No edit was
// ever stored in that form, so the app never makes one of it. Only tests import this.
//
// In it the frame is a template instance (legacyFrame.js), and what is off the photo is on the
// artboard. An artboard draws the photo, what the template has on it and what is attached to
// it, then what is on the artboard: the order of the array is kept in each of these.

import { createInstance, createShapeLayer } from "../../../../../shared/editDocument.mjs";
import { geometryFromLegacy, makeFrames } from "../../../../../shared/editGeometry.mjs";
import { FRAME_ID } from "../../../../../shared/editRecipe.mjs";
import { canvasActive, hasPad } from "../../imageMath";
import { clonePhotoStyle } from "../../photoStyle";
import { normalizeScrim } from "../../render/canvasHelpers";
import { DEPTH_MASK_ID } from "../commands";
import { componentId } from "../components";
import { fillOfBg } from "../frameCommands";
import { resolveArtboard } from "../layout";
import { PHOTO_ID, photoDoc } from "../photoDoc";
import { changesOfFrame, componentOfFrame } from "./legacyFrame";
import { attachedFromLegacy, isBehindSubject, isOfFrame, isOnPhoto, isOverlayLayer, placedFromLegacy } from "./v1Layers";

/** A state with nothing done to the photo. */
export const BASE_STATE = {
  aspectKey: "free",
  // The ratio where `aspectKey` is "custom", { w, h }.
  customAspect: null,
  freeAngle: 0,
  quarterTurns: 0,
  flipX: false,
  flipY: false,
  // The crop box, its centre and size as fractions of the turned photo (geometry.crop).
  crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 },
  // The margins (`pad`, fractions of the content's short edge), the background, the ratio ("9:16"
  // …), the photo's style (photoStyle.js) and the camera around it (frameCommands.setMockup). A
  // `scrim` is a wash over the photo, as a template has one.
  canvas: { pad: { top: 0, right: 0, bottom: 0, left: 0 }, bg: null, scrim: null, aspect: null, photo: null, mockup: null },
  // The LUT, { id, name, strength }, or null.
  lut: null,
};

// All of BASE_STATE, of its own: a document keeps nothing of a fixture.
function stateOf(given) {
  const state = structuredClone({ ...BASE_STATE, ...given, canvas: { ...BASE_STATE.canvas, ...given.canvas } });
  return { ...state, canvas: { ...state.canvas, photo: clonePhotoStyle(state.canvas.photo) } };
}

/** The photo's adjustments with a LUT of { id, name, strength, hash? }, or with none. */
export function adjustmentsFromLegacy(lut) {
  if (!lut) return [];
  const { id, name, strength, hash = null } = lut;
  return [{ id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength, lut: { id, name, hash, input: "display" } }];
}

const SCRIM_ID = "scrim";

/**
 * An edit of v1's → a document.
 * @param {object} edit
 *   editorState: what it has of BASE_STATE
 *   layers: v1, the whole array, each by an id of its own that no element of a template has
 *   depth: null | { feather, modelKey, modelName }, of the depth the photo has, where a layer is
 *     behind its subject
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
  const state = stateOf(editorState);
  const geometry = geometryFromLegacy({ ...state, normalizedCrop });
  const { s1, source = null } = options;
  const docOf = ({ attached = [], size, components, ...artboard }) => photoDoc({
    s1,
    source,
    photo: {
      geometry,
      adjustments: adjustmentsFromLegacy(state.lut),
      masks: depth ? [{
        id: DEPTH_MASK_ID, kind: "depth", v: 1, feather: depth.feather, model: { key: depth.modelKey, name: depth.modelName ?? null },
      }] : [],
      style: state.canvas.photo,
      children: attached,
    },
    size: { pad: state.canvas.pad, aspect: state.canvas.aspect, ...size },
    artboard: { fill: fillOfBg(state.canvas.bg), slices: options.slices ?? null, ...artboard },
    components,
  });
  return docOf(finalParts(layers, { ...options, canvas: state.canvas, frames: makeFrames(geometry, { s1 }), docOf }));
}

function finalParts(layers, { canvas, frames, docOf, blobs, env, layoutShort = Infinity, userTemplates = [] }) {
  const component = componentOfFrame(layers, canvas, userTemplates);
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
    ? changesOfFrame(layers, component, {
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
  for (const layer of layers) {
    if (own.has(layer)) {
      if (isOnBoard(layer) && !children.includes(instance)) children.push(instance);
    } else if (isAttached(layer)) {
      attached.push(attachedFromLegacy(layer, frames, { blobs }));
    } else {
      const node = placedFromLegacy(layer, frames, layout, { measure, blobs });
      children.push(node.type === "text" && isOfFrame(layer) ? { ...node, autoColor: true } : node);
    }
  }
  if (instance && !children.includes(instance)) children.unshift(instance);
  return { ...parts, attached, children };
}
