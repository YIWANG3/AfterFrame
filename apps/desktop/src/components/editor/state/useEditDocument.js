// The editor's edit as React has it: one document and the steps to it
// (doc/editHistory.js), read as the state and the layers today's tools work on. ONE
// timeline over the transform, the layer stack and the softness of the photo's depth,
// so Cmd+Z and every panel's Undo take back the user's last action whichever of them
// it touched.
//
// The refs are only to read. They are current in the tick something is written in, for
// pointer handlers and what else cannot wait for a render.
//
// What the artboard is laid out with (useLayoutEnv's env) is made of the edit, so it is
// known only further down the render that reads it: it comes by a ref set there. A
// render that read the edit with another env than the one it ended with is followed at
// once by one that reads it with that, before anything is painted. A change of it is no
// edit and no step.

import { useLayoutEffect, useReducer, useRef, useState } from "react";
import { featherOf, photoOf } from "../doc/commands";
import { createEditHistory } from "../doc/editHistory";

// A run of same-kind layer edits (a slider scrub, a typing burst) is one step once
// nothing more has come for this long.
const LAYER_COMMIT_MS = 350;

const NOTHING_LAID_OUT = Object.freeze({ current: null });

// What the edit is laid out with: the env; while nothing is laid out (the photo alone on the
// artboard, with margins or without) nothing is known of the photo, but a text is as wide as
// on the page, as of the fonts that have loaded (fontsRef). It is by its width that a text
// is told to be on the photo or in a margin, and pinned there. The same object for the same
// measure and fonts; null before there is one.
function envOf(session) {
  if (session.envRef.current) return session.envRef.current;
  const measure = session.measureRef.current;
  if (!measure) return null;
  const version = `page-${session.fontsRef.current}`;
  if (session.pageEnv?.measure !== measure || session.pageEnv.version !== version) session.pageEnv = Object.freeze({ measure, version });
  return session.pageEnv;
}

// What is attached to the photo and dragged wholly off the artboard, told by the widths of
// its texts (boardLayers.offBoardIds).
function offBoardOf(session, { doc, transition }) {
  return transition.offBoardOf(doc, envOf(session)?.measure, session.fontsRef.current);
}

function createSession({ cropViewRef, setCropView }, envRef, measureRef, fontsRef) {
  const session = { envRef, measureRef, fontsRef, pageEnv: null, layerCommitTimer: null };
  const edits = createEditHistory({ get: () => cropViewRef.current, set: setCropView }, { env: () => envOf(session) });
  return Object.assign(session, {
    edits,
    refs: {
      editRef: { get current() { return edits.live; } },
      geometryRef: { get current() { return photoOf(edits.live.doc).geometry; } },
      editorStateRef: { get current() { return edits.state; } },
      layersRef: { get current() { return edits.layers; } },
      layoutRef: { get current() { return edits.layoutOf(edits.live.doc); } },
      offBoardRef: { get current() { return offBoardOf(session, edits.live); } },
      depthFeatherRef: { get current() { return edits.feather; } },
      historyRef: { get current() { return edits.steps; } },
      historyIndexRef: { get current() { return edits.index; } },
      baseSnapshotRef: { get current() { return edits.baseline && edits.stateOf(edits.baseline); } },
      untouchedRef: { get current() { return edits.untouched && edits.stateOf(edits.untouched); } },
    },
  });
}

/**
 * @param {object} view  useEditorView's
 * @param {object} options
 *   envRef: { current }, what the artboard is laid out with: useLayoutEnv's `env`, null
 *     while nothing is. Set in the same render, after this hook; the same object for as
 *     long as it is the same env
 *   measureRef: { current }, a text's width (useLayoutEnv's `measure`, there while
 *     nothing is laid out too), set likewise: without an env, what is off the artboard is
 *     told by it, and where a text dragged into a margin is pinned
 *   fontsRef: { current }, how many times fonts have loaded (useLayoutEnv's `fonts`), set
 *     likewise: after each, `measure` answers otherwise
 */
