// A background pass on opening a catalog. `run` starts when `key` (null while
// the pass must wait — for the grid, for the map to open) is first seen, and
// never again for that key in this window.
//   - The catalog path: once per catalog, for what brings an older catalog up
//     to what this version records (dominant colours, photo orientation,
//     resolved AI locations). A catalog from this version has nothing to do
//     and answers without a job.
//   - The opening (useWorkspace's catalogOpening): each time a catalog becomes
//     the open one, for what may have happened while it wasn't (files that
//     landed in its watched folders).
// Best-effort: a failure is silent, and the next key tries its own.

import { useEffect, useEffectEvent, useRef } from "react";

export default function useCatalogCatchUp(key, run) {
  const doneRef = useRef(new Set());
  const start = useEffectEvent(async () => {
    try { await run(); } catch { /* best-effort */ }
  });
  useEffect(() => {
    if (!key || doneRef.current.has(key)) return;
    doneRef.current.add(key);
    void start();
  }, [key]);
}
