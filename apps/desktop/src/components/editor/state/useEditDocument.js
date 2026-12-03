// The editor's edit as React has it: one document and the steps to it
// (doc/editHistory.js), read as the state and the layers today's tools work on. ONE
// timeline over the transform AND the layer stack, so Cmd+Z and every panel's Undo
// take back the user's last action whichever of the two it touched.
//
// The refs are only to read. They are current in the tick something is written in, for
// pointer handlers and what else cannot wait for a render.

import { useRef, useState } from "react";
import { createEditHistory } from "../doc/editHistory";

// A run of same-kind layer edits (a slider scrub, a typing burst) is one step once
// nothing more has come for this long.
const LAYER_COMMIT_MS = 350;

function createSession({ cropViewRef, setCropView }) {
  const edits = createEditHistory({ get: () => cropViewRef.current, set: setCropView });
  return {
    edits,
    layerCommitTimer: null,
    refs: {
      editRef: { get current() { return edits.live; } },
      editorStateRef: { get current() { return edits.state; } },
      layersRef: { get current() { return edits.layers; } },
      historyRef: { get current() { return edits.steps; } },
      historyIndexRef: { get current() { return edits.index; } },
      baseSnapshotRef: { get current() { return edits.baseline && edits.stateOf(edits.baseline); } },
    },
  };
}

export function useEditDocument(view) {
  const sessionRef = useRef(null);
  sessionRef.current ??= createSession(view);
  const { edits, refs } = sessionRef.current;
  const [edit, setEdit] = useState(edits.live);
  const [history, setHistory] = useState(edits.steps);
  const [historyIndex, setHistoryIndex] = useState(edits.index);

  const rendering = (write) => (...args) => {
    write(...args);
    setEdit(edits.live);
    setHistory(edits.steps);
    setHistoryIndex(edits.index);
  };

  return {
    edit,
    editorState: edit.transition.state(edit.doc, edit.turns),
    layers: edit.transition.layers(edit.doc),
    history, historyIndex,
    ...refs,

    apply: rendering(edits.apply),
    applyLayers: rendering(edits.applyLayers),
    record: rendering(edits.record),
    commitLayers: rendering(edits.commitLayers),
    commitLayersCoalesced: rendering((layers, signature) => {
      const session = sessionRef.current;
      edits.commitLayersCoalesced(layers, signature);
      // Nothing else has to clear it: what ends the run earlier leaves it nothing to flush.
      clearTimeout(session.layerCommitTimer);
      session.layerCommitTimer = setTimeout(rendering(edits.flushLayerCommit), LAYER_COMMIT_MS);
    }),
    flushLayerCommit: rendering(edits.flushLayerCommit),
    commitCurrent: rendering(edits.commitCurrent),
    undo: rendering(edits.undo),
    redo: rendering(edits.redo),
    mapHistory: rendering(edits.mapHistory),

    end: rendering(edits.end),
    /** A photo is open: the first step, and what Edited and Reset go by. */
    seed: rendering((state, photo) => {
      edits.setPhoto(photo);
      edits.setBaseline(state);
      edits.record(state, { zoom: 1 });
    }),
    setPhoto: rendering(edits.setPhoto),
    getProblems: () => edits.problems,
  };
}
