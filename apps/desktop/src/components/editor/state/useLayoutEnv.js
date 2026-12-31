// What the edit's document is laid out with besides itself (doc/layout.js's `env`), and
// the layout of its frame, with the colours the app gives it (doc/frameColors.js). Laid
// out while the editor is open, where the artboard has anything on it but the photo;
// nothing of it is held once nothing is. The edit's history lays its document out with
// the same env (useEditDocument), and that layout is the one waited for and read pixels
// for here: the edit is laid out once. The test backdoor lays a template out on a
// document of its own (tryOn) to hold it against the frame today's tools make.
//
// Nothing of it is in a document. The env's `version` goes up when anything of it would
// answer otherwise (a picture came, the pixels under a frame's text were read, fonts
// loaded, the EXIF, the profile or the logos came or changed), and that is no edit and
// no step.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { nextTask } from "../../../utils/nextTask";
import { naturalSize } from "../doc/bindings";
import { layOutColoured } from "../doc/boardLayout";
import { boardOf } from "../doc/commands";
import { needsResources, resolveArtboard } from "../doc/layout";
import { sampledBoard } from "../doc/sampledBoard";
import { fontLoaded } from "../fontFaces";
import { labelledExif } from "../render/brandLogos";
import { getSourceDimensions } from "../render/canvasHelpers";
import { createSampleBase } from "../render/sampleBase";
import { measureTextWidthDOM } from "../textState";
import { envOf } from "./frameEnv";
import { createLayoutEnv } from "./layoutEnv";
import { loadedFonts, useFrameResources } from "./useFrameResources";

// How long settle() waits, as a save does (doc/frameResources.js).
const SETTLE_LIMIT_MS = 10_000;

const NOTHING = Promise.resolve();

// What to wait for until the logos read are the ones laid out; null when they are.
const untilShown = (at, holdingRef) => (at.logos === at.resources.logos ? null : holdingRef.current ?? NOTHING);

// The source of the photo the artboard hugs.
function sidOf(doc) {
  const { driver, children } = boardOf(doc);
  return children.find((node) => node.id === driver)?.source?.sid ?? null;
}

/**
 * @param {object} options
 *   open, item, itemKey: the editor's, and the photo it has
 *   active: the frame's panels are at hand (useFrameResources)
 *   doc: the edit's document as it is now
 *   sourceImage: the picture the edit is of, whose size a document is exported at
 *   sids: the versions of the photo the edit's document may come to show (its sources, and
 *     those of its history), besides the one it does. They have the photo's own EXIF: a
 *     document that goes to one of them is laid out at once with what its frame says
 *   sizes: { [sid]: { w, h } }, the size of the picture each of them is shown with;
 *     `sourceImage`'s for the one there is, where it has none here
 *   blobs: the edit's blob store
 *   pictures: the pictures its stickers are drawn from (useStickerImageCache): the size of one
 *     (pictureSize) is that of the same
 *   plain: usePlainLayer's, the photo as it is seen; whenGraded: useLutTool's
 *   envRef: { current }, set to `env` as soon as it is known in a render: the edit's
 *     history lays its document out with it (useEditDocument)
 *   layoutOf(doc): the history's layout of the edit's document, with its colours, without
 *     what is attached to the photo (useEditDocument's `layout`). Without it, the edit is
 *     laid out here
 * @returns {object}
 *   resources: useFrameResources's, for the frame's panels
 *   needed: something is laid out; doc, layout, missing: that, its layout (null when
 *     nothing is), and what it did without (doc/frameResources.js)
 *   env: what it was laid out with (null when nothing is)
 *   measure: env.measure, also while nothing is laid out: what is put on the artboard is
 *     pinned by the widths it will be laid out with
 *   fonts: how many times fonts have loaded, after which `measure` answers otherwise.
 *     Rendered again when it goes up, also while nothing is laid out
 *   measured(): how many widths were asked of the DOM so far
 *   settle({ limit, isWanted, isLet }) → Promise<boolean>: until what is laid out is as it will
 *     be (everything it needs come, or failed, and laid out with), true; false when that
 *     took longer than `limit` ms, it is not wanted any more, or something failed of an
 *     error that isLet(error) is false of (by default none is)
 *   prepare(make, { limit, isWanted }) → Promise<{ exif, pictures, env } | null>: until what a
 *     command makes of the edit can be drawn whole (prepare's own comment)
 *   readPhoto({ limit, isWanted }) → Promise<boolean>: until the photo as it is seen is
 *     read, for a background made from it that is about to be put on (readPhoto's comment)
 *   tryOn(make): for the tests, `make(doc, exif)` is laid out in place of the edit's
 *     document, a document made of it and the photo's EXIF; null, the edit's again. Until
 *     another photo is opened, or this one again
 *   tried: the `make` laid out, if one is
 */
