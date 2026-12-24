// New layers on the photo, the clipboard and the order of the layers. What is selected
// is the editor's (useLayerSelection), and so is a deletion, a command of the
// document's; the layer STACK + undo/redo, and what was copied, live in the unified
// history, useEditDocument (commit is its commitLayers). Each action here commits a
// single history entry. Extracted from EditorOverlay (Phase 3b).

import { regroupOf } from "../doc/copiedTrees";
import { createDefaultLayer, createOverlayLayer, createStickerLayer, newGroupId } from "../textState";
import { addLayers } from "../layerEdits";
import { isOverlayLayer, isStickerLayer, moveLayerBy } from "../layerStack";

// Where pasted layers land: a little off the ones they are copies of, or in the
// middle when one of them is not on the output there (copied in another crop).
// All of them by the same distance: what was copied together keeps its layout.
const PASTE_OFFSET = 0.02;
const inOutput = (v) => v >= 0 && v <= 1;
const middle = (values) => (Math.min(...values) + Math.max(...values)) / 2;
// A wash has no place of its own: it covers the photo from an edge.
const hasPlace = (layer) => Number.isFinite(layer.x) && Number.isFinite(layer.y);
function pastePositions(copied) {
  const beside = copied.map(({ x, y }) => ({ x: x + PASTE_OFFSET, y: y + PASTE_OFFSET }));
  if (beside.every(({ x, y }) => inOutput(x) && inOutput(y))) return beside;
  const dx = 0.5 - middle(copied.map((l) => l.x));
  const dy = 0.5 - middle(copied.map((l) => l.y));
  return copied.map(({ x, y }) => ({ x: x + dx, y: y + dy }));
}

// A copy of a layer, by the maker of its kind: an id of its own, and none of another kind's
// fields (a sticker pasted as a text had every default of one).
function copyOf(layer, at) {
  const { id: _id, ...rest } = layer;
  if (isStickerLayer(layer)) return createStickerLayer(rest, { ...rest, ...at });
  if (isOverlayLayer(layer)) return createOverlayLayer(rest);
  return createDefaultLayer({ ...rest, ...at });
}

// `displayBasisRef`: { toDisplay, fromDisplay, contentCentre }, stored layers ⇄ the output on
// screen, as of the last render (the editor derives it after this hook). `getCopiedOnBoard`:
// the ids of the copied layers that were on the artboard (editHistory.copiedOnBoard);
// `getCopiedTrees`: the groups they were in (editHistory.copiedTrees). Neither has a default:
// without them every paste would land on the photo, in no group, and nothing would say so.
// `selectedIds`, `setSelectedIds`: the editor's selection (useLayerSelection). `copyNodes`: the
// history's copy, by the document's nodes (editHistory.copyNodes).
export function useTextTool({
  layersRef, commit, copyNodes, getCopiedLayers, getCopiedOnBoard, getCopiedTrees, displayBasisRef, selectedIds, setSelectedIds,
}) {
  function moveLayer(id, direction) {
    commit((now) => moveLayerBy(now, id, direction));
  }

  // A new text or sticker: in the middle of what the crop keeps of the photo, which is not
  // the output's where the margins differ, at the size it has on the output.
  function addLayer(layer) {
    const view = displayBasisRef.current;
    commit((now) => addLayers(now, [layer], view, view.contentCentre));
    setSelectedIds(new Set([layer.id]));
  }

  function addTextLayer(text) {
    const nl = createDefaultLayer({ text: text || "Test Text" });
    addLayer(nl);
    // Post-add count so callers (e2e) don't wait for a re-render.
    return { id: nl.id, count: layersRef.current.length };
  }

  // Whatever is selected that can be copied, of every kind: texts, stickers, logos, washes,
  // hidden or not (editHistory.copyNodes).
  function copySelection() {
    copyNodes([...selectedIds]);
  }

  // A copy goes where what it is a copy of was, whatever is selected: on the photo, or on the
  // artboard as one of the user's own (a template's line too: it is no line of the template's
  // any more). A wash goes on the photo, where it always is. What was copied with the group it
  // is in is in one like it, which is selected as the group was.
  function pasteClipboard() {
    const copied = getCopiedLayers();
    if (!copied.length) return;
    const wasOnBoard = getCopiedOnBoard();
    const { toDisplay, fromDisplay } = displayBasisRef.current;
    const placed = copied.filter(hasPlace);
    const shown = toDisplay(placed);
    const at = pastePositions(shown);
    const places = fromDisplay(shown.map((l, i) => ({ ...l, ...at[i] })));
    const placeOf = new Map(placed.map((l, i) => [l, { x: places[i].x, y: places[i].y }]));
    const pasted = copied.map((l) => copyOf(l, placeOf.get(l) ?? {}));
    const onBoard = pasted.filter((_, i) => wasOnBoard.has(copied[i].id)).map(({ id }) => id);
    const { regroup, top } = regroupOf(getCopiedTrees(), pasted.map(({ id }) => id), newGroupId);
    commit((now) => [...now, ...pasted], { onBoard, regroup });
    setSelectedIds(new Set(top));
  }

  return { moveLayer, addLayer, addTextLayer, copySelection, pasteClipboard };
}
