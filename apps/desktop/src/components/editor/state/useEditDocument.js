// The editor's edit as React has it: one document and the steps to it (doc/editHistory.js).
// ONE timeline over the photo's transform, the layers and the softness of its depth, so
// Cmd+Z and every panel's Undo take back the user's last action whichever of them it
// touched.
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

// `edits` is the history of the photo that is open. Another takes its place with another photo
// (putAway, takeOut), so what goes on past a render asks the session for it.
function createSession({ cropViewRef, setCropView }, envRef, measureRef, fontsRef) {
  const session = { envRef, measureRef, fontsRef, pageEnv: null, layerCommitTimer: null };
  const newEdits = () => createEditHistory({ get: () => cropViewRef.current, set: setCropView }, { env: () => envOf(session) });
  const refTo = (read) => ({ get current() { return read(session.edits); } });
  return Object.assign(session, {
    newEdits,
    edits: newEdits(),
    refs: {
      editRef: refTo((edits) => edits.live),
      geometryRef: refTo((edits) => photoOf(edits.live.doc).geometry),
      layoutRef: refTo((edits) => edits.layoutOf(edits.live.doc)),
      offBoardRef: refTo((edits) => edits.offBoardOf(edits.live.doc)),
      depthFeatherRef: refTo((edits) => edits.feather),
      historyRef: refTo((edits) => edits.steps),
      historyIndexRef: refTo((edits) => edits.index),
      // Whether a photo is open, its first step made.
      hasBegunRef: refTo((edits) => !!edits.baseline),
      // The crop panel's Reset puts this geometry back: it is of the picture there is. Null
      // where nothing is open.
      untouchedGeometryRef: refTo((edits) => edits.untouched && photoOf(onPictureOf(edits.untouched.doc, edits.live.doc)).geometry),
    },
    // What is asked of the history, the same functions for as long as the editor is there.
    asks: {
      newSid: () => session.edits.newSid(),
      knownSources: () => session.edits.knownSources(),
      sourceFiles: () => session.edits.sourceFiles(),
      getProblems: () => session.edits.problems,
      copyNodes: (ids) => session.edits.copyNodes(ids),
      canCopy: (ids) => session.edits.canCopy(ids),
      hasCopied: () => session.edits.hasCopied,
      isUnsaved: () => session.edits.isUnsaved,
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
 *   isComingRef: { current }, whether the photo has an edit that is not open yet (reopen,
 *     takeOut), set likewise: until it is, the one there is takes no change, which would go
 */
export function useEditDocument(view, { envRef = NOTHING_LAID_OUT, measureRef = NOTHING_LAID_OUT, fontsRef = NOTHING_LAID_OUT, isComingRef = NOTHING_LAID_OUT } = {}) {
  const sessionRef = useRef(null);
  sessionRef.current ??= createSession(view, envRef, measureRef, fontsRef);
  const session = sessionRef.current;
  session.envRef = envRef;
  session.measureRef = measureRef;
  session.fontsRef = fontsRef;
  const { edits, refs, asks } = session;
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
    const { live, steps, index } = session.edits;
    setEdit(live);
    setHistory(steps);
    setHistoryIndex(index);
  };
  // A method of the history's, of the photo that is open by then.
  const does = (name) => rendering((...args) => session.edits[name](...args));
  // What changes the edit there is.
  const takes = () => !isComingRef.current || !!session.edits.baseline;
  const changes = (name) => rendering((...args) => { if (takes()) session.edits[name](...args); });

  return {
    /** { doc }: another object for another edit. */
    edit,
    /** Where everything on the artboard is, with the colours the app gives it, but what
     *  is attached to the photo (doc/layout.js). */
    layout: edits.layoutOf(edit.doc),
    /** That of any document of this edit. */
    layoutOf: edits.layoutOf,
    /** What a command that takes something from the photo to the artboard or back goes by, of
     *  a document (editHistory.contextOf); and what went there and back before
     *  (doc/crossings.js). */
    contextOf: edits.contextOf,
    crossings: edits.crossings,
    /** The ids of what the user moved wholly off the artboard, attached to the photo or not:
     *  no save draws it (boardLayers.offBoardIds). */
    offBoard: edits.offBoardOf(edit.doc),
    depthFeather: featherOf(edit.doc),
    /** Whether what there is of it by now would be lost with the editor: no file has it
     *  (editHistory.isUnsaved). The header's mark. */
    isUnsaved: asks.isUnsaved,
    /** A change on its way, no step yet (editHistory.isOnItsWay): a panel's control dragged,
     *  until its release; a number typed in a panel's field, until Enter or a blur. */
    onItsWay: edits.isOnItsWay(edit),
    history, historyIndex,
    ...refs,

    /** What a command of the photo's or the canvas's makes of it (doc/canvasCommands.js), live:
     *  no step (editHistory.apply). A drag of the crop gives `from`, the document it began on
     *  (editRef's): its camera's margins are worked out from there. */
    apply: changes("apply"),
    /** What a command of the document's makes of it, live: no step (a drag of layers, or
     *  of the split tool's region, on its way). Its release is one, by commitCurrent. With
     *  `ifChanged` a write of nothing is no edit, and ends no run of them (so command and
     *  commandCoalesced). */
    applyDoc: changes("applyDoc"),
    record: changes("record"),
    /** A command in a run of those of one signature (editHistory.commandCoalesced), which is
     *  one step once nothing more has come for a while: typing in the inspector is no step
     *  until it pauses, nor waits for something else. */
    commandCoalesced: rendering((signature, make, options) => {
      if (!takes()) return;
      if (!session.edits.commandCoalesced(signature, make, options)) return;
      // Nothing but a softness, a nudge or a browse has to clear it: what else ends the run
      // leaves it nothing to flush.
      clearTimeout(session.layerCommitTimer);
      session.layerCommitTimer = setTimeout(does("flushLayerCommit"), LAYER_COMMIT_MS);
    }),
    /** What a command of the document's makes of it (doc/commands.js, doc/frameCommands.js),
     *  as a step of its own. */
    command: changes("command"),
    /** The frame's commands, each a step (doc/frameCommands.js). */
    applyTemplate: changes("applyTemplate"),
    removeFrame: changes("removeFrame"),
    setMockup: changes("setMockup"),
    /** A drag of it is one step however long it rests, so no timer ends it: the slider's
     *  release does (flushLayerCommit), or the next thing that is done. */
    setDepthFeather: rendering((feather) => {
      clearTimeout(session.layerCommitTimer);
      if (takes()) session.edits.setFeather(feather);
    }),
    /** What the arrow keys move (editHistory.nudge): `ids`, those moved. A key held down is
     *  one step however long, so no timer ends it: the key's release does (endNudge), or the
     *  next thing that is done. */
    nudge: rendering((ids, make) => {
      clearTimeout(session.layerCommitTimer);
      if (takes()) session.edits.nudge(ids, make);
    }),
    endNudge: does("endNudge"),
    /** The LUTs the arrow keys pass (editHistory.browse): one step once they have stopped, which
     *  is for the LUT tool to say (endBrowse), or before the next thing that is done. */
    browse: rendering((make) => {
      clearTimeout(session.layerCommitTimer);
      if (takes()) session.edits.browse(make);
    }),
    endBrowse: does("endBrowse"),
    flushLayerCommit: does("flushLayerCommit"),
    commitCurrent: does("commitCurrent"),
    recordGeometry: changes("recordGeometry"),
    undo: does("undo"),
    redo: does("redo"),
    mapHistory: does("mapHistory"),

    end: does("end"),
    /** A photo is open: the first step, and what Edited goes by (editHistory.seed). */
    seed: does("seed"),
    /** A photo is open with an edit of it that was saved (editHistory.open). */
    reopen: rendering((doc, photo, options) => {
      session.edits.setPhoto(photo);
      session.edits.open(doc, options);
    }),
    /** The photo is left: its edit as it is, what is on its way a step of it, and none is open
     *  in its place. What was copied stays copied. Gives what takeOut is given once the photo is
     *  back, `isUnsaved`, `live` and knownSources() of it too; null where none was open. */
    putAway() {
      const was = session.edits;
      clearTimeout(session.layerCommitTimer);
      if (was.baseline) was.commitCurrent();
      session.edits = session.newEdits();
      session.edits.takeCopied(was.giveCopied());
      does("end")(); // the view of the last one's crop goes too
      return was.baseline ? was : null;
    },
    /** One that was put away is open again, with all its steps. */
    takeOut: rendering((was) => {
      was.takeCopied(session.edits.giveCopied());
      session.edits = was;
    }),
    setPhoto: does("setPhoto"),
    /** What the photo is drawn from (editHistory.js, doc/photoSources.js): another of its
     *  pictures, or one more, as a step; a name for a new one; what is known of the files, and
     *  which there are. */
    changeSource: changes("changeSource"),
    newSid: asks.newSid,
    knowSource: (sid, facts) => {
      session.edits.knowSource(sid, facts);
      readAgain(); // what is laid out with it is made in the render
    },
    knownSources: asks.knownSources,
    sourceFiles: asks.sourceFiles,
    /** Gives what a save says of the edit there is now once a file has it, which can be with
     *  another photo open: { noteSaved(doc, { over, paths }) }, editHistory's, and copies(), the files
     *  of its last copy, { path, forget() }. */
    saveNoter() {
      const of = session.edits;
      const telling = (tell) => (...args) => {
        tell(...args);
        readAgain();
      };
      return {
        noteSaved: telling((doc, options) => of.noteSaved(doc, options)),
        copies: () => of.copyPaths.map((path) => ({ path, forget: telling(() => of.forgetCopy()) })),
      };
    },
    /** What the file is made of (saveArgs.savedEdit's), of the edit as it is by now, or with
     *  `asOpened` as it was opened. */
    partsNow: ({ asOpened = false } = {}) => {
      const { baseline, live, layoutOf, offBoardOf } = session.edits;
      const { doc } = asOpened ? baseline : live;
      return { doc, layout: layoutOf(doc), offBoard: offBoardOf(doc), depthFeather: featherOf(doc) };
    },
    getProblems: asks.getProblems,
    /** The pixels the documents name by their hash (doc/blobStore.js). */
    blobs: edits.blobs,

    copyNodes: asks.copyNodes,
    /** Whether copyNodes would copy something of these: the menu's Copy, by the same rule. */
    canCopy: asks.canCopy,
    hasCopied: asks.hasCopied,
    /** What was copied once more, as a step (editHistory.paste). Returns the ids of what to
     *  select. */
    paste: (options) => {
      let top;
      rendering(() => { top = session.edits.paste(options); })();
      return top;
    },
  };
}
