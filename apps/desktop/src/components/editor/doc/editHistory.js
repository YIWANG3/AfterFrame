// The edit there is, the steps to it and what it began as, as one plain object: no
// React, and no timer. The document is the truth; what today's tools read and write
// of it is transition.js's.
//
// A step also has the crop tool's zoom its crop was seen at. That is no edit and makes
// no step, but a crop that an undo brings back at the zoom of another one would be a
// box larger than the window.

import { docEquals, validateDoc, valueEquals } from "../../../../shared/editDocument.mjs";
import { dropEditedSources } from "../frameUserTemplates";
import { padEquals } from "../imageMath";
import { followTurn } from "./artboardCommands";
import { blobKeysOf, createBlobStore } from "./blobStore";
import { setCrop } from "./canvasCommands";
import { canCopy, carriedBy as carriedClip, copyOf, drawnIds, leftPhoto, nodesOf, pasted } from "./clipboard";
import { boardOf, featherOf, mapAttached, patchBoard, patchFeather, photoOf, setGeometry } from "./commands";
import { createCrossings } from "./crossings";
import { regrouped, treesOf } from "./copiedTrees";
import { applyTemplate, removeFrame, setMockup, withCameraPad } from "./frameCommands";
import { leafIdsOf, leavesOn } from "./nodeTree";
import { ORIGINAL, carriedOver, entryOfSize, isOnOriginal, onNextRendition, sourceEntry, sourceIdOf } from "./photoSources";
import { blankDoc } from "./photoDoc";
import { sameCrop } from "./same";
import { keepSlices, slicesAsRead, sliceInputsOf } from "./slices";
import { createTransition } from "./transition";

// Further back than anyone undoes; past it the oldest step falls off.
const MAX_STEPS = 80;
const MAX_PROBLEMS = 20;

// What a run of the arrow keys' moves is called (nudge): no panel's field is.
const NUDGE = "nudge:";
// And a run of LUTs passed with the arrow keys (browse).
const BROWSE = "browse:";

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
    || (from.angle === to.angle && from.orient.q === to.orient.q && from.orient.flop === to.orient.flop && sameCrop(from.crop, to.crop));
}

