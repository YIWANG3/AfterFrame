// The editor's history of states and layers as one plain object, for tests to go by:
// no React, no refs beside the state, no timer. The history of documents that has
// taken its place is held to it (historyEquivalence.test.js,
// state/useEditDocument.test.jsx), so it stays until layers follow a turn (D3 of
// docs/edit-document.md, section 11).
//
// Two things are here as they are now. The softness of the depth, which was in none of
// the steps, goes into them as an edit of a layer does. And an orientation is written
// in one way, whichever turns and mirrors it was made by.

import { DEFAULT_FEATHER } from "../../../../shared/editDocument.mjs";
import { d4FromLegacy, d4ToLegacy, legacyFromGeometry } from "../../../../shared/editGeometry.mjs";
import { dropEditedSources } from "../frameUserTemplates";
import { cloneState, cropEquals, stateEquals } from "../state/editorStateModel";

const MAX = 80;

export function cloneLayers(layers) {
  return (layers || []).map((l) => ({ ...l }));
}

// Value equality for a layer array, the order of a layer's keys included. The history
// of documents goes by valueEquals (shared/editDocument.mjs).
export function layersEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false;
  }
  return true;
}

// What the crop tool's zoom is of: the orientation, the angle and the box. Not the
// ratio's name, the margins or the LUT.
function sameView(a, b) {
  const [from, to] = [d4FromLegacy(a), d4FromLegacy(b)];
  return from.q === to.q && from.flop === to.flop && a.freeAngle === b.freeAngle && cropEquals(a.crop, b.crop);
}

const orientedAsRead = (state) => ({ ...state, ...d4ToLegacy(d4FromLegacy(state)) });

export function legacyHistory() {
  const h = { state: null, layers: [], feather: DEFAULT_FEATHER, zoom: 1, entries: [], index: -1, base: null, pending: null };
  const head = () => h.entries[h.index];
  // A zoom that went with the head's geometry is kept with it.
  const stash = () => {
    if (head() && sameView(head().state, h.state)) head().zoom = h.zoom;
  };
  const push = () => {
    if (head() && stateEquals(head().state, h.state) && layersEqual(head().layers, h.layers) && head().feather === h.feather) return;
    const entry = { state: cloneState(h.state), layers: cloneLayers(h.layers), feather: h.feather, zoom: h.zoom };
    h.entries = [...h.entries.slice(0, h.index + 1), entry].slice(-MAX);
    h.index = h.entries.length - 1;
  };
  h.flushLayerCommit = () => {
    if (h.pending === null) return;
    h.pending = null;
    push();
  };
  h.apply = (state, { zoom = h.zoom, stash: stashes = true } = {}) => {
    if (stashes) stash();
    h.state = cloneState(orientedAsRead(state));
    h.zoom = zoom;
  };
  h.applyLayers = (layers) => {
    stash();
    h.layers = cloneLayers(dropEditedSources(layers, h.layers));
  };
  h.record = (state, view) => {
    h.flushLayerCommit();
    h.apply(state, view);
    push();
  };
  // A command's geometry, as the state of it is read.
  h.recordGeometry = (geometry, view) => {
    const { normalizedCrop: _box, ...read } = legacyFromGeometry(geometry);
    h.record({ ...h.state, ...read, crop: geometry.crop }, view);
  };
  h.commitLayers = (layers) => {
    h.flushLayerCommit();
    h.applyLayers(layers);
    push();
  };
  // The panels' Reset.
  h.clearLayers = () => {
    h.flushLayerCommit();
    h.applyLayers([]);
    h.feather = DEFAULT_FEATHER;
    push();
  };
  h.commitLayersCoalesced = (layers, signature) => {
    if (h.pending !== signature) h.flushLayerCommit();
    h.applyLayers(layers);
    h.pending = signature;
  };
  h.setFeather = (feather) => {
    if (h.pending !== "feather") h.flushLayerCommit();
    stash();
    h.feather = feather;
    h.pending = "feather";
  };
  h.commitCurrent = () => {
    h.flushLayerCommit();
    push();
  };
  // The crop tool's wheel and pinch: no step, nothing of the edit.
  h.setZoom = (zoom) => {
    h.zoom = zoom;
  };
  const step = (by) => {
    h.flushLayerCommit();
    const entry = h.entries[h.index + by];
    if (!entry) return;
    stash();
    if (!sameView(entry.state, h.state)) h.zoom = entry.zoom;
    h.index += by;
    h.state = cloneState(entry.state);
    h.layers = cloneLayers(entry.layers);
    h.feather = entry.feather;
  };
  h.undo = () => step(-1);
  h.redo = () => step(1);
  h.mapHistory = (map) => {
    h.entries = h.entries.map((entry) => ({ ...entry, state: map(entry.state) }));
    if (h.base) h.base = map(h.base);
  };
  // Another photo: all of it is gone (EditorOverlay's reset, then its seed).
  h.open = (base) => {
    h.flushLayerCommit();
    h.entries = [];
    h.index = -1;
    h.apply(base, { zoom: 1 });
    h.applyLayers([]);
    h.feather = DEFAULT_FEATHER;
    h.base = cloneState(base);
    h.record(base);
  };
  return h;
}
