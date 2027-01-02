// What a LUT grades when the photo is a RAW (docs/lut-plan.md, RAW):
// Apple's rendering of it, never the camera's embedded JPEG. Once the LUT page is
// opened on a RAW, the picture swaps to that render for the rest of the
// session — edits, layers and history stay. An edit that was saved on that
// render has it from the start (`neutral`), the page open or not: the same
// file and its original are two openings, and only one of them asks for it.
//
// That is about the RAW itself. While another version of the photo is what is
// edited (`onOriginal` false: an AI repaint, a flattened copy), a LUT grades that
// one's own pixels: nothing here is asked for, or in place of it. A render under
// way goes on, for when the RAW is gone back to. A LUT put on the other version
// comes along then, and the page was never open on the RAW: whoever goes back
// asks for the render first (`prepare`).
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
//                   null when no LUT applies to this photo
//   isNeutral       whether the RAW is shown on that render, or is once it is made and
//                   the RAW is what is edited: with `neutral` the next opening is too
//   prepare()       → Promise of the render, before the RAW is gone back to under a
//                   LUT (or was edited on it): { path, version }, null where there
//                   is none to be had, or the photo is closed first. Never rejects.
//                   From then on the RAW is shown on it, as with the tool

import { useCallback, useEffect, useRef, useState } from "react";
import { useNeutralRawRender } from "../../../src/hooks/useRawEditSource";

export function useLutSource({ open, opening, active, item, isRaw, available, neutral, onOriginal }) {
  // Per opening (keyed, so the first render of the next one is already clean).
  const [neutralOf, setNeutralOf] = useState(null);
  const applies = isRaw && available;
  const neutralWanted = open && (neutralOf === opening || (neutral && onOriginal));
  const neutralRaw = useNeutralRawRender({ item, opening, enabled: open && applies && neutralWanted });
  useEffect(() => {
    if (!open) {
      setNeutralOf(null);
    } else if ((active || neutral) && applies && onOriginal) {
      setNeutralOf(opening);
    }
  }, [open, active, neutral, applies, opening, onOriginal]);

  const latest = useRef(null);
  latest.current = { canAsk: open && applies, opening, neutralWanted, neutralRaw };
  const waitersRef = useRef([]);
  const prepare = useCallback(() => new Promise((resolve) => {
    const now = latest.current;
    if (!now.canAsk || (now.neutralWanted && now.neutralRaw !== undefined)) {
      resolve(now.canAsk ? now.neutralRaw : null);
      return;
    }
    waitersRef.current.push(resolve);
    setNeutralOf(now.opening);
  }), []);
  useEffect(() => {
    if (neutralWanted && neutralRaw !== undefined) waitersRef.current.splice(0).forEach((go) => go(neutralRaw));
  }, [neutralWanted, neutralRaw]);
  useEffect(() => () => { waitersRef.current.splice(0).forEach((go) => go(null)); }, [open, opening]);

  const isNeutral = applies && neutralWanted;
  if (!onOriginal) return { sourceOverride: null, version: null, rendering: false, base: null, isNeutral, prepare };
  const sourceOverride = isRaw ? neutralRaw?.path || null : null;
  const rendering = applies && neutralWanted && neutralRaw === undefined;
  const base = !applies ? null
    : neutralRaw?.path ? (neutralRaw.renderer === "libraw" ? "libraw" : "apple")
    : rendering ? "rendering"
    : "embedded";
  return { sourceOverride, version: neutralRaw?.version ?? null, rendering, base, isNeutral, prepare };
}
