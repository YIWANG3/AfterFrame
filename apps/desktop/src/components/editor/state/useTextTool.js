// Text tool — selection + clipboard + layer CRUD actions. Owns which layers are
// selected; the layer STACK + undo/redo, and what was copied, live in the unified
// history, useEditDocument (commit is its commitLayers). Layer CRUD here commits a
// single history entry. Extracted from EditorOverlay (Phase 3b).

import { useEffect, useState } from "react";
import { createDefaultLayer } from "../textState";
import { addLayers, removeLayers } from "../layerEdits";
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
export function useTextTool({ layers, layersRef, commit, copyLayers, getCopiedLayers, getCopiedOnBoard, displayBasisRef }) {
  const [selectedIds, setSelectedIds] = useState(new Set());
  // The stack can lose layers without going through deleteLayer — undo of an
  // add, a preset swap — and a selection pointing at a vanished id kept the
  // inspector on a ghost layer. Drop ids that no longer exist whenever the
  // stack changes.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const live = new Set(layers.map((l) => l.id));
      const next = new Set([...prev].filter((id) => live.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [layers]);

  function moveLayer(id, direction) {
    commit((now) => moveLayerBy(now, id, direction));
  }

  function deleteLayer(id) {
    commit((now) => removeLayers(now, [id]));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  function selectLayers(ids) {
    setSelectedIds(new Set(ids));
  }

  function clearSelection() {
    setSelectedIds(new Set());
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

  function deleteSelection() {
    if (selectedIds.size === 0) return;
    commit((now) => removeLayers(now, selectedIds));
    setSelectedIds(new Set());
  }

  return {
    selectedIds, setSelectedIds,
    moveLayer, deleteLayer, selectLayers, clearSelection, addText, addTextLayer,
    copySelection, pasteClipboard, deleteSelection,
  };
}
