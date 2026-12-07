// Geometry shared by BOTH processes. The renderer previews the seamless split
// (SplitOverlay, the canvas export path) and the main process cuts the real
// pixels (ipc/saveFile.js processAndSavePanels); if the two ever disagree on
// where a panel edge falls, the export shows a seam or an overlap that no
// unit test on either side alone would catch. So there is exactly one copy.
//
// Plain ESM with no imports: Vite bundles it into the renderer, and the main
// process loads it with require() (Node ≥ 22.12 / Electron ≥ 28 resolve ESM
// synchronously, including from inside the packaged asar). Keep it
// dependency-free so that stays true.

// Cumulative rounding, so adjacent panels share an edge pixel-exactly (no
// gap, no overlap); widths differ by at most 1px.
export function panelBoundaries(width, count) {
  const bounds = [];
  for (let i = 0; i <= count; i++) bounds.push(Math.round((i * width) / count));
  return bounds;
}

// The panels a whole-pixel rect R ({ x, y, w, h }, as editGeometry's boxToPx
// gives a region of the artboard) is cut into, left to right, each as sharp's
// extract takes one: { left, top, width, height }. Null where R is narrower
// than one pixel a panel.
export function windowsOf(R, count) {
  if (!R || !Number.isInteger(count) || count < 1 || !(R.w >= count)) return null;
  const bounds = panelBoundaries(R.w, count);
  return bounds.slice(1).map((end, i) => ({ left: R.x + bounds[i], top: R.y, width: end - bounds[i], height: R.h }));
}

// Whether windows are a row that tiles without a gap or an overlap: whole
// pixels, each inside a { w, h } raster and a pixel wide at least, all of one
// top and height, each starting where the one before it ends. What the main
// process checks before it cuts.
export function windowsTile(windows, { w, h }) {
  if (!Array.isArray(windows) || !windows.length) return false;
  const [{ top, height }] = windows;
  return windows.every((win, i) => [win.left, win.top, win.width, win.height].every(Number.isInteger)
    && win.width >= 1 && win.height >= 1 && win.top === top && win.height === height
    && win.left >= 0 && win.top >= 0 && win.left + win.width <= w && win.top + win.height <= h
    && (i === 0 || win.left === windows[i - 1].left + windows[i - 1].width));
}
