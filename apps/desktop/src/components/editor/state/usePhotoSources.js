// The pictures the photo can be drawn from (doc/photoSources.js), as the open editor has them:
// what is said of each, and the two ways to another.
//
//   use   the user picked one. It is wanted for as long as nothing else was done since: a
//         later pick, an undo or a redo, another step, or another photo, and it is dropped.
//   take  one came by itself: a repaint is done, the edit was flattened. It is not to be lost:
//         one at a time, after a pick on its way, until the photo is closed. Whoever gives it
//         says by then whether the edit is still to go on with it. Where it is not, nothing of
//         the edit is changed, no step and no row: a document has only pictures it was drawn
//         from. It can be picked then as any other.
//
// Either puts the picture in place in the one step that has the document on it, and only once
// the picture is decoded and all it is seen with is made (photoLook.js): the frame that shows
// the step has all of it. Until then the one there was is on the stage, and goes on being
// edited. So what is made is made for the document there is by the time it is done, read
// again after each wait; and nothing is put in while a hand is on the edit (`isIdle`).

import { useLayoutEffect, useRef, useState } from "react";
import { renditionOf } from "../../../../shared/editRecipe.mjs";
import { nextTask } from "../../../utils/nextTask";
import { ORIGINAL, sourceIdOf, sourceRowsOf, switchSource } from "../doc/photoSources";
import { isLookReady, prepareLook } from "./photoLook";
import { until } from "./until";

/** The file one of a document's pictures is read from: where the library has it by now, as it
 *  said when the edit was opened (`recipe`, api.getEditRecipe's answer or null), else where it
 *  was made. `original`: the file of the photo's own (useOriginalPicture). */
export const sourcePathOf = (doc, sid, { recipe, original }) => (
  sid === ORIGINAL ? original : recipe?.sources?.[sid]?.path ?? doc.sources[sid]?.path ?? null
);

// The size of a picture's file, null where only a smaller picture of it was read and nobody
// says.
const sizeOf = ({ size, downsampled, rendition }) => (downsampled ? rendition?.s1 ?? null : size);

const NONE = [];

// The library's word of a file (the recipe's `sources`) → the row's.
const STORED = { missing: "missing", offline: "offline", unknown: "offline", notInLibrary: "notInLibrary" };

/**
 * What is said of one of the photo's pictures.
 * @param {object} o
 *   isAsked: it is on its way, or in use and not there yet; isGone: its file was looked for and
 *   is not there; isHeld: it is decoded; stored: { state, changed }, what the library said of it
 *   as the edit was opened, null of one made since
 * @returns {{ state, canUse }}  state: "ready", "preparing", "missing", "offline",
 *   "notInLibrary", or "changed" of one whose file is another by now, until it is shown
 */
export function rowStateOf({ isAsked, isGone, isHeld, stored }) {
  if (isAsked) return { state: "preparing", canUse: true };
  if (isHeld) return { state: "ready", canUse: true };
  const state = isGone ? "missing" : STORED[stored?.state] ?? (stored?.changed ? "changed" : "ready");
  return { state, canUse: state === "ready" || state === "changed" };
}