export function useLayoutEnv({
  open, item, itemKey, active, doc, sourceImage, sids = [], sizes = {}, blobs = null, pictures, plain, whenGraded, envRef = null, layoutOf = null,
}) {
  // Another photo, and the same one opened again: nothing is known of it. The editor
  // stays mounted while it is closed, so a time it is open is counted.
  const photoKey = open ? itemKey ?? null : null;
  const visitRef = useRef({ photoKey, count: 0 });
  if (visitRef.current.photoKey !== photoKey) visitRef.current = { photoKey, count: visitRef.current.count + 1 };
  const visit = visitRef.current.count;
  const [tried, setTried] = useState(null); // { make, visit }
  // One of an earlier visit is let go of: what it was made with is that visit's.
  if (tried && tried.visit !== visit) setTried(null);
  const trying = tried && tried.visit === visit ? tried : null;
  // The edit's document stays as it was while the editor is closed: nothing is laid out then.
  const own = open && boardOf(doc).children.length > 1;
  const needed = !!trying || own;

  const resources = useFrameResources({ active, needed, item, photoKey, blobs, pictures });
  const { exif, exifKey, profile, logos: read, frame } = resources;
  const [store] = useState(() => createLayoutEnv({ dom: measureTextWidthDOM, isLoaded: fontLoaded }));
  const [samples] = useState(() => createSampleBase({ onChange: () => store.touch() }));

  // The logos a frame is laid out with. Read again (a brand given another logo), they are
  // once the pictures they draw with have come: until then the logo there is drawn, as it
  // always was, not none.
  const [shown, setShown] = useState(() => ({ logos: read, read }));
  let now = shown;
  if (now.read !== read) {
    now = { logos: now.logos ?? read, read };
    setShown(now);
  }
  const { logos } = now;

  const labelled = useMemo(() => labelledExif(exif, logos), [exifKey, logos]); // eslint-disable-line react-hooks/exhaustive-deps
  const laidOf = (exifAs) => (trying ? trying.make(doc, exifAs) : own ? doc : null);
  const laid = useMemo(() => laidOf(labelled), [trying, own, doc, labelled]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── The env ────────────────────────────────────────────────────────────────
  const sid = sidOf(laid ?? doc);
  const { width: w, height: h } = getSourceDimensions(sourceImage);
  const all = sid ? [...new Set([...sids, sid])] : [];
  const sized = Object.fromEntries(all.map((of) => [of, sizes[of] ?? (of === sid ? { w, h } : null)]));
  // In a colour that was chosen it is another picture: until that has come, it is drawn as it
  // was, and not gone from the frame with every step of a drag in the picker. One that can't be
  // had in that colour is not there, as any that can't be had.
  const drawnLogos = useMemo(() => new Map(), [frame]); // eslint-disable-line react-hooks/exhaustive-deps
  const logoImage = useCallback((need) => {
    const image = frame.get("logos", need);
    const mark = need.variant ? `${need.brandId}:${need.variant.id}` : `mine:${need.id}`;
    if (image) drawnLogos.set(mark, image);
    return image ?? (need.own && !frame.failed("logos", need) ? drawnLogos.get(mark) ?? null : null);
  }, [frame, drawnLogos]);
  const logoError = useCallback((need) => frame.failed("logos", need), [frame]);
  const pictureSize = useCallback((source) => naturalSize(frame.get("stickers", source)), [frame]);
  const partsWith = (registry, exifAs) => envOf({
    sizes: sized, exif, labelled: exifAs, profile, logos: registry, logoImage, logoError, pictureSize, samples,
  });
  const parts = useMemo(() => partsWith(logos, labelled), [JSON.stringify(sized), labelled, profile, logos, logoImage, logoError, pictureSize, samples]); // eslint-disable-line react-hooks/exhaustive-deps

  // A picture came, or a font a text is in (every width measured before its font had is
  // measured again). Fonts that nobody waited for are told by the page, later. One that
  // was waited for is told by both: the widths are forgotten once for each face that
  // loaded.
  const facesRef = useRef(null);
  const fontsLoaded = useCallback(() => {
    const faces = loadedFonts();
    if (faces === facesRef.current) return false;
    facesRef.current = faces;
    store.fontsLoaded();
    return true;
  }, [store]);
  useEffect(() => resources.subscribe((kinds) => {
    if (kinds.has("fonts") && fontsLoaded()) return;
    if ([...kinds].some((kind) => kind !== "fonts")) store.touch();
  }), [resources.subscribe, store, fontsLoaded]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const fonts = typeof document !== "undefined" ? document.fonts : null;
    if (!fonts?.addEventListener) return undefined;
    const loaded = () => fontsLoaded();
    fonts.addEventListener("loadingdone", loaded);
    return () => fonts.removeEventListener("loadingdone", loaded);
  }, [fontsLoaded]);

  // Rendered again with it only while something is laid out. Of the parts of this render,
  // so that nothing is laid out with those of the last.
  const env = useSyncExternalStore(store.subscribe, () => (needed ? store.envWith(parts) : null));
  // And for fonts that loaded while nothing is: what is attached to the photo is off the
  // artboard or not by its words' widths (useEditDocument's offBoard, which Overwrite is
  // enabled by).
  const fonts = useSyncExternalStore(store.subscribe, () => store.fonts);
  if (envRef) envRef.current = env;
  // Nor are they held once nothing is: they have the last photo's pictures.
  useEffect(() => {
    if (!needed) store.envWith({});
  }, [needed, store]);

  // ── The layout ─────────────────────────────────────────────────────────────
  // The edit's is the history's, the same object over a drag of what is attached to the
  // photo or of a LUT's slider. What it did without (doc/frameResources.js) is known of one
  // laid out here only: settle() lays the edit out on the side for it.
  const made = useMemo(() => {
    if (!laid || !env) return null;
    if (!trying && layoutOf) return { layout: layoutOf(laid), missing: null };
    const { made: layout, missing } = frame.during(() => layOutColoured(laid, env));
    return { layout, missing };
  }, [laid, env, frame, trying, layoutOf]);
  const layout = made?.layout ?? null;

  // What it needs and nobody has asked for yet (a font) is asked for.
  useEffect(() => {
    if (made) frame.pending(needsResources(laid, env), made.missing ?? []);
  }, [frame, laid, env, made]);

  // The pixels under its text, read once the edit is still, of the photo as it is seen
  // under its LUT: until that is, what was read last. The colours given have no say in
  // what is under them. What is drawn of the board is of the layout alone (the photo's
  // style and what is visible are parts of it): it is not drawn again for a drag of what
  // is attached to the photo.
  const { ready: plainReady, key: plainKey, draw: cut } = plain;
  const board = useMemo(() => layout && sampledBoard(laid, layout), [layout]); // eslint-disable-line react-hooks/exhaustive-deps
  const sampledPhotoRef = useRef(null);
  useLayoutEffect(() => {
    if (sampledPhotoRef.current !== photoKey) {
      samples.clear();
      sampledPhotoRef.current = photoKey;
    }
    if (!layout) {
      samples.update(null);
      return;
    }
    if (!plainReady) return;
    samples.update(board && { board, photoKey: plainKey, cut });
  }, [samples, photoKey, layout, board, plainReady, plainKey, cut]);
  useEffect(() => () => samples.clear(), [samples]);

  // The logos read again, laid out with once what the frame draws with them has come, or
  // failed, or took as long as a save waits. A layout on the side, as prepare's. Each edit
  // looks again, but the time is counted from the read: edits do not hold it off.
  const holdingRef = useRef(null);
  const holdEndsRef = useRef(null); // { read, at }
  useEffect(() => {
    if (logos === read) return undefined;
    if (holdEndsRef.current?.read !== read) holdEndsRef.current = { read, at: performance.now() + SETTLE_LIMIT_MS };
    let alive = true;
    const show = () => {
      if (alive) setShown((was) => (was.read === read ? { logos: read, read } : was));
    };
    const exifAs = labelledExif(exif, read);
    const next = laidOf(exifAs);
    if (!next) {
      show();
      return () => { alive = false; };
    }
    const nextEnv = Object.freeze({ ...partsWith(read, exifAs), measure: store.env.measure, version: store.env.version });
    const left = () => {
      const { missing } = frame.during(() => layOutColoured(next, nextEnv));
      return frame.pending(needsResources(next, nextEnv), missing);
    };
    const limit = Math.max(0, holdEndsRef.current.at - performance.now());
    const holding = frame.ready(left, { limit, isWanted: () => alive }).then(show);
    holdingRef.current = holding;
    return () => {
      alive = false;
      if (holdingRef.current === holding) holdingRef.current = null;
    };
  }, [read, logos, laid, frame, store]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Waiting for it ─────────────────────────────────────────────────────────
  const committed = useRef(null);
  useLayoutEffect(() => {
    committed.current = { open, laid, env, made, resources, plainReady, plainKey, cut, whenGraded, labelled, parts, logos };
  });

  const settle = useCallback(async ({ limit = SETTLE_LIMIT_MS, isWanted = () => true, isLet = () => true } = {}) => {
    const deadline = performance.now() + limit;
    for (;;) {
      if (!isWanted()) return false;
      const now = committed.current;
      if (!now?.laid) return true;
      const waits = [];
      // The reads, and a render of what they read.
      if (!now.resources.caughtUp()) waits.push(now.resources.whenLoaded());
      const holding = untilShown(now, holdingRef);
      if (holding) waits.push(holding);
      // What it needs, and what came of it rendered: looked at again as soon as any came.
      const { frame: had } = now.resources;
      const missing = now.made.missing ?? had.during(() => layOutColoured(now.laid, now.env)).missing;
      const needs = needsResources(now.laid, now.env);
      const left = had.pending(needs, missing);
      if (left.length) waits.push(Promise.race(left.map(({ settling }) => settling)));
      if (now.resources.frame.isTelling() || now.env !== store.env) waits.push(NOTHING);
      if (typeof document !== "undefined" && document.fonts?.status === "loading") waits.push(document.fonts.ready);
      // The photo as it is seen, and the pixels read of it.
      if (!now.plainReady) waits.push(now.whenGraded());
      else if (samples.isBehind()) waits.push(samples.settle());
      if (!waits.length) return had.errorsOf(needs, missing).every(isLet);
      const remaining = deadline - performance.now();
      if (remaining <= 0) return false;
      let timer;
      await Promise.race([
        Promise.all(waits),
        new Promise((resolve) => { timer = setTimeout(resolve, remaining); }),
      ]);
      clearTimeout(timer);
      await nextTask();
    }
  }, [samples, store]);

  // Until the photo as it is seen, under its LUT, is read: true; false when that took
  // longer than until `deadline`, or it is not wanted any more. With `board` (sampledBoard's)
  // what it reads: the photo, and the artboard as it is under a template's text.
  const readPhotoBy = useCallback(async (deadline, isWanted, board = null) => {
    for (;;) {
      if (!isWanted()) return false;
      const now = committed.current;
      if (now.plainReady) break;
      const remaining = deadline - performance.now();
      if (remaining <= 0) return false;
      let timer;
      await Promise.race([now.whenGraded(), new Promise((resolve) => { timer = setTimeout(resolve, remaining); })]);
      clearTimeout(timer);
      await nextTask();
    }
    const { plainKey: photoKey, cut: cutNow } = committed.current;
    if (!board || board.reads.photo) await samples.readPhoto({ photoKey, cut: cutNow });
    if (board?.reads.picture) await samples.readPicture({ board, photoKey, cut: cutNow });
    return isWanted();
  }, [samples]);

  /**
   * Until the photo as it is seen is read, for a background made from it that is about to
   * be put on: the first layout on it has the colours of the frame's text and logos, as
   * the panel always gave them before it made the change. Nothing where nothing is
   * laid out.
   * @param {object} options  limit (ms), isWanted, as prepare's
   * @returns {Promise<boolean>} false when it is not wanted any more, or took too long
   */
  const readPhoto = useCallback(async ({ limit = SETTLE_LIMIT_MS, isWanted = () => true } = {}) => {
    if (!committed.current?.laid) return isWanted();
    return readPhotoBy(performance.now() + limit, isWanted);
  }, [readPhotoBy]);

  /**
   * How light the photo as it is seen is at spots of `geom` (frameUserTemplates'
   * outputGeometry of it), for what is put on it or in a margin made from it: once it is
   * graded by its LUT, read in a worker where it was not yet, whatever the frame reads, and
   * also where nothing is laid out (a logo put on the photo alone). Not a value read before
   * the edit was as it is now.
   * @param {object} geom
   * @param {object} options  limit (ms), isWanted, as readPhoto's
   * @returns {Promise<((spot) => number) | null>} null while the editor is closed, or where
   *   the photo could not be read in time or is not wanted any more
   */
  const photoLight = useCallback(async (geom, { limit = SETTLE_LIMIT_MS, isWanted = () => true } = {}) => {
    if (!committed.current?.open) return null;
    if (!(await readPhotoBy(performance.now() + limit, isWanted))) return null;
    const { plainKey: key, cut: cutNow } = committed.current;
    return samples.photoLight({ photoKey: key, cut: cutNow }, geom);
  }, [readPhotoBy, samples]);

  /**
   * Until what a command makes of the edit can be drawn whole, as a template always was
   * once it was on: the photo's EXIF, the profile and the logos read, and rendered, and
   * the pictures and fonts its frame asks for come, or failed. Laid out on the side, with
   * what this render has: nothing of it is held, and it is no version. Late is no reason
   * not to make it: it is drawn without what has not come, which comes later.
   * @param {(exif: object) => object} make  the document, of the photo's EXIF as a frame
   *   has it (its camera's name in the app)
   * @param {object} options
   *   limit: how long, in ms
   *   isWanted: whether it is still worth waiting
   * @returns {Promise<{ exif: object, pictures: Map, env: object } | null>} that EXIF, the
   *   logos it is drawn with by their src (a save draws them from the sticker cache), and what
   *   it was laid out with, for a command that goes by the layout; null when it is not wanted
   *   any more
   */
  const prepare = useCallback(async (make, { limit = SETTLE_LIMIT_MS, isWanted = () => true } = {}) => {
    const deadline = performance.now() + limit;
    if (!committed.current) return null;
    const { resources: asked } = committed.current;
    await Promise.allSettled([asked.loadLogos(), asked.loadUserData()]);
    for (;;) {
      if (!isWanted()) return null;
      const now = committed.current;
      const remaining = deadline - performance.now();
      const holding = untilShown(now, holdingRef);
      if ((now.resources.caughtUp() && !holding) || remaining <= 0) break;
      let timer;
      await Promise.race([
        holding ?? now.resources.whenLoaded(),
        new Promise((resolve) => { timer = setTimeout(resolve, remaining); }),
      ]);
      clearTimeout(timer);
      await nextTask();
    }
    const { labelled: exif, parts: given, resources: { frame: had } } = committed.current;
    const doc = make(exif);
    const pictures = new Map();
    const laidWith = Object.freeze({
      ...given,
      measure: store.env.measure,
      version: store.env.version,
      logoImage(need) {
        const image = given.logoImage?.(need) ?? null;
        if (image?.src) pictures.set(image.src, image);
        return image;
      },
    });
    // What its colours are told by is read first: the photo, for a background made from
    // it, and the artboard, for text over the photo's pixels. The frame's colours, and the
    // logos it asks for in them, are of them from the first layout on.
    const { made: drawn } = had.during(() => sampledBoard(doc, resolveArtboard(doc, laidWith)));
    if (drawn) await readPhotoBy(deadline, isWanted, drawn);
    // With a logo there, the layout can come to need it in another colour.
    const left = () => {
      const { missing } = had.during(() => layOutColoured(doc, laidWith));
      return had.pending(needsResources(doc, laidWith), missing);
    };
    await had.ready(left, { limit: Math.max(0, deadline - performance.now()), isWanted });
    return isWanted() ? { exif, pictures, env: laidWith } : null;
  }, [store, readPhotoBy]);

  const tryOn = useCallback((make) => setTried(make ? { make, visit } : null), [visit]);

  return {
    resources,
    needed,
    doc: laid,
    layout,
    missing: made?.missing ?? null,
    env,
    version: store.env.version,
    measure: store.env.measure,
    pictureSize,
    fonts,
    measured: () => store.measured,
    settle,
    prepare,
    readPhoto,
    photoLight,
    tryOn,
    tried: trying?.make ?? null,
  };
}
