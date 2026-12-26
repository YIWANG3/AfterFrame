// The layers panel's rows (layerTree.layerTreeOf) and which of the groups and of the
// template's instances are open, the panel's own: no part of the edit or of its history
// (docs/edit-document.md, 8.13). What is selected opens what it is in, a group or its
// instance, once, as it comes to be selected there: closed again with it still selected, it
// stays closed. A group that is selected itself, as one just made is, stays as it is.

import { useMemo, useState } from "react";
import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { placeIn } from "../doc/nodeTree";
import { layerTreeOf } from "./layerTree";

const NONE = new Set();

// What these are in that opens: the groups, and of an element the frame's instance, the one
// there is.
const aroundOf = (doc, ids) => new Set(doc ? [...ids].flatMap((id) => (id.startsWith(`${FRAME_ID}/`) ? FRAME_ID : placeIn(doc, id)?.groups ?? [])) : []);

/**
 * @param {object} of
 *   doc, layout: the edit's document (none: no rows) and its layout; selectedIds: what is selected
 *   t: the editor's translation; depth: whether the photo has a depth of its own
 * → { rows, toggle(id), open(id), close(id) }
 */
export function useLayerTree({ doc, layout, selectedIds, t, depth }) {
  const [expanded, setExpanded] = useState(NONE);
  // What was selected as it was last looked at, and what that was in.
  const [seen, setSeen] = useState({ ids: NONE, around: NONE });
  const around = useMemo(() => aroundOf(doc, selectedIds), [doc, selectedIds]);
  let shown = expanded;
  if (seen.ids !== selectedIds || seen.around.size !== around.size || [...around].some((id) => !seen.around.has(id))) {
    setSeen({ ids: selectedIds, around });
    const opening = [...around].filter((id) => !expanded.has(id) && (seen.ids !== selectedIds || !seen.around.has(id)));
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
