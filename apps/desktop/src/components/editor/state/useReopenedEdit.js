// A saved file that is edited again from its original (openRecipe.js), from when its document
// is put in the history (begins): what only the open editor finds out of it.
//
// The depth it was saved with is worked out by itself, as without it what is behind the
// subject would be drawn in front of it, unsaid: no save until it is there, or cleared.
// What the file holds (useHeldOriginal's stay) is the document as it was opened, drawn with
// what it is drawn with now, so it is not said before that has come: the LUTs' list, the
// logos, the EXIF, the depth. Where the edit is another by opening it (its crop was reset, its
// LUT's file or the picture of its photo is another) the file holds nothing of it, and there
// is something to overwrite it with at once.
//
// Of a photo that is opened as it is, nothing here does anything. One whose photo was left, and
// is open again, is what it was: what was found out of it is kept by its stay.

import { useEffect, useRef, useState } from "react";
import { lutsIn } from "../../../../shared/editRecipe.mjs";
import { loadSystemFontFamilies } from "../fontFamilies";
import { OPENING_TOASTS, overwriteReasonOf } from "../openRecipe";
import { missingFonts } from "../render/drawLayers";
import { lookOfPicture } from "../render/editedPicture";
import { lutOf } from "../doc/canvasCommands";
import { photoOf } from "../doc/commands";
import { needsResources } from "../doc/layout";
import { seenLeaves } from "../doc/seenNodes";
import { outputOf } from "./savedOutput";
import { until } from "./until";

const AS_LONG_AS_IT_TAKES = { limit: 3_600_000 };

// Of the parts of an edit (partsNow): whether something that is seen is behind the subject,
// which only what is on the photo is.
const hasBehind = ({ doc, layout, offBoard }) => seenLeaves(doc, layout).some(({ id, place, occlusion }) => (
  !place && occlusion?.z != null && occlusion.z < 1 && !offBoard.includes(id)
));

// The ids of the LUTs that are seen in it: the photo's, and those of the pictures added to it.
const lutsSeen = ({ doc, layout, offBoard }) => [
  lutOf(photoOf(doc).adjustments), ...seenLeaves(doc, layout).filter(({ id }) => !offBoard.includes(id)).map((node) => lookOfPicture(node)?.lut),
].filter((lut) => lut?.strength > 0).map(({ id }) => id);

/**
 * @param {object} options
 *   recipe: api.getEditRecipe's answer, with the frame's camera among what is missing
 *     (withCameraMissing); null for a photo that is opened as it is
 *   original: useHeldOriginal's; begun: whether the edit of its stay is in the history
 *   doc: the document there is; partsNow: useEditDocument's
 *   depth: useSceneDepth's; rendition: which picture it is of, null until that is known
 *   luts: { library, refresh } of useLutTool; envRef: { current }, what the artboard is laid
 *     out with; settle: useLayoutEnv's
 *   savedOf(parts): what of an edit goes into the file (saveArgs.savedEdit's), of partsNow's
 */
