// The editor's LUT tool (docs/lut-plan.md §4): the library list, the chosen
// LUT and its strength (in the editor history, editorState.lut), the graded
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

// A crop or an angle still moving under the open tool (an undo or redo, held down)
// has the thumbnails made again once it has been still this long.
const THUMB_SETTLE_MS = 200;
// A LUT the arrow keys only pass has its preview made, but not its copy of the
// sharp raster: that one is made once the preview has been there this long, and
// the view, the crop and the strength have been still for as long.
const ROI_SETTLE_MS = 150;
const ROI_ONE_WORKER_PX = 4e6; // a larger one is graded by as many as a save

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

// `base` and `baseReady` come from useLutSource (what the LUT grades, and
// whether that picture is on screen yet); `discreteRotationDeg`, `flipX`
// and `flipY` turn the graded preview like the photo, and with `freeAngle` and
// `normalizedCrop` the thumbnails too; `roi` is the sharp raster laid over the
// preview, if there is one (useRoiRaster), and is not graded while the pointer
// holds the view or the crop (`roiBusy`) nor while the view moves (`viewTransform`).
export function useLutTool({
  open, active, previewSource, editorStateRef, lut,
  base = null, baseReady = true, discreteRotationDeg = 0, flipX = false, flipY = false,
  freeAngle = 0, normalizedCrop = null, roi = null, roiBusy = false, viewTransform = null,
  apply, record, pushToast,
}) {
  const { t } = useTranslation("lut");
  const [library, setLibrary] = useState(cachedLibrary);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [query, setQuery] = useState("");
  const [errors, setErrors] = useState({}); // id → code
  const [grades] = useState(() => createGradedPreviews((preview, { id, revision }) => gradeCanvas(preview, id, 1, { revision })));
  const [, gradeLanded] = useReducer((count) => count + 1, 0);
  const [failed, setFailed] = useState(null); // { key, revision, source }: the grade that could not be made
  const [comparing, setComparing] = useState(false);
  const [thumbVersion, setThumbVersion] = useState(0);
  const thumbsRef = useRef(new Map()); // id → JPEG data URL (null: the LUT is broken), for thumbBase

  const refreshingRef = useRef(null);
  const refresh = useCallback(() => {
    if (!api.has?.("listLuts")) return Promise.resolve(null);
    if (refreshingRef.current) return refreshingRef.current; // one scan at a time
    setLoading(true);
    refreshingRef.current = (async () => {
      try {
        const listed = await api.listLuts();
        const before = cachedLibrary?.revisions;
        const next = { ...listed, revisions: revisionsOf(listed.luts) };
        cachedLibrary = next;
        // A file replaced in place: its thumbnail is made again. A cell that had it asks
        // for the new one; one still waiting for it doesn't, so it is queued here.
        for (const [id, revision] of next.revisions) {
          if (!before?.has(id) || before.get(id) === revision) continue;
          thumbsRef.current.delete(id);
          retriesRef.current.delete(id);
          if (wantedRef.current.has(id) && !queueRef.current.includes(id)) queueRef.current.push(id);
        }
        pumpRef.current();
        setLibrary(next);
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
  }, []);

  // Scan when the tool is first shown in a session, and again whenever the
  // window comes back to the front while it's open: LUTs dropped into (or
  // taken out of) the library folder or an added folder in Finder show up
  // without a button to press. Also with a LUT on the photo, whatever the
  // tool: its file may have been replaced. Imports, deletions and folder
  // changes rescan on their own.
  const scannedRef = useRef(false);
  useEffect(() => {
    if (!open) {
      scannedRef.current = false;
      clearTimeout(stepCommitRef.current);
      setCursor(null);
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
  const follows = open && (active || !!lutId);
  useEffect(() => {
    if (!follows) return undefined;
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [follows, refresh]);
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
      const next = { ...lib, luts: lib.luts.map((l) => ({ ...l, recent: rank.has(l.id) ? rank.get(l.id) : -1 })) };
      cachedLibrary = next;
      return next;
    });
  }, []);

  // Which cell the keyboard moves from: a LUT can sit in Favourites or Recent
  // as well as in its own group, so the id alone is not a place.
  const [cursor, setCursor] = useState(null); // { groupKey, id }
  const stepCommitRef = useRef(null);

  const select = useCallback((entry, groupKey = null) => {
    clearTimeout(stepCommitRef.current);
    const s = editorStateRef.current;
    if (!entry || s.lut?.id === entry.id) {
      record({ ...s, lut: null });
      return;
    }
    setCursor({ groupKey, id: entry.id });
    record({ ...s, lut: { id: entry.id, name: entry.name, strength: startStrength(s.lut) } });
    void noteUsed(entry.id, groupKey);
  }, [editorStateRef, record, noteUsed]);

  // The arrow keys browse: each press shows the next LUT at once, but only
  // the one the user stops on becomes an undo step (and a recent one), so
  // flicking through fifty LUTs isn't fifty undos.
  const browseTo = useCallback((entry, groupKey) => {
    const s = editorStateRef.current;
    setCursor({ groupKey, id: entry.id });
    apply({ ...s, lut: { id: entry.id, name: entry.name, strength: startStrength(s.lut) } });
    clearTimeout(stepCommitRef.current);
    stepCommitRef.current = setTimeout(() => {
      record(editorStateRef.current);
      void noteUsed(entry.id, groupKey);
    }, 700);
  }, [editorStateRef, apply, record, noteUsed]);
  useEffect(() => () => clearTimeout(stepCommitRef.current), []);

  // Live while dragging (no history entry), recorded once on release.
  const setStrength = useCallback((value, { commit = false } = {}) => {
    const s = editorStateRef.current;
    if (!s.lut) return;
    const next = { ...s, lut: { ...s.lut, strength: Math.min(1, Math.max(0, value)) } };
    if (commit) {
      record(next);
      writePref(STRENGTH_PREF, next.lut.strength);
    } else apply(next);
  }, [editorStateRef, apply, record]);

  // ── graded preview ──────────────────────────────────────────────────────
  // Again for another version of the LUT's file, too: until that grade is there, the old
  // one's stands in, as another LUT's does.
  const gradeKey = open && lutId && previewSource ? lutId : null;
  const gradeRevision = (gradeKey && library?.revisions?.get(gradeKey)) ?? null;
  const made = gradeKey ? grades.get(previewSource, { id: gradeKey, revision: gradeRevision }) : null;
  const isFailed = failed?.key === gradeKey && failed?.revision === gradeRevision && failed?.source === previewSource;
  useEffect(() => {
    setFailed(null);
    if (!gradeKey) return undefined;
    const chosen = { id: gradeKey, revision: gradeRevision };
    const isGood = () => setErrors((e) => (e[gradeKey] ? { ...e, [gradeKey]: undefined } : e));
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
        setErrors((e) => ({ ...e, [gradeKey]: errorCode(error) }));
      });
    return () => { cancelled = true; };
  }, [grades, gradeKey, gradeRevision, previewSource]);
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
  const gradedTransformed = current && grades.turned(current, { discreteRotationDeg, flipX, flipY });
  const strength = lut?.strength ?? 1;
  const shown = !!(lut && gradedTransformed && !comparing && strength > 0);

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
  //   prepare(preview, chosen) → Promise<boolean>: until it is graded, or false where it
  //     can't be: it is shown as it is then, as one on screen is. False too once the editor
  //     is closed. Never rejects
  //   isReady(preview, chosen): whether there is nothing to prepare, or it was tried in vain,
  //     or the editor is closed
  //   gradeOf(preview, chosen, { discreteRotationDeg, flipX, flipY }): that grade turned
  //     and mirrored, { canvas, id, revision }, null where there is none
  //   forget(preview): the picture is let go of, and its grades with it
  const openRef = useRef(open);
  openRef.current = open;
  const prepare = useCallback(async (preview, chosen) => {
    if (!openRef.current) return false;
    if (!chosen || chosen.strength === 0) return true;
    const asked = { id: chosen.id, revision: revisionOf(chosen.id) };
    await grades.make(preview, asked).catch(() => {});
    return !!grades.get(preview, asked);
  }, [grades]);
  const isReady = useCallback((preview, chosen) => (
    !openRef.current || !chosen || chosen.strength === 0 || grades.isSettled(preview, { id: chosen.id, revision: revisionOf(chosen.id) })
  ), [grades]);
  const gradeOf = useCallback((preview, chosen, turn) => {
    const grade = chosen && grades.get(preview, { id: chosen.id, revision: revisionOf(chosen.id) });
    return grade ? { canvas: grades.turned(grade, turn), id: grade.key, revision: grade.revision } : null;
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
  const stillSinceRef = useRef(0); // since when the same grade is seen, in the same view
  useLayoutEffect(() => {
    stillSinceRef.current = performance.now();
  }, [current, viewTransform, normalizedCrop, strength]);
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
  }, [roiWanted, gradeKey, roiGrading, library, roiBusy, viewTransform, normalizedCrop, strength]);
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
  // Which version of a LUT's file a grade of it is of, for what keeps one (the split tool's
  // picture, useSplitPicture): its revision as the library was last read, null where it was
  // never in it.
  const versionOf = useCallback((id) => library?.revisions?.get(id) ?? null, [library]);

  // ── thumbnails ──────────────────────────────────────────────────────────
  // The photo as the crop leaves it, ungraded, small: its layer before the LUT
  // (lutThumb.js), drawn from the preview and read back in a worker
  // (inMemoryCopy), so nothing here waits for the GPU; each LUT is applied to a
  // copy of its pixels. Cached per photo state, made only for the
  // cells on screen (the panel asks through requestThumb), a few at a time.
  // None while the picture is about to be replaced (a RAW's Apple render on
  // its way): they'd be of the camera's JPEG, and thrown away in a moment.
  // Opening the tool, another picture, a turn or a mirror show at once, with
  // the crop as it is then; another crop or angle once it has been still.
  const thumbSource = open && active && baseReady ? previewSource : null;
  const thumbTurn = thumbSource ? `${discreteRotationDeg}|${flipX}|${flipY}` : null;
  const thumbGeometry = { quarterTurns: discreteRotationDeg / 90, flipX, flipY, freeAngle, normalizedCrop };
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
    const { source, geometry, key } = thumbPicture;
    return source ? { key, source, plan: lutThumbPlan(source, geometry) } : null;
  }, [thumbPicture]);
  // Its pixels, { key, width, height, pixels }, once read: none of another picture's.
  const [thumbRead, setThumbRead] = useState(null);
  useEffect(() => {
    if (!thumbPlan) return undefined;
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
  }, [thumbPlan]);
  const thumbBase = thumbRead && thumbRead.key === thumbPlan?.key ? thumbRead : null;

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
    thumbsRef.current = new Map();
    // A cell that had its thumbnail asks for the new one. One still waiting
    // doesn't (its observer has nothing new to say), so whatever was queued,
    // under way or asked for before there was a picture is queued here.
    queueRef.current = thumbBase ? [...wantedRef.current.keys()] : [];
    retriesRef.current = new Map();
    setThumbVersion((v) => v + 1);
    pumpRef.current();
  }, [thumbBase]);

  // Keeps one thumbnail per worker in flight (they're spread by LUT).
  pumpRef.current = () => {
    const limit = thumbnailConcurrency();
    while (inFlightRef.current.size < limit && queueRef.current.length) {
      const id = queueRef.current.shift();
      const base = thumbBaseRef.current;
      if (!base || thumbsRef.current.has(id)) continue;
      // Under way for the picture before, or by the file before, is no reason to skip it.
      const revision = revisionOf(id);
      if ([...inFlightRef.current].some((job) => job.id === id && job.base === base && job.revision === revision)) continue;
      const job = { id, base, revision };
      const isPast = () => base !== thumbBaseRef.current || revision !== revisionOf(id);
      inFlightRef.current.add(job);
      gradePixels(id, base.pixels.slice(), 1, { revision })
        .then((pixels) => {
          if (isPast()) return;
          // In memory: its JPEG is encoded of what is there, nothing read back from the GPU.
          const canvas = document.createElement("canvas");
          canvas.width = base.width;
          canvas.height = base.height;
          canvas.getContext("2d", IN_MEMORY).putImageData(new ImageData(pixels, base.width, base.height), 0, 0);
          thumbsRef.current.set(id, canvas.toDataURL("image/jpeg", 0.85));
          releaseCanvasImage(canvas);
          setErrors((e) => (e[id] ? { ...e, [id]: undefined } : e));
        })
        .catch((error) => {
          if (isPast()) return;
          const tries = (retriesRef.current.get(id) || 0) + 1;
          retriesRef.current.set(id, tries);
          if (isLutFault(error) || tries >= 3) {
            // The file itself is at fault (or it keeps failing): say so.
            thumbsRef.current.set(id, null);
            setErrors((e) => ({ ...e, [id]: errorCode(error) }));
          } else {
            queueRef.current.push(id); // a hiccup: try again
          }
        })
        .finally(() => {
          inFlightRef.current.delete(job);
          setThumbVersion((v) => v + 1);
          pumpRef.current();
        });
    }
  };

  const requestThumb = useCallback((id) => {
    wantedRef.current.set(id, (wantedRef.current.get(id) || 0) + 1);
    if (!thumbBaseRef.current || thumbsRef.current.has(id) || queueRef.current.includes(id)) return;
    queueRef.current.push(id);
    pumpRef.current();
  }, []);
  const cancelThumb = useCallback((id) => {
    const left = Math.max(0, (wantedRef.current.get(id) || 0) - 1);
    if (left) {
      wantedRef.current.set(id, left);
      return;
    }
    wantedRef.current.delete(id);
    queueRef.current = queueRef.current.filter((x) => x !== id);
  }, []);
  const thumbFor = useCallback((id) => thumbsRef.current.get(id), []);

  // ── library actions ─────────────────────────────────────────────────────
  const afterImport = useCallback(async (res) => {
    if (!res || res.canceled) return;
    const imported = res.imported?.length || 0;
    const duplicates = res.duplicates?.length || 0;
    const failed = res.failed || [];
    const next = await refresh();
    // Select what was just brought in (or the copy already there).
    const firstId = res.imported?.[0] || res.duplicates?.[0];
    const entry = next?.luts?.find((l) => l.id === firstId);
    if (entry && (imported + duplicates) === 1) select(entry);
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
  }, [refresh, select, pushToast, t]);

  const importPaths = useCallback(async (paths) => {
    if (!api.has?.("importLuts")) return;
    setImporting(true);
    try {
      await afterImport(await api.importLuts(paths || null));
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
    if (!res?.canceled) await refresh();
  }, [refresh, pushToast, t]);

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
    await refresh();
  }, [refresh, pushToast, t]);

  const removeFolder = useCallback(async (folderPath) => {
    await api.removeLutFolder(folderPath);
    await refresh();
  }, [refresh]);

  const setLogMark = useCallback(async (entry, isLog) => {
    // Back to the guess when the mark would say what the guess says.
    const mark = isLog === !!entry.logGuess ? null : (isLog ? "log" : "normal");
    await api.setLutLogMark(entry.id, mark);
    await refresh();
  }, [refresh]);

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
    if (editorStateRef.current.lut?.id === entry.id) select(null);
    await refresh();
  }, [editorStateRef, grades, refresh, select, pushToast, t]);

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

  return {
    library, loading, importing, query, setQuery, groups, errors,
    refresh, select, browseTo, cursor, setStrength, importPaths, addFolder, relocateFolder, removeFolder,
    setLogMark, toggleFavorite, trash, view, setView,
    gradedPreview, gradedId, gradedRevision, grading, comparing, setComparing,
    gradedTransformed, shown, strength, base, grader, versionOf,
    gradedRoi, gradeCurrent, whenGraded,
    prepare, isReady, gradeOf, forget: grades.forget,
    requestThumb, cancelThumb, thumbFor, thumbVersion, thumbAspect: thumbPlan ? thumbPlan.plan.size.w / thumbPlan.plan.size.h : 1,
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
