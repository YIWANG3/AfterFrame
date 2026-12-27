// What is selected in the editor: one selection over the whole document (docs/edit-
// document.md, 8.13), whatever picks it, and across modes and pages. Any row of the
// layers panel can be: a hidden node, the photo, the artboard, the template's instance.
//
// Ids that name nothing any more (an undone add, a template taken away) are let go of
// whenever the document changes. Not while it is not laid out: a template's elements
// are none until it is, so one that is selected would be lost in that moment.
// Letting go is the same however often it is done, so StrictMode's second run of the
// effect changes nothing. It is done as the document is drawn: later, it would also let go of
// what was made and selected meanwhile, which the document it goes by has not.
//
// The panel of the frame is of the template that is on, or of the artboard with none: with only
// that selected, a template taken away or put on (None, one picked, an undo) selects the other,
// and the panel stays.

import { useLayoutEffect, useState } from "react";
import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { boardOf } from "../doc/commands";
import { kindOf } from "../doc/layerCommands";
import { selectableIds } from "../layers/layerTree";

/**
 * @param {object} edit
 *   doc: the document as it is now; layout: where its layout puts things (doc/layout.js)
 */
export function useLayerSelection({ doc, layout }) {
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  useLayoutEffect(() => {
    if (!doc || !layout) return;
    const isKeepable = keepable(doc, layout);
    const boardId = boardOf(doc).id;
    const [from, to] = isKeepable(FRAME_ID) ? [boardId, FRAME_ID] : [FRAME_ID, boardId];
    setSelectedIds((prev) => (prev.size === 1 && prev.has(from) ? new Set([to]) : kept(prev, isKeepable)));
  }, [doc, layout]);

  return {
    selectedIds,
    setSelectedIds,
    selectLayers: (ids) => setSelectedIds(new Set(ids)),
  };
}

/** Whether a click in the layers panel adds what it is on to the selection or takes it away: ⇧,
 *  ⌘, Ctrl on Windows (8.2). (On the canvas ⌘ picks what is in a group: layers/picking.js.) */
export const togglesSelection = (event) => !!(event.shiftKey || event.metaKey || event.ctrlKey);

/** Whether a selected id can stay: it is a row of the document (layerTree.selectableIds),
 *  or an element of a template whose instance has nothing laid out yet and that was neither
 *  deleted nor detached. */
export function keepable(doc, layout) {
  const there = selectableIds(doc, layout);
  const waiting = boardOf(doc).children.filter((node) => node.type === "instance" && !layout.resolved?.[node.id]?.length);
  const isGone = (node, key) => node.hidden.includes(key) || (node.detached ?? []).includes(key);
  const waits = (id) => waiting.some((node) => id.startsWith(`${node.id}/`)
    && !isGone(node, id.slice(node.id.length + 1)) && kindOf(doc, id) === "element");
  return (id) => there.has(id) || waits(id);
}

/** Of `selected`, those `keep` says can stay; the same set where all of them can. */
export function kept(selected, keep) {
  if (selected.size === 0) return selected;
  const next = new Set([...selected].filter(keep));
  return next.size === selected.size ? selected : next;
}
