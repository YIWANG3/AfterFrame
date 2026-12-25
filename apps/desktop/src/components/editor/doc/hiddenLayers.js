// What the inspector writes of a node its eye hides (U2): one attached to the photo or put
// on the artboard by the user, or a template's element. Today's tools write v1 layers, and
// a hidden node has none in their array (transition.layers), nor has one in a group that is
// hidden. So it is written as it would be were it shown: shown for a moment, with the groups
// it is in, written as any layer is (layerEdits.patchLayers, then transition.writeLayers),
// and what was hidden hidden again. What the tools do of a layer is then what they do of a
// hidden one, to the last digit: the depth mask, the template's override, the head's own
// numbers again.

import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { patchLayers } from "../layerEdits";
import { setNodeFields } from "./commands";
import { frameOf, patchOverride } from "./frameCommands";
import { kindOf } from "./layerCommands";
import { placeIn } from "./nodeTree";

const ELEMENT = `${FRAME_ID}/`;

// The document with node `id` shown, and what hides it again: { shown, hide }. Null where
// the document has no such node, and for an element that is deleted, which is not there
// to be written.
function revealing(doc, id) {
  if (["attached", "placed"].includes(kindOf(doc, id))) {
    const hidden = [...placeIn(doc, id).groups, id].filter((own) => placeIn(doc, own).node.visible === false);
    const setAll = (from, visible) => hidden.reduce((out, own) => setNodeFields(out, own, { visible }), from);
    return { shown: setAll(doc, true), hide: (out) => setAll(out, false) };
  }
  const frame = frameOf(doc);
  if (!frame || !id.startsWith(ELEMENT)) return null;
  const key = id.slice(ELEMENT.length);
  if (frame.hidden.includes(key) || (frame.detached ?? []).includes(key)) return null;
  // The element's own eye, and the template's: one shown in a hidden template is not read.
  const isOwnHidden = (Object.hasOwn(frame.overrides, key) ? frame.overrides[key] : null)?.visible === false;
  const shown = [
    (d) => (frame.visible ? d : setNodeFields(d, frame.id, { visible: true })),
    (d) => (isOwnHidden ? patchOverride(d, key, { visible: true }) : d),
  ].reduce((d, show) => show(d), doc);
  const hide = (out) => [
    (d) => (isOwnHidden ? patchOverride(d, key, { visible: false }) : d),
    (d) => (frame.visible ? d : setNodeFields(d, frame.id, { visible: false })),
  ].reduce((d, back) => back(d), out);
  return { shown, hide };
}

// Node `id` of `doc` shown and what hides it again ({ doc, hide }), and the v1 layer it
// reads as there, null where the tools read none of it (a logo with no picture). Null as
// revealing says. The shown document is the same object for as long as `doc` is: the
// inspector reads it on every render (inspect/inspected.js), a run of edits asks the head
// for it again and again, a write starts from what was read, and transition.layers keeps
// one array of it for as long as what it is laid out with (env) says the same. The layer is
// read of it each time: a font, a logo or the photo's EXIF that comes reads otherwise.
const revealed = new WeakMap(); // doc → Map(id → { shown, hide } | null)
function revealedOf(doc, id, transition) {
  let byId = revealed.get(doc);
  if (!byId) {
    byId = new Map();
    revealed.set(doc, byId);
  }
  if (!byId.has(id)) byId.set(id, revealing(doc, id));
  const it = byId.get(id);
  if (!it) return null;
  const layer = transition.layers(it.shown).find((item) => item.id === id);
  return { doc: it.shown, layer: layer ?? null, hide: it.hide };
}

/**
 * The v1 layer of node `id`, shown or hidden: as today's tools read it, and of a hidden one
 * as they would were it shown, which is what writeHiddenNode writes it from. Null for what
 * is no such node (the photo, the artboard, the instance, an element deleted) and for one
 * the tools read nothing of.
 */
export const nodeLayerOf = (doc, id, transition) => revealedOf(doc, id, transition)?.layer ?? null;

/**
 * Writes what a tool changes of one node, hidden or not, as it writes a layer that is shown.
 * @param {string} id  the node's, or the element's ("frame/model")
 * @param {object|function} patch  the fields as they are displayed, or what gives them for
 *   the layer as it is stored (layerEdits.patchLayers)
 * @param {object} options
 *   view: the display basis, { toDisplay, fromDisplay }, of the last render
 *   head: the document of the history's current step, if there is one
 *   transition: createTransition's, which reads and writes the layers
 *   keepsPins: transition.writeLayers's
 * @returns {object} the next document; the same one where nothing of it is changed
 */
export function writeHiddenNode(doc, id, patch, { view, head = null, transition, keepsPins = false }) {
  const it = revealedOf(doc, id, transition);
  if (!it) throw new RangeError(`Nothing to write of: ${id}`);
  if (!it.layer) throw new RangeError(`No layer of: ${id}`);
  const layers = transition.layers(it.doc);
  // A field back to its number shown at the history's current step is again the head's own
  // number (patchLayers' head), and the node again the head's (transition.writeLayers' head),
  // as of a layer that is shown.
  const own = head && revealedOf(head, id, transition);
  const patched = patchLayers(layers, { [id]: patch }, view, own?.layer ? [own.layer] : null);
  if (patched === layers) return doc;
  const out = transition.writeLayers(it.doc, patched, own ? own.doc : head, { keepsPins });
  return out === it.doc ? doc : it.hide(out);
}
