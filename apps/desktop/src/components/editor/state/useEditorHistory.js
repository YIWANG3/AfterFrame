// Unified undo/redo history for the editor. ONE timeline holds combined
// snapshots of BOTH the transform state (crop/rotate/flip/canvas) AND the
// text/sticker layer stack, so a single undo/redo reverses the user's last
// action regardless of which it touched. Cmd+Z and every panel Undo button drive
// the same stack — no more split transform-vs-layer histories on different keys.
//
// An entry also has the crop tool's zoom its crop was seen at. The zoom is no edit
// (useEditorView), so one alone makes no step; but a crop brought back by an undo at
// the zoom of another one would be a box larger than the window.
//
// Refs mirror the live values so pointer handlers can read/commit synchronously
// without waiting for a React re-render. `baseSnapshotRef` holds what the
// photo was opened with, for "Edited" and the crop panel's "Reset". Callers
// destructure with their prior names (apply/record/commitCurrent/undo/redo +
// the layer variants).

import { useRef, useState } from "react";
import { d4FromLegacy } from "../../../../shared/editGeometry.mjs";
import { BASE_STATE, cloneState, cropEquals, stateEquals } from "./editorStateModel";
import { dropEditedSources } from "../frameUserTemplates";
import { cloneLayers } from "../layerStack";

// Value equality for a layer array. Reference-equal short-circuits (the common
// case when only the transform changed); otherwise a per-layer compare. Runs
// at commit time (not per drag frame) and in the e2e backdoor's wait before a
// save (editorTestApi.js), so the stringify fallback is fine.
export function layersEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false;
  }
  return true;
}

// Whether the crop tool's zoom is of both: the same orientation, angle and box, be
// the ratio's name, the margins or the LUT what they may. Asked on every pointer
// move, so it compares these and nothing as long as the layers.
export function sameView(a, b) {
  if (a.freeAngle !== b.freeAngle || !cropEquals(a.crop, b.crop)) return false;
  const [from, to] = [d4FromLegacy(a), d4FromLegacy(b)];
  return from.q === to.q && from.flop === to.flop;
}

