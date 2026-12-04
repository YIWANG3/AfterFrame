// What a frame is made with besides the photo and the edit: the photo's EXIF, the
// watermark profile, the user's own templates, the camera logos (with the user's choice
// of logo for each), and the pictures and fonts it is drawn with. Read while the Frame
// tool is open, as they always were, and while there is anything on the artboard but the
// photo (`needed`): a document's frame is laid out with them (useLayoutEnv).

import api from "../../../api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFrameResources } from "../doc/frameResources";
import { FRAME_FONTS } from "../frameTemplates";
import { loadMockupImage } from "../mockups";
import { loadLogoRegistry, prepareLogoNeed, subscribeBrandLogos } from "../render/brandLogos";
import { decodeWithin } from "../render/canvasHelpers";
import { loadLayerFonts } from "../render/drawLayers";
import { brandIdForExif, cameraNamesFor, mineFor } from "../render/frameLogos";
import { ensurePersonalLogos, isPersonalLogoRef, personalLogoKey } from "../render/personalLogos";
import { STICKER_DEADLINE_MS, loadSticker } from "../render/stickerPictures";

// The choices a registry was read with (or a profile holds): logos per brand
// and model, and the user's camera names.
export const choicesOf = (p) => JSON.stringify([p?.brandLogos || {}, p?.cameraNames || {}]);

// Canvas measureText silently substitutes a system fallback until the bundled
// @font-face (Outfit, font-display: swap) has actually loaded. buildFrameLayers
// measures each text line to place its VISUAL CENTER (box.cx), and the editor
// centers left/right-anchored preset text at that center — so a wrong-width
// measure shifts a line by an amount PROPORTIONAL to its width, i.e. a wider
// line (the EXIF row) drifts further right than a narrower one (the model row),
// breaking their shared left edge. The baked preview pins the left edge instead,
// so it stays correct — which is why the mismatch only shows in the editor.
// Force the frame fonts to load before measuring (frame-lab awaits
// document.fonts.ready for the same reason). Memoized: fonts load once.
let _frameFontsReady = null;
export function ensureFrameFontsLoaded() {
  if (_frameFontsReady) return _frameFontsReady;
  const fonts = typeof document !== "undefined" ? document.fonts : null;
  if (!fonts?.load) return (_frameFontsReady = Promise.resolve());
  const jobs = [];
  for (const family of new Set(Object.values(FRAME_FONTS))) {
    for (const weight of [300, 400, 500, 600, 700]) {
      try { jobs.push(fonts.load(`${weight} 16px "${family}"`)); } catch { /* unknown family — skip */ }
    }
  }
  // allSettled: a single weight/family that fails to load must not skip the
  // document.fonts.ready wait for the ones that do.
  _frameFontsReady = Promise.allSettled(jobs).then(() => fonts.ready).catch(() => {});
  return _frameFontsReady;
}

// EXIF lives in nested image_metadata / raw_metadata (same shape the Inspector
// reads), NOT flat fields. Prefer RAW metadata when it carries the capture.
export function exifFromItem(src) {
  const imageMeta = src?.image_metadata || {};
  const rawMeta = src?.raw_metadata || {};
  const exp = rawMeta.capture_time ? rawMeta : imageMeta;
  const camera_model = rawMeta.camera_model || imageMeta.camera_model || "";
  return {
    camera_model,
    lens_model: rawMeta.lens_model || imageMeta.lens_model || "",
    // Real EXIF Make ("Hasselblad"), separate from Model ("CFV 100C/907X") —
    // brand auto-match needs this (some models omit the brand name).
    make: rawMeta.camera_make || imageMeta.camera_make || camera_model,
    focal_length: exp.focal_length,
    aperture: exp.aperture,
    shutter_speed: exp.shutter_speed,
    iso: exp.iso,
    capture_time: exp.capture_time,
  };
}

/**
 * A camera logo layer's name in the layer list: the logo it shows, which is the brand
 * ("Canon") or the name of my logo the brand was given.
 * @param {object} lg  loadLogoRegistry()'s
 * @param {string} [level]  "brand": a brand mark placed from the brand row (not the model's)
 */
export function cameraLabel(exif, lg, level) {
  const id = brandIdForExif(exif, lg.registry);
  const brand = id ? lg.registry.byId.get(id) : null;
  const names = cameraNamesFor(exif, lg.base, lg.namer);
  if (level === "brand") return brand?.mine?.name || names?.brandName || undefined;
  return mineFor(brand, exif.camera_model)?.name || names?.brandName || undefined;
}

// What a document's frame is drawn with, by what layout.needsResources says of it.
const KINDS = ["logos", "fonts", "stickers", "mockups"];

