// The layers panel (docs/edit-document.md 8.1, 8.2): a card on the left of the stage that
// lists the whole document, the last drawn at the top. A click selects a row, ⇧ or ⌘
// (Ctrl) adds it or takes it away. Tab comes into the tree on the selected row, and the
// arrows go through it (treeKeys.js). A row is named in place (a double click, Return or
// F2), dragged among its siblings, and has a menu. Collapsed, it is a small button in the
// same corner and has no rows.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { canRename, deletesOf, hidesOf, kindOf, locksOf, stepSiblings } from "../doc/layerCommands";
import { LAYERS_PANEL_EDGE, LAYERS_PANEL_WIDTH } from "../imageMath";
import LayerMenu from "./LayerMenu";
import LayerRow from "./LayerRow";
import { dropOf } from "./layerTree";
import { onTreeKey, renames } from "./treeKeys";
import { useLayerTree } from "./useLayerTree";

// The same material as the tool's card on the right (PanelChrome): the editor's skin
// gives it --pop and no border (index.css, 8b).
const CARD = "pointer-events-auto rounded-xl border border-border/60 bg-chrome/95 shadow-overlay backdrop-blur-xl";

// ⇧ toggles as it did in the Text tool's list; ⌘, Ctrl on Windows, too (8.2).
export const togglesSelection = (event) => !!(event.shiftKey || event.metaKey || event.ctrlKey);

// The row the tree's one Tab stop is on: the first selected one shown, else the first.
export function focusableId(rows, selectedIds) {
  return (rows.find(({ id }) => selectedIds.has(id)) ?? rows[0])?.id ?? null;
}

// Which rows are drawn dimmed: those hidden, and what is in one that is.
export function dimmedIds(rows) {
  const dim = new Set();
  for (const row of rows) if (!row.visible || dim.has(row.parentId)) dim.add(row.id);
  return dim;
}

const rowOf = (list, id) => [...(list?.querySelectorAll("[data-layer-id]") ?? [])].find((el) => el.getAttribute("data-layer-id") === id);

const COPIES = ["attached", "placed", "element"];

/** What the menu on these rows can do (LayerMenu.menuItems' state). `id`: the row it is on,
 *  the one named; `canPaste`: whether there is something copied. */
export function menuStateOf(doc, ids, id, canPaste = false) {
  return {
    hides: hidesOf(doc, ids),
    locks: locksOf(doc, ids),
    can: {
      rename: canRename(doc, id),
      forward: stepSiblings(doc, ids, 1) !== doc,
      backward: stepSiblings(doc, ids, -1) !== doc,
      copy: ids.some((one) => COPIES.includes(kindOf(doc, one))),
      paste: canPaste,
      delete: deletesOf(doc, ids),
    },
  };
}

// Which half of a row the pointer is over: where a row dropped there goes.
function halfOf(event) {
  const box = event.currentTarget.getBoundingClientRect();
  return event.clientY < box.top + box.height / 2 ? "above" : "below";
}

/**
 * @param {object} props
 *   shown: open, or collapsed to its button
 *   doc, layout: the edit's; selectedIds, onSelectionChange(next | (prev) => next): the
 *     editor's one selection (useLayerSelection)
 *   depth: whether the photo has a depth field; size: the artboard's export size
 *   frozen: every row locked, its buttons not to be pressed, nothing named, dragged or
 *     with a menu (the Split tool)
 *   onHover(id, entered): a row the pointer is over, outlined on the canvas
 *   onShow(id), onLock(id): its two buttons; onOpen(), onCollapse(): the panel's
 *   onRename(id, name): a name typed ("" none); onOrder(parentId, ids): a row dropped,
 *     the children of its parent in their new order
 *   onAction(key, ids): an item of the menu but Rename, on these rows (LayerMenu's keys);
 *   canPaste(): whether there is something copied
 */
