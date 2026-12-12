// The right card follows what the user picks in the layers panel (docs/edit-document.md 8.3
// and 8.11, U2's question 1): the tool that is open stays where it can edit what is picked,
// else Properties opens for it (panelOf.followTool). Only the user's own picks there go this
// way: a row clicked, ⇧ or ⌘ clicked, its menu opened, the arrows in the tree. What else
// selects (the canvas, Escape, a layer added or pasted, an undo that lets go of one, the next
// row after a Delete, the test backdoor) leaves the tool as it is. It is done in the pick's
// own handler: not in a state updater, which StrictMode calls twice, nor in an effect.

import { followTool, kindsOf } from "./panelOf";

/**
 * @param {object} editor
 *   doc: the document as it is now; selectedIds, setSelectedIds: the editor's one selection
 *   tool: the tool open
 *   flush(): makes what a panel still has waiting a step of its own (flushLayerCommit)
 *   switchTool(next): the right card to `next` for what is picked
 * @returns {function} pick(next | (selected) => next), the layers panel's onPick
 */
export function usePanelFollow({ doc, selectedIds, setSelectedIds, tool, flush, switchTool }) {
  return (pick) => {
    // ⇧ and ⌘ give what to make of the selection there is.
    const next = typeof pick === "function" ? pick(selectedIds) : pick;
    flush();
    setSelectedIds(next);
    const to = followTool(tool, kindsOf(doc, next));
    if (to !== tool) switchTool(to);
  };
}