async function stickerPicture(source, blobs) {
  const path = source.kind === "blob" ? blobs?.get(source.sha1) : source.path;
  if (!path) return null;
  const image = loadSticker(path);
  return (await decodeWithin(image, "sticker", STICKER_DEADLINE_MS)) ? image : null;
}

/** How many of the page's fonts are loaded. */
export function loadedFonts() {
  const fonts = typeof document !== "undefined" ? document.fonts : null;
  let count = 0;
  fonts?.forEach?.((face) => { if (face.status === "loaded") count += 1; });
  return count;
}

// A text's fonts, true when one of them was not loaded before: what was measured in
// another font is to be measured again. Most are there already, and a letter typed is
// another text: that is no reason to measure everything again.
async function fontsOf(layer) {
  const before = loadedFonts();
  await loadLayerFonts([layer]);
  return loadedFonts() > before || null;
}

// A state, and what it was last set to: until a render has it, the two are not the same.
function useTracked(initial) {
  const [value, setValue] = useState(initial);
  const latest = useRef(value);
  const set = useCallback((next) => {
    latest.current = next;
    setValue(next);
  }, []);
  return [value, set, latest];
}

/**
 * @param {object} options
 *   active: the Frame tool is open
 *   needed: there is a frame to lay out without it
 *   item: the photo's browse row
 *   photoKey: what tells this photo from the next (and this time it is open from the
 *     last); the pictures are had again for another
 *   blobs: the edit's blob store, for a picture that is in it
 */