/**
 * @param {object} o
 *   stay, isOpen(stay): this opening, and whether it is still the one there is (useHeldOriginal)
 *   begun: whether its document is in the history; doc: the document there is
 *   path: the file of the picture in use; loadState: useShownPicture's of it
 *   recipe: api.getEditRecipe's answer where a saved edit is open, else null
 *   original: useOriginalPicture's; pictures: usePhotoPictures's
 *   edits: useEditDocument's { editRef, historyRef, historyIndexRef, changeSource, newSid,
 *     knowSource, knownSources }
 *   setOriginalSize({ w, h }): the size of the photo itself, which was never shown yet
 *   lookFor(doc, picture): photoLook.lookOf's; tools: { lutTool, depth, plain }, what makes it
 *   keepsOff(doc): whether what is on the edit can't go on the photo itself: a LUT, where a RAW
 *     takes none. Until it is taken off, there is no way back to that
 *   wantsRender(): whether a RAW that is gone back to is to be the LUT's render of it
 *   isLaidOut(sid): whether what the artboard is laid out with knows that picture
 *   isIdle(): nothing is in hand: no drag, no slider, no typing, no save
 *   settle(): what the user did last is a step of its own; whenFramed() → Promise: the frame's
 *     changes that were asked for so far, and may wait for a logo, are made
 *   onUnreadable(): a picture can't be read; onChanged(via): the file of the one there is now is
 *     another than the edit was made on, said once of each in an opening
 * @returns {object}
 *   rows: photoSources.sourceRowsOf's, with `size` ({ w, h } of the file, null where that is not
 *     known), `state` and `canUse` (rowStateOf; "lut" of the photo itself where that keepsOff);
 *     none before the edit has begun
 *   unreadable: those that turned out in this opening not to be there to be read, each once it
 *     was asked for: a version of the edit, whose row says so, by its sid; one that only the
 *     library has by its asset
 *   use(which) → Promise<boolean>: whether the photo is drawn from it then. `which`: a sid, also
 *     that of the one in use, which drops a pick on its way and is no step; or, as take's, one
 *     the edit does not have yet
 *   drop(): a pick on its way is not wanted any more
 *   take({ path, assetId, at, make }) → Promise: "taken"; and with nothing changed "offered", where
 *     it is not to be used by itself, "left" where the photo was closed first, "unreadable".
 *     make(doc, { sid, source, at }): the document with the photo drawn from it (photoSources.
 *     takeSource), or `doc` itself where it is not to be: asked once it can be, more than once.
 *     at: when it was made, an ISO string, or null where nobody knows; now where it is left out
 *   Neither rejects.
 *   pathOf(sid, doc): the file one of them is read from; of the document there is, without `doc`
 */
