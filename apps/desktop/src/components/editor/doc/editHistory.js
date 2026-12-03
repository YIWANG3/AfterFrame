// The edit there is, the steps to it and what it began as, as one plain object: no
// React, and no timer. The document is the truth; what today's tools read and write
// of it is transition.js's.
//
// Each of them is a { doc, turns }: the document, and by which turns and mirrors the
// photo came to its orientation, which the crop panel's buttons show and the document
// does not say. They are part of the edit until layers follow a turn
// (docs/edit-document.md, section 11, D3).
//
// A step also has the crop tool's zoom its crop was seen at. That is no edit and makes
// no step, but a crop that an undo brings back at the zoom of another one would be a
// box larger than the window.

import { DEFAULT_FEATHER, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { dropEditedSources } from "../frameUserTemplates";
import { BASE_STATE, cropEquals } from "../state/editorStateModel";
import { blobKeysOf, createBlobStore } from "./blobStore";
import { featherOf, patchFeather, patchPhoto, photoOf } from "./commands";
import { docFromLegacy } from "./legacy";
import { createTransition } from "./transition";

// Further back than anyone undoes; past it the oldest step falls off.
const MAX_STEPS = 80;
const MAX_PROBLEMS = 20;

// As long as nothing is turned or straightened, nothing depends on the photo's size.
const NO_PHOTO = { s1: { w: 1, h: 1 }, source: null };

/** Whether the crop tool's zoom is of both documents: the same orientation, angle and
 *  box, be the ratio's name, the margins or the LUT what they may. Asked on every
 *  pointer move. */
export function sameView(a, b) {
  const [from, to] = [photoOf(a).geometry, photoOf(b).geometry];
  return from === to
    || (from.angle === to.angle && from.orient.q === to.orient.q && from.orient.flop === to.orient.flop && cropEquals(from.crop, to.crop));
}

const turnsOf = ({ quarterTurns, flipX, flipY }) => ({ quarterTurns, flipX, flipY });
const sameTurns = (a, b) => a.quarterTurns === b.quarterTurns && a.flipX === b.flipX && a.flipY === b.flipY;

/**
 * @param {{ get: () => { zoom }, set: (view: { zoom }) => void }} cropView  where the
 *   crop tool's zoom is (useEditorView)
 */
export function createEditHistory(cropView) {
  const blobs = createBlobStore();
  let transition; // of the photo there is
  let aspect; // its shape, w / h; null without one
  let blank; // its document, nothing done to it
  let live; // { doc, turns, transition }: another object for another edit
  let steps = []; // [{ doc, turns, cropView }]
  let index = -1;
  let baseline = null; // { doc, turns }
  let pending = null; // the signature of a run of edits that is no step yet
  let problems = []; // [{ code, path }]
  let kept = 0; // how many blobs the last pruning left

  const blankOf = (photo) => docFromLegacy({ editorState: BASE_STATE, layers: [] }, { ...photo, blobs, frame: "legacy" });

  function begin(photo) {
    transition = createTransition({ s1: photo.s1, blobs });
    aspect = photo === NO_PHOTO ? null : photo.s1.w / photo.s1.h;
    blank = blankOf(photo);
  }
  begin(NO_PHOTO);
  live = { doc: blank, turns: turnsOf(BASE_STATE), transition };

  const head = () => steps[index];
  const stateOf = ({ doc, turns }) => transition.state(doc, turns);
  const layersOf = ({ doc }) => transition.layers(doc);

  function zoomTo({ zoom }) {
    if (zoom !== cropView.get().zoom) cropView.set({ zoom });
  }

  // Lets go of the pixels nothing can come back to any more.
  function prune() {
    const keys = new Set();
    for (const { doc } of [live, ...steps]) {
      for (const key of blobKeysOf(photoOf(doc).children)) keys.add(key);
    }
    blobs.prune(keys);
    kept = blobs.size();
  }

  function setLive(doc, turns = live.turns) {
    if (doc !== live.doc || turns !== live.turns) live = { doc, turns, transition };
    if (blobs.size() > kept) prune();
  }

  function setSteps(next, at) {
    steps = next;
    index = at;
    prune();
  }

  // Zoomed since the current step's crop was made, and still on it: that is the zoom
  // to come back to. Written into the step, as it is none of its own, and those that
  // can be done again stay.
  function stashView() {
    const at = head();
    if (at && sameView(at.doc, live.doc)) at.cropView = cropView.get();
  }

  // What is wrong with a document is a bug of ours. It is an edit all the same, and
  // undoing is the way out of it: so it is kept for who asks, not thrown.
  function check(doc) {
    for (const { code, path } of validateDoc(doc, { transition: true })) {
      const known = problems.some((problem) => problem.code === code && problem.path === path);
      if (!known && problems.length < MAX_PROBLEMS) problems.push({ code, path });
    }
  }

  function push() {
    const at = head();
    if (at && sameTurns(at.turns, live.turns) && docEquals(at.doc, live.doc)) return;
    check(live.doc);
    const { doc, turns } = live;
    const next = [...steps.slice(0, index + 1), { doc, turns, cropView: cropView.get() }].slice(-MAX_STEPS);
    setSteps(next, next.length - 1);
  }

  // Live: no step (what a drag shows on its way). `zoom`: the crop tool's, for what
  // changes it along with the crop. `stash`: false for a drag that has gone on. One can
  // change the zoom and not the crop on its way, and the step it began on is to keep
  // the zoom it began at.
  function apply(state, { zoom = cropView.get().zoom, stash = true } = {}) {
    if (stash) stashView();
    const turns = turnsOf(state);
    setLive(transition.writeState(live.doc, state, head()?.doc), sameTurns(turns, live.turns) ? live.turns : turns);
    zoomTo({ zoom });
  }

  // A frame text the user retyped stops being "{camera_model}": it keeps the words.
  function applyLayers(layers) {
    stashView();
    setLive(transition.writeLayers(live.doc, dropEditedSources(layers, layersOf(live)), head()?.doc));
  }

  // A run of edits that is waiting becomes a step of its own.
  function flushLayerCommit() {
    if (pending === null) return;
    pending = null;
    push();
  }

  // Edits of one signature are one step.
  function coalesce(signature, write) {
    if (pending !== signature) flushLayerCommit();
    write();
    pending = signature;
  }

  function commitCurrent() {
    flushLayerCommit();
    push();
  }

  // One step back or on. The zoom only moves with the crop: zoomed in, a letter typed
  // and undone, it stays zoomed in.
  function step(by) {
    flushLayerCommit();
    const to = steps[index + by];
    if (!to) return;
    stashView();
    const view = sameView(to.doc, live.doc) ? cropView.get() : to.cropView;
    index += by;
    setLive(to.doc, to.turns);
    zoomTo(view);
  }

  // Every step written again, each with the one before it at hand: they go on sharing
  // what they share.
  function rewriteSteps(rewrite) {
    let before = null;
    setSteps(steps.map((at) => {
      const next = rewrite(at, before);
      before = next.doc;
      return next;
    }), index);
  }

  return {
    get live() { return live; },
    get state() { return stateOf(live); },
    get layers() { return layersOf(live); },
    /** Those of the current step; null without one. */
    get headLayers() { return index < 0 ? null : layersOf(head()); },
    get feather() { return featherOf(live.doc); },
    get steps() { return steps; },
    get index() { return index; },
    /** What the photo was opened with, for Edited and the crop panel's Reset. */
    get baseline() { return baseline; },
    /** What validateDoc had to say of the steps that were made. */
    get problems() { return problems; },
    get blobs() { return blobs; },
    stateOf,
    layersOf,
    /** Whether a { doc } is another edit than the one the photo was opened with. The turns
     *  it came by are not compared: where they end is in the document. */
    isEdited: ({ doc }) => !docEquals(doc, baseline?.doc ?? blank),

    /** Nothing is open: no edit, no step, no baseline. */
    end() {
      pending = null;
      baseline = null;
      problems = [];
      begin(NO_PHOTO);
      live = { doc: blank, turns: turnsOf(BASE_STATE), transition };
      setSteps([], -1);
      zoomTo({ zoom: 1 });
    },

    /**
     * The photo there is, or another rendition of it: no step. What its documents say
     * of where things are depends on its shape: for another one they are written again,
     * and today's state and layers stay what they were.
     * @param {object} photo  s1 and source, as in docFromLegacy
     */
    setPhoto(photo) {
      if (photo.s1.w / photo.s1.h === aspect) {
        const { sources } = blankOf(photo);
        const of = (at) => ({ ...at, doc: { ...at.doc, sources } });
        blank = { ...blank, sources };
        live = of(live);
        baseline = baseline && of(baseline);
        steps = steps.map(of);
        return;
      }
      const was = transition;
      begin(photo);
      // Each over the one before it, as it was made: what they share, they go on sharing.
      // The masks, which are of no shape, are neither in the state nor in the layers.
      const again = (at, over) => {
        const doc = transition.writeLayers(transition.writeState(over, was.state(at.doc, at.turns)), was.layers(at.doc));
        return { ...at, doc: patchPhoto(doc, { masks: photoOf(at.doc).masks }) };
      };
      baseline = baseline && again(baseline, blank);
      rewriteSteps((at, before) => again(at, before ?? blank));
      live = { ...again(live, head()?.doc ?? blank), transition };
    },

    setBaseline(state) {
      baseline = { doc: transition.writeState(blank, state), turns: turnsOf(state) };
    },

    apply,
    applyLayers,
    record(state, view) {
      flushLayerCommit();
      apply(state, view);
      push();
    },
    commitLayers(layers) {
      flushLayerCommit();
      applyLayers(layers);
      push();
    },
    /** The panels' Reset: no layers, and the softness a photo begins with, as one step. */
    clearLayers() {
      flushLayerCommit();
      applyLayers([]);
      setLive(patchFeather(live.doc, DEFAULT_FEATHER));
      push();
    },
    /** `signature`: the layer, and what of it. */
    commitLayersCoalesced: (layers, signature) => coalesce(signature, () => applyLayers(layers)),
    /** How softly what is behind the subject goes behind it. */
    setFeather: (feather) => coalesce("feather", () => {
      stashView();
      setLive(patchFeather(live.doc, feather));
    }),
    flushLayerCommit,
    commitCurrent,
    undo: () => step(-1),
    redo: () => step(1),

    /** What is not an edit, made to every step and to the baseline. The live state is
     *  the caller's to apply. */
    mapHistory(map) {
      const mapped = (at, before) => {
        const state = map(stateOf(at));
        return { ...at, doc: transition.writeState(at.doc, state, before), turns: turnsOf(state) };
      };
      baseline = baseline && mapped(baseline, null);
      rewriteSteps(mapped);
    },
  };
}
