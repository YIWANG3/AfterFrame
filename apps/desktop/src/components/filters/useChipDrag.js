// Dragging a facet chip left or right along the filter bar to reorder it.
//
// A press that moves less than DRAG_THRESHOLD is a click, so the chip's own
// popover, stars and toggles work as before. Once it moves further, the chip
// follows the pointer (pointer capture on the chip's wrapper) and the chip it
// would land before shows a mark; the DOM is not reordered while dragging,
// which would drop the pointer capture. Dropping calls onMove(id, beforeId),
// beforeId null meaning the end. Near either edge the row scrolls itself.

import { useRef, useState } from "react";

const DRAG_THRESHOLD = 5;
const EDGE = 28;

export default function useChipDrag({ ids, rowRef, onMove, enabled = true }) {
  const press = useRef(null);
  const swallowClick = useRef(false);
  const [drag, setDrag] = useState(null); // { id, beforeId }

  const targetAt = (x, draggedId) => {
    const row = rowRef.current;
    if (!row) return null;
    for (const id of ids) {
      if (id === draggedId) continue;
      const el = row.querySelector(`[data-facet-chip="${id}"]`);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (x < rect.left + rect.width / 2) return id;
    }
    return null;
  };

  const end = (event) => {
    const current = press.current;
    press.current = null;
    if (!current) return;
    if (event?.currentTarget?.hasPointerCapture?.(current.pointerId)) event.currentTarget.releasePointerCapture(current.pointerId);
    setDrag(null);
    return current;
  };

  const bind = (id) => {
    if (!enabled || !ids.includes(id)) return { "data-facet-chip": id };
    const dragging = drag?.id === id;
    return {
      "data-facet-chip": id,
      "data-dragging": dragging ? "true" : undefined,
      "data-drop-before": drag && drag.id !== id && drag.beforeId === id ? "true" : undefined,
      onPointerDown: (event) => {
        if (event.button !== 0) return;
        swallowClick.current = false;
        // An open panel is portaled to <body>, but React still bubbles its
        // presses here: a slider dragged in it is not the chip being moved.
        press.current = event.currentTarget.contains(event.target)
          ? { id, x: event.clientX, pointerId: event.pointerId, moved: false } : null;
      },
      onPointerMove: (event) => {
        const current = press.current;
        if (!current || current.pointerId !== event.pointerId) return;
        if (!current.moved) {
          // Let go of where the chip didn't hear of it.
          if (!event.buttons) { press.current = null; return; }
          if (Math.abs(event.clientX - current.x) < DRAG_THRESHOLD) return;
          current.moved = true;
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        const row = rowRef.current;
        if (row) {
          const rect = row.getBoundingClientRect();
          if (event.clientX < rect.left + EDGE) row.scrollLeft -= 8;
          else if (event.clientX > rect.right - EDGE) row.scrollLeft += 8;
        }
        const beforeId = targetAt(event.clientX, id);
        setDrag((prev) => (prev?.id === id && prev.beforeId === beforeId ? prev : { id, beforeId }));
      },
      onPointerUp: (event) => {
        const current = end(event);
        if (!current?.moved) return;
        swallowClick.current = true;
        onMove(current.id, targetAt(event.clientX, current.id));
      },
      onPointerCancel: end,
      onLostPointerCapture: () => { if (press.current?.moved) { press.current = null; setDrag(null); } },
      // The click that follows a drop is not a click on the chip.
      onClickCapture: (event) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
    };
  };

  return { bind, draggingId: drag?.id || null };
}