export function useEditDocument(view, { envRef = NOTHING_LAID_OUT, measureRef = NOTHING_LAID_OUT, fontsRef = NOTHING_LAID_OUT } = {}) {
  const sessionRef = useRef(null);
  sessionRef.current ??= createSession(view, envRef, measureRef, fontsRef);
  const session = sessionRef.current;
  session.envRef = envRef;
  session.measureRef = measureRef;
  session.fontsRef = fontsRef;
  const { edits, refs } = session;
  // What this render reads the edit with.
  const readWith = envRef.current;
  const readFonts = fontsRef.current;
  const [edit, setEdit] = useState(edits.live);
  const [history, setHistory] = useState(edits.steps);
  const [historyIndex, setHistoryIndex] = useState(edits.index);
  const [, readAgain] = useReducer((count) => count + 1, 0);
  useLayoutEffect(() => {
    if (envRef.current !== readWith || fontsRef.current !== readFonts) readAgain();
  });

  const rendering = (write) => (...args) => {
    write(...args);
    setEdit(edits.live);
    setHistory(edits.steps);
    setHistoryIndex(edits.index);
  };

  // The layers are written by a function of those there are (layerEdits.js), never as an
  // array: one that was read before another edit would take that back. The same array
  // given back is no edit, and ends no run of them.
  const changing = (write) => rendering((change, ...rest) => {
    if (typeof change !== "function") throw new TypeError("The layers are written by a function of those there are");
    const next = change(edits.layers, edits.headLayers);
    if (next !== edits.layers) write(next, ...rest);
  });

  return {
    edit,
    editorState: edit.transition.state(edit.doc),
    layers: edit.transition.layers(edit.doc),
    /** Where everything on the artboard is, with the colours the app gives it, but what
     *  is attached to the photo (doc/layout.js): what the layers are read of. */
    layout: edit.transition.layoutOf(edit.doc),
    /** What a command that takes something from the photo to the artboard or back goes by, of
     *  a document (editHistory.contextOf); and what went there and back before
     *  (doc/crossings.js). */
    contextOf: edits.contextOf,
    crossings: edits.crossings,
    /** The ids of what the user moved wholly off the artboard, attached to the photo or not:
     *  no save draws it (boardLayers.offBoardIds). */
    offBoard: offBoardOf(session, edit),
    depthFeather: featherOf(edit.doc),
    /** The header's mark. Undone by all that Undo takes back, layers included. */
    edited: edits.isEdited(edit),
    /** A change on its way, no step yet (editHistory.isOnItsWay): a panel's control dragged,
     *  until its release; a number typed in a panel's field, until Enter or a blur. */
    onItsWay: edits.isOnItsWay(edit),
    history, historyIndex,
    ...refs,

    /** The state, live: no step (editHistory.apply). A drag of the crop gives `from`, the
     *  document it began on (editRef's): its camera's margins are worked out from there. */
    apply: rendering(edits.apply),
    /** What a command of the document's makes of it, live: no step (a drag of the split
     *  tool's region on its way). Its release is one, by commitCurrent. */
    applyDoc: rendering(edits.applyDoc),
    applyLayers: changing(edits.applyLayers),
    record: rendering(edits.record),
    commitLayers: changing(edits.commitLayers),
    commitLayersCoalesced: changing((layers, signature, options) => {
      edits.commitLayersCoalesced(layers, signature, options);
      // Nothing but a softness has to clear it: what else ends the run leaves it nothing
      // to flush.
      clearTimeout(session.layerCommitTimer);
      session.layerCommitTimer = setTimeout(rendering(edits.flushLayerCommit), LAYER_COMMIT_MS);
    }),
    /** A command in a run of those of one signature (editHistory.commandCoalesced), which is
     *  one step once nothing more has come for a while, as commitLayersCoalesced's: typing in
     *  a hidden node's inspector is no step until it pauses, nor waits for something else. */
    commandCoalesced: rendering((signature, make) => {
      edits.commandCoalesced(signature, make);
      clearTimeout(session.layerCommitTimer);
      session.layerCommitTimer = setTimeout(rendering(edits.flushLayerCommit), LAYER_COMMIT_MS);
    }),
    resetPhotoLayers: rendering(edits.resetPhotoLayers),
    /** What a command of the document's makes of it (doc/commands.js, doc/frameCommands.js),
     *  as a step of its own. */
    command: rendering(edits.command),
    /** The frame's commands, each a step (doc/frameCommands.js). */
    applyTemplate: rendering(edits.applyTemplate),
    removeFrame: rendering(edits.removeFrame),
    setMockup: rendering(edits.setMockup),
    /** A drag of it is one step however long it rests, so no timer ends it: the slider's
     *  release does (flushLayerCommit), or the next thing that is done. */
    setDepthFeather: rendering((feather) => {
      clearTimeout(session.layerCommitTimer);
      edits.setFeather(feather);
    }),
    /** What the arrow keys move (editHistory.nudgeLayers), as the layers are written:
     *  `ids`, those moved. A key held down is one step however long, so no timer ends
     *  it: the key's release does (endNudge), or the next thing that is done. */
    nudgeLayers: changing((layers, ids) => {
      clearTimeout(session.layerCommitTimer);
      edits.nudgeLayers(layers, ids);
    }),
    endNudge: rendering(edits.endNudge),
    flushLayerCommit: rendering(edits.flushLayerCommit),
    commitCurrent: rendering(edits.commitCurrent),
    recordGeometry: rendering(edits.recordGeometry),
    undo: rendering(edits.undo),
    redo: rendering(edits.redo),
    mapHistory: rendering(edits.mapHistory),

    end: rendering(edits.end),
    /** A photo is open: the first step, and what Edited goes by. */
    seed: rendering((state, photo) => {
      edits.setPhoto(photo);
      edits.setBaseline(state);
      edits.record(state, { zoom: 1 });
    }),
    /** A photo is open with an edit of it that was saved (editHistory.open). */
    reopen: rendering((doc, photo, options) => {
      edits.setPhoto(photo);
      edits.open(doc, options);
    }),
    setPhoto: rendering(edits.setPhoto),
    /** What the file is made of (saveArgs.savedEdit's), of the edit as it is by now, or with
     *  `asOpened` as it was opened. */
    partsNow: ({ asOpened = false } = {}) => {
      const at = { transition: edits.live.transition, doc: (asOpened ? edits.baseline : edits.live).doc };
      return {
        doc: at.doc, state: at.transition.state(at.doc), layers: at.transition.layers(at.doc), depthFeather: featherOf(at.doc),
        layout: edits.layoutOf(at.doc), offBoard: offBoardOf(session, at),
      };
    },
    getProblems: () => edits.problems,
    /** The pixels the documents name by their hash (doc/blobStore.js). */
    blobs: edits.blobs,

    copyNodes: edits.copyNodes,
    /** Whether copyNodes would copy something of these: the menu's Copy, by the same rule. */
    canCopy: (ids) => edits.copiesOf(ids).length > 0,
    getCopiedLayers: () => edits.copiedLayers,
    getCopiedOnBoard: () => edits.copiedOnBoard,
    getCopiedTrees: () => edits.copiedTrees,
  };
}
