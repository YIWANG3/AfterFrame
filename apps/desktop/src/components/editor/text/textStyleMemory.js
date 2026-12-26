// A new text starts from the look of the text the user last styled, in its panel, on the
// canvas or with a preset, on this photo or an earlier one, rather than the built-in default
// (utils/prefs.js).

import { useEffect, useRef } from "react";
import { sizeWays } from "../doc/nodeSizes";
import { placeIn } from "../doc/nodeTree";
import { sourceEntry, sourceIdOf } from "../doc/photoSources";
import { hasFill, pickTextStyle, toggledFill, withStoredFill } from "../textState";
import { fontFamilyAvailable } from "../fontFamilies";
import { readPref, writePref } from "../../../utils/prefs";

export const TEXT_STYLE_PREF = "text.style";

// The look for a new text layer; a font no longer installed (another Mac, the
// web build) falls back to the default one, the rest of the look stays. Letters neither
// filled nor outlined would not be seen: the new ones are filled.
export function rememberedTextStyle() {
  const style = withStoredFill(readPref(TEXT_STYLE_PREF, {}, pickTextStyle));
  if (style.fontFamily && !fontFamilyAvailable(style.fontFamily)) delete style.fontFamily;
  if (!hasFill(style) && !(style.strokeEnabled && style.strokeWidth > 0)) Object.assign(style, toggledFill(style));
  return style;
}

/**
 * What the look of a text attached to the photo is told apart by from the one it had, or null
 * for any other layer: { of, look }. `look`: it as the document has it, which no crop, margin
 * or turn makes another. `of`: the text, and what its sizes are numbers of: the picture of the
 * photo it is on, and how much larger the panel shows them.
 * @param {object} ctx  the history's contextOf(doc)
 */
export function ownLookOf(doc, id, ctx) {
  const { node, side } = placeIn(doc, id) ?? {};
  if (side !== "photo" || node.type !== "text") return null;
  const of = [id, sourceIdOf(doc), sourceEntry(doc).s1Aspect, sizeWays(ctx).attached.shown(1)];
  return { of: of.join(), look: JSON.stringify(pickTextStyle(node)) };
}

/**
 * Keeps the look of the one layer selected as it is given another, in the numbers its panel
 * shows. Selecting a layer alone changes nothing, and a text on the artboard, with a look of its
 * own, is left out: only what is on the photo counts. Undo and redo of a style count: what is on
 * screen is what was chosen.
 * @param {object|null} shown  the node as its panel shows it (doc/seenNodes.js), or none
 * @param {{ of, look }|null} own  ownLookOf it
 */
export function useRememberTextStyle(shown, own) {
  const of = own?.of ?? null;
  const look = own?.look ?? null;
  const shownLook = own ? JSON.stringify(pickTextStyle(shown)) : null;
  const lastRef = useRef(null);
  useEffect(() => {
    const was = lastRef.current;
    lastRef.current = of === null ? null : { of, look };
    if (was && was.of === of && was.look !== look) writePref(TEXT_STYLE_PREF, JSON.parse(shownLook));
  }, [of, look, shownLook]);
}
