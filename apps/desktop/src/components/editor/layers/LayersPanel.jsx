// The layers panel (docs/edit-document.md 8.1, 8.2): a card on the left of the stage that
// lists the whole document, the last drawn at the top. A click selects a row, ⇧ or ⌘
// (Ctrl) adds it or takes it away. Tab comes into the tree on the selected row, and the
// arrows go through it (treeKeys.js). Collapsed, it is a small button in the same corner
// and has no rows.

import { useEffect, useRef } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { LAYERS_PANEL_EDGE, LAYERS_PANEL_WIDTH } from "../imageMath";
import LayerRow from "./LayerRow";
import { onTreeKey } from "./treeKeys";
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

/**
 * @param {object} props
 *   shown: open, or collapsed to its button
 *   doc, layout: the edit's; selectedIds, onSelectionChange(next | (prev) => next): the
 *     editor's one selection (useLayerSelection)
 *   depth: whether the photo has a depth field; size: the artboard's export size
 *   frozen: every row locked, its buttons not to be pressed (the Split tool)
 *   onHover(id, entered): a row the pointer is over, outlined on the canvas
 *   onShow(id), onLock(id): its two buttons; onOpen(), onCollapse(): the panel's
 */
export default function LayersPanel({
  shown, doc, layout, selectedIds, onSelectionChange, t, depth = false, size = null, frozen = false,
  onHover, onShow, onLock, onOpen, onCollapse,
}) {
  const listRef = useRef(null);
  const tree = useLayerTree({ doc, layout, selectedIds, t, depth });
  const { rows } = tree;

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
  const go = (move) => {
    if (move.open) tree.open(move.open);
    else if (move.close) tree.close(move.close);
    else if (move.focus) {
      onSelectionChange(new Set([move.focus]));
      rowOf(listRef.current, move.focus)?.focus();
    }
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
          />
        ))}
      </div>
    </section>
  );
}
