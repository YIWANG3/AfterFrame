// What the edit's document is laid out with besides itself (doc/layout.js's `env`), and
// the layout of its frame, with the colours the app gives it (doc/frameColors.js). Laid
// out while the editor is open, where the artboard has anything on it but the photo;
// nothing of it is held once nothing is. The edit's history lays its document out with
// the same env (useEditDocument). The test backdoor lays a template out on a document of
// its own (tryOn) to hold it against the frame today's tools make.
//
// Nothing of it is in a document. The env's `version` goes up when anything of it would
// answer otherwise (a picture came, the pixels under a frame's text were read, fonts
// loaded, the EXIF, the profile or the logos came or changed), and that is no edit and
// no step.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { nextTask } from "../../../utils/nextTask";
import { naturalSize } from "../doc/bindings";
import { boardOf } from "../doc/commands";
import { withColors } from "../doc/frameColors";
import { needsResources, resolveArtboard } from "../doc/layout";
import { sampledBoard } from "../doc/sampledBoard";
import { labelledExif } from "../render/brandLogos";
import { getSourceDimensions } from "../render/canvasHelpers";
import { fontHasGlyph } from "../render/frameGlyphs";
import { createSampleBase } from "../render/sampleBase";
import { measureTextWidthDOM } from "../textState";
import { createLayoutEnv } from "./layoutEnv";
import { cameraLabel, loadedFonts, useFrameResources } from "./useFrameResources";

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
 *   active: the Frame tool is open
 *   doc: the edit's document as it is now
 *   sourceImage: the picture the edit is of, whose size a document is exported at
 *   blobs: the edit's blob store
 *   plain: usePlainPreview's; whenGraded: useLutTool's
 *   transformedPreview, normalizedCrop, freeAngle: the photo as it is turned, and the edit
 * @returns {object}
 *   resources: useFrameResources's, for the Frame tool
 *   needed: something is laid out; doc, layout, missing: that, its layout (null when
 *     nothing is), and what it did without (doc/frameResources.js)
 *   env: what it was laid out with (null when nothing is)
 *   measure: env.measure, also while nothing is laid out: what is put on the artboard is
 *     pinned by the widths it will be laid out with
 *   measured(): how many widths were asked of the DOM so far
 *   settle({ limit, isWanted }) → Promise<boolean>: until what is laid out is as it will
 *     be (everything it needs come, or failed, and laid out with), true; false when that
 *     took longer than `limit` ms, or it is not wanted any more
 *   prepare(make, { limit, isWanted }) → Promise<{ exif, pictures } | null>: until what a
 *     command makes of the edit can be drawn whole (prepare's own comment)
 *   tryOn(make): for the tests, `make(doc, exif)` is laid out in place of the edit's
 *     document, a document made of it and the photo's EXIF; null, the edit's again. Until
 *     another photo is opened, or this one again
 *   tried: the `make` laid out, if one is
 */
export function useLayoutEnv({
  open, item, itemKey, active, doc, sourceImage, blobs = null, plain, whenGraded,
  transformedPreview, normalizedCrop, freeAngle = 0,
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

  const resources = useFrameResources({ active, needed, item, photoKey, blobs });
  const { exif, exifKey, profile, logos: read, frame } = resources;
  const [store] = useState(() => createLayoutEnv({ dom: measureTextWidthDOM }));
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
  const { width, height } = getSourceDimensions(sourceImage);
  const logoImage = useCallback((need) => frame.get("logos", need), [frame]);
  const pictureSize = useCallback((source) => naturalSize(frame.get("stickers", source)), [frame]);
  const partsWith = (registry, exifAs) => (sid ? {
    exif: { [sid]: exifAs },
    profile,
    registry: registry?.registry,
    label: registry ? { [sid]: cameraLabel(exif, registry) ?? null } : undefined,
    renditions: width && height ? { [sid]: { w: width, h: height } } : undefined,
    logoImage,
    pictureSize,
    hasGlyph: fontHasGlyph,
    sampleBase: samples.sampleBase,
    marginLight: samples.marginLight,
  } : {});
  const parts = useMemo(() => partsWith(logos, labelled), [sid, labelled, profile, logos, width, height, logoImage, pictureSize, samples]); // eslint-disable-line react-hooks/exhaustive-deps

  // A picture came, or a font a text is in (every width is measured again). Fonts that
  // nobody waited for are told by the page, later. One that was waited for is told by
  // both: the widths are forgotten once for each face that loaded.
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
  // Nor are they held once nothing is: they have the last photo's pictures.
  useEffect(() => {
    if (!needed) store.envWith({});
  }, [needed, store]);

  // ── The layout ─────────────────────────────────────────────────────────────
  const made = useMemo(() => {
    if (!laid || !env) return null;
    const { made: { raw, layout }, missing } = frame.during(() => {
      const plainLayout = resolveArtboard(laid, env);
      return { raw: plainLayout, layout: withColors(laid, plainLayout, env) };
    });
    return { raw, layout, missing };
  }, [laid, env, frame]);

  // What it needs and nobody has asked for yet (a font) is asked for.
  useEffect(() => {
    if (made) frame.pending(needsResources(laid, env), made.missing);
  }, [frame, laid, env, made]);

  // The pixels under its text, read once the edit is still, of the photo as it is seen
  // under its LUT: until that is, what was read last. Not of the colours given: they
  // have no say in what is under them.
  const { ready: plainReady, layoutKey: plainKey, layoutPlain } = plain;
  const sampledPhotoRef = useRef(null);
  useLayoutEffect(() => {
    if (sampledPhotoRef.current !== photoKey) {
      samples.clear();
      sampledPhotoRef.current = photoKey;
    }
    if (!made) {
      samples.update(null);
      return;
    }
    if (!plainReady) return;
    const board = sampledBoard(laid, made.raw);
    samples.update(board && { board, photoKey: plainKey, cut: () => layoutPlain(transformedPreview, normalizedCrop, freeAngle) });
  }, [samples, photoKey, laid, made, plainReady, plainKey, layoutPlain, transformedPreview, normalizedCrop, freeAngle]);
  useEffect(() => () => samples.clear(), [samples]);

  // The logos read again, laid out with once what the frame draws with them has come, or
  // failed, or took as long as a save waits. A layout on the side, as prepare's.
  const holdingRef = useRef(null);
  useEffect(() => {
    if (logos === read) return undefined;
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
      const { missing } = frame.during(() => withColors(next, resolveArtboard(next, nextEnv), nextEnv));
      return frame.pending(needsResources(next, nextEnv), missing);
    };
    const holding = frame.ready(left, { limit: SETTLE_LIMIT_MS, isWanted: () => alive }).then(show);
    holdingRef.current = holding;
    return () => {
      alive = false;
      if (holdingRef.current === holding) holdingRef.current = null;
    };
  }, [read, logos, laid, frame, store]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Waiting for it ─────────────────────────────────────────────────────────
  const committed = useRef(null);
  useLayoutEffect(() => {
    committed.current = { laid, env, made, resources, plainReady, whenGraded, labelled, parts, logos };
  });

  const settle = useCallback(async ({ limit = SETTLE_LIMIT_MS, isWanted = () => true } = {}) => {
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
      const left = now.resources.frame.pending(needsResources(now.laid, now.env), now.made.missing);
      if (left.length) waits.push(Promise.race(left.map(({ settling }) => settling)));
      if (now.resources.frame.isTelling() || now.env !== store.env) waits.push(NOTHING);
      if (typeof document !== "undefined" && document.fonts?.status === "loading") waits.push(document.fonts.ready);
      // The photo as it is seen, and the pixels read of it.
      if (!now.plainReady) waits.push(now.whenGraded());
      else if (samples.isBehind()) waits.push(samples.settle());
      if (!waits.length) return true;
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
   * @returns {Promise<{ exif: object, pictures: Map } | null>} that EXIF, and the logos it
   *   is drawn with by their src (a save draws them from the sticker cache); null when it is
   *   not wanted any more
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
    // With a logo there, the layout can come to need it in another colour.
    const left = () => {
      const { missing } = had.during(() => withColors(doc, resolveArtboard(doc, laidWith), laidWith));
      return had.pending(needsResources(doc, laidWith), missing);
    };
    await had.ready(left, { limit: Math.max(0, deadline - performance.now()), isWanted });
    return isWanted() ? { exif, pictures } : null;
  }, [store]);

  const tryOn = useCallback((make) => setTried(make ? { make, visit } : null), [visit]);

  return {
    resources,
    needed,
    doc: laid,
    layout: made?.layout ?? null,
    missing: made?.missing ?? null,
    env,
    version: store.env.version,
    measure: store.env.measure,
    measured: () => store.measured,
    settle,
    prepare,
    tryOn,
    tried: trying?.make ?? null,
  };
}
