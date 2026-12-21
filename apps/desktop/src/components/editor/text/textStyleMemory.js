// "+ Text" starts from the look of the text the user last styled: in the Text or the Frame
// panel, on the canvas or with a preset, on this photo or an earlier one, rather than the
// built-in default (utils/prefs.js).

import { useEffect, useRef } from "react";
import { isTextLayer } from "../layerStack";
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
 * Keeps the look of `current`, the one layer selected, as it is given another. Selecting a
 * layer alone changes nothing, and a text on the artboard, with a look of its own, is left
 * out: only what is on the photo counts. Undo and redo of a style count: what is on screen
 * is what was chosen. Another crop or margin, or a turn, does not: the same look, in other
 * numbers (`styleBasis`: EditorOverlay's, of transition.sizeBasis and doc/shownBasis.js's `k`).
 */
export function useRememberTextStyle(current, isAttached, styleBasis) {
  const styleSource = isTextLayer(current) && isAttached(current.id) ? current : null;
  const styleSourceId = styleSource?.id ?? null;
  const styleJson = styleSource ? JSON.stringify(pickTextStyle(styleSource)) : null;
  const lastStyleRef = useRef(null);
  useEffect(() => {
    const prev = lastStyleRef.current;
    lastStyleRef.current = styleSourceId ? { id: styleSourceId, json: styleJson, basis: styleBasis } : null;
    if (styleSourceId && prev?.id === styleSourceId && prev.basis === styleBasis && prev.json !== styleJson) {
      writePref(TEXT_STYLE_PREF, JSON.parse(styleJson));
    }
  }, [styleSourceId, styleJson, styleBasis]);
}