export function useFrameResources({ active, needed = false, item, photoKey = item?.asset_id ?? null, blobs = null }) {
  const wanted = active || needed;
  // Reads under way (the photo's detail, the profile, the registry), so that what waits
  // for them knows when there are none.
  const readingRef = useRef(0);

  // Start from the browse item, then upgrade to full detail (complete EXIF) —
  // once per asset, not per tool activation.
  const [exif, setExif, exifRef] = useTracked(exifFromItem(item));
  const detailRef = useRef(null); // the read of the detail, settled either way
  useEffect(() => { setExif(exifFromItem(item)); }, [item, setExif]);
  useEffect(() => {
    if (!item?.asset_id) return undefined;
    let alive = true;
    let finish;
    detailRef.current = new Promise((resolve) => { finish = resolve; });
    readingRef.current += 1;
    (async () => {
      try {
        const detail = await api.getAssetDetailById(item.asset_id);
        if (alive && detail) setExif(exifFromItem(detail));
      } finally {
        readingRef.current -= 1;
        finish();
      }
    })();
    return () => { alive = false; };
  }, [item?.asset_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const exifKey = JSON.stringify(exif);

  // The watermark profile ({author}) and the user's own templates. Read on
  // every activation (Settings may have changed the name since); the promise
  // lets a template that is put on wait for the first read.
  const [profile, setProfile, profileRef] = useTracked({});
  const [userTemplates, setUserTemplates, userTemplatesRef] = useTracked([]);
  const userDataRef = useRef(null);
  function loadUserData() {
    if (!userDataRef.current) {
      readingRef.current += 1;
      userDataRef.current = (async () => {
        try {
          const [nextProfile, templates] = await Promise.all([
            api.getWatermarkProfile?.().catch(() => null),
            api.listFrameTemplates?.().catch(() => null),
          ]);
          setProfile(nextProfile || {});
          setUserTemplates(Array.isArray(templates) ? templates : []);
          return { profile: nextProfile || {} };
        } finally {
          readingRef.current -= 1;
        }
      })();
    }
    return userDataRef.current;
  }
  // Read again on each visit to the tool and each photo opened: the editor
  // can stay in the Frame tool from one photo to the next. A read is dropped
  // when the tool is put down, so a preset applied the moment it is picked
  // up again, before this effect has run, reads the profile anew instead of
  // the last visit's (a camera renamed since went unseen).
  useEffect(() => {
    if (!active) return undefined;
    userDataRef.current = null;
    loadUserData();
    return () => { userDataRef.current = null; };
  }, [active, item?.asset_id]); // eslint-disable-line react-hooks/exhaustive-deps
  // A frame laid out without the tool is laid out with them too.
  useEffect(() => {
    if (needed && !active) loadUserData();
  }, [needed, active, item?.asset_id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveUserTemplates(next) {
    const saved = await api.saveFrameTemplates(next);
    setUserTemplates(Array.isArray(saved) ? saved : next);
  }

  // The logo registry: { base, registry, svgs, brandLogos, … } (loadLogoRegistry), with
  // the user's choice of logo for each camera brand. Read once; a preset clicked before
  // the IPC resolves waits for this same promise, so it still gets its logo layers.
  // `fresh`: read again, whatever was read.
  const [logos, setLogos, logosRef] = useTracked(null);
  const logosPromiseRef = useRef(null);
  function loadLogos({ fresh = false } = {}) {
    if (fresh) logosPromiseRef.current = null;
    if (!logosPromiseRef.current) {
      readingRef.current += 1;
      const read = loadLogoRegistry().then((next) => {
        readingRef.current -= 1;
        // A read overtaken by a newer one (a choice saved meanwhile) is dropped.
        if (logosPromiseRef.current === read) setLogos(next);
        return next;
      }, (error) => {
        readingRef.current -= 1;
        throw error;
      });
      logosPromiseRef.current = read;
    }
    return logosPromiseRef.current;
  }
  useEffect(() => { if (wanted) loadLogos(); }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  // A brand given another logo (here or in Settings), or my logos changed:
  // read the registry again, if it was read (thumbnails redraw with it).
  function reloadLogos() {
    if (!logosPromiseRef.current) return;
    loadLogos({ fresh: true });
  }
  useEffect(() => subscribeBrandLogos(reloadLogos), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The profile is read again on each visit to the tool: choices changed
  // where nothing announced them (a settings import) are picked up then.
  useEffect(() => {
    if (!logos || !profile) return;
    if (choicesOf(profile) !== choicesOf(logos)) reloadLogos();
  }, [profile]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── The pictures and fonts of a document's frame ─────────────────────────
  // Had once for the photo (and failed once: it is drawn without it, as today). What
  // comes is told to whoever subscribed, by its kinds, a task later, when all that came
  // with it has settled. A font is told only where one was not loaded before.
  const holdsRef = useRef({}); // kind → ms | "fail", for the tests
  const blobsRef = useRef(blobs);
  blobsRef.current = blobs;
  const listenersRef = useRef(new Set());
  const frameRef = useRef(null);
  const frame = useMemo(() => {
    const load = {
      logos: (need) => (isPersonalLogoRef(need)
        ? ensurePersonalLogos([need]).then((images) => images.get(personalLogoKey(need)) ?? null)
        : loadLogos().then((lg) => prepareLogoNeed(need, lg.svgs))),
      fonts: fontsOf,
      stickers: (source) => stickerPicture(source, blobsRef.current),
      mockups: (id) => loadMockupImage(id),
    };
    let came = new Set();
    let telling = null;
    const tell = () => {
      if (!came.size || telling) return;
      telling = setTimeout(() => {
        telling = null;
        const kinds = came;
        came = new Set();
        // What comes for the photo before is nothing to this one's frame.
        if (frameRef.current !== self) return;
        for (const listener of [...listenersRef.current]) listener(kinds);
      }, 0);
    };
    const resources = createFrameResources({
      load: Object.fromEntries(KINDS.map((kind) => [kind, async (item) => {
        const hold = holdsRef.current[kind];
        if (hold === "fail") throw new Error(`The test held ${kind} back`);
        if (hold) await new Promise((resolve) => { setTimeout(resolve, hold); });
        const value = await load[kind](item);
        if (value != null) came.add(kind);
        return value;
      }])),
      onSettled: tell,
    });
    const self = { ...resources, isTelling: () => !!telling };
    return self;
  }, [photoKey]); // eslint-disable-line react-hooks/exhaustive-deps
  frameRef.current = frame;

  // listener(kinds): a Set of those of KINDS of which something came.
  const subscribe = useCallback((listener) => {
    listenersRef.current.add(listener);
    return () => listenersRef.current.delete(listener);
  }, []);

  return {
    exif, exifKey, profile, userTemplates, logos,
    loadLogos, loadUserData, saveUserTemplates,
    frame, subscribe,
    /** Whether the reads are done, and rendered. */
    caughtUp: () => readingRef.current === 0
      && (!wanted || (!!userDataRef.current && !!logosPromiseRef.current))
      && exif === exifRef.current && profile === profileRef.current
      && userTemplates === userTemplatesRef.current && logos === logosRef.current,
    /** Until the reads under way are done, however they end. */
    whenLoaded: () => Promise.allSettled([detailRef.current, userDataRef.current, logosPromiseRef.current]),
    /** For the tests: what of `kind` is asked for from now on comes `ms` late, or fails
     *  ("fail"); null, as it comes. */
    hold(kind, how) {
      if (!KINDS.includes(kind)) throw new RangeError(`No such resource: ${kind}`);
      if (how !== null && how !== "fail" && !(Number.isFinite(how) && how >= 0)) throw new RangeError(`Hold ${kind} for ms, "fail" or null`);
      holdsRef.current = { ...holdsRef.current, [kind]: how };
    },
  };
}
