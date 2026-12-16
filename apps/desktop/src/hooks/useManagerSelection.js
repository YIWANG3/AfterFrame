// The manager page's selection (collections and folders tabs alike), as a
// file manager's: a click selects one, ⌘/Ctrl adds or takes one away, Shift
// takes the range from the last one clicked in page order; ⌘A selects what the
// page shows, Escape clears, Enter opens a lone selection, Delete / Backspace
// acts on all of it. Keys are left alone while typing in a field, while
// `busy` (a name being edited), and while anything is open over the page: a
// menu, Settings, a confirm (ui/layers.js).
//
//   order   the ids in page order (what ⌘A and Shift take)
//   known   the ids that still exist: one that went away leaves the selection
//   keys    { onOpen(id), onDelete(ids), onKey(event, selected) → true if handled }

import { useEffect, useRef, useState } from "react";
import { selectRange } from "../components/foldersPage";
import { ownsKeys } from "../ui/layers";

export default function useManagerSelection({ order, known, busy = false, keys = {} }) {
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const anchorRef = useRef(null);
  const selected = [...selectedIds].filter((id) => !known || known.has(id));

  function select(id, event) {
    setSelectedIds((current) => {
      if (event?.shiftKey && anchorRef.current) return new Set(selectRange(order, anchorRef.current, id));
      if (event?.metaKey || event?.ctrlKey) {
        const next = new Set(current);
        if (next.has(id)) next.delete(id); else next.add(id);
        anchorRef.current = id;
        return next;
      }
      anchorRef.current = id;
      return new Set([id]);
    });
  }
  // Selected unless it already is (a right click on one of several keeps them all).
  function ensure(id) {
    if (selectedIds.has(id)) return;
    setSelectedIds(new Set([id]));
    anchorRef.current = id;
  }
  function selectOnly(ids) {
    setSelectedIds(new Set(ids));
    anchorRef.current = ids[ids.length - 1] ?? null;
  }
  const clear = () => { setSelectedIds(new Set()); anchorRef.current = null; };

  // The latest of everything the key handler reads, so it is registered once.
  const latest = useRef(null);
  latest.current = { order, selected, busy, keys, clear };
  useEffect(() => {
    function onKey(event) {
      if (event.defaultPrevented || !ownsKeys(null)) return;
      const { order: ids, selected: chosen, busy: editing, keys: handlers, clear: clearAll } = latest.current;
      const target = event.target;
      const typing = target instanceof HTMLElement && !!target.closest("input, textarea, [contenteditable]");
      if (event.key === "Escape") {
        if (!typing && chosen.length) { event.preventDefault(); clearAll(); }
        return;
      }
      if (typing || editing) return;
      if (handlers.onKey?.(event, chosen)) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        setSelectedIds(new Set(ids));
        return;
      }
      if (event.key === "Enter" && chosen.length === 1 && handlers.onOpen) { event.preventDefault(); handlers.onOpen(chosen[0]); return; }
      if ((event.key === "Delete" || event.key === "Backspace") && chosen.length && handlers.onDelete) {
        event.preventDefault();
        handlers.onDelete(chosen);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return {
    selected,
    isSelected: (id) => selectedIds.has(id),
    select,
    ensure,
    selectOnly,
    clear,
  };
}
