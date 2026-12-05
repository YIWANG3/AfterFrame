// Text tool — new texts, the clipboard and the order of the layers. What is selected
// is the editor's (useLayerSelection), and so is a deletion, a command of the
// document's; the layer STACK + undo/redo, and what was copied, live in the unified
// history, useEditDocument (commit is its commitLayers). Each action here commits a
// single history entry. Extracted from EditorOverlay (Phase 3b).

import { createDefaultLayer } from "../textState";
import { addLayers } from "../layerEdits";
import { isTextLayer, moveLayerBy } from "../layerStack";

// Where pasted layers land: a little off the ones they are copies of, or in the
// middle when one of them is not on the output there (copied in another crop).
// All of them by the same distance: what was copied together keeps its layout.
const PASTE_OFFSET = 0.02;
const inOutput = (v) => v >= 0 && v <= 1;
const middle = (values) => (Math.min(...values) + Math.max(...values)) / 2;
function pastePositions(copied) {
  const beside = copied.map(({ x, y }) => ({ x: x + PASTE_OFFSET, y: y + PASTE_OFFSET }));
  if (beside.every(({ x, y }) => inOutput(x) && inOutput(y))) return beside;
  const dx = 0.5 - middle(copied.map((l) => l.x));
  const dy = 0.5 - middle(copied.map((l) => l.y));
  return copied.map(({ x, y }) => ({ x: x + dx, y: y + dy }));
}

// `displayBasisRef`: { toDisplay, fromDisplay, contentCentre }, stored layers ⇄ the output on
// screen, as of the last render (the editor derives it after this hook). `getCopiedOnBoard`:
// the ids of the copied layers that were on the artboard (editHistory.copiedOnBoard). It has
// no default: without it every paste would land on the photo, and nothing would say so.
// `selectedIds`, `setSelectedIds`: the editor's selection (useLayerSelection).
export function useTextTool({
  layers, layersRef, commit, copyLayers, getCopiedLayers, getCopiedOnBoard, displayBasisRef, selectedIds, setSelectedIds,
}) {
  function moveLayer(id, direction) {
    commit((now) => moveLayerBy(now, id, direction));
  }

  // A new text: in the middle of what the crop keeps of the photo, which is not the
  // output's where the margins differ, at the size it has on the output.
  function addText(layer) {
    const view = displayBasisRef.current;
    commit((now) => addLayers(now, [layer], view, view.contentCentre));
    setSelectedIds(new Set([layer.id]));
  }

  function addTextLayer(text) {
    const nl = createDefaultLayer({ text: text || "Test Text" });
    addText(nl);
    // Post-add count so callers (e2e) don't wait for a re-render.
    return { id: nl.id, count: layersRef.current.length };
  }

  // Whichever texts are selected, on the photo or on the artboard.
  function copySelection() {
    copyLayers(new Set(layers.filter((l) => isTextLayer(l) && selectedIds.has(l.id)).map(({ id }) => id)));
  }

  // A copy goes where what it is a copy of was: on the photo, or on the artboard as one of
  // the user's own (a template's line too: it is no line of the template's any more).
  function pasteClipboard() {
    const copied = getCopiedLayers();
    if (!copied.length) return;
    const wasOnBoard = getCopiedOnBoard();
    const { toDisplay, fromDisplay } = displayBasisRef.current;
    const shown = toDisplay(copied);
    const at = pastePositions(shown);
    const places = fromDisplay(shown.map((l, i) => ({ ...l, ...at[i] })));
    const pasted = copied.map((l, i) => {
      const { id, ...rest } = l;
      return createDefaultLayer({ ...rest, x: places[i].x, y: places[i].y });
    });
    const onBoard = pasted.filter((_, i) => wasOnBoard.has(copied[i].id)).map(({ id }) => id);
    commit((now) => [...now, ...pasted], { onBoard });
    setSelectedIds(new Set(pasted.map((p) => p.id)));
  }

  return { moveLayer, addText, addTextLayer, copySelection, pasteClipboard };
}