export function useEditorHistory({ cropViewRef, setCropView }) {
  const editorStateRef = useRef(cloneState(BASE_STATE));
  const layersRef = useRef([]);
  const historyRef = useRef([]); // [{ state, layers, cropView }]
  const historyIndexRef = useRef(-1);
  const baseSnapshotRef = useRef(null);
  // Coalescing a run of same-kind layer edits (a slider scrub, a typing burst)
  // into ONE undo step: a pending debounced commit whose "signature" is the
  // target layer + edited fields. A different signature / transform edit / undo
  // flushes it first so distinct actions stay separate.
  const layerCommitTimerRef = useRef(null);
  const layerCommitSigRef = useRef(null);
  const LAYER_COMMIT_MS = 350;
  const [editorState, setEditorState] = useState(cloneState(BASE_STATE));
  const [layers, setLayers] = useState([]);
  const [history, setHistory] = useState([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

  function syncHistory(nextHistory, nextIndex) {
    historyRef.current = nextHistory;
    historyIndexRef.current = nextIndex;
    setHistory(nextHistory);
    setHistoryIndex(nextIndex);
  }

  // A change that is not an edit must not consume an undo step: it is made to the
  // past and future entries, and to Reset's baseline. The live state is the
  // caller's to apply.
  function mapHistory(mapState) {
    syncHistory(historyRef.current.map((entry) => ({
      ...entry, state: mapState(entry.state),
    })), historyIndexRef.current);
    if (baseSnapshotRef.current) baseSnapshotRef.current = mapState(baseSnapshotRef.current);
  }

  // Zoomed since the current entry's crop was made, and still on it: that is the
  // zoom to come back to. Written into the entry, as it is no step of its own and
  // the redo steps stay.
  function stashView() {
    const head = historyRef.current[historyIndexRef.current];
    if (head && sameView(head.state, editorStateRef.current)) head.cropView = cropViewRef.current;
  }

  function setState(nextState, cropView) {
    const snapshot = cloneState(nextState);
    editorStateRef.current = snapshot;
    setEditorState(snapshot);
    if (cropView.zoom !== cropViewRef.current.zoom) setCropView(cropView);
    return snapshot;
  }

  // Live transform update — no history entry (used per-frame during drags). `zoom`
  // is the crop tool's, for what changes it along with the crop. `stash`: false for a
  // drag that has gone on. One can change the zoom and not the crop on its way, and the
  // entry it began on is to keep the zoom it began at.
  function apply(nextState, { zoom = cropViewRef.current.zoom, stash = true } = {}) {
    if (stash) stashView();
    return setState(nextState, { zoom });
  }

  function setLayersSnapshot(nextLayers) {
    const snapshot = cloneLayers(nextLayers);
    layersRef.current = snapshot;
    setLayers(snapshot);
    return snapshot;
  }

  // Live layer update — no history entry (used per-frame during layer drags).
  // A frame text the user retyped stops being "{camera_model}": it keeps the
  // words, not the token (so a saved template does too). Undo/redo restore
  // snapshots as they were and bypass this.
  function applyLayers(nextLayers) {
    stashView();
    return setLayersSnapshot(dropEditedSources(nextLayers, layersRef.current));
  }

  // True when {state, layers} is value-identical to the current head — recording
  // it would burn an undo step on a no-op (idle blur, unchanged re-commit).
  function equalsHead(state, layersValue) {
    const head = historyRef.current[historyIndexRef.current];
    return !!head && stateEquals(head.state, state) && layersEqual(head.layers, layersValue);
  }

  // Entries can be heavy (handwriting stickers store data: URLs measured in
  // MB), so the timeline is bounded: past MAX_HISTORY the oldest entry falls
  // off. 80 steps is far beyond practical undo depth.
  const MAX_HISTORY = 80;

  function pushEntry(state, layersValue) {
    const entry = { state: cloneState(state), layers: cloneLayers(layersValue), cropView: cropViewRef.current };
    const nextHistory = historyRef.current.slice(0, historyIndexRef.current + 1);
    nextHistory.push(entry);
    if (nextHistory.length > MAX_HISTORY) nextHistory.splice(0, nextHistory.length - MAX_HISTORY);
    syncHistory(nextHistory, nextHistory.length - 1);
  }

  function pushCurrentIfChanged() {
    if (equalsHead(editorStateRef.current, layersRef.current)) return;
    pushEntry(editorStateRef.current, layersRef.current);
  }

  // Land a pending coalesced layer edit NOW as its own entry. Called before any
  // other kind of commit / undo so distinct actions never merge.
  function flushLayerCommit() {
    if (!layerCommitTimerRef.current) return;
    clearTimeout(layerCommitTimerRef.current);
    layerCommitTimerRef.current = null;
    layerCommitSigRef.current = null;
    pushCurrentIfChanged();
  }

  // Commit a transform change (keeps the current layers alongside it).
  function record(nextState, view) {
    flushLayerCommit();
    const snapshot = apply(nextState, view);
    if (equalsHead(snapshot, layersRef.current)) return snapshot;
    pushEntry(snapshot, layersRef.current);
    return snapshot;
  }

  // Commit a layer change immediately as one entry — discrete ops (add / delete /
  // reorder / align). Flushes any pending scrub first so they stay separate.
  function commitLayers(nextLayers) {
    flushLayerCommit();
    const snapshot = applyLayers(nextLayers);
    if (equalsHead(editorStateRef.current, snapshot)) return snapshot;
    pushEntry(editorStateRef.current, snapshot);
    return snapshot;
  }

  // Apply a layer edit live now, but DEBOUNCE the history entry, collapsing a run
  // of edits with the same signature (target + fields) into one undo step. A
  // different signature flushes the previous run first.
  function commitLayersCoalesced(nextLayers, signature) {
    if (layerCommitTimerRef.current && layerCommitSigRef.current !== signature) {
      flushLayerCommit(); // land the previous gesture (current live) before applying the new value
    }
    applyLayers(nextLayers);
    layerCommitSigRef.current = signature;
    if (layerCommitTimerRef.current) clearTimeout(layerCommitTimerRef.current);
    layerCommitTimerRef.current = setTimeout(() => {
      layerCommitTimerRef.current = null;
      layerCommitSigRef.current = null;
      pushCurrentIfChanged();
    }, LAYER_COMMIT_MS);
  }

  // Push the CURRENT live {state, layers} — used at the end of a drag, which
  // applies intermediate values live (no history) then commits the final one.
  function commitCurrent() {
    flushLayerCommit();
    pushCurrentIfChanged();
  }

  // One entry back or on. The zoom only moves with the crop: zoomed in, a letter
  // typed and undone, it stays zoomed in.
  function step(by) {
    flushLayerCommit();
    const index = historyIndexRef.current + by;
    const entry = historyRef.current[index];
    if (!entry) return;
    stashView();
    const cropView = sameView(entry.state, editorStateRef.current) ? cropViewRef.current : entry.cropView;
    historyIndexRef.current = index;
    setHistoryIndex(index);
    setState(entry.state, cropView);
    setLayersSnapshot(entry.layers);
  }

  const undo = () => step(-1);
  const redo = () => step(1);

  return {
    editorState, editorStateRef,
    layers, layersRef,
    history, historyIndex, historyRef, historyIndexRef,
    baseSnapshotRef,
    syncHistory, mapHistory, apply, applyLayers,
    record, commitLayers, commitLayersCoalesced, flushLayerCommit, commitCurrent,
    undo, redo,
  };
}
