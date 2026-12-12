// What the inspector is of: a layer read of the document by its id (review F13's panel part,
// U2), not picked out of the array today's tools draw from, which has no hidden layer in it.
// A node the user hid is inspected and written as it would be shown (doc/hiddenLayers.js).
// It is still today's v1 layer, which the panels show in their numbers (EditorOverlay's
// toDisplay, doc/shownBasis.js, read of the document since R4): that conversion goes when
// the panels read the plan's numbers, and this with it.

import { nodeLayerOf } from "../doc/hiddenLayers";

/**
 * The v1 layer of node `id` of `doc`, shown or hidden; null for what is no layer (the photo,
 * the artboard, the template's instance, an id that names nothing).
 * @param {object} transition  createTransition's, which the edit's layers are read with
 */
export function inspectedOf(doc, id, transition) {
  return transition.layers(doc).find((layer) => layer.id === id) ?? nodeLayerOf(doc, id, transition);
}
