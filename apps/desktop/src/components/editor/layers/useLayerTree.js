// The layers panel's rows (layerTree.layerTreeOf) and which of the template's instances
// are open, the panel's own: no part of the edit or of its history (docs/edit-document.md,
// 8.13). An element selected on the canvas opens its instance, once, as it is selected:
// closed again with it still selected, it stays closed.

import { useMemo, useState } from "react";
import { FRAME_ID } from "../doc/legacy";
import { layerTreeOf } from "./layerTree";

const NONE = new Set();

// The instances the elements among `ids` are of: the frame's, the one there is.
const instancesOf = (ids) => ([...ids].some((id) => id.startsWith(`${FRAME_ID}/`)) ? [FRAME_ID] : []);

/**
 * @param {object} of
 *   doc, layout: the edit's document (none: no rows) and its layout; selectedIds: what is selected
 *   t: the editor's translation; depth: whether the photo has a depth of its own
 * → { rows, toggle(id), open(id), close(id) }
 */
export function useLayerTree({ doc, layout, selectedIds, t, depth }) {
  const [expanded, setExpanded] = useState(() => (instancesOf(selectedIds).length ? new Set(instancesOf(selectedIds)) : NONE));
  const [selectedFor, setSelectedFor] = useState(selectedIds);
  let shown = expanded;
  if (selectedFor !== selectedIds) {
    setSelectedFor(selectedIds);
    const opening = instancesOf(selectedIds).filter((id) => !expanded.has(id));
    if (opening.length) {
      shown = new Set([...expanded, ...opening]);
      setExpanded(shown);
    }
  }
  const rows = useMemo(() => (doc ? layerTreeOf(doc, layout, { expanded: shown, t, depth }) : []), [doc, layout, shown, t, depth]);
  const change = (id, open) => setExpanded((now) => {
    if (now.has(id) === open) return now;
    const next = new Set(now);
    if (open) next.add(id);
    else next.delete(id);
    return next;
  });
  return {
    rows,
    open: (id) => change(id, true),
    close: (id) => change(id, false),
    toggle: (id) => setExpanded((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    }),
  };
}
