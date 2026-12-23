// The edit there is, the steps to it and what it began as, as one plain object: no
// React, and no timer. The document is the truth; what today's tools read and write
// of it is transition.js's.
//
// A step also has the crop tool's zoom its crop was seen at. That is no edit and makes
// no step, but a crop that an undo brings back at the zoom of another one would be a
// box larger than the window.

import { DEFAULT_FEATHER, docEquals, validateDoc, valueEquals } from "../../../../shared/editDocument.mjs";
import { dropEditedSources } from "../frameUserTemplates";
import { BASE_STATE, cropEquals } from "../state/editorStateModel";
import { blobKeysOf, createBlobStore } from "./blobStore";
import { boardOf, featherOf, mapAttached, patchBoard, patchFeather, photoOf, removeNode, setGeometry } from "./commands";
import { createCrossings } from "./crossings";
import { regrouped, treesOf } from "./copiedTrees";
import { applyTemplate, frameOf, removeFrame, setMockup } from "./frameCommands";
import { docFromLegacy } from "./legacy";
import { leafIdsOf, leavesOf, leavesOn } from "./nodeTree";
import { keepSlices, slicesAsRead, sliceInputsOf } from "./slices";
import { createTransition } from "./transition";

// Further back than anyone undoes; past it the oldest step falls off.
const MAX_STEPS = 80;
const MAX_PROBLEMS = 20;

// What a run of the arrow keys' moves is called (nudge): no panel's field is.
const NUDGE = "nudge:";

// As long as nothing is turned or straightened, nothing depends on the photo's size.
const NO_PHOTO = { s1: { w: 1, h: 1 }, source: null };

// What the artboard is laid out with where nobody says: nothing is known of the photo,
// and a text is as wide as nothing.
const NO_ENV = Object.freeze({ measure: () => 0, version: 0 });

/** Whether the crop tool's zoom is of both documents: the same orientation, angle and
 *  box, be the ratio's name, the margins or the LUT what they may. Asked on every
 *  pointer move. */
export function sameView(a, b) {
  const [from, to] = [photoOf(a).geometry, photoOf(b).geometry];
  return from === to
    || (from.angle === to.angle && from.orient.q === to.orient.q && from.orient.flop === to.orient.flop && cropEquals(from.crop, to.crop));
}

const sameGeometry = (a, b) => valueEquals(photoOf(a).geometry, photoOf(b).geometry);
const idsOf = (items) => items.map(({ id }) => id);

/**
 * @param {{ get: () => { zoom }, set: (view: { zoom }) => void }} cropView  where the
 *   crop tool's zoom is (useEditorView)
 * @param {object} options
 *   env: () => what the artboard is laid out with now (doc/layout.js), as in
 *     createBoardLayers. While nothing is laid out it is only a text's width
 *     (useEditDocument's); null where nobody says. A change of it is no edit and no step
 */