export function usePhotoSources(o) {
  const { stay, begun, doc, path, loadState, recipe, original, pictures } = o;
  const latest = useRef(o);
  latest.current = o;
  const pickRef = useRef(null); // the pick on its way: { about, head, isDropped, isWanted, answer }
  const [asked, setAsked] = useState(null); // { stay, sid } of it, for its row
  const [failed, setFailed] = useState({ stay: null, names: NONE }); // `unreadable`, of which opening
  const takesRef = useRef(Promise.resolve()); // the end of the take asked for last
  const [perStay] = useState(() => new WeakMap()); // stay → { sizes: sid → { w, h }, told: Set of sids }
  const keptOf = (here) => {
    if (!perStay.has(here)) perStay.set(here, { sizes: new Map(), told: new Set() });
    return perStay.get(here);
  };
  const unreadable = failed.stay === stay ? failed.names : NONE;
  const inUse = sourceIdOf(doc);
  const isBarred = (sid, of) => sid === ORIGINAL && latest.current.keepsOff(of);

  // ── What is known of them ──────────────────────────────────────────────────

  // `version` and `rendition` are given of the photo itself: which picture of it that is, and of
  // a RAW which version of the RAW, not of the file it is read from.
  function know(sid, picture, { version = picture.version, rendition = renditionOf({ path: picture.path }) } = {}) {
    const { edits, stay: here } = latest.current;
    const facts = { ...picture.size, version, rendition };
    const had = edits.knownSources()[sid];
    if (!had || Object.keys(facts).some((key) => facts[key] !== had[key])) edits.knowSource(sid, facts);
    keptOf(here).sizes.set(sid, sizeOf(picture));
  }

  // The one on the stage, once the history has the edit: it forgets the last photo's as that
  // begins.
  const shown = pictures.heldOf(path);
  useLayoutEffect(() => {
    if (begun && shown) know(inUse, shown, inUse === ORIGINAL ? original : {});
  }, [begun, inUse, shown, original.version, original.rendition]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = !begun ? [] : sourceRowsOf(doc).map((row) => {
    const { sid } = row;
    const file = sourcePathOf(doc, sid, { recipe, original: original.path });
    // Of a RAW whose file is away there is the app's own picture.
    const isRendered = sid === ORIGINAL && original.isRaw && !!original.comparePath;
    const held = file && pictures.heldOf(file);
    const isKeptOff = sid !== inUse && isBarred(sid, doc);
    const said = rowStateOf({
      isAsked: (asked?.stay === stay && asked.sid === sid) || (sid === inUse && loadState === "loading"),
      isGone: unreadable.includes(sid) || !!pictures.stateOf(file)?.error?.isGone,
      isHeld: !!held,
      stored: isRendered ? null : recipe?.sources?.[sid] ?? null,
    });
    return {
      ...row,
      path: sid === ORIGINAL ? row.path : file,
      size: held ? sizeOf(held) : keptOf(stay).sizes.get(sid) ?? null,
      ...(isKeptOff && said.canUse ? { state: "lut", canUse: false } : said),
    };
  });

  // ── To another ─────────────────────────────────────────────────────────────

  const docNow = () => latest.current.edits.editRef.current.doc;
  const headNow = () => {
    const { historyRef, historyIndexRef } = latest.current.edits;
    return historyRef.current[historyIndexRef.current];
  };

  // What came of a picture that is read; null where it can't be, which is said, or it is not
  // wanted any more. One the edit has can be asked for again as long as there is a file.
  async function read(reading, { sid, assetId }, isWanted) {
    const { stay: here, onUnreadable } = latest.current;
    try {
      const picture = await reading;
      return isWanted() ? picture : null;
    } catch (error) {
      if (!isWanted()) return null;
      const name = sid ? error?.isGone && sid : assetId;
      if (name) setFailed((now) => ({ stay: here, names: now.stay === here ? [...now.names, name] : [name] }));
      console.warn("[versions] a picture could not be read:", error?.message || error);
      onUnreadable();
      return null;
    }
  }

  // Puts a picture in place: `make(doc)`, of the document there is in the turn it is done.
  // `first()`: what goes before that, once nothing is in hand; it can be asked again. False where
  // it is not wanted any more.
  async function put({ picture, make, isWanted, isFree = () => true, first = () => {} }) {
    const isTime = () => isFree() && latest.current.isIdle() && latest.current.isLaidOut(sourceIdOf(make(docNow())));
    for (;;) {
      await until(() => !isWanted() || isTime());
      if (!isWanted()) return false;
      const { edits, tools, lookFor } = latest.current;
      first();
      const made = make(docNow());
      if (made === docNow()) return true; // it is not to be, or is there already
      const look = lookFor(made, picture);
      if (isLookReady(look, tools)) {
        latest.current.pictures.dressed(picture.path);
        edits.changeSource(make);
        return true;
      }
      await prepareLook(look, tools);
      await nextTask(); // whatever it came to, the page goes on in between
    }
  }

  // One the edit has already.
  async function switchTo(sid, isWanted) {
    const { original: photo, edits, wantsRender, recipe: stored } = latest.current;
    const isPhoto = sid === ORIGINAL;
    const isNew = isPhoto && !edits.knownSources()[ORIGINAL];
    const about = isPhoto ? await photo.prepare({ graded: wantsRender(), isWanted }) : { path: pathOf(sid) };
    if (!isWanted()) return false;
    const file = about?.path;
    if (!file) {
      latest.current.onUnreadable();
      return false;
    }
    const { pictures: held } = latest.current;
    return held.using(file, (async () => {
      const picture = await read(held.hold(file), { sid }, isWanted);
      if (!picture) return false;
      const { size } = picture;
      if (!isPhoto || isNew) know(sid, picture, about);
      let isSized = !isNew;
      const isDone = await put({
        picture, isWanted,
        make: (now) => switchSource(now, sid, { size }),
        // What the edit is on the photo itself goes by its shape, which can be another by now.
        first() {
          if (isSized) return;
          isSized = true;
          latest.current.setOriginalSize(size);
          pickRef.current.head = headNow(); // the steps are written anew, and there is none more
        },
      });
      const { told } = keptOf(latest.current.stay);
      if (isDone && stored?.sources?.[sid]?.changed && !told.has(sid)) {
        told.add(sid);
        latest.current.onChanged(sourceRowsOf(docNow()).find((row) => row.sid === sid).via);
      }
      return isDone;
    })());
  }

  // The one it has of a photo of the library, undefined where it has none.
  const sidOf = (now, assetId) => (assetId == null ? undefined : sourceRowsOf(now).find((row) => row.assetId === assetId)?.sid);

  // One it has not, by a name of its own and `make`. Where it has one of the same photo of the
  // library, that one is switched to: there is one row of each. `before`: what it comes after.
  function add({ path: file, assetId, at = new Date().toISOString(), make }, { isWanted, isFree, before = async () => {} }) {
    const { pictures: held } = latest.current;
    const reading = held.hold(file); // from now on, whatever it comes after
    return held.using(file, (async () => {
      await before();
      if (!isWanted()) return "left";
      const picture = await read(reading, { assetId }, isWanted);
      if (!picture) return isWanted() ? "unreadable" : "left";
      const { size } = picture;
      const sid = latest.current.edits.newSid();
      know(sid, picture);
      const made = { sid, source: { assetId, path: file, s1Aspect: size.w / size.h }, at };
      const isDone = await put({
        picture, isWanted, isFree,
        make(now) {
          const next = make(now, made);
          const same = sidOf(now, assetId);
          return same && next !== now ? switchSource(now, same, { size }) : next;
        },
      });
      if (!isDone) return "left";
      return sourceIdOf(docNow()) === (sidOf(docNow(), assetId) ?? sid) ? "taken" : "offered";
    })());
  }

  function drop() {
    if (pickRef.current) pickRef.current.isDropped = true;
    pickRef.current = null;
    setAsked(null);
  }

  function use(which) {
    const { isOpen, stay: here, settle, whenFramed } = latest.current;
    const sid = typeof which === "string" ? which : sidOf(docNow(), which.assetId);
    const about = sid ?? which.path;
    if (sid === sourceIdOf(docNow())) {
      drop();
      return Promise.resolve(true);
    }
    if (pickRef.current?.about === about) return pickRef.current.answer;
    drop();
    settle();
    const isWanted = () => !pick.isDropped && isOpen(here) && (!pick.head || pick.head === headNow()) && !isBarred(sid, docNow());
    const pick = { about, head: null, isDropped: false, isWanted, answer: null };
    pickRef.current = pick;
    setAsked({ stay: here, sid });
    pick.answer = (async () => {
      try {
        await whenFramed();
        if (!isWanted()) return false;
        pick.head = headNow();
        return sid ? await switchTo(sid, isWanted) : await add(which, { isWanted }) === "taken";
      } catch (error) {
        console.error("[versions] a picture was not put in place:", error);
        return false;
      } finally {
        if (pickRef.current === pick) drop();
      }
    })();
    return pick.answer;
  }

  // A pick is over with the next thing that is done. Another rendition of a RAW is none, though
  // it writes the steps anew.
  const wasRef = useRef(null);
  useLayoutEffect(() => {
    const was = wasRef.current;
    wasRef.current = { inUse, shown };
    const pick = pickRef.current;
    if (!pick) return;
    if (pick.head && was?.inUse === inUse && was.shown !== shown) pick.head = headNow();
    if (!pick.isWanted()) drop();
  });

  function take(given) {
    const { stay: here, isOpen } = latest.current;
    const isWanted = () => isOpen(here);
    const isFree = () => latest.current.begun && !pickRef.current;
    const last = takesRef.current;
    const before = async () => {
      await last;
      await until(() => !isWanted() || isFree());
    };
    const answer = add(given, { isWanted, isFree, before }).catch((error) => {
      console.error("[versions] a picture was not put in place:", error);
      return isWanted() ? "unreadable" : "left";
    });
    takesRef.current = answer;
    return answer;
  }

  const pathOf = (sid, doc = docNow()) => {
    const { recipe: stored, original: photo } = latest.current;
    return sourcePathOf(doc, sid, { recipe: stored, original: photo.path });
  };

  return { rows, unreadable, use, drop, take, pathOf };
}
