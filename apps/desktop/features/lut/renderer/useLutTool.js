// The LUT of the editor (docs/lut-plan.md §4): the library list, the chosen
// LUT and its strength (the photo's, in the editor's document), the graded
// preview, and the per-LUT thumbnails of the current photo.
//
// The preview is graded once at full strength; the strength slider only
// changes how much of it is mixed with the photo (the two added, each in
// proportion: renderContent.mixInto), the same mix the save computes, so
// dragging it costs nothing. The grade is kept with the preview it is of
// (lut/gradedPreviews.js), so another picture of the photo that is there
// again is under the LUT at once; one that is about to be shown for the
// first time is graded before it is (`prepare`).

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../../../src/api";
import { confirm } from "../../../src/components/confirm";
import { lutsIn } from "../../../shared/editRecipe.mjs";
import { lutOfPicture, pictureIn, setPictureLut, withoutLut } from "../../../src/components/editor/doc/pictureEdits";
import { gradePicturesWith, lutsReplaced } from "../../../src/components/editor/render/editedPicture";
import { lutOf, setLut } from "../../../src/components/editor/doc/canvasCommands";
import { photoOf } from "../../../src/components/editor/doc/commands";
import { UPRIGHT } from "../../../src/components/editor/doc/photoDoc";
import { numberIn, readPref, writePref } from "../../../src/utils/prefs";
import { IN_MEMORY, releaseCanvasImage } from "../../../src/components/editor/render/canvasHelpers";
import { paint } from "../../../src/components/editor/render/executors/canvas2d";
import { inMemoryCopy } from "../../../src/components/editor/render/inMemoryCopy";
import { roiGradeKey } from "../../../src/components/editor/render/roiRaster";
import { createGradedPreviews } from "./lut/gradedPreviews";
import {
  forgetLut, fullSizeParallelism, gradeCanvas, gradePixels, hashOfGrade, isLutFault, LutError, onLutReplaced,
  releaseLutWorkers, thumbnailConcurrency,
} from "./lut/lutPool";
import { lutThumbKey, lutThumbPlan } from "./lut/lutThumb";
import { createThumbStore } from "./lut/thumbStore";

// A crop or an angle still moving under the open tool (an undo or redo, held down)
// has the thumbnails made again once it has been still this long.
const THUMB_SETTLE_MS = 200;
// A LUT the arrow keys only pass has its preview made, but not its copy of the
// sharp raster: that one is made once the preview has been there this long, and
// the view, the crop and the strength have been still for as long.
const ROI_SETTLE_MS = 150;
const ROI_ONE_WORKER_PX = 4e6; // a larger one is graded by as many as a save
// The arrow keys have stopped on a LUT once none was pressed for this long.
const BROWSE_REST_MS = 700;

// One scan shared by every editor session: rescanning on each open is cheap
// (the main process caches headers) but there is no need to.
let cachedLibrary = null;
// Which version of its file each LUT is (`revision`, lutLibrary.js), as last scanned: a file
// replaced in place keeps its id. One that is gone keeps the last it had, so that what was
// graded by it stays. In `revisions` of the library as it is kept here: id → revision.
const revisionsOf = (luts) => new Map([...(cachedLibrary?.revisions ?? []), ...luts.map((l) => [l.id, l.revision ?? null])]);
const revisionOf = (id) => cachedLibrary?.revisions.get(id) ?? null;

// A LUT chosen on a photo with none yet starts at the strength last set
// (utils/prefs.js): someone who grades at 60 % keeps grading at 60 %.
const STRENGTH_PREF = "lut.strength";
const startStrength = (current) => current?.strength ?? readPref(STRENGTH_PREF, 1, numberIn(0, 1));
// The command that puts this LUT, or none, on the picture of this id, or on the photo (null).
const putOn = (pictureId, lut) => (doc, { head }) => (pictureId ? setPictureLut(doc, pictureId, lut, head) : setLut(doc, lut, head));
const lutOn = (doc, pictureId) => {
  const picture = pictureId && pictureIn(doc, pictureId);
  return pictureId ? picture && lutOfPicture(picture) : lutOf(photoOf(doc).adjustments);
};
// This one of the library, where `current` is on.
const chosen = ({ id, name }, current) => ({ id, name, strength: startStrength(current) });

// The pictures added to the photo are graded where they are drawn (editedPicture.js): a file's
// with as many workers as the photo's. By the versions the library has, and none that was made
// before the LUT was moved to the Trash from here, as with the photo's (gradedPreviews.js): one
// that is back with an undo is under it no more.
const trashed = new Map(); // id → how often it was
gradePicturesWith((canvas, id, { full }) => gradeCanvas(canvas, id, 1, {
  ...(full && { parallel: fullSizeParallelism(), save: true }), revision: revisionOf(id),
}), { versionOf: (id) => `${trashed.get(id) ?? 0}|${revisionOf(id)}` });

// A copy of a canvas whose pixels were worked on in memory (gradeCanvas), where a
// canvas is drawn from: the raster is drawn again with every step of the strength
// slider. The other one is released.
function drawnCopy(graded, { w, h }) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(graded, 0, 0);
  releaseCanvasImage(graded);
  return canvas;
}

