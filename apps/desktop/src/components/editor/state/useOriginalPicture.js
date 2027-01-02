// The photo's own picture: which file its pixels are read from, and which picture of it that
// is, whether it is on the stage or one that was made of it is.
//
// RAW originals (.cr3/.3fr/…) can't be decoded by the renderer or sharp, so they are edited
// from the HD preview: the camera's embedded JPEG, made when first needed (one the lightbox
// already made is reused). Where that JPEG is smaller than the RAW (a Fuji GFX embeds
// 4000×3000 of 11648×8735), a full-size render replaces it, so a save keeps the RAW's pixels
// (useRawEditSource). Both are waited for rather than starting on the thumbnail, so edits
// aren't laid out on a 512px image; the HD, then the thumbnail, stand in if they fail. A
// LUT grades a RAW on its own render of it (useLutSource), which stands in from then on.
//
// None of that is asked for while the edit is on another picture and never was on this one.
// While it is on another, this one stays the picture its steps are on: gone back to, it is
// shown at once, and a newer one (the LUT's render) comes in its place once it is there, graded
// and all, as any rendition of the photo does: that is no step (useCarriedCrop).

import { useEffect, useRef, useState } from "react";
import { useLutSource } from "../../../../features/lut/renderer/index.js";
import { renditionOf } from "../../../../shared/editRecipe.mjs";
import { needsOnDemandHd, useOnDemandHdPreview } from "../../../hooks/useOnDemandHdPreviews";
import useRawEditSource from "../../../hooks/useRawEditSource";
import { until } from "./until";

// One render can be two renditions of a RAW: what it is edited from, where its own JPEG is small,
// and what a LUT grades. A saved edit says which.
const isAnother = (now, kept) => now.path !== kept.path || now.rendition !== kept.rendition;

/**
 * @param {object} options
 *   open, stay, opening: the editor's; source: the photo's row; catalogKey
 *   onOriginal: whether the photo itself is what the edit is on
 *   neutral: an edit that was saved on the LUT's render of a RAW is opened on it, and waits for it
 *   lut: { active, available }: whether the LUT page is open, and this version has LUTs
 *   pictures: usePhotoPictures's
 *   dress(picture): until all there is of the edit is made for it (photoLook.js), before it is
 *     put in place of another
 *   onPreviewOnly: useRawEditSource's
 * @returns {object}
 *   path: its file, null while there is none; waiting: it is being made
 *   rendition, version: which picture of the photo that is and which version of its own file (a
 *     RAW's: the RAW) it is of: what a saved edit knows its photo by (the recipe's source)
 *   files: those of it that stay held, whatever is on the stage: that one, and a newer one, there
 *     already or about to be
 *   comparePath: a file of it to compare with, also where it was never shown
 *   isRaw; lutSource: useLutSource's
 *   prepare({ graded, isWanted }) → Promise of the picture of it that is about to be shown, { path,
 *     rendition, version }, null where there is none; without a `version` that of a photo that is
 *     its own file. `graded`: under a LUT, or it was edited on the LUT's render
 */
export function useOriginalPicture({ open, stay, opening, source, catalogKey, onOriginal, neutral, lut, pictures, dress, onPreviewOnly }) {
  const isRaw = source?.asset_type === "raw";
  // Asked for in this opening, and wanted since; and the one its steps are on, from when another
  // picture is shown: a newer one takes its place once it is ready.
  const [askedIn, setAskedIn] = useState(null);
  const [left, setLeft] = useState(null); // { stay, at }: `at` null where it was never shown
  const [ready, setReady] = useState(null); // { stay, path } of a newer one: it is dressed, or is by who prepares it
  const wasShown = left?.stay === stay && left.at !== null;
  const wanted = open && (onOriginal || wasShown || askedIn === stay);

  const onDemandHd = useOnDemandHdPreview({ current: source, enabled: wanted, catalogKey });
  const awaitingHd = wanted && needsOnDemandHd(source) && onDemandHd === undefined;
  const hdPath = isRaw ? (source?.preview_hd_path || source?.image_preview_hd_path || onDemandHd || null) : null;
  const rawEditSource = useRawEditSource({ item: source, hdPath, opening, enabled: wanted && !awaitingHd, onPreviewOnly });
  const lutSource = useLutSource({ open, opening, active: lut.active, item: source, isRaw, available: lut.available, neutral, onOriginal });
  // The LUT's render is what is shown whatever becomes of the others.
  const waiting = !lutSource.sourceOverride
    && (awaitingHd || (wanted && isRaw && rawEditSource === undefined) || (neutral && lutSource.rendering));
  const file = (isRaw
    ? (lutSource.sourceOverride || rawEditSource?.path || hdPath || source?.image_preview_path || source?.preview_path)
    : source?.image_path) || source?.image_preview_path || source?.raw_preview_path || null;
  const now = wanted && !waiting ? { path: file, ...pictureOf(file) } : null;

  function pictureOf(path) {
    if (!isRaw) return { rendition: renditionOf({ path: source?.image_path || path }) }; // the version is the file's
    const isNeutral = !!lutSource.sourceOverride;
    return {
      rendition: renditionOf({ neutral: isNeutral, full: !!rawEditSource?.full }),
      version: (isNeutral ? lutSource.version : rawEditSource?.version) ?? null,
    };
  }

  // Told in the render: the frame that goes back to it, or away from it, has the right one.
  const shownRef = useRef(null); // { stay, at }: what was on the stage of it last
  let kept = left?.stay === stay ? left.at : null;
  if (open && !onOriginal && left?.stay !== stay) {
    kept = shownRef.current?.stay === stay ? shownRef.current.at : null;
    setLeft({ stay, at: kept });
  } else if (onOriginal && left?.stay === stay && now) {
    if (!kept) setLeft(null);
    else if (isAnother(now, kept) && ready?.stay === stay && ready.path === now.path && pictures.heldOf(now.path)) {
      kept = now;
      setLeft({ stay, at: now });
    }
  }
  const at = kept ?? now;
  const latest = useRef(null);
  latest.current = { now, kept, dress };

  useEffect(() => {
    if (onOriginal && at && pictures.heldOf(at.path)) shownRef.current = { stay, at };
  });

  // A newer one, once the photo itself is what is shown again.
  const newer = onOriginal && kept && now && isAnother(now, kept) ? now.path : null;
  useEffect(() => {
    if (!newer) return;
    void pictures.using(newer, pictures.hold(newer).then((picture) => latest.current.dress(picture)))
      .then(() => setReady({ stay, path: newer }), () => {}); // it can't be read: the one there is stays
  }, [stay, newer]); // eslint-disable-line react-hooks/exhaustive-deps

  async function prepare({ graded, isWanted }) {
    setAskedIn(stay);
    const render = graded ? await lutSource.prepare() : null;
    if (render) {
      setReady({ stay, path: render.path });
      return { path: render.path, rendition: renditionOf({ neutral: true }), version: render.version };
    }
    await until(() => !isWanted() || latest.current.kept || latest.current.now);
    const there = latest.current.kept ?? latest.current.now;
    return there?.path ? there : null;
  }

  return {
    path: at?.path ?? null,
    waiting: !at,
    rendition: at?.rendition ?? null,
    version: at && (isRaw ? at.version : pictures.heldOf(at.path)?.version ?? null),
    // The one that was prepared too: it is on the stage only from the render after the step,
    // and what is not needed as of the last one can be let go of in between.
    files: [at?.path, now?.path, ready?.stay === stay ? ready.path : null].filter(Boolean),
    comparePath: at?.path ?? file,
    isRaw,
    lutSource,
    prepare,
  };
}
