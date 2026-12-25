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
import { onPictureOf } from "../doc/photoSources";

// A run of same-kind layer edits (a slider scrub, a typing burst) is one step once
// nothing more has come for this long.
const LAYER_COMMIT_MS = 350;

const NOTHING_LAID_OUT = Object.freeze({ current: null });

// What the edit is laid out with: the env; while nothing is laid out (the photo alone on the
// artboard, with margins or without) nothing is known of the photo, but a text is as wide as
// on the page, as of the fonts that have loaded (fontsRef). It is by its width that a text
// is told to be on the photo, in a margin (and where it is pinned there) or off the artboard.
// The same object for the same measure and fonts; null before there is one.
function envOf(session) {
  if (session.envRef.current) return session.envRef.current;
  const measure = session.measureRef.current;
  if (!measure) return null;
  const version = `page-${session.fontsRef.current}`;
  if (session.pageEnv?.measure !== measure || session.pageEnv.version !== version) session.pageEnv = Object.freeze({ measure, version });
  return session.pageEnv;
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
      offBoardRef: { get current() { return edits.offBoardOf(edits.live.doc); } },
      depthFeatherRef: { get current() { return edits.feather; } },
      historyRef: { get current() { return edits.steps; } },
      historyIndexRef: { get current() { return edits.index; } },
      // Whether a photo is open, its first step made.
      hasBegunRef: { get current() { return !!edits.baseline; } },
      // The crop panel's Reset puts this geometry back: it is of the picture there is. Null
      // where nothing is open.
      untouchedGeometryRef: { get current() { return edits.untouched && photoOf(onPictureOf(edits.untouched.doc, edits.live.doc)).geometry; } },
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
    /** That of any document of this edit. */
    layoutOf: edits.layoutOf,
    /** What a command that takes something from the photo to the artboard or back goes by, of
     *  a document (editHistory.contextOf); and what went there and back before
     *  (doc/crossings.js). */
    contextOf: edits.contextOf,
    crossings: edits.crossings,
    /** The ids of what the user moved wholly off the artboard, attached to the photo or not:
     *  no save draws it (boardLayers.offBoardIds). */
    offBoard: edit.transition.offBoardOf(edit.doc),
    depthFeather: featherOf(edit.doc),
    /** The header's mark. Undone by all that Undo takes back, layers included. */
    edited: edits.isEdited(edit),
    /** A change on its way, no step yet (editHistory.isOnItsWay): a panel's control dragged,
     *  until its release; a number typed in a panel's field, until Enter or a blur. */
    onItsWay: edits.isOnItsWay(edit),
    history, historyIndex,
    ...refs,

    /** What a command of the photo's or the canvas's makes of it (doc/canvasCommands.js), or
     *  the state, live: no step (editHistory.apply). A drag of the crop gives `from`, the
     *  document it began on (editRef's): its camera's margins are worked out from there. */
    apply: rendering(edits.apply),
    /** What a command of the document's makes of it, live: no step (a drag of layers, or
     *  of the split tool's region, on its way). Its release is one, by commitCurrent. With
     *  `ifChanged` a write of nothing is no edit, and ends no run of them (so command and
     *  commandCoalesced). */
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
    commandCoalesced: rendering((signature, make, options) => {
      if (!edits.commandCoalesced(signature, make, options)) return;
      clearTimeout(session.layerCommitTimer);
      session.layerCommitTimer = setTimeout(rendering(edits.flushLayerCommit), LAYER_COMMIT_MS);
    }),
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
    /** What the arrow keys move (editHistory.nudge): `ids`, those moved. A key held down is
     *  one step however long, so no timer ends it: the key's release does (endNudge), or the
     *  next thing that is done. */
    nudge: rendering((ids, make) => {
      clearTimeout(session.layerCommitTimer);
      edits.nudge(ids, make);
    }),
    endNudge: rendering(edits.endNudge),
    /** The LUTs the arrow keys pass (editHistory.browse): one step once they have stopped, which
     *  is for the LUT tool to say (endBrowse), or before the next thing that is done. */
    browse: rendering((make) => {
      clearTimeout(session.layerCommitTimer);
      edits.browse(make);
    }),
    endBrowse: rendering(edits.endBrowse),
    flushLayerCommit: rendering(edits.flushLayerCommit),
    commitCurrent: rendering(edits.commitCurrent),
    recordGeometry: rendering(edits.recordGeometry),
    undo: rendering(edits.undo),
    redo: rendering(edits.redo),
    mapHistory: rendering(edits.mapHistory),

    end: rendering(edits.end),
    /** A photo is open: the first step, and what Edited goes by (editHistory.seed; with v1's
     *  state before the photo, that is what it is opened with). */
    seed: rendering((...given) => {
      if (given.length === 1) {
        edits.seed(...given);
        return;
      }
      const [state, photo] = given;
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
    /** What the photo is drawn from (editHistory.js, doc/photoSources.js): another of its
     *  pictures, or one more, as a step; a name for a new one; what is known of the files, and
     *  which there are. */
    changeSource: rendering(edits.changeSource),
    newSid: edits.newSid,
    knowSource: (sid, facts) => {
      edits.knowSource(sid, facts);
      readAgain(); // what is laid out with it is made in the render
    },
    knownSources: edits.knownSources,
    sourceFiles: edits.sourceFiles,
    /** What the file is made of (saveArgs.savedEdit's), of the edit as it is by now, or with
     *  `asOpened` as it was opened. */
    partsNow: ({ asOpened = false } = {}) => {
      const at = asOpened ? edits.baseline : edits.live;
      return {
        doc: at.doc, state: edits.stateOf(at), layers: edits.layersOf(at), depthFeather: featherOf(at.doc),
        layout: edits.layoutOf(at.doc), offBoard: edits.offBoardOf(at.doc),
      };
    },
    getProblems: () => edits.problems,
    /** The pixels the documents name by their hash (doc/blobStore.js). */
    blobs: edits.blobs,

    copyNodes: edits.copyNodes,
    /** Whether copyNodes would copy something of these: the menu's Copy, by the same rule. */
    canCopy: edits.canCopy,
    hasCopied: () => edits.hasCopied,
    /** What was copied once more, as a step (editHistory.paste). Returns the ids of what to
     *  select. */
    paste: (options) => {
      let top;
      rendering(() => { top = edits.paste(options); })();
      return top;
    },
  };
}