function errorCode(error) {
  return error instanceof LutError ? error.code : error?.code || "failed";
}

// The list as it is left, for as long as the same photo is open (`stay`): what is searched
// for, the groups that are shut, how far it is scrolled ({ current }, the panel's to write), and
// the cell the keyboard moves from, { groupKey, id }: a LUT can sit in Favourites or Recent as
// well as in its own group, so the id alone is not a place.
const listOf = (stay) => ({ stay, query: "", collapsed: new Set(), scrollTop: { current: 0 }, cursor: null });

// `opening`: which opening of the editor it is (useOpening's openingOf): what is left of the
// photo before is not this one's. `lut`: the photo's (canvasCommands.lutOf), or null. `editRef`
// is useEditDocument's, the edit as it is by then, and so are `apply`, which shows what a
// command makes of it, `record`, which makes that a step, and `browse` and `endBrowse`, for
// the arrow keys. `prepareSource`: useLutSource's prepare. `base` and `baseReady` come from
// useLutSource (what the LUT grades, and whether that picture is on screen yet); `geometry`,
// the photo's as its thumbnails are cut (render/editOf.js clampedGeometry), turns the graded
// preview like the photo; `roi` is the sharp raster laid over the preview, if there is one
// (useRoiRaster), and is not graded while the pointer holds the view or the crop (`roiBusy`)
// nor while the view moves (`viewTransform`).
// `picture`: the added picture the list is of instead of the photo, { id, lut, geometry, source:
// it as it was put there, once loaded }, or null. The photo's preview stays under its own LUT.
export function useLutTool({
  open, opening, active, previewSource, editRef, lut, picture = null,
  base = null, baseReady = true, geometry = UPRIGHT, roi = null, roiBusy = false, viewTransform = null,
  apply, record, browse, endBrowse, prepareSource, pushToast,
}) {
  const { t } = useTranslation("lut");
  const [library, setLibrary] = useState(cachedLibrary);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errors, setErrors] = useState({}); // id → code
  const [grades] = useState(() => createGradedPreviews((preview, { id, revision }) => gradeCanvas(preview, id, 1, { revision })));
  const [, gradeLanded] = useReducer((count) => count + 1, 0);
  const [failed, setFailed] = useState(null); // { key, revision, source }: the grade that could not be made
  const [comparing, setComparing] = useState(false);
  const stopComparing = useCallback(() => setComparing(false), []);
  const [thumbs] = useState(createThumbStore);

  const stay = open ? opening : null;
  const [list, setList] = useState(() => listOf(stay));
  if (list.stay !== stay) setList(listOf(stay));
  const { query, collapsed, scrollTop, cursor } = list;
  const setQuery = useCallback((next) => setList((l) => ({ ...l, query: next })), []);
  const setCursor = useCallback((next) => setList((l) => ({ ...l, cursor: next })), []);

  // What the callbacks below act on, as it is by then: they stay the same ones, or every cell
  // of the list would be drawn again with each render of the editor.
  const latestRef = useRef(null);
  latestRef.current = { stay, base, editRef, pictureId: picture?.id ?? null, apply, record, browse, endBrowse, prepareSource };
  const lutNow = useCallback(() => lutOn(latestRef.current.editRef.current.doc, latestRef.current.pictureId), []);

  // An error said again, or none where none was, renders nothing.
  const errorsRef = useRef(errors);
  const setError = useCallback((id, code) => {
    if (errorsRef.current[id] === code) return;
    errorsRef.current = { ...errorsRef.current, [id]: code };
    setErrors(errorsRef.current);
  }, []);

  const refreshingRef = useRef(null);
  const refresh = useCallback(() => {
    if (!api.has?.("listLuts")) return Promise.resolve(null);
    if (refreshingRef.current) return refreshingRef.current; // one scan at a time
    setLoading(true);
    refreshingRef.current = (async () => {
      try {
        const listed = await api.listLuts();
        const before = cachedLibrary?.revisions;
        const had = new Set(cachedLibrary?.luts.map(({ id }) => id));
        const next = { ...listed, revisions: revisionsOf(listed.luts) };
        cachedLibrary = next;
        // A file replaced in place: its thumbnail is made again. A cell that had it asks
        // for the new one; one still waiting for it doesn't, so it is queued here.
        for (const [id, revision] of next.revisions) {
          if (!before?.has(id) || before.get(id) === revision) continue;
          thumbs.drop(id);
          retriesRef.current.delete(id);
          if (wantedRef.current.has(id) && !queueRef.current.includes(id)) queueRef.current.push(id);
        }
        pumpRef.current();
        setLibrary(next);
        // Another version of one, or one that is back as it was (a drive plugged in again).
        if (next.luts.some(({ id }) => !had.has(id) || before?.get(id) !== next.revisions.get(id))) lutsReplaced();
        return next;
      } catch (error) {
        console.warn("[lut] listing failed:", error?.message || error);
        return null;
      } finally {
        setLoading(false);
        refreshingRef.current = null;
      }
    })();
    return refreshingRef.current;
  }, [thumbs]);
  // After something was changed here: a scan that was under way, as the window came back from
  // the file dialog, can have read the folders before that.
  const rescan = useCallback(async () => {
    await refreshingRef.current;
    return refresh();
  }, [refresh]);

  // Scan when the tool is first shown in a session, and again whenever the
  // window comes back to the front while it's open: LUTs dropped into (or
  // taken out of) the library folder or an added folder in Finder show up
  // without a button to press. Also with a LUT on the photo, or on a picture
  // added to it, whatever the tool: its file may have been replaced. Imports,
  // deletions and folder changes rescan on their own.
  const scannedRef = useRef(false);
  useEffect(() => {
    if (!open) {
      scannedRef.current = false;
      // Closed: the workers' parsed tables and the text caches go too.
      releaseLutWorkers();
      grades.clear();
      return;
    }
    if (active && !scannedRef.current) {
      scannedRef.current = true;
      void refresh();
    }
  }, [open, active, refresh, grades]);
  const lutId = lut?.id || null;
  const follows = active || !!lutId;
  useEffect(() => {
    if (!open) return undefined;
    const onFocus = () => {
      if (follows || lutsIn(latestRef.current.editRef.current.doc).length) void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [open, follows, refresh]);
  // A grade read another version of a file than the library has: it is out of date.
  useEffect(() => (open ? onLutReplaced(() => { void refresh(); }) : undefined), [open, refresh]);

  // ── selection ───────────────────────────────────────────────────────────
  // A LUT settled on goes first among the recent ones; the list reorders in
  // place from the answer (no rescan). Not while choosing from Recent itself:
  // the cell would jump to the top under the pointer, and the arrow keys
  // would walk back over the same few.
  const noteUsed = useCallback(async (id, groupKey) => {
    if (!api.has?.("noteLutUsed")) return;
    const res = await api.noteLutUsed(id).catch(() => null);
    if (!Array.isArray(res?.recent) || groupKey === "recent") return;
    const rank = new Map(res.recent.map((rid, i) => [rid, i]));
    setLibrary((lib) => {
      if (!lib) return lib;
      const next = {
        ...lib,
        luts: lib.luts.map((l) => {
          const recent = rank.get(l.id) ?? -1;
          return l.recent === recent ? l : { ...l, recent };
        }),
      };
      cachedLibrary = next;
      return next;
    });
  }, []);

  // The LUT the arrow keys are on, before they have stopped: { id, groupKey, timer }.
  const browsedRef = useRef(null);
  // They have: it becomes a step, and a recent one, if it is still on (an undo made it a step
  // and took it off).
  const flushBrowse = useCallback(() => {
    const browsed = browsedRef.current;
    if (!browsed) return;
    clearTimeout(browsed.timer);
    browsedRef.current = null;
    latestRef.current.endBrowse();
    if (lutNow()?.id === browsed.id) void noteUsed(browsed.id, browsed.groupKey);
  }, [lutNow, noteUsed]);
  // The list is left: what it had on its way ends. By another photo, or as the editor closes,
  // it is dropped: the edit there is by then is not the one it was of.
  useLayoutEffect(() => {
    if (!active) return undefined;
    return () => {
      stopComparing();
      if (latestRef.current.stay === stay) {
        flushBrowse();
        return;
      }
      clearTimeout(browsedRef.current?.timer);
      browsedRef.current = null;
    };
  }, [active, stay, flushBrowse, stopComparing]);
  // The button that is held for it goes with the LUT.
  const listedLut = picture ? picture.lut : lut;
  const listedId = listedLut?.id ?? null;
  useLayoutEffect(() => {
    if (!listedId) stopComparing();
  }, [listedId, stopComparing]);

  const select = useCallback((entry, groupKey = null) => {
    flushBrowse();
    const now = lutNow();
    const { record, pictureId } = latestRef.current;
    if (!entry || now?.id === entry.id) {
      record(putOn(pictureId, null));
      return;
    }
    setCursor({ groupKey, id: entry.id });
    record(putOn(pictureId, chosen(entry, now)));
    void noteUsed(entry.id, groupKey);
  }, [lutNow, flushBrowse, noteUsed, setCursor]);

  // The arrow keys browse: each press shows the next LUT at once, but only
  // the one the user stops on becomes an undo step (and a recent one), so
  // flicking through fifty LUTs isn't fifty undos. Whatever is done before
  // that ends the run in the history, a step of its own (editHistory.browse).
  const browseTo = useCallback((entry, groupKey) => {
    setCursor({ groupKey, id: entry.id });
    latestRef.current.browse(putOn(latestRef.current.pictureId, chosen(entry, lutNow())));
    clearTimeout(browsedRef.current?.timer);
    browsedRef.current = { id: entry.id, groupKey, timer: setTimeout(flushBrowse, BROWSE_REST_MS) };
  }, [lutNow, flushBrowse, setCursor]);

  // Live while dragging (no history entry), recorded once on release. A LUT that begins to
  // show on a RAW that is still the camera's JPEG asks for the render it is graded on, as
  // opening the list does.
  const setStrength = useCallback((value, { commit = false } = {}) => {
    flushBrowse();
    const now = lutNow();
    if (!now) return;
    const { base: gradedOn, apply, record, prepareSource: ask, pictureId } = latestRef.current;
    const strength = Math.min(1, Math.max(0, value));
    if (!pictureId && gradedOn === "embedded" && now.strength === 0 && strength > 0) void ask?.();
    const make = putOn(pictureId, { ...now, strength });
    if (commit) {
      record(make);
      writePref(STRENGTH_PREF, strength);
    } else apply(make);
  }, [lutNow, flushBrowse]);

  // ── graded preview ──────────────────────────────────────────────────────
  // Again for another version of the LUT's file, too: until that grade is there, the old
  // one's stands in, as another LUT's does. And tried again once a LUT that was gone is back.
  const gradeKey = open && lutId && previewSource ? lutId : null;
  const gradeRevision = (gradeKey && library?.revisions?.get(gradeKey)) ?? null;
  const isListed = !!library?.luts?.some(({ id }) => id === gradeKey);
  const made = gradeKey ? grades.get(previewSource, { id: gradeKey, revision: gradeRevision }) : null;
  const isFailed = failed?.key === gradeKey && failed?.revision === gradeRevision && failed?.source === previewSource;
  useEffect(() => {
    setFailed(null);
    if (!gradeKey) return undefined;
    const chosen = { id: gradeKey, revision: gradeRevision };
    const isGood = () => setError(gradeKey, undefined);
    if (grades.get(previewSource, chosen)) { // from before
      isGood();
      return undefined;
    }
    let cancelled = false;
    grades.make(previewSource, chosen)
      .then(() => {
        if (cancelled) return;
        gradeLanded();
        isGood();
      }, (error) => {
        if (cancelled) return;
        setFailed({ key: gradeKey, revision: gradeRevision, source: previewSource });
        setError(gradeKey, errorCode(error));
      });
    return () => { cancelled = true; };
  }, [grades, gradeKey, gradeRevision, isListed, previewSource, setError]);
  const grading = !!gradeKey && !made && !isFailed;
  // Switching from one LUT to another keeps showing the previous grade until
  // the new one is ready (~0.1 s), rather than flashing the ungraded photo in
  // between. Only clearing the LUT, a new picture or a LUT that fails drops it.
  // A picture that is back may have been graded by an earlier version of the LUT's
  // file only, or before the library was read and that was known: by that, then.
  const lastShownRef = useRef(null);
  const lastShown = lastShownRef.current?.source === previewSource ? lastShownRef.current : null;
  const current = made ?? (grading ? lastShown ?? grades.standIn(previewSource, gradeKey) : null);
  useLayoutEffect(() => { lastShownRef.current = current; }, [current]);
  const gradedPreview = current?.canvas || null;
  const gradedId = current?.key || null;
  const gradedRevision = current?.revision ?? null;

  // ── preview composition ─────────────────────────────────────────────────
  // The preview graded at full strength, turned like the photo, for the
  // editor to mix with it at the chosen strength — the same mix the save
  // computes, so the slider costs a redraw, not a regrade.
  const gradedTransformed = current && grades.turned(current, geometry.orient);
  const strength = lut?.strength ?? 1;
  const shown = !!(lut && gradedTransformed && !(comparing && !picture) && strength > 0);

  // Is the preview under the LUT that is chosen, if any: not while that one's grade
  // is made and the last one's, or none, stands in. One that can't be made leaves the
  // photo as it is, and there is nothing to wait for.
  const gradeCurrent = strength === 0 || !grading;
  // Waits until it is (or the editor closes), for what is worked out from the photo
  // as it is seen: a frame's colours. By then it is the last LUT chosen meanwhile.
  const gradeWaitersRef = useRef(null); // resolvers; null when there is nothing to wait for
  useLayoutEffect(() => {
    if (gradeCurrent) return undefined;
    const waiters = [];
    gradeWaitersRef.current = waiters;
    return () => {
      gradeWaitersRef.current = null;
      waiters.forEach((go) => go());
    };
  }, [gradeCurrent]);
  const whenGraded = useCallback(() => new Promise((resolve) => {
    if (gradeWaitersRef.current) gradeWaitersRef.current.push(resolve);
    else resolve();
  }), []);

  // ── pictures that are about to be shown ─────────────────────────────────
  // Of a preview that is not on screen yet, or not any more. `chosen`: the document's LUT,
  // { id, strength }, or null for none.
  //   prepare(preview, chosen) → Promise: until it is graded, or can't be: it is shown as it
  //     is then, as one on screen is. Never rejects
  //   isReady(preview, chosen): whether there is nothing to prepare, or it was tried in vain,
  //     or the editor is closed
  //   gradeOf(preview, chosen, orient): that grade turned and mirrored as a geometry's
  //     `orient` says, { canvas, id, revision }, null where there is none
  //   forget(preview): the picture is let go of, and its grades with it
  const openRef = useRef(open);
  openRef.current = open;
  const prepare = useCallback(async (preview, chosen) => {
    if (!openRef.current || !chosen || chosen.strength === 0) return;
    await grades.make(preview, { id: chosen.id, revision: revisionOf(chosen.id) }).catch(() => {});
  }, [grades]);
  const isReady = useCallback((preview, chosen) => (
    !openRef.current || !chosen || chosen.strength === 0 || grades.isSettled(preview, { id: chosen.id, revision: revisionOf(chosen.id) })
  ), [grades]);
  const gradeOf = useCallback((preview, chosen, orient) => {
    const grade = chosen && grades.get(preview, { id: chosen.id, revision: revisionOf(chosen.id) });
    return grade ? { canvas: grades.turned(grade, orient), id: grade.key, revision: grade.revision } : null;
  }, [grades]);

  // ── the sharp raster ────────────────────────────────────────────────────
  // The raster over the preview, graded by the LUT the preview shows, from the
  // same file: `gradedRoi` is null until there is one, and the editor then leaves
  // the raster out. It is made after the preview's own grade, so a LUT is seen as
  // soon as before, one at a time, and not while anything moves, as the raster is
  // read back on the main thread. It is kept with the raster (its store), as the
  // preview's is with the preview.
  const [roiGrade, setRoiGrade] = useState(null); // { key, id, canvas }
  const [roiGrading, setRoiGrading] = useState(null); // the key of the raster one is being made from
  const roiFailedRef = useRef(null); // a key not to try again
  const roiWanted = roi && current ? roiGradeKey(roi.key, { id: current.key, revision: current.revision }) : null;
  const gradedRoi = roiWanted && roiGrade?.key === roiWanted ? roiGrade : null;
  // Where the crop is, by its numbers: a turn that leaves them as they are moves nothing.
  const cropKey = [geometry.crop.cx, geometry.crop.cy, geometry.crop.w, geometry.crop.h, geometry.angle].join();
  const stillSinceRef = useRef(0); // since when the same grade is seen, in the same view
  useLayoutEffect(() => {
    stillSinceRef.current = performance.now();
  }, [current, viewTransform, cropKey, strength]);
  useLayoutEffect(() => {
    if (!roiWanted) return undefined;
    const { key: id, revision } = current;
    const { store } = roi;
    const kept = store.get(roiWanted);
    if (kept) {
      setRoiGrade((was) => (was?.canvas === kept ? was : { key: roiWanted, id, canvas: kept }));
      return undefined;
    }
    // Not for a LUT on its way out, nor for the version of one whose file was replaced.
    if (id !== gradeKey || revision !== revisionOf(id) || roiGrading || roiFailedRef.current === roiWanted) return undefined;
    if (roiBusy) return undefined;
    const grade = async () => {
      const since = store.generation;
      setRoiGrading(roi.key);
      try {
        const parallel = roi.size.w * roi.size.h > ROI_ONE_WORKER_PX ? fullSizeParallelism() : 1;
        const canvas = drawnCopy(await gradeCanvas(roi.canvas, id, 1, { parallel, revision }), roi.size);
        if (revision === revisionOf(id)) store.put(roiWanted, canvas, since);
        else releaseCanvasImage(canvas);
      } catch (error) {
        if (error?.code !== "released") roiFailedRef.current = roiWanted; // the preview stays
      } finally {
        setRoiGrading(null); // and this effect finds it in the store
      }
    };
    const timer = setTimeout(grade, Math.max(0, stillSinceRef.current + ROI_SETTLE_MS - performance.now()));
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roiWanted, gradeKey, roiGrading, library, roiBusy, viewTransform, cropKey, strength]);
  // What is seen, or is about to be, and what is being graded stay in the store.
  useLayoutEffect(() => {
    roi?.store.pin(roi.key, roiWanted, roiGrading);
  }, [roi, roiWanted, roiGrading]);

  // ── save ────────────────────────────────────────────────────────────────
  // The LUT of what is saved as a full-resolution step for the save and split
  // paths: the photo (cropped, not yet framed) in, the graded copy out. Null
  // when there is nothing to grade. By the version of the LUT's file the library
  // has as the save begins, the preview's. `hash()`: the file's it is graded by, for
  // the recipe.
  const grader = useCallback((chosen) => {
    if (!chosen || !(chosen.strength > 0)) return null;
    const revision = revisionOf(chosen.id);
    const grade = (canvas) => gradeCanvas(canvas, chosen.id, chosen.strength, { parallel: fullSizeParallelism(), save: true, revision });
    return Object.assign(grade, { hash: () => hashOfGrade(chosen.id, revision) });
  }, []);
  // Which version of a LUT's file a grade of it is of, for what keeps one (Split's
  // picture, useSplitPicture): its revision as the library was last read, null where it was
  // never in it.
  const versionOf = useCallback((id) => library?.revisions?.get(id) ?? null, [library]);

  // ── thumbnails ──────────────────────────────────────────────────────────
  // The photo as the crop leaves it, ungraded, small: its layer before the LUT
  // (lutThumb.js), drawn from the preview and read back in a worker
  // (inMemoryCopy), so nothing here waits for the GPU; each LUT is applied to a
  // copy of its pixels. Kept as long as the photo is as it was, the list left
  // and opened again too (thumbStore.js), made only while it is open, for the
  // cells on screen (the panel asks through requestThumb), a few at a time.
  // None while the picture is about to be replaced (a RAW's Apple render on
  // its way): they'd be of the camera's JPEG, and thrown away in a moment.
  // Opening the tool, another picture, a turn or a mirror show at once, with
  // the crop as it is then; another crop or angle once it has been still.
  const thumbGeometry = picture ? picture.geometry : geometry;
  const thumbSource = !open || !active ? null : picture ? picture.source : baseReady ? previewSource : null;
  const thumbTurn = thumbSource ? `${thumbGeometry.orient.q}|${thumbGeometry.orient.flop}` : null;
  const thumbKey = thumbSource ? lutThumbKey(thumbSource, thumbGeometry) : null;
  const thumbNow = { source: thumbSource, turn: thumbTurn, key: thumbKey, geometry: thumbGeometry };
  const [thumbSettled, setThumbSettled] = useState(thumbNow);
  let thumbPicture = thumbSettled;
  if (thumbSettled.source !== thumbSource || thumbSettled.turn !== thumbTurn) {
    thumbPicture = thumbNow;
    setThumbSettled(thumbNow);
  }
  const stillMoving = thumbPicture.key !== thumbKey;
  useEffect(() => {
    if (!stillMoving) return undefined;
    const timer = setTimeout(() => setThumbSettled(thumbNow), THUMB_SETTLE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stillMoving, thumbSource, thumbTurn, thumbKey]);
  const thumbPlan = useMemo(() => {
    const { source, geometry: of, key } = thumbPicture;
    return source ? { key, source, plan: lutThumbPlan(source, of) } : null;
  }, [thumbPicture]);
  // Its pixels, { key, width, height, pixels }, once read: none of another picture's.
  const [thumbRead, setThumbRead] = useState(null);
  const thumbBase = thumbRead && thumbRead.key === thumbPlan?.key ? thumbRead : null;
  const isRead = !!thumbBase;
  useEffect(() => {
    if (!thumbPlan || isRead) return undefined;
    const { key, source, plan } = thumbPlan;
    let alive = true;
    const canvas = document.createElement("canvas");
    canvas.width = plan.size.w;
    canvas.height = plan.size.h;
    paint(plan, {}, canvas.getContext("2d"), { layers: false, picture: { base: source } });
    inMemoryCopy(canvas)
      .then((copy) => {
        const { width, height } = copy;
        const pixels = copy.getContext("2d", IN_MEMORY).getImageData(0, 0, width, height).data;
        releaseCanvasImage(copy);
        if (alive) setThumbRead({ key, width, height, pixels });
      }, (error) => console.warn("[useLutTool] the thumbnails' picture could not be read:", error?.message || error))
      .finally(() => releaseCanvasImage(canvas));
    return () => { alive = false; };
  }, [thumbPlan, isRead]);
  // Those of another picture go, at once. The list left keeps them; another photo doesn't, and
  // begins its own, also where its picture is the very same.
  useEffect(() => {
    if (active) thumbs.begin(thumbPlan?.key ?? null);
  }, [active, stay, thumbPlan, thumbs]);
  useEffect(() => () => {
    thumbs.begin(null);
    setThumbRead(null);
  }, [stay, thumbs]);

  const queueRef = useRef([]);
  const inFlightRef = useRef(new Set()); // { id, base, revision }
  // A LUT can be on screen twice (in Favourites and in its pack): count the
  // cells that want it, and give its place in the queue up only when none do.
  const wantedRef = useRef(new Map()); // id → cells in view with no thumbnail yet
  const pumpRef = useRef(null);
  const retriesRef = useRef(new Map()); // id → transient failures so far
  // Work outlives a render: it reads the current base through the ref, so a
  // thumbnail made for the photo before a rotation is dropped rather than
  // cached for the new one.
  const thumbBaseRef = useRef(thumbBase);
  thumbBaseRef.current = thumbBase;
  useEffect(() => {
    // A cell that had its thumbnail asks for the new one. One still waiting
    // doesn't (its observer has nothing new to say), so whatever was queued,
    // under way or asked for before there was a picture is queued here.
    queueRef.current = thumbBase ? [...wantedRef.current.keys()] : [];
    retriesRef.current = new Map();
    pumpRef.current();
  }, [thumbBase]);

  // Keeps one thumbnail per worker in flight (they're spread by LUT).
  pumpRef.current = () => {
    const limit = thumbnailConcurrency();
    while (inFlightRef.current.size < limit && queueRef.current.length) {
      const id = queueRef.current.shift();
      const base = thumbBaseRef.current;
      if (!base || thumbs.has(id)) continue;
      // Under way for the picture before, or by the file before, is no reason to skip it.
      const revision = revisionOf(id);
      if ([...inFlightRef.current].some((job) => job.id === id && job.base === base && job.revision === revision)) continue;
      const job = { id, base, revision };
      const isPast = () => base.key !== thumbs.key || revision !== revisionOf(id);
      inFlightRef.current.add(job);
      gradePixels(id, base.pixels.slice(), 1, { revision })
        .then((pixels) => {
          if (isPast()) return;
          // In memory: its JPEG is encoded of what is there, nothing read back from the GPU.
          const canvas = document.createElement("canvas");
          canvas.width = base.width;
          canvas.height = base.height;
          canvas.getContext("2d", IN_MEMORY).putImageData(new ImageData(pixels, base.width, base.height), 0, 0);
          thumbs.set(id, canvas.toDataURL("image/jpeg", 0.85));
          releaseCanvasImage(canvas);
          setError(id, undefined);
        })
        .catch((error) => {
          if (isPast()) return;
          const tries = (retriesRef.current.get(id) || 0) + 1;
          retriesRef.current.set(id, tries);
          if (isLutFault(error) || tries >= 3) {
            // The file itself is at fault (or it keeps failing): say so.
            thumbs.set(id, null);
            setError(id, errorCode(error));
          } else {
            queueRef.current.push(id); // a hiccup: try again
          }
        })
        .finally(() => {
          inFlightRef.current.delete(job);
          pumpRef.current();
        });
    }
  };

  const requestThumb = useCallback((id) => {
    wantedRef.current.set(id, (wantedRef.current.get(id) || 0) + 1);
    if (!thumbBaseRef.current || thumbs.has(id) || queueRef.current.includes(id)) return;
    queueRef.current.push(id);
    pumpRef.current();
  }, [thumbs]);
  const cancelThumb = useCallback((id) => {
    const left = Math.max(0, (wantedRef.current.get(id) || 0) - 1);
    if (left) {
      wantedRef.current.set(id, left);
      return;
    }
    wantedRef.current.delete(id);
    queueRef.current = queueRef.current.filter((x) => x !== id);
  }, []);

  // ── library actions ─────────────────────────────────────────────────────
  // `asked`: the photo it was asked for on (`stay`).
  const afterImport = useCallback(async (res, asked) => {
    if (!res || res.canceled) return;
    const imported = res.imported?.length || 0;
    const duplicates = res.duplicates?.length || 0;
    const failed = res.failed || [];
    const next = await rescan();
    // Select what was just brought in (or the copy already there), on that photo alone. One
    // that is on stays: selected again it would be taken off.
    const firstId = res.imported?.[0] || res.duplicates?.[0];
    const entry = next?.luts?.find((l) => l.id === firstId);
    if (entry && (imported + duplicates) === 1 && latestRef.current.stay === asked && lutNow()?.id !== entry.id) select(entry);
    const parts = [];
    if (imported) parts.push(t("importedCount", { count: imported }));
    if (duplicates) parts.push(t("duplicateCount", { count: duplicates }));
    if (failed.length) parts.push(t("failedCount", { count: failed.length }));
    pushToast?.({
      title: imported || duplicates ? t("importDone") : t("importNothing"),
      message: [parts.join(" · "), failed.slice(0, 3).map((f) => `${f.name}: ${t(`errors.${f.error}`, { defaultValue: f.error })}`).join("\n")]
        .filter(Boolean).join("\n"),
      tone: failed.length && !imported && !duplicates ? "error" : undefined,
      ttl: failed.length ? 9000 : 4000,
    });
  }, [lutNow, rescan, select, pushToast, t]);

  const importPaths = useCallback(async (paths) => {
    if (!api.has?.("importLuts")) return;
    const { stay: asked } = latestRef.current;
    setImporting(true);
    try {
      await afterImport(await api.importLuts(paths || null), asked);
    } finally {
      setImporting(false);
    }
  }, [afterImport]);

  const addFolder = useCallback(async () => {
    const res = await api.addLutFolder(null);
    if (res?.error) {
      pushToast?.({ title: t(`errors.${res.error}`, { defaultValue: res.error }), tone: "error", ttl: 6000 });
      return;
    }
    if (!res?.canceled) await rescan();
  }, [rescan, pushToast, t]);

  // An added folder that can't be read (moved, renamed, its drive away):
  // point at where it is now, or stop reading it. Neither touches a file.
  const relocateFolder = useCallback(async (oldPath) => {
    const res = await api.addLutFolder(null);
    if (res?.error) {
      pushToast?.({ title: t(`errors.${res.error}`, { defaultValue: res.error }), tone: "error", ttl: 6000 });
      return;
    }
    if (res?.canceled) return;
    if (res?.folder && res.folder !== oldPath) await api.removeLutFolder(oldPath);
    await rescan();
  }, [rescan, pushToast, t]);

  const removeFolder = useCallback(async (folderPath) => {
    await api.removeLutFolder(folderPath);
    await rescan();
  }, [rescan]);

  const setLogMark = useCallback(async (entry, isLog) => {
    // Back to the guess when the mark would say what the guess says.
    const mark = isLog === !!entry.logGuess ? null : (isLog ? "log" : "normal");
    await api.setLutLogMark(entry.id, mark);
    await rescan();
  }, [rescan]);

  const trash = useCallback(async (entry) => {
    const ok = await confirm({
      title: t("trashTitle"),
      message: t("trashMessage", { name: entry.name }),
      confirmLabel: t("trashConfirm"),
      cancelLabel: t("cancel"),
      danger: true,
    });
    if (!ok) return;
    const res = await api.trashLut(entry.id);
    if (res?.error) {
      pushToast?.({ title: t("trashFailed"), message: res.message || res.error, tone: "error", ttl: 6000 });
      return;
    }
    forgetLut(entry.id);
    grades.forgetLut(entry.id);
    trashed.set(entry.id, (trashed.get(entry.id) ?? 0) + 1);
    // Its file is gone, and nothing with it can be saved: it is taken off the photo and every
    // picture that has it, whichever the list is of, in one step.
    flushBrowse();
    const { editRef: { current: { doc: edited } }, record: asStep } = latestRef.current;
    if (lutsIn(edited).some(({ lut: { id } }) => id === entry.id)) asStep((doc, { head }) => withoutLut(doc, entry.id, head));
    await rescan();
  }, [grades, rescan, flushBrowse, pushToast, t]);

  const toggleFavorite = useCallback(async (entry) => {
    const res = await api.setLutFavorite(entry.id, !entry.favorite).catch(() => null);
    if (!res?.ok) return;
    setLibrary((lib) => {
      if (!lib) return lib;
      const next = { ...lib, luts: lib.luts.map((l) => (l.id === entry.id ? { ...l, favorite: res.favorite } : l)) };
      cachedLibrary = next;
      return next;
    });
  }, []);

  // ── view: what the list shows, and how big ──────────────────────────────
  // A per-person convenience, so the browser keeps it (not the history, not
  // the settings file).
  const [view, setViewState] = useState(readView);
  const setView = useCallback((patch) => {
    setViewState((v) => {
      const next = { ...v, ...patch };
      try { localStorage.setItem(VIEW_KEY, JSON.stringify(next)); } catch { /* private mode: not remembered */ }
      return next;
    });
  }, []);

  // ── list for the panel ──────────────────────────────────────────────────
  // Favourites and Recent come first (when the filter is All), then each pack
  // and folder. A LUT may therefore show twice: in Favourites and in its pack.
  const groups = useMemo(() => {
    const luts = library?.luts || [];
    const q = query.trim().toLowerCase();
    const shown = luts.filter((l) => (!view.hideLog || !l.log)
      && (view.filter !== "favorites" || l.favorite)
      && (!q || l.name.toLowerCase().includes(q) || l.group.toLowerCase().includes(q)));
    const out = [];
    if (view.filter === "all") {
      const favs = shown.filter((l) => l.favorite);
      if (favs.length) out.push({ key: "favorites", special: "favorites", luts: favs });
      const recent = shown.filter((l) => l.recent >= 0).sort((a, b) => a.recent - b.recent);
      if (recent.length) out.push({ key: "recent", special: "recent", luts: recent });
    }
    let current = null;
    for (const l of shown) {
      const key = `${l.source}|${l.root}|${l.group}`;
      if (!current || current.key !== key) {
        current = { key, title: l.group, source: l.source, root: l.root, luts: [] };
        out.push(current);
      }
      current.luts.push(l);
    }
    return out;
  }, [library, query, view.filter, view.hideLog]);
  // One group opened or shut; without a key all of them: opened where every one is shut.
  const toggleCollapsed = useCallback((key = null) => setList((l) => {
    const next = new Set(l.collapsed);
    if (key !== null) {
      if (!next.delete(key)) next.add(key);
      return { ...l, collapsed: next };
    }
    const keys = groups.map((g) => g.key);
    return { ...l, collapsed: new Set(keys.every((k) => next.has(k)) ? [] : keys) };
  }), [groups]);

  // Why the LUT that is on can't be applied: a code of the errors', "missing" also where it was
  // moved or deleted in Finder since (the library is read again as the window comes back); null
  // where it can. Said before a save fails.
  const entry = listedId ? library?.luts.find((l) => l.id === listedId) : null;
  const isGone = !!listedId && !!library && !loading && !entry;
  const fault = listedId ? (isGone ? "missing" : errors[listedId] || entry?.error || null) : null;

  return {
    lut: listedLut, library, loading, importing, query, setQuery, groups, collapsed, toggleCollapsed, scrollTop, errors, fault,
    refresh, select, browseTo, flushBrowse, cursor, setStrength, importPaths, addFolder, relocateFolder, removeFolder,
    setLogMark, toggleFavorite, trash, view, setView,
    gradedPreview, gradedId, gradedRevision, grading, comparing, setComparing, stopComparing,
    gradedTransformed, shown, strength, base, grader, versionOf,
    gradedRoi, gradeCurrent, whenGraded,
    prepare, isReady, gradeOf, forget: grades.forget,
    requestThumb, cancelThumb, thumbs, thumbAspect: thumbPlan ? thumbPlan.plan.size.w / thumbPlan.plan.size.h : 1,
  };
}

const VIEW_KEY = "afterframe.lut.view";
const VIEW_DEFAULT = { filter: "all", hideLog: false, columns: 3 };
function readView() {
  try {
    const stored = JSON.parse(localStorage.getItem(VIEW_KEY) || "null");
    return {
      filter: stored?.filter === "favorites" ? "favorites" : "all",
      hideLog: stored?.hideLog === true,
      columns: stored?.columns === 2 ? 2 : 3,
    };
  } catch {
    return { ...VIEW_DEFAULT };
  }
}
