// What the inspector writes of a node its eye hides (U2): one attached to the photo or put
// on the artboard by the user, or a template's element. Today's tools write v1 layers, and
// a hidden node has none in their array (transition.layers), so it is written as it would
// be were it shown: shown for a moment, written as any layer is (layerEdits.patchLayers,
// then transition.writeLayers), and hidden again. What the tools do of a layer is then
// what they do of a hidden one, to the last digit: the depth mask, the template's
// override, the head's own numbers again.

import { patchLayers } from "../layerEdits";
import { photoOf, setNodeFields } from "./commands";
import { frameOf, patchOverride, placedOf } from "./frameCommands";
import { FRAME_ID } from "./legacy";

const ELEMENT = `${FRAME_ID}/`;

// The document with node `id` shown, and what hides it again: { shown, hide }. Null where
// the document has no such node, and for an element that is deleted, which is not there
// to be written.
function revealing(doc, id) {
  const asNode = (node) => ({
    shown: node.visible ? doc : setNodeFields(doc, id, { visible: true }),
    hide: node.visible ? (out) => out : (out) => setNodeFields(out, id, { visible: false }),
  });
  const attached = photoOf(doc).children.find((node) => node.id === id);
  if (attached) return asNode(attached);
  const placed = placedOf(doc).find((node) => node.id === id);
  if (placed) return asNode(placed);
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

// The history's current step with node `id` shown too, and the v1 layer it reads as there:
// { doc, layers }. A field back to its number shown there is again the head's own number
// (patchLayers' head), and the node again the head's (transition.writeLayers' head), as of
// a layer that is shown. The same head is asked again and again while a run of edits goes on.
const heads = new WeakMap(); // head → Map(id → { doc, layers }), of one transition
function headOf(head, id, transition) {
  if (!head) return { doc: null, layers: null };
  let byId = heads.get(head);
  if (!byId || byId.transition !== transition) {
    byId = Object.assign(new Map(), { transition });
    heads.set(head, byId);
  }
  if (!byId.has(id)) {
    const revealed = revealing(head, id);
    const shown = revealed?.shown ?? head;
    const layer = revealed && transition.layers(shown).find((item) => item.id === id);
    byId.set(id, { doc: shown, layers: layer ? [layer] : null });
  }
  return byId.get(id);
}

/**
 * Writes what a tool changes of one node, hidden or not, as it writes a layer that is shown.
 * @param {string} id  the node's, or the element's ("frame/model")
 * @param {object|function} patch  the fields as they are displayed, or what gives them for
 *   the layer as it is stored (layerEdits.patchLayers)
 * @param {object} options
 *   view: the display basis, { toDisplay, fromDisplay }, of the last render
 *   head: the document of the history's current step, if there is one
 *   transition: createTransition's, which reads and writes the layers
 * @returns {object} the next document; the same one where nothing of it is changed
 */
export function writeHiddenNode(doc, id, patch, { view, head = null, transition }) {
  const revealed = revealing(doc, id);
  if (!revealed) throw new RangeError(`Nothing to write of: ${id}`);
  const { shown, hide } = revealed;
  const layers = transition.layers(shown);
  if (!layers.some((layer) => layer.id === id)) throw new RangeError(`No layer of: ${id}`);
  const own = headOf(head, id, transition);
  const patched = patchLayers(layers, { [id]: patch }, view, own.layers);
  if (patched === layers) return doc;
  const out = transition.writeLayers(shown, patched, own.doc);
  return out === shown ? doc : hide(out);
}
