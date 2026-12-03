// Text tool — selection + clipboard + layer CRUD actions. Owns which layers are
// selected and the copy/paste clipboard; the layer STACK + undo/redo live in
// the unified useEditorHistory (commit is its commitLayers). Layer CRUD here
// commits a single history entry. Extracted from EditorOverlay (Phase 3b).
//
// The heavier "Apply text" bake (composite onto the source + reset the editor)
// stays in EditorOverlay — like the crop Apply, it's a cross-cutting operation,
// not tool-local state.

import { useEffect, useRef, useState } from "react";
import { createDefaultLayer } from "../textState";
import { isTextLayer, moveLayerBy, removeLayerById } from "../layerStack";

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

// `displayBasisRef`: { toDisplay, fromDisplay }, stored layers ⇄ the output on
// screen, as of the last render (the editor derives it after this hook).
export function useTextTool({ layers, layersRef, commit, displayBasisRef }) {
  const [selectedIds, setSelectedIds] = useState(new Set());
  // The stack can lose layers without going through deleteLayer — undo of an
  // add, Apply baking layers into the crop, a preset swap — and a selection
  // pointing at a vanished id kept the inspector on a ghost layer. Drop ids
  // that no longer exist whenever the stack changes.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const live = new Set(layers.map((l) => l.id));
      const next = new Set([...prev].filter((id) => live.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [layers]);
  const clipboardRef = useRef(null);

  function moveLayer(id, direction) {
    commit(moveLayerBy(layers, id, direction));
  }

  function deleteLayer(id) {
    commit(removeLayerById(layers, id));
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

  function addTextLayer(text) {
    // In the middle of the output, at the size it has there.
    const [nl] = displayBasisRef.current.fromDisplay([createDefaultLayer({ text: text || "Test Text", x: 0.5, y: 0.5 })]);
    const next = [...layers, nl];
    commit(next);
    setSelectedIds(new Set([nl.id]));
    // Post-add count so callers (e2e) don't wait for a re-render.
    return { id: nl.id, count: next.length };
  }

  function copySelection() {
    const copied = layers.filter((l) => isTextLayer(l) && selectedIds.has(l.id)).map((l) => ({ ...l }));
    if (copied.length > 0) clipboardRef.current = copied;
  }

  function pasteClipboard() {
    if (!clipboardRef.current?.length) return;
    const { toDisplay, fromDisplay } = displayBasisRef.current;
    const shown = toDisplay(clipboardRef.current);
    const at = pastePositions(shown);
    const places = fromDisplay(shown.map((l, i) => ({ ...l, ...at[i] })));
    const pasted = clipboardRef.current.map((l, i) => {
      const { id, ...rest } = l;
      return createDefaultLayer({ ...rest, x: places[i].x, y: places[i].y });
    });
    // Read the live layer stack (not the possibly-stale `layers` closure) so
    // rapid paste after another mutation doesn't clobber it.
    const currentLayers = layersRef.current || [];
    commit([...currentLayers, ...pasted]);
    setSelectedIds(new Set(pasted.map((p) => p.id)));
  }

  function deleteSelection() {
    if (selectedIds.size === 0) return;
    commit(layers.filter((l) => !selectedIds.has(l.id)));
    setSelectedIds(new Set());
  }

  return {
    selectedIds, setSelectedIds,
    moveLayer, deleteLayer, selectLayers, clearSelection, addTextLayer,
    copySelection, pasteClipboard, deleteSelection,
  };
}
