// A document (shared/editDocument.mjs) as what the editor ran on before it, editorState and
// its array of layers ("v1" here): "Save as template" reads it so. docs/edit-document.md,
// 3.13. One layer is legacyLayers.js. The other way there is only for the tests' fixtures
// (testing/v1Edit.js), but for the parts of the state that the tools still write
// (transition.js): its LUT, and the ids of the layers. The slices are no part of the state:
// the split tool writes them into the document (doc/slices.js).

import { DEFAULT_FEATHER, isSoundId } from "../../../../shared/editDocument.mjs";
import { legacyFromGeometry, makeFrames } from "../../../../shared/editGeometry.mjs";
import { aspectWords } from "../imageMath";
import { isLayer, layersOnBoard } from "./boardLayers";
import { backgroundMode, lutOf } from "./canvasCommands";
import { DEPTH_MASK_ID } from "./commands";
import { legacyFromNode } from "./legacyLayers";
import { fadedBy, groupsAround, shownLeaves } from "./nodeTree";
import { isWholeCrop } from "./slices";

const LUT_ID = "lut";

/**
 * A document as the state and the layers of today's edit.
 * @param {object} doc  with one photo on its artboard, what is attached to it,
 *   texts and pictures on the artboard, and template instances. v1 has no groups: what is in
 *   one is a layer by itself, seen through as much as it is in it
 * @param {object} options
 *   s1: the photo's size { w, h }
 *   blobs: as in legacyLayers.attachedFromLegacy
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
  const depth = photo.masks.find((mask) => mask.id === DEPTH_MASK_ID);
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
    depth: { feather: depth ? depth.feather : DEFAULT_FEATHER },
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
  // v1 has no groups: a layer in some is seen through as much as it is in them.
  const outOfGroups = (layer) => groupsAround(doc, layer.id).reduce((left, { opacity }) => fadedBy(left, opacity), layer);
  const layers = [...onPhoto.map(withRole), ...attached, ...onBoard.map(withRole)].map(outOfGroups);
  return { layers, mockup, scrim: null };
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

/** And back. */
export const lutToLegacy = (adjustments) => lutOf(adjustments);

// `mockup` is the template's, and `scrim` today's old one, which a document has as a
// wash (null).
export function canvasToLegacy({ size: { pad, aspect }, fill }, { style }, { mockup, scrim }) {
  return {
    pad: { ...pad },
    bg: fillToLegacy(fill),
    scrim,
    aspect: aspectWords(aspect),
    photo: style,
    mockup,
  };
}

/** The background, as frameCommands.fillOfBg has it, and back. */
export function fillToLegacy(fill) {
  if (!fill) return null;
  const { kind: _kind, from: _from, mode: _mode, ...rest } = fill;
  return { ...rest, mode: backgroundMode(fill) };
}
