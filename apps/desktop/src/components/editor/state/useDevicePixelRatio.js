// The screen's pixels per CSS pixel. Another display, or a zoom of the page, changes them,
// and with the window left as large as it was nothing else says so. The stage's canvases
// (PlanCanvas.jsx) and the width the framed stage is planned at (EditorOverlay, R5's C5b)
// read it alike.

import { useEffect, useReducer } from "react";

export function useDevicePixelRatio() {
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const [, again] = useReducer((n) => n + 1, 0); // not the density: another render may have seen it first
  useEffect(() => {
    const query = window.matchMedia?.(`(resolution: ${dpr}dppx)`);
    if (!query) return undefined;
    query.addEventListener("change", again);
    return () => query.removeEventListener("change", again);
  }, [dpr]);
  return dpr;
}