export function useReopenedEdit({
  recipe, original, begun, doc, partsNow, depth, rendition, luts, envRef, settle, savedOf, pushToast, t,
}) {
  const { stay } = original;
  // Of each opening: { isAsSaved, wantsDepth, saidFonts }; null until its document is there.
  const [perStay] = useState(() => new WeakMap());
  const now = (begun && perStay.get(stay)) || null;
  const [lutsOf, setLutsOf] = useState(null); // the opening whose LUTs were listed
  const [triedDepth, setTriedDepth] = useState(null); // { stay, picture }

  const picture = rendition?.renditionKey ?? null;
  const lacksDepth = !!now?.wantsDepth && !depth.field && !depth.cleared;
  const isTried = triedDepth?.stay === stay && triedDepth.picture === picture;
  const depthFailed = lacksDepth && isTried && !depth.generating;
  const waitsForDepth = lacksDepth && !depthFailed;

  // The latest render's, for what goes on after a wait.
  const latest = useRef(null);
  latest.current = { depth, luts, savedOf, settle, waits: !!now && (waitsForDepth || stay.written === undefined) };
  const say = (key, text) => pushToast?.({ key, title: text, ttl: 20_000 });

  /** Its document is in the history, as it was saved but for what `isAsSaved` denies. */
  function begin({ isAsSaved }) {
    const isBehind = hasBehind(partsNow({ asOpened: true }));
    const wantsDepth = isBehind && recipe.recipe.render.maskKeys !== null;
    // It was saved with its depth cleared: what is behind the subject was drawn in front.
    if (isBehind && !wantsDepth) depth.clear();
    perStay.set(stay, { isAsSaved, wantsDepth, saidFonts: false }); // rendered with `begun`
  }

  useEffect(() => {
    if (!waitsForDepth || !picture || isTried) return undefined;
    let isOpen = true;
    void latest.current.depth.compute().then(() => { if (isOpen) setTriedDepth({ stay, picture }); });
    return () => { isOpen = false; };
  }, [waitsForDepth, picture, stay]); // eslint-disable-line react-hooks/exhaustive-deps

  // A save that waited for it says the same, in the same card.
  useEffect(() => {
    if (depthFailed) say(OPENING_TOASTS.keptBack, t("overlay.reedit.depth"));
  }, [depthFailed]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!now) return undefined;
    let isOpen = true;
    const texts = needsResources(doc, envRef.current ?? {}).fonts;
    void loadSystemFontFamilies().then(() => {
      const names = isOpen && !now.saidFonts ? missingFonts(texts) : [];
      if (isOpen) now.saidFonts = true;
      if (names.length) say(OPENING_TOASTS.fonts, t("overlay.reedit.fonts", { names: names.join(", ") }));
    });
    // The versions of the LUTs' files, one of which is part of what the file holds.
    void Promise.resolve(recipe.lut && latest.current.luts.refresh()).then(() => { if (isOpen) setLutsOf(stay); });
    return () => { isOpen = false; };
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  const isListed = lutsOf === stay;
  useEffect(() => {
    if (!now || !isListed || waitsForDepth || stay.written !== undefined) return undefined;
    let isOpen = true;
    void (async () => {
      if (!(await latest.current.settle({ ...AS_LONG_AS_IT_TAKES, isWanted: () => isOpen })) || !isOpen) return;
      original.holds(stay, now.isAsSaved && !(now.wantsDepth && !latest.current.depth.field)
        ? outputOf(latest.current.savedOf(partsNow({ asOpened: true }))) : null);
    })();
    return () => { isOpen = false; };
  }, [now, isListed, waitsForDepth]); // eslint-disable-line react-hooks/exhaustive-deps

  // Whether a LUT it was saved with is seen and can't be applied. The answer names one that was
  // missing: the library says which are by now.
  function lacksLut() {
    if (recipe?.lut?.state !== "missing") return false;
    const { library } = luts;
    const own = library && recipe.doc ? lutsIn(recipe.doc).map(({ lut }) => lut.id) : [];
    const gone = new Set([recipe.lut.id, ...own]);
    for (const { id } of library?.luts ?? []) gone.delete(id);
    return lutsSeen(partsNow()).some((id) => gone.has(id));
  }

  return {
    begin,
    /** Whether it was saved with a depth that is not there: worked out by now, or it can't be. */
    lacksDepth,
    /** The photo's depth for a save, which draws nothing without knowing (saveDocument):
     *  undefined where it is not known. */
    depthForSave: lacksDepth ? undefined : depth.field,
    /** The words for why nothing of the edit is to be saved as it is, or null. */
    keptBack: () => {
      if (lacksLut()) return t("overlay.reedit.lutMissing");
      return depthFailed && hasBehind(partsNow()) ? t("overlay.reedit.depth") : null;
    },
    /** Why the file can't be written over, or null. */
    overwriteReason: recipe && overwriteReasonOf(recipe, doc),
    /** useLayoutEnv's settle, and until it is known what the file holds. */
    async settle({ limit, isWanted, isLet }) {
      const end = performance.now() + limit;
      if (!(await latest.current.settle({ limit, isWanted, isLet }))) return false;
      await until(() => !latest.current.waits || !isWanted() || performance.now() > end);
      return !latest.current.waits;
    },
  };
}
