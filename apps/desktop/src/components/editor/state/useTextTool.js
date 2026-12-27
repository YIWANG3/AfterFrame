// Copy and paste of what is selected, of every kind. What was copied lives in the edit's history
// (doc/clipboard.js), and with it from photo to photo.

import { isWash } from "../../../../shared/editDocument.mjs";
import { newGroupId, newPictureId, newShapeId, newTextId, newWashId } from "../textState";

const NEW_ID = { text: newTextId, image: newPictureId, shape: newShapeId };
const idOf = (node) => (isWash(node) ? newWashId() : NEW_ID[node.type]());

/**
 * @param {object} options
 *   copyNodes, paste: useEditDocument's
 *   selectedIds, setSelectedIds: the editor's selection (useLayerSelection)
 */
export function useTextTool({ copyNodes, paste, selectedIds, setSelectedIds }) {
  function copySelection() {
    copyNodes([...selectedIds]);
  }

  // One more of what was copied, as a step, and what is selected; nothing where nothing was.
  function pasteClipboard() {
    const pasted = paste({ idOf, groupIdOf: newGroupId });
    if (pasted.length) setSelectedIds(new Set(pasted));
  }

  return { copySelection, pasteClipboard };
}