export function createEditHistory(cropView, { env: given = () => NO_ENV } = {}) {
  const env = () => given() ?? NO_ENV;
  const blobs = createBlobStore();
  let transition; // of the photo there is
  let aspect; // its shape, w / h; null without one
  let blank; // its document, nothing done to it
  let live; // { doc, transition }: another object for another edit
  let steps = []; // [{ doc, cropView }]
  let index = -1;
  let baseline = null; // { doc }
  let untouched = null; // { doc }: the baseline, or of an edit opened again the photo before it
  let pending = null; // the signature of a run of edits that is no step yet
  let problems = []; // [{ code, path }]
  let copied = []; // [{ layer, node, onBoard }]; the node of one on the photo there is, or null
  let copiedTrees = []; // how they are grouped (copiedTrees.treesOf)
  let kept = 0; // how many blobs the last pruning left
  // What went from the photo to the artboard or back while it is open, and how: what a drag
  // took off it goes back onto it if it is dragged back. No document's, and another photo's
  // is nothing of it.
  const { fromPhoto, clear: clearCrossings, ...crossings } = createCrossings();

  const blankOf = (photo) => docFromLegacy({ editorState: BASE_STATE, layers: [] }, { ...photo, blobs, env: env() });

  function begin(photo) {
    transition = createTransition({ s1: photo.s1, blobs, env, fromPhoto });
    aspect = photo === NO_PHOTO ? null : photo.s1.w / photo.s1.h;
    blank = blankOf(photo);
  }
  begin(NO_PHOTO);
  live = { doc: blank, transition };

  const head = () => steps[index];
  // The ids of what is drawn on the artboard, hidden ones too, in the order the v1 layers
  // have: a template's elements on the photo, what is attached to it, what is over it. Of a
  // group, what is in it.
  function drawnIds(doc) {
    const photo = photoOf(doc);
    const frame = frameOf(doc);
    const parts = frame ? transition.layoutOf(doc).resolved[frame.id] ?? [] : [];
    return [
      ...idsOf(parts.filter(({ place }) => !place)),
      ...idsOf(leavesOf(photo.children)),
      ...leavesOf(boardOf(doc).children).filter((node) => node !== photo).flatMap((node) => (node === frame ? idsOf(parts.filter(({ place }) => place)) : [node.id])),
    ];
  }
  const stateOf = ({ doc }) => transition.state(doc);
  const layersOf = ({ doc }) => transition.layers(doc);
  // The photo's EXIF, as the layout has it.
  const exifOf = () => env().exif?.[photoOf(live.doc).source.sid];

  function zoomTo({ zoom }) {
    if (zoom !== cropView.get().zoom) cropView.set({ zoom });
  }

  // Lets go of the pixels nothing can come back to any more: what is copied of what is
  // attached to the photo is read again to be pasted.
  function prune() {
    const keys = new Set();
    for (const { doc } of [live, ...steps]) {
      for (const key of blobKeysOf(boardOf(doc).children)) keys.add(key);
    }
    const copiedNodes = copied.flatMap(({ node }) => (node ? [node] : []));
    if (copiedNodes.length) for (const key of blobKeysOf(copiedNodes)) keys.add(key);
    blobs.prune(keys);
    kept = blobs.size();
  }

  function setLive(doc) {
    if (doc !== live.doc) live = { doc, transition };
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
    for (const { code, path } of validateDoc(doc)) {
      const known = problems.some((problem) => problem.code === code && problem.path === path);
      if (!known && problems.length < MAX_PROBLEMS) problems.push({ code, path });
    }
  }

  // A step. A region of the slices the user dragged is the default one again in the step
  // that changes the artboard's shape too far from its panels' (3.3, doc/slices.js
  // keepSlices): one undo takes both back. Not on the way of a drag (apply), nor where an
  // undo or a redo lands (step), nor for another rendition (mapHistory).
  function push() {
    const at = head();
    if (at && docEquals(at.doc, live.doc)) return;
    const kept = at ? keepSlices(at.doc, live.doc, transition.layoutOf) : live.doc;
    if (kept !== live.doc) setLive(kept);
    check(live.doc);
    const { doc } = live;
    const next = [...steps.slice(0, index + 1), { doc, cropView: cropView.get() }].slice(-MAX_STEPS);
    setSteps(next, next.length - 1);
  }

  // Live: no step (what a drag shows on its way). `zoom`: the crop tool's, for what
  // changes it along with the crop. `stash`: false for a drag that has gone on. One can
  // change the zoom and not the crop on its way, and the step it began on is to keep
  // the zoom it began at. `carried`: the crop carried over to another rendition
  // (transition.writeState). `from`: the document a drag of the crop began on. Its
  // margins, where neither the live document nor the current step has them any more, are
  // worked out from it (transition.writeState).
  function apply(state, { zoom = cropView.get().zoom, stash = true, carried = false, from = null } = {}) {
    if (stash) stashView();
    setLive(transition.writeState(live.doc, state, head()?.doc, { carried, from }));
    zoomTo({ zoom });
  }

  // A frame text the user retyped stops being "{camera_model}": it keeps the words.
  // `options`: as transition.writeLayers's, which new layers go on the artboard.
  function applyLayers(layers, options) {
    stashView();
    const { doc } = live;
    setLive(transition.writeLayers(doc, dropEditedSources(layers, layersOf(live)), head()?.doc, options));
    // Only what was moved is taken to the other side by a write of the layers (parentsOf).
    crossings.note(doc, live.doc, { dragged: true });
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

  // What a command makes of the document, as a step of its own.
  function command(make) {
    flushLayerCommit();
    stashView();
    setLive(make(live.doc));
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
    setLive(to.doc);
    zoomTo(view);
  }

  /** What copyNodes copies of these of the document's nodes (the layers panel's rows, an
   *  array of ids), in the order they are drawn: what is attached to the photo and what
   *  the user put on the artboard, hidden or not, all that is in a group for the group, and a
   *  template's elements that are shown. Not the template, the photo or the artboard. */
  function copiesOf(ids) {
    const { doc } = live;
    const chosen = new Set(leafIdsOf(doc, ids));
    const read = new Map(layersOf(live).map((layer) => [layer.id, layer]));
    const attached = new Map(leavesOn(doc, "photo").map((node) => [node.id, node]));
    return drawnIds(doc).filter((id) => chosen.has(id)).flatMap((id) => {
      const node = attached.get(id);
      if (node) return [{ layer: transition.read(doc, node), node, onBoard: false }];
      const layer = read.get(id) ?? transition.placedLayer(doc, id);
      return layer ? [{ layer, node: null, onBoard: true }] : [];
    });
  }

  return {
    get live() { return live; },
    get state() { return stateOf(live); },
    get layers() { return layersOf(live); },
    /** Those of the current step. Null without one, and while the photo is on another
     *  geometry than in it: the same numbers are another place there. */
    get headLayers() {
      return index >= 0 && sameGeometry(head().doc, live.doc) ? layersOf(head()) : null;
    },
    /** What was copied last (copyNodes), as layers of the photo as it is now. */
    get copiedLayers() {
      return copied.map(({ layer, node }) => (node ? transition.read(live.doc, node) : layer));
    },
    /** The ids of what was copied last that was on the artboard, not on the photo: a copy
     *  of it goes there too. */
    get copiedOnBoard() {
      return new Set(copied.filter(({ onBoard }) => onBoard).map(({ layer }) => layer.id));
    },
    /** The groups what was copied last was in, by where each layer is in copiedLayers
     *  (copiedTrees.treesOf). */
    get copiedTrees() { return copiedTrees; },
    get feather() { return featherOf(live.doc); },
    get steps() { return steps; },
    get index() { return index; },
    /** What the photo was opened with, for Edited; null while nothing is open. */
    get baseline() { return baseline; },
    /** The photo with nothing done to it, for the crop panel's Reset. */
    get untouched() { return untouched; },
    /** What validateDoc had to say of the steps that were made. */
    get problems() { return problems; },
    get blobs() { return blobs; },
    stateOf,
    layersOf,
    /** Whether a { doc } is another edit than the one the photo was opened with. */
    isEdited: ({ doc }) => !docEquals(doc, baseline?.doc ?? blank),
    /** Whether a { doc } is another edit than the current step's: what a drag shows on its way
     *  (apply, applyDoc, a live setMockup: a panel's slider or a number scrubbed, until its
     *  release makes the step; a number typed, until Enter or a blur), or a run of edits that is
     *  no step yet. Not where its release
     *  changed nothing (push made no step). */
    isOnItsWay: ({ doc }) => index >= 0 && doc !== head().doc && !docEquals(doc, head().doc),

    /** Nothing is open: no edit, no step, no baseline. */
    end() {
      pending = null;
      baseline = null;
      untouched = null;
      problems = [];
      copied = copied.map(({ layer, onBoard }) => ({ layer, node: null, onBoard })); // another photo gets the numbers
      clearCrossings();
      begin(NO_PHOTO);
      live = { doc: blank, transition };
      setSteps([], -1);
      zoomTo({ zoom: 1 });
    },

    /**
     * The photo there is, or another rendition of it: no step, and the documents go on
     * saying what they said. (Of another shape, the crop and the layers are elsewhere on
     * the picture then: that is the caller's to make right, by mapHistory.)
     * @param {object} photo  s1 and source, as in docFromLegacy; and `slices` (doc/slices.js
     *   initialSlices) where the photo is opened: what it is opened with, and the edit
     *   before its first step, have those. Another rendition has none to give, and the
     *   slices there are stay: of another shape, a dragged region as it reads on it
     */
    setPhoto(photo) {
      const opening = Object.hasOwn(photo, "slices");
      if (opening) clearCrossings();
      const given = opening ? photo : { ...photo, slices: boardOf(blank).slices };
      // What the layers read as depends on its shape.
      const reshaped = photo.s1.w / photo.s1.h !== aspect;
      if (reshaped) begin(given);
      const { sources, ...opened } = blankOf(given);
      // A dragged region is kept as it reads on the artboard of the new shape (doc/slices.js
      // slicesAsRead), which is what is seen: the rendition is no step, and leaves the 0.5%
      // to the user's steps. Read on the live document first, one for each slices object,
      // so that the documents that shared one go on sharing it.
      const asRead = new Map();
      const readAnew = (doc) => {
        const { slices } = boardOf(doc);
        if (!asRead.has(slices)) asRead.set(slices, slicesAsRead(slices, sliceInputsOf(doc, transition.layoutOf(doc))));
        const next = asRead.get(slices);
        return next === slices ? doc : patchBoard(doc, { slices: next });
      };
      const of = (at, slices = boardOf(at.doc).slices) => {
        // Once there is a name it stays, whichever rendition comes.
        const named = { ...patchBoard(at.doc, { name: boardOf(at.doc).name ?? boardOf(opened).name, slices }), sources };
        return { ...at, doc: reshaped ? readAnew(named) : named };
      };
      blank = of({ doc: blank }, given.slices).doc;
      live = { ...of(live, opening ? photo.slices : undefined), transition };
      baseline = baseline && of(baseline);
      untouched = untouched && of(untouched);
      steps = steps.map((at) => of(at));
    },

    setBaseline(state) {
      baseline = { doc: transition.writeState(blank, state) };
      untouched = baseline;
    },

    /**
     * An edit that was saved, opened again on the photo there is by now (setPhoto): its
     * document is the first step, and what is not Edited.
     * @param {object} doc  with its pictures where they are on this computer. Which photo it
     *   is of is the photo's to say, which can have moved or be another file of the library.
     *   Without slices of its own it has those the photo is opened with
     * @param {object} options
     *   resetsCrop: the turns and the crop are left out. What is attached to the photo stays
     *     at its points of it
     */
    open(doc, { resetsCrop = false } = {}) {
      const { slices } = boardOf(doc);
      const opened = { ...patchBoard(doc, { slices: slices ?? boardOf(blank).slices }), sources: blank.sources };
      setLive(resetsCrop ? setGeometry(opened, photoOf(blank).geometry) : opened);
      baseline = { doc: live.doc };
      untouched = { doc: blank };
      zoomTo({ zoom: 1 });
      push();
    },

    apply,
    /** What a command of the document's makes of it, live: no step (what a drag shows on
     *  its way, as apply's of a state). Its release is one, by commitCurrent. */
    applyDoc(make) {
      stashView();
      setLive(make(live.doc));
    },
    applyLayers,
    record(state, view) {
      flushLayerCommit();
      apply(state, view);
      push();
    },
    /** Another geometry of the photo, as a command makes it (turnGeometry …), as a step. */
    recordGeometry(geometry, { zoom = cropView.get().zoom } = {}) {
      flushLayerCommit();
      stashView();
      setLive(transition.writeGeometry(live.doc, geometry, head()?.doc));
      zoomTo({ zoom });
      push();
    },
    /** `regroup`: the groups new ones among them are put in (copiedTrees.regroupOf), in the
     *  same step. `options`: writeLayers's. */
    commitLayers(layers, { regroup = [], ...options } = {}) {
      flushLayerCommit();
      applyLayers(layers, options);
      setLive(regrouped(live.doc, regroup));
      push();
    },
    /** What a command of the document's makes of it (doc/commands.js …), as a step. */
    command,
    /** A template on, in place of the one there is (frameCommands.applyTemplate). `exif`:
     *  the photo's, by default as the layout has it. */
    applyTemplate: (component, { exif = exifOf() } = {}) => command((doc) => applyTemplate(doc, component, { exif })),
    /** The template taken away, with its margins and background. What the user put on
     *  the artboard stays. */
    removeFrame: () => command((doc) => removeFrame(doc, { keepPlaced: true })),
    /** Another camera around the photo, or another way it is held (frameCommands.setMockup).
     *  `live`: what a slider shows on its way (the display's corners, the exposure), no step:
     *  its release is, or whatever is done next. */
    setMockup(patch, { exif = exifOf(), live: onItsWay = false } = {}) {
      const make = (doc) => setMockup(doc, patch, { exif });
      if (!onItsWay) {
        command(make);
        return;
      }
      stashView();
      setLive(make(live.doc));
    },
    /** Where everything on a document's artboard is (boardTransition.layoutOf). */
    layoutOf: (doc) => transition.layoutOf(doc),
    /** What a command that takes something to the other side goes by (doc/sides.js): the
     *  layout with what it is told by (transition.contextOf), the env it is laid out with,
     *  never null, and what went there before. */
    contextOf: (doc) => ({ ...transition.contextOf(doc), env: env(), crossings }),
    /** What went from the photo to the artboard or back, and how (doc/crossings.js). A
     *  command writes nothing in it: who made the step does (`note`), once there is one. */
    crossings,
    /** The text panel's Reset: nothing is on the photo, as one step. The frame's layers
     *  stay, and with `keepFeather` the softness; else it is the one a photo begins with. */
    resetPhotoLayers({ keepFeather }) {
      flushLayerCommit();
      stashView();
      const doc = photoOf(live.doc).children.reduce((left, { id }) => removeNode(left, id), live.doc);
      setLive(patchFeather(doc, keepFeather ? featherOf(doc) : DEFAULT_FEATHER));
      push();
    },
    /** `signature`: the layer, and what of it. */
    commitLayersCoalesced: (layers, signature, options) => coalesce(signature, () => applyLayers(layers, options)),
    /** These moved by the arrow keys, which is what `make` makes of the document that is live
     *  by then: all a key held down does to them is one step. No time ends it, its release
     *  does (endNudge), or whatever is done next. */
    nudge: (ids, make) => coalesce(`${NUDGE}${[...ids].join(",")}`, () => {
      stashView();
      setLive(make(live.doc));
    }),
    /** An arrow key let go of: the nudge it did is a step, and the next press another. */
    endNudge() {
      if (pending?.startsWith(NUDGE)) flushLayerCommit();
    },
    /** What a command makes of the document, in a run of those of one `signature` that is
     *  one step, as commitLayersCoalesced's: the inspector's writes of a node its eye hides
     *  (hiddenLayers.writeHiddenNode). `make(doc, head)`: `head` the current step's
     *  document, which the run began from, or null. */
    commandCoalesced: (signature, make) => coalesce(signature, () => {
      stashView();
      setLive(make(live.doc, head()?.doc ?? null));
    }),
    /** How softly what is behind the subject goes behind it. */
    setFeather: (feather) => coalesce("feather", () => {
      stashView();
      setLive(patchFeather(live.doc, feather));
    }),
    flushLayerCommit,
    commitCurrent,
    undo: () => step(-1),
    redo: () => step(1),

    copiesOf,

    /** Copies these of the document's nodes, if copiesOf has any of them; else what was
     *  copied stays. On the photo they stay at their points of it, whatever is done to it,
     *  or to them, meanwhile. Each remembers whether it was on the photo or on the
     *  artboard (copiedOnBoard), and the groups it was in (copiedTrees). A copy of a hidden
     *  one is shown, but for what is hidden in a group that is copied. */
    copyNodes(ids) {
      const copies = copiesOf(ids);
      if (!copies.length) return;
      copied = copies;
      copiedTrees = treesOf(live.doc, ids, copies);
    },

    /**
     * What is not an edit, made to every step and to the baseline. The live state is the
     * caller's to apply.
     * @param {(state: object) => object} map
     * @param {(node: object) => object} mapNode  of what is attached to the photo: the
     *   live one's and the copied ones' too
     */
    mapHistory(map, mapNode = (node) => node) {
      const mapped = (at, before) => {
        return { ...at, doc: transition.writeState(mapAttached(at.doc, mapNode, before), map(stateOf(at)), before, { carried: true }) };
      };
      baseline = baseline && mapped(baseline, null);
      untouched = untouched && mapped(untouched, null);
      // Each with the one before it at hand: what they share, they go on sharing.
      let before = null;
      setSteps(steps.map((at) => {
        const next = mapped(at, before);
        before = next.doc;
        return next;
      }), index);
      setLive(mapAttached(live.doc, mapNode, head()?.doc));
      copied = copied.map(({ layer, node, onBoard }) => ({ layer, node: node && mapNode(node), onBoard }));
    },
  };
}
