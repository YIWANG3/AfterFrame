// What the LUT tool grades when the photo is a RAW (docs/lut-plan.md, RAW):
// Apple's rendering of it, never the camera's embedded JPEG. Once the tool is
// opened on a RAW, the picture swaps to that render for the rest of the
// session — edits, layers and history stay. An edit that was saved on that
// render has it from the start (`neutral`), the tool open or not: the same
// file and its original are two openings, and only one of them asks for it.
//
// Returns:
//   sourceOverride  the render's path once made, for the editor to show in
//                   place of the RAW's preview; null until then and for
//                   anything that is not a RAW
//   version         which version of the RAW that render is of
//   rendering       the render asked for and not back yet (a couple of
//                   seconds): the picture on screen is still the camera's
//                   JPEG, about to be replaced
//   base            what the LUT is grading, for the panel and the tests:
//                   "apple" | "libraw" | "rendering" | "embedded",
//                   null when the LUT tool does not apply to this photo

import { useEffect, useState } from "react";
import { useNeutralRawRender } from "../../../src/hooks/useRawEditSource";

export function useLutSource({ open, opening, active, item, isRaw, available, neutral = false }) {
  // Per opening (keyed, so the first render of the next one is already clean).
  const [neutralOf, setNeutralOf] = useState(null);
  const neutralWanted = open && (neutral || neutralOf === opening);
  const neutralRaw = useNeutralRawRender({ item, opening, enabled: open && isRaw && available && neutralWanted });
  const sourceOverride = isRaw ? neutralRaw?.path || null : null;
  const rendering = isRaw && available && neutralWanted && neutralRaw === undefined;
  useEffect(() => {
    if (!open) {
      setNeutralOf(null);
    } else if (active && isRaw && available) {
      setNeutralOf(opening);
    }
  }, [open, active, isRaw, available, opening]);
  const base = !isRaw || !available ? null
    : neutralRaw?.path ? (neutralRaw.renderer === "libraw" ? "libraw" : "apple")
    : rendering ? "rendering"
    : "embedded";
  return { sourceOverride, version: neutralRaw?.version ?? null, rendering, base };
}