const sameGeometry = (a, b) => valueEquals(photoOf(a).geometry, photoOf(b).geometry);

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
  let ofPhoto; // the transition of the photo there is
  let aspect; // its shape, w / h; null without one
  // Of the pictures made of the photo, by their shape: a layer's numbers, and all that is kept
  // of what was read, are of one shape, and an undo that goes back to another finds there what
  // it left. Such a picture's size is its shape alone: nothing that is read depends on how
  // many pixels it has.
  const ofShape = new Map();
  let blank; // its document, nothing done to it
  let live; // { doc, transition }: another object for another edit; the transition is the document's
  let steps = []; // [{ doc, cropView }]
  let index = -1;
  let baseline = null; // { doc }
  let untouched = null; // { doc }: the baseline, or of an edit opened again the photo before it
  let pending = null; // the signature of a run of edits that is no step yet
  let problems = []; // [{ code, path }]
  let clip = null; // what was copied last (clipboard.copyOf), or null
  // The same for the tools that still paste layers.
  let copied = []; // [{ layer, node, onBoard }]; the node of one on the photo there is, or null
  let copiedTrees = []; // how they are grouped (copiedTrees.treesOf)
  let kept = 0; // how many blobs the last pruning left
  let named = 1; // the last number a picture of the photo was named by, in this opening
  let known = {}; // sid → what is known of its file (knowSource)
  let carriedBy; // how mapHistory carried the steps over to the rendition setPhoto then has
  // What went from the photo to the artboard or back while it is open, and how: what a drag
  // took off it goes back onto it if it is dragged back. No document's, and another photo's
  // is nothing of it.
  const { fromPhoto, clear: clearCrossings, ...crossings } = createCrossings();

  function begin(photo) {
    ofPhoto = createTransition({ s1: photo.s1, blobs, env, fromPhoto });
    aspect = photo === NO_PHOTO ? null : photo.s1.w / photo.s1.h;
    blank = blankDoc(photo);
  }

  // That of a document, by the picture its photo is drawn from. One of the photo's very own
  // shape reads as the photo does, and as the same objects; and goes on so once the photo has a
  // rendition of another (setPhoto).
  function transitionOf(doc) {
    const { s1Aspect } = sourceEntry(doc);
    if (isOnOriginal(doc)) return ofPhoto;
    if (!ofShape.has(s1Aspect)) ofShape.set(s1Aspect, s1Aspect === aspect ? ofPhoto : createTransition({ s1: { w: s1Aspect, h: 1 }, blobs, env, fromPhoto }));
    return ofShape.get(s1Aspect);
  }
  const editOn = (doc) => ({ doc, transition: transitionOf(doc) });
  const layoutOf = (doc) => transitionOf(doc).layoutOf(doc);

  // Another photo, or none: nothing there was of the pictures of the one before.
  function forgetPictures() {
    ofShape.clear();
    named = 1;
    known = {};
    clearCrossings();
  }

  begin(NO_PHOTO);
  live = editOn(blank);

  const head = () => steps[index];
  const stateOf = ({ doc }) => transitionOf(doc).state(doc);
  const layersOf = ({ doc }) => transitionOf(doc).layers(doc);
  // The EXIF of a document's photo, as the layout has it.
  const exifOf = (doc = live.doc) => env().exif?.[sourceIdOf(doc)];

  function zoomTo({ zoom }) {
    if (zoom !== cropView.get().zoom) cropView.set({ zoom });
  }

  // All there is of the edit, and can come back.
  const documents = () => [live, ...steps, baseline, untouched].flatMap((at) => (at ? [at.doc] : []));

  // Lets go of what nothing can come back to any more: what was read of pictures of a shape,
  // and pixels. What is copied of what is attached to the photo is read again to be pasted.
  function prune() {
    const shapes = new Set(documents().map((doc) => sourceEntry(doc).s1Aspect));
    for (const shape of ofShape.keys()) if (!shapes.has(shape)) ofShape.delete(shape);
    const keys = new Set();
    for (const { doc } of [live, ...steps]) {
      for (const key of blobKeysOf(boardOf(doc).children)) keys.add(key);
    }
    const copiedNodes = [...copied.flatMap(({ node }) => (node ? [node] : [])), ...(clip ? nodesOf(clip) : [])];
    if (copiedNodes.length) for (const key of blobKeysOf(copiedNodes)) keys.add(key);
    blobs.prune(keys);
    kept = blobs.size();
  }

  function setLive(doc) {
    if (doc !== live.doc) live = editOn(doc);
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
    const kept = at ? keepSlices(at.doc, live.doc, layoutOf) : live.doc;
    if (kept !== live.doc) setLive(kept);
    check(live.doc);
    const { doc } = live;
    const next = [...steps.slice(0, index + 1), { doc, cropView: cropView.get() }].slice(-MAX_STEPS);
    setSteps(next, next.length - 1);
  }

  // `out`, made of `doc` by a change of the photo or of the margins, with what goes by the
  // photo's shape after it: a ratio that is the photo's own turned (artboardCommands.
  // followTurn), and the margins of a frame around a camera (frameCommands.withCameraPad).
  // Not those the user gives. The ones there are, or that the current step has (`head`), are
  // none given: they are worked out for the photo as it is now. Nor are those of the document
  // a drag of the crop began on (`from`), which neither has any more: a move after the first
  // has them live for another crop, and an undo or a redo in the middle of the drag puts
  // another step under it. They are worked out from that document. `carried`: the crop
  // carried over to another rendition, which cuts the same of the picture: the margins stay
  // as they are. The document has the old rendition's shape still, so that a unit worked out
  // now would be neither's.
  function follow(out, doc, { head: ofStep = null, carried = false, from = null } = {}) {
    if (out === doc) return doc;
    const turned = (next) => followTurn(next, [ofStep, doc], layoutOf);
    const around = (at) => turned(withCameraPad(out, at, { head: ofStep, exif: exifOf(at) }));
    if (carried) return turned(out);
    const has = (at) => at && padEquals(boardOf(at).size.pad, boardOf(out).size.pad);
    if (has(doc) || has(ofStep)) return around(doc);
    return has(from) ? around(from) : turned(out);
  }

  // What `make` makes of the live document: a command of the photo's or the canvas's
  // (canvasCommands.js), given the current step's document by `head`, and what follows from it.
  // v1's tools give the whole state it is to have in its place (transition.writeState).
  function madeOf(make, { carried = false, from = null } = {}) {
    const { doc, transition } = live;
    const ofStep = head()?.doc ?? null;
    if (typeof make !== "function") return transition.writeState(doc, make, ofStep, { carried, from });
    return follow(make(doc, { head: ofStep }), doc, { head: ofStep, carried, from });
  }

  // Live: no step (what a drag shows on its way). `zoom`: the crop tool's, for what
  // changes it along with the crop. `stash`: false for a drag that has gone on. One can
  // change the zoom and not the crop on its way, and the step it began on is to keep
  // the zoom it began at. `carried`: the crop carried over to another rendition of the photo,
  // which is nothing to another picture. `from`: the document a drag of the crop began on
  // (follow; canvasCommands.setCrop has it too).
  function apply(make, { zoom = cropView.get().zoom, stash = true, carried = false, from = null } = {}) {
    if (carried && !isOnOriginal(live.doc)) return;
    if (stash) stashView();
    setLive(madeOf(make, { carried, from }));
    zoomTo({ zoom });
  }

  // A frame text the user retyped stops being "{camera_model}": it keeps the words.
  // `options`: as transition.writeLayers's, which new layers go on the artboard.
  function applyLayers(layers, options) {
    stashView();
    const { doc } = live;
    setLive(live.transition.writeLayers(doc, dropEditedSources(layers, layersOf(live)), head()?.doc, options));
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

  // The LUTs passed so far are a step: the one stopped on. Before whatever is done next, also
  // where that is live and makes no step itself: who drags something then knows nothing of
  // the LUTs.
  function endBrowse() {
    if (pending === BROWSE) flushLayerCommit();
  }
  const afterBrowse = (write) => (...args) => {
    endBrowse();
    write(...args);
  };

  function commitCurrent() {
    flushLayerCommit();
    push();
  }

  function record(make, view) {
    flushLayerCommit();
    apply(make, view);
    push();
  }

  // What `make()` makes of the live document, live: once the run of edits it ends, if there is
  // one (`endsRun`), is a step of its own. Returns whether it wrote. With `ifChanged` a write
  // of nothing is no write: no run ends by it, nor waits longer. `make` is asked before the
  // run ends then, and what it made is the write where none did: it can be a picture encoded.
  // After one it is asked again: the step lets go of the pixels no document has, among them
  // those it stored, and can have changed the slices.
  function write(make, { endsRun, ifChanged }) {
    const made = ifChanged ? make() : null;
    if (made === live.doc) return false;
    if (endsRun) flushLayerCommit();
    stashView();
    setLive(made && !endsRun ? made : make());
    return true;
  }
  // What a command makes of the live document, given the current step's by `head`.
  const making = (make) => () => make(live.doc, { head: head()?.doc ?? null });

  // What a command makes of the document, as a step of its own.
  function command(make, { ifChanged = false } = {}) {
    if (write(making(make), { endsRun: pending !== null, ifChanged })) push();
  }

  // What is copied of what is attached to the photo goes from picture to picture with that, in
  // the step from one document to another, or back as far as that step had taken it.
  function carryCopies(from, to, { isUndo = false } = {}) {
    if (sourceIdOf(from) === sourceIdOf(to)) return;
    const [before, after] = isUndo ? [to, from] : [from, to];
    const { mapNode, mapBack } = carriedOver(before, sourceIdOf(after), sourceEntry(after));
    const map = isUndo ? mapBack : mapNode;
    clip = clip && carriedClip(clip, map);
    copied = copied.map((copy) => (copy.node ? { ...copy, node: map(copy.node) } : copy));
  }

  // One step back or on. The zoom only moves with the crop: zoomed in, a letter typed
  // and undone, it stays zoomed in.
  function step(by) {
    flushLayerCommit();
    const [from, to] = [head(), steps[index + by]];
    if (!to) return;
    stashView();
    const view = sameView(to.doc, live.doc) ? cropView.get() : to.cropView;
    index += by;
    setLive(to.doc);
    carryCopies(from.doc, to.doc, { isUndo: by < 0 });
    zoomTo(view);
  }

  /** What copyNodes copies of these of the document's nodes (the layers panel's rows, an
   *  array of ids), in the order they are drawn: what is attached to the photo and what
   *  the user put on the artboard, hidden or not, all that is in a group for the group, and a
   *  template's elements that are shown. Not the template, the photo or the artboard. */
  function copiesOf(ids) {
    const { doc, transition } = live;
    const chosen = new Set(leafIdsOf(doc, ids));
    const read = new Map(layersOf(live).map((layer) => [layer.id, layer]));
    const attached = new Map(leavesOn(doc, "photo").map((node) => [node.id, node]));
    return drawnIds(doc, layoutOf(doc)).filter((id) => chosen.has(id)).flatMap((id) => {
      const node = attached.get(id);
      if (node) return [{ layer: transition.read(doc, node), node, onBoard: false }];
      const layer = read.get(id) ?? transition.placedLayer(doc, id);
      return layer ? [{ layer, node: null, onBoard: true }] : [];
    });
  }

  const history = {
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
      const { doc, transition } = live;
      return copied.map(({ layer, node }) => (node ? transition.read(doc, node) : layer));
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
      clip = clip && leftPhoto(clip);
      copied = copied.map((copy) => ({ ...copy, node: null })); // another photo gets the numbers
      forgetPictures();
      begin(NO_PHOTO);
      live = editOn(blank);
      setSteps([], -1);
      zoomTo({ zoom: 1 });
    },

    /**
     * The photo there is, or another rendition of it: no step, and the documents go on
     * saying what they said. (Of another shape, the crop and the layers are elsewhere on
     * the picture then: that is the caller's to make right, by mapHistory.) It is the photo
     * itself, not a picture made of it, though that is what is seen: every document keeps
     * those it has, and one that is drawn from one stays as it is. Nothing at all where it is
     * the one there is.
     * @param {object} photo  s1 and source, as in blankDoc; and `slices` (doc/slices.js
     *   initialSlices) where the photo is opened: what it is opened with, and the edit
     *   before its first step, have those. Another rendition has none to give, and the
     *   slices there are stay: of another shape, a dragged region as it reads on it
     */
    setPhoto(photo) {
      const opening = Object.hasOwn(photo, "slices");
      if (opening) forgetPictures();
      const given = opening ? photo : { ...photo, slices: boardOf(blank).slices };
      const was = sourceEntry(blank, ORIGINAL);
      const by = carriedBy;
      carriedBy = undefined;
      // What the layers read as depends on its shape.
      const reshaped = photo.s1.w / photo.s1.h !== aspect;
      if (reshaped) begin(given);
      const { sources, ...opened } = blankDoc(given);
      if (!opening && !reshaped && valueEquals(sources[ORIGINAL], was)) return;
      if (!opening && reshaped) {
        const made = new Set(documents().flatMap(({ sources: { [ORIGINAL]: _own, ...others } }) => Object.values(others)));
        for (const entry of made) onNextRendition(entry, { from: was, to: sources[ORIGINAL], by });
      }
      // Those that shared a table of their pictures go on sharing one: what is laid out is
      // known by it (boardLayout.js).
      const tables = new Map();
      const withPhoto = (table) => {
        if (Object.keys(table).length === 1) return sources;
        if (!tables.has(table)) tables.set(table, { ...table, [ORIGINAL]: sources[ORIGINAL] });
        return tables.get(table);
      };
      // A dragged region is kept as it reads on the artboard of the new shape (doc/slices.js
      // slicesAsRead), which is what is seen: the rendition is no step, and leaves the 0.5%
      // to the user's steps. Read on the live document first, one for each slices object,
      // so that the documents that shared one go on sharing it.
      const asRead = new Map();
      const readAnew = (doc) => {
        const { slices } = boardOf(doc);
        if (!asRead.has(slices)) asRead.set(slices, slicesAsRead(slices, sliceInputsOf(doc, layoutOf(doc))));
        const next = asRead.get(slices);
        return next === slices ? doc : patchBoard(doc, { slices: next });
      };
      const of = (at, slices = boardOf(at.doc).slices) => {
        // Once there is a name it stays, whichever rendition comes.
        const named = { ...patchBoard(at.doc, { name: boardOf(at.doc).name ?? boardOf(opened).name, slices }), sources: withPhoto(at.doc.sources) };
        return { ...at, doc: reshaped && isOnOriginal(named) ? readAnew(named) : named };
      };
      blank = of({ doc: blank }, given.slices).doc;
      live = editOn(of(live, opening ? photo.slices : undefined).doc);
      baseline = baseline && of(baseline);
      untouched = untouched && of(untouched);
      steps = steps.map((at) => of(at));
    },

    /** A photo is open, nothing done to it: the first step, and what Edited and the crop
     *  panel's Reset go by. What was put on it before it came stays. `photo`: as setPhoto's. */
    seed(photo) {
      history.setPhoto(photo);
      baseline = { doc: blank };
      untouched = baseline;
      record((doc, { head: ofStep }) => setCrop(doc, photoOf(blank).geometry, { head: ofStep, from: blank }), { zoom: 1 });
    },

    setBaseline(state) {
      baseline = { doc: ofPhoto.writeState(blank, state) };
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
     *   size: { w, h } of the picture it is drawn from, where that is one made of the photo:
     *     its file can be another than it was. The photo's own is setPhoto's to say
     */
    open(doc, { resetsCrop = false, size = null } = {}) {
      const { slices } = boardOf(doc);
      const inUse = sourceIdOf(doc);
      const pictures = Object.keys(doc.sources);
      const sources = pictures.length === 1 ? blank.sources : {
        ...doc.sources,
        [ORIGINAL]: blank.sources[ORIGINAL],
        ...(size && inUse !== ORIGINAL ? { [inUse]: entryOfSize(sourceEntry(doc), size) } : null),
      };
      named = Math.max(named, ...pictures.map((sid) => Number(/^s(\d+)$/.exec(sid)?.[1] ?? 0)));
      const opened = { ...patchBoard(doc, { slices: slices ?? boardOf(blank).slices }), sources };
      setLive(resetsCrop ? setGeometry(opened, photoOf(blank).geometry) : opened);
      baseline = { doc: live.doc };
      untouched = { doc: blank };
      zoomTo({ zoom: 1 });
      push();
    },

    /** What `make`, a command of canvasCommands.js, makes of the photo and the margins, with
     *  what goes by them (follow), live: no step. `make(doc, { head })`: `head` the current
     *  step's document, or null. Another rendition is no edit (`carried`): the LUTs go on being
     *  passed over it. */
    apply(make, view) {
      if (!view?.carried) endBrowse();
      apply(make, view);
    },
    /** What a command of the document's makes of it, live: no step (what a drag shows on
     *  its way). Nothing follows from it but what it does itself. Its release is a step, by
     *  commitCurrent. `make(doc, { head })` and `ifChanged`: as command's. */
    applyDoc(make, { ifChanged = false } = {}) {
      write(making(make), { endsRun: pending === BROWSE, ifChanged });
    },
    applyLayers: afterBrowse(applyLayers),
    /** That of apply, as a step. */
    record,
    /** Another geometry of the photo, as a command makes it (turnGeometry …), as a step. */
    recordGeometry: (geometry, view) => record((doc) => setGeometry(doc, geometry), view),
    /** The photo drawn from another of its pictures, one it has or a new one, as a step:
     *  `make`, a command of photoSources.js. What of the edit goes by the photo's shape
     *  follows, as it does another crop (follow). The EXIF is asked for by the picture's name:
     *  the env has it for a new one (newSid) before this, or a camera would be laid out without.
     *  A crop that is another box is seen with all of the picture around it: at the zoom of
     *  the one before it could be larger than the window. */
    changeSource(make) {
      flushLayerCommit();
      stashView();
      const { doc } = live;
      setLive(madeOf(make));
      carryCopies(doc, live.doc);
      if (!sameView(doc, live.doc)) zoomTo({ zoom: 1 });
      push();
    },
    /** A name for a picture made of the photo ("s2", "s3" …), which no other has in this
     *  opening, be it undone by now: what is kept by its name is of the one file. */
    newSid() {
      named += 1;
      return `s${named}`;
    },
    /** What is known of the file of one of the pictures, the photo's own too: { w, h, version,
     *  rendition }, of when it was read. Kept until the next photo, whether or not the picture
     *  still is: a save says it of each. No step. */
    knowSource(sid, facts) {
      known = { ...known, [sid]: facts };
    },
    /** All of that, { [sid]: facts }: the same object until something more is known. */
    knownSources: () => known,
    /** The files the photo is or can again be drawn from, as an array of their paths, each
     *  once: of every step, of the edit there is and of what it began as. */
    sourceFiles() {
      const paths = documents().flatMap(({ sources }) => Object.values(sources).map(({ path }) => path));
      return [...new Set(paths)].filter(Boolean);
    },
    /** `regroup`: the groups new ones among them are put in (copiedTrees.regroupOf), in the
     *  same step. `options`: writeLayers's. */
    commitLayers(layers, { regroup = [], ...options } = {}) {
      flushLayerCommit();
      applyLayers(layers, options);
      setLive(regrouped(live.doc, regroup));
      push();
    },
    /** What a command of the document's makes of it (doc/commands.js …), as a step.
     *  `make(doc, { head })`: `head` the current step's document, or null. `ifChanged`: a
     *  write of nothing is none at all: it ends no run of edits. (Another write of nothing makes
     *  no step either, but the run before it is one then.) */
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
      endBrowse();
      stashView();
      setLive(make(live.doc));
    },
    /** Where everything on a document's artboard is (boardLayout.js layoutOf). */
    layoutOf,
    /** What of it is wholly off the artboard (boardLayers.offBoardIds). */
    offBoardOf: (doc) => transitionOf(doc).offBoardOf(doc),
    /** What a command that takes something to the other side goes by (doc/sides.js): the
     *  layout with what it is told by (boardLayout.js contextOf), `layoutOf` for what it is laid
     *  out as once it is another document, the env it is laid out with, never null, and what
     *  went there before. */
    contextOf: (doc) => ({ ...transitionOf(doc).contextOf(doc), layoutOf, env: env(), crossings }),
    /** What went from the photo to the artboard or back, and how (doc/crossings.js). A
     *  command writes nothing in it: who made the step does (`note`), once there is one. */
    crossings,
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
    /** The photo with the LUT the arrow keys are on (`make`, as apply's), of those they pass in
     *  the list: all they pass is one step. Who browses says when they have stopped (endBrowse);
     *  whatever is done before that makes the step first, so that it never goes into another
     *  one. */
    browse: (make) => coalesce(BROWSE, () => apply(make)),
    endBrowse,
    /** What a command makes of the document, in a run of those of one `signature` that is
     *  one step, as commitLayersCoalesced's: the inspector's writes of a node its eye hides
     *  (hiddenLayers.writeHiddenNode). `make(doc, head)`: `head` the current step's
     *  document, which the run began from, or null. `ifChanged`: as command's. Returns whether
     *  the run goes on by it: a write of nothing, with `ifChanged`, is none of it. */
    commandCoalesced(signature, make, { ifChanged = false } = {}) {
      const endsRun = pending !== null && pending !== signature;
      const isOfRun = write(() => make(live.doc, head()?.doc ?? null), { endsRun, ifChanged });
      if (isOfRun) pending = signature;
      return isOfRun;
    },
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

    /** Whether copyNodes copies something of these of the document's nodes (an array of ids). */
    canCopy: (ids) => canCopy(live.doc, ids, layoutOf(live.doc)),
    /** Copies these of the document's nodes, if there is something to copy of them; else what
     *  was copied stays. On the photo they stay at their points of it, whatever is done to it,
     *  or to them, meanwhile, and go from picture to picture of it with what is attached to
     *  it (carryCopies). Each remembers whether it was on the photo or on the
     *  artboard (copiedOnBoard), and the groups it was in (copiedTrees). A copy of a hidden
     *  one is shown, but for what is hidden in a group that is copied. */
    copyNodes(ids) {
      clip = copyOf(live.doc, ids, history.contextOf(live.doc)) ?? clip;
      const copies = copiesOf(ids);
      if (!copies.length) return;
      copied = copies;
      copiedTrees = treesOf(live.doc, ids, copies);
    },
    /** Whether there is something to paste. */
    get hasCopied() { return clip !== null; },
    /** What was copied last once more, as a step. `idOf`, `groupIdOf`: clipboard.pasted's, each
     *  asked once for each copy and group. Returns the ids of what to select: none where nothing
     *  was copied. */
    paste({ idOf, groupIdOf }) {
      if (!clip) return [];
      let top;
      command((doc) => {
        const made = pasted(doc, clip, { ctx: history.contextOf(doc), idOf, groupIdOf });
        ({ top } = made);
        return made.doc;
      });
      return top;
    },

    /**
     * What is not an edit, made to every step and to the baseline: what another rendition of
     * the photo makes of them. A step whose photo is drawn from a picture made of it knows
     * nothing of that, and stays the one it is. The live state is the caller's to apply.
     * @param {object} maps
     *   mapGeometry: of a step's geometry
     *   mapNode: of what is attached to the photo: the live one's and the copied ones' too
     *   by: how the fractions of the one are the other's (carriedCrop.shapeChange): the
     *     pictures made of the photo go on being of the same of it (photoSources.onNextRendition)
     * (Of v1's state it is a function in their place, with the two others after it.)
     */
    mapHistory(maps, ...others) {
      const ofState = typeof maps === "function";
      const { mapGeometry, mapNode = (node) => node, by } = ofState ? { mapNode: others[0], by: others[1] } : maps;
      carriedBy = by;
      const carriedTo = (at, before) => {
        const doc = mapAttached(at.doc, mapNode, before);
        if (ofState) return ofPhoto.writeState(doc, maps(stateOf(at)), before, { carried: true });
        const how = { head: before, carried: true };
        return follow(setCrop(doc, mapGeometry(photoOf(doc).geometry), how), doc, how);
      };
      const mapped = (at, before) => (at && isOnOriginal(at.doc) ? { ...at, doc: carriedTo(at, before) } : at);
      baseline = mapped(baseline, null);
      untouched = mapped(untouched, null);
      // Each with the one before it at hand: what they share, they go on sharing.
      let before = null;
      setSteps(steps.map((at) => {
        const next = mapped(at, before);
        if (isOnOriginal(next.doc)) before = next.doc;
        return next;
      }), index);
      if (!isOnOriginal(live.doc)) return;
      setLive(mapAttached(live.doc, mapNode, head()?.doc));
      clip = clip && carriedClip(clip, mapNode);
      copied = copied.map((copy) => (copy.node ? { ...copy, node: mapNode(copy.node) } : copy));
    },
  };
  return history;
}