export default function LayersPanel({
  shown, doc, layout, selectedIds, onSelectionChange, t, depth = false, size = null, frozen = false,
  onHover, onShow, onLock, onOpen, onCollapse, onRename, onOrder, onAction, canPaste,
}) {
  const listRef = useRef(null);
  const tree = useLayerTree({ doc, layout, selectedIds, t, depth });
  const { rows } = tree;
  // The row being named: { id, keys }, keys where Return or F2 began it, and the focus
  // goes back to the row when it ends.
  const [renaming, setRenaming] = useState(null);
  // The menu: { x, y, id, ids, keys }, on the row `id`, for `ids`.
  const [menu, setMenu] = useState(null);
  // The row a dragged one is over, where it can go: { id, half }.
  const [over, setOver] = useState(null);
  const dragRef = useRef(null);
  const refocusRef = useRef(null);

  // Collapsed, or in the Split tool, nothing is being named and there is no menu.
  const idle = !shown || frozen;
  useEffect(() => {
    if (!idle) return;
    setRenaming(null);
    setMenu(null);
  }, [idle]);

  // Back to the row a name was typed in from the keys, once it is a row again.
  useLayoutEffect(() => {
    const id = refocusRef.current;
    if (!id || renaming) return;
    refocusRef.current = null;
    rowOf(listRef.current, id)?.focus();
  });

  // What is selected, on the canvas too, is scrolled to: within the list only, nothing
  // around it moves.
  useEffect(() => {
    const list = listRef.current;
    const first = rows.find(({ id }) => selectedIds.has(id));
    const element = first && rowOf(list, first.id);
    if (!element) return;
    const box = list.getBoundingClientRect();
    const at = element.getBoundingClientRect();
    if (at.top < box.top) list.scrollTop -= box.top - at.top;
    else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom;
  }, [selectedIds, shown]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!shown) {
    return (
      <button
        type="button"
        data-testid="layers-panel-open"
        title={t("layers.expand")}
        aria-label={t("layers.expand")}
        className={`${CARD} absolute z-20 flex h-8 w-8 items-center justify-center text-muted hover:text-text`}
        style={{ left: LAYERS_PANEL_EDGE, top: LAYERS_PANEL_EDGE }}
        onClick={onOpen}
      >
        <PanelLeftOpen className="h-4 w-4" strokeWidth={1.75} />
      </button>
    );
  }

  const select = (id, event) => {
    if (!togglesSelection(event)) {
      onSelectionChange(new Set([id]));
      return;
    }
    onSelectionChange((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };
  const beginRename = (row, keys) => {
    if (frozen || !renames(row)) return;
    setMenu(null);
    setRenaming({ id: row.id, keys });
  };
  const go = (move) => {
    if (move.open) tree.open(move.open);
    else if (move.close) tree.close(move.close);
    else if (move.rename) beginRename(rows.find(({ id }) => id === move.rename), true);
    else if (move.focus) {
      onSelectionChange(new Set([move.focus]));
      rowOf(listRef.current, move.focus)?.focus();
    }
  };
  // A name typed, or not: the row is a row again, and the keys' focus goes back to it.
  // Not when the name ended for a click elsewhere: the focus is there.
  const endRename = (id) => {
    if (renaming?.keys && listRef.current?.contains(document.activeElement)) refocusRef.current = id;
    setRenaming(null);
  };

  const openMenu = (row, event) => {
    if (frozen || !onAction) return;
    const ids = selectedIds.has(row.id) ? rows.filter(({ id }) => selectedIds.has(id)).map(({ id }) => id) : [row.id];
    if (!selectedIds.has(row.id)) onSelectionChange(new Set([row.id]));
    // From the keys (the menu key, ⇧F10) there is no pointer: by the row.
    let { clientX: x, clientY: y } = event;
    if (!x && !y) {
      const box = event.currentTarget.getBoundingClientRect();
      [x, y] = [box.left + 24, box.bottom];
    }
    setMenu({ x, y, id: row.id, ids, keys: !event.clientX && !event.clientY });
  };
  const chooseMenu = (key) => {
    const { id, ids, keys } = menu;
    if (key === "rename") beginRename(rows.find((row) => row.id === id), keys);
    else onAction?.(key, ids);
  };

  // A row dragged among its siblings (dropOf): the line where it goes, none where it can't.
  const endDrag = () => {
    dragRef.current = null;
    setOver(null);
  };
  const dragStart = (row, event) => {
    if (frozen || renaming) {
      event.preventDefault();
      return;
    }
    dragRef.current = row.id;
    event.dataTransfer.effectAllowed = "move";
    try {
      event.dataTransfer.setData("text/plain", row.id);
    } catch {
      // Some drags carry no data: the row is in dragRef.
    }
    // A drop or a dragend can be swallowed (outside the window).
    const cleanup = () => {
      endDrag();
      for (const name of ["mouseup", "dragend", "drop"]) window.removeEventListener(name, cleanup);
    };
    for (const name of ["mouseup", "dragend", "drop"]) window.addEventListener(name, cleanup);
  };
  const dragOver = (row, event) => {
    if (!dragRef.current) return;
    const half = halfOf(event);
    if (!dropOf(rows, dragRef.current, row.id, half)) {
      setOver((now) => (now === null ? now : null));
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setOver((now) => (now?.id === row.id && now.half === half ? now : { id: row.id, half }));
  };
  const dragLeave = (row, event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOver((now) => (now?.id === row.id ? null : now));
  };
  const drop = (row, event) => {
    const dragged = dragRef.current;
    if (!dragged) return;
    event.preventDefault();
    const half = event.clientY ? halfOf(event) : over?.id === row.id ? over.half : null;
    endDrag();
    const order = half && dropOf(rows, dragged, row.id, half);
    if (order) onOrder?.(order.parentId, order.ids);
  };

  const tabStop = focusableId(rows, selectedIds);
  const dimmed = dimmedIds(rows);

  return (
    <section
      data-testid="layers-panel"
      data-editor-wheel-scope="layers"
      aria-label={t("layers.title")}
      className={`${CARD} absolute z-20 flex flex-col overflow-hidden`}
      style={{ left: LAYERS_PANEL_EDGE, top: LAYERS_PANEL_EDGE, width: LAYERS_PANEL_WIDTH, maxHeight: `calc(100% - ${2 * LAYERS_PANEL_EDGE}px)` }}
    >
      <div className="flex h-9 flex-none items-center justify-between pl-3.5 pr-1.5">
        <h2 className="text-[11px] font-semibold tracking-[0.04em] text-muted">{t("layers.title")}</h2>
        <button
          type="button"
          data-testid="layers-panel-collapse"
          title={t("layers.collapse")}
          aria-label={t("layers.collapse")}
          className="flex h-6 w-6 items-center justify-center rounded-md text-muted2 transition-colors hover:bg-hover hover:text-text"
          onClick={onCollapse}
        >
          <PanelLeftClose className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
      </div>
      <div
        ref={listRef}
        role="tree"
        aria-label={t("layers.title")}
        aria-multiselectable="true"
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2"
        onKeyDown={(event) => onTreeKey(event, rows, go)}
      >
        {rows.map((row) => (
          <LayerRow
            key={row.id}
            row={row}
            t={t}
            selected={selectedIds.has(row.id)}
            dimmed={dimmed.has(row.id)}
            size={row.kind === "artboard" ? size : null}
            focusable={row.id === tabStop}
            locked={frozen || row.locked}
            frozen={frozen}
            onSelect={(event) => select(row.id, event)}
            onToggleOpen={() => tree.toggle(row.id)}
            onShow={onShow && (() => onShow(row.id))}
            onLock={onLock && (() => onLock(row.id))}
            onHover={(entered) => onHover?.(row.id, entered)}
            renaming={!frozen && renaming?.id === row.id}
            onBeginRename={() => beginRename(row, false)}
            onRename={(name) => {
              endRename(row.id);
              onRename?.(row.id, name);
            }}
            onCancelRename={() => endRename(row.id)}
            onMenu={(event) => openMenu(row, event)}
            dropLine={over?.id === row.id ? over.half : null}
            onDragStart={(event) => dragStart(row, event)}
            onDragOver={(event) => dragOver(row, event)}
            onDragLeave={(event) => dragLeave(row, event)}
            onDrop={(event) => drop(row, event)}
            onDragEnd={endDrag}
          />
        ))}
      </div>
      {menu && doc && !frozen && (
        <LayerMenu
          x={menu.x}
          y={menu.y}
          state={menuStateOf(doc, menu.ids, menu.id, !!canPaste?.())}
          t={t}
          onAction={chooseMenu}
          onClose={() => setMenu(null)}
        />
      )}
    </section>
  );
}
