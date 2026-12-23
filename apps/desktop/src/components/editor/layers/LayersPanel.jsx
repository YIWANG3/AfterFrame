// The layers panel (docs/edit-document.md 8.1, 8.2): a card on the left of the stage that
// lists the whole document, the last drawn at the top. A click selects a row, ⇧ or ⌘
// (Ctrl) adds it or takes it away. Tab comes into the tree on the selected row, and the
// arrows go through it (treeKeys.js), unless something is open over the editor (its row
// menu). A row is named in place (a double click, Return or F2), dragged among its
// siblings or into something else, and has a menu. Collapsed, it is a small button in the
// same corner and has no rows. A control the keyboard is on that goes away hands the focus on
// (docs/focus-design.md): the button that collapses or opens it to the other, a row deleted
// to the next one, a row put in a group to the group's.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { keyboardFocused, useOwnsKeys } from "../../../ui/layers";
import { canRename, deletesOf, hidesOf, kindOf, locksOf, moveSiblings, stepSiblings } from "../doc/layerCommands";
import { placeIn, toggled, topmost } from "../doc/nodeTree";
import { LAYERS_PANEL_EDGE, LAYERS_PANEL_WIDTH } from "../imageMath";
import { togglesSelection } from "../state/useLayerSelection";
import LayerMenu from "./LayerMenu";
import LayerRow from "./LayerRow";
import { dropOf, zoneOf } from "./layerTree";
import { onTreeKey } from "./treeKeys";
import { useLayerTree } from "./useLayerTree";

// The same material as the tool's card on the right (PanelChrome): the editor's skin
// gives it --pop and no border (index.css, 8b).
const CARD = "pointer-events-auto rounded-xl border border-border/60 bg-chrome/95 shadow-overlay backdrop-blur-xl";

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

// Which one of how many a row is of what is in its parent, for a screen reader: the rows are
// one flat list. id → { at, of }.
function positionsOf(rows) {
  const among = new Map();
  for (const { id, parentId } of rows) among.set(parentId, [...(among.get(parentId) ?? []), id]);
  return new Map([...among.values()].flatMap((ids) => ids.map((id, i) => [id, { at: i + 1, of: ids.length }])));
}

const NONE = Object.freeze(new Set());

const rowOf = (list, id) => [...(list?.querySelectorAll("[data-layer-id]") ?? [])].find((el) => el.getAttribute("data-layer-id") === id);

/**
 * Where the keyboard's focus goes once the rows are drawn again after a key pressed on
 * the row `keys.id` (keys: { id, below, above }, the ids of the rows below and above it
 * then, nearest first), if it was lost (`lost`): back to that row where it still is (a
 * row moved, ⌘] ⌘[), else to the first row that is selected (a row grouped, its group; a
 * group undone, what was in it), else to the first of those below it still there, else above
 * it (a row deleted), and that one is selected. → { id, select } or null.
 */
export function refocusOf(rows, keys, lost, selectedIds = NONE) {
  if (!keys || !lost) return null;
  const there = new Set(rows.map(({ id }) => id));
  if (there.has(keys.id)) return { id: keys.id, select: false };
  const chosen = rows.find(({ id }) => selectedIds.has(id));
  if (chosen) return { id: chosen.id, select: false };
  const next = [...keys.below, ...keys.above].find((id) => there.has(id));
  return next ? { id: next, select: true } : null;
}

// Which of `actions` (LayersPanel's actionsOf) the menu has: to group and ungroup; to go over
// to the other side, off the photo where all of these are on it, onto it else; and on the row
// of a template's instance, to detach all of it.
function actionsIn(doc, ids, id, { group, ungroup, attach, detach, detachFrame }) {
  const onPhoto = ids.every((each) => placeIn(doc, each)?.side === "photo");
  return { group, ungroup, ...(onPhoto ? { detach } : { attach }), ...(kindOf(doc, id) === "instance" ? { detachFrame } : null) };
}

/** What the menu on these rows can do (LayerMenu.menuItems' state). `id`: the row it is on,
 *  the one named; `canPaste`: whether there is something copied; `canCopy(ids)`: whether
 *  Copy copies something of these (the edit's history says: editHistory.copiesOf);
 *  `actionsOf(ids)`: LayersPanel's. */
export function menuStateOf(doc, ids, id, canPaste = false, canCopy = null, actionsOf = null) {
  return {
    ...(actionsOf ? { actions: actionsIn(doc, ids, id, actionsOf(ids)) } : null),
    hides: hidesOf(doc, ids),
    locks: locksOf(doc, ids),
    can: {
      rename: canRename(doc, id),
      forward: stepSiblings(doc, ids, 1) !== doc,
      backward: stepSiblings(doc, ids, -1) !== doc,
      copy: !!canCopy?.(ids),
      paste: canPaste,
      delete: deletesOf(doc, ids),
    },
  };
}

// Which part of a row the pointer is over: where rows dropped there go.
function zoneUnder(row, event) {
  const box = event.currentTarget.getBoundingClientRect();
  return zoneOf(row, event.clientY - box.top, box.height);
}

// Where rows can be dropped with nobody to ask (`allows`): among their own siblings.
const amongSiblings = (doc) => (ids, to) => (
  ids.every((id) => placeIn(doc, id)?.parent?.id === to.parentId) && moveSiblings(doc, ids, to) !== doc
);

/**
 * @param {object} props
 *   shown: open, or collapsed to its button
 *   doc, layout: the edit's; selectedIds, onSelectionChange(next | (prev) => next): the
 *     editor's one selection (useLayerSelection)
 *   onPick(next | (prev) => next): what the user picks here (a row clicked, ⇧ or ⌘ clicked,
 *     its menu opened, the arrows in the tree), which the right card follows
 *     (inspect/usePanelFollow.js); onSelectionChange where there is none. What the panel
 *     selects of itself, the next row after a Delete, is onSelectionChange's
 *   depth: whether the photo has a depth field; size: the artboard's export size
 *   photoThumb: the photo's row's picture (PhotoThumb's source, and onDrawn), or none
 *   frozen: every row locked, its buttons not to be pressed, nothing named, dragged or
 *     with a menu (the Split tool)
 *   onHover(id, entered): a row the pointer is over, outlined on the canvas
 *   onShow(id), onLock(id): its two buttons; onOpen(), onCollapse(): the panel's
 *   onRename(id, name): a name typed ("" none)
 *   onMove(ids, to): these dropped, to: { parentId, above } (layerTree.dropOf); allows(ids, to):
 *     whether they can be. Without it, only among their siblings
 *   onAction(key, ids): an item of the menu but Rename, on these rows (LayerMenu's keys);
 *   canPaste(): whether there is something copied; canCopy(ids): whether Copy copies
 *     something of these
 *   actionsOf(ids): of these, what can be grouped, ungrouped, attached to the photo and
 *     detached from it, and the template detached: { group, ungroup, attach, detach,
 *     detachFrame }, each null where it can be, else why not (layerLabels.reasonLabel). Without
 *     it the menu has none of them
 */
export default function LayersPanel({
  shown, doc, layout, selectedIds, onSelectionChange, onPick = onSelectionChange, t, depth = false, size = null, photoThumb = null, frozen = false,
  onHover, onShow, onLock, onOpen, onCollapse, onRename, onMove, allows = amongSiblings(doc), onAction, canPaste, canCopy, actionsOf,
}) {
  const listRef = useRef(null);
  const tree = useLayerTree({ doc, layout, selectedIds, t, depth });
  const { rows } = tree;
  // The row being named: { id, keys }, keys where Return or F2 began it, and the focus
  // goes back to the row when it ends.
  const [renaming, setRenaming] = useState(null);
  // The menu: { x, y, id, ids, keys }, on the row `id`, for `ids`.
  const [menu, setMenu] = useState(null);
  // The part of a row that dragged ones are over, and where they go from there:
  // { id, zone, to }, `to` null where they can't.
  const [over, setOver] = useState(null);
  const dragRef = useRef(null); // the ids of the rows dragged
  const refocusRef = useRef(null);
  // The keys are the tree's only while nothing is open over the editor (its menu).
  const ownsKeys = useOwnsKeys();
  // A row the keyboard is on, as a key was pressed on it: { id, below, above }
  // (refocusOf), till the rows are drawn again or the key let go of.
  const keysRowRef = useRef(null);
  // The button that collapses the panel and the one that opens it again: one pressed from
  // the keys gives the focus to the other (keysButtonRef).
  const collapseRef = useRef(null);
  const openRef = useRef(null);
  const keysButtonRef = useRef(false);

  // Collapsed, in the Split tool, or until the next edit begins (its layers can have the
  // same ids), nothing is being named and there is no menu.
  const idle = !shown || frozen || !doc;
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

  // A row the keyboard was on, deleted or grouped by a key: its element taken away let go of
  // the focus, which goes on to the row that has what is selected now, or to the next one (or
  // back to the row itself, should drawing it in another place have let go of it). That next
  // row selected is no pick of the user's: the right card stays where it is.
  useLayoutEffect(() => {
    const keys = keysRowRef.current;
    if (!keys) return;
    keysRowRef.current = null;
    const active = document.activeElement;
    const move = refocusOf(rows, keys, !active || active === document.body, selectedIds);
    if (!move) return;
    if (move.select) onSelectionChange(new Set([move.id]));
    rowOf(listRef.current, move.id)?.focus();
  });
  // The key let go of, the pointer pressed, the window left: nothing to go back to.
  useEffect(() => {
    const forget = () => {
      keysRowRef.current = null;
    };
    const on = [["keyup", false], ["pointerdown", true], ["blur", false]];
    for (const [name, capture] of on) window.addEventListener(name, forget, capture);
    return () => {
      for (const [name, capture] of on) window.removeEventListener(name, forget, capture);
    };
  }, []);

  // Collapsed or opened from the keys: the focus is on the button there now.
  useLayoutEffect(() => {
    if (!keysButtonRef.current) return;
    keysButtonRef.current = false;
    (shown ? collapseRef : openRef).current?.focus();
  }, [shown]);
  const pressButton = (then) => (event) => {
    keysButtonRef.current = keyboardFocused(event.currentTarget);
    then?.();
  };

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
        ref={openRef}
        type="button"
        data-testid="layers-panel-open"
        title={t("layers.expand")}
        aria-label={t("layers.expand")}
        // A button's corners (tailwind.config.js), not the card's: rounded-xl stays for the
        // skin's material (index.css).
        className={`${CARD} !rounded-md absolute z-20 flex h-8 w-8 items-center justify-center text-muted hover:text-text`}
        style={{ left: LAYERS_PANEL_EDGE, top: LAYERS_PANEL_EDGE }}
        onClick={pressButton(onOpen)}
      >
        <PanelLeftOpen className="h-4 w-4" strokeWidth={1.75} />
      </button>
    );
  }

  // A row of the tree the keyboard is on: where its focus goes if the rows drawn again
  // have let go of it (refocusOf).
  const rememberKeysRow = (target) => {
    if (!keyboardFocused(target) || !target.matches('[role="treeitem"]')) return;
    const at = rows.findIndex(({ id }) => id === target.getAttribute("data-layer-id"));
    if (at < 0) return;
    const ids = rows.map(({ id }) => id);
    keysRowRef.current = { id: ids[at], below: ids.slice(at + 1), above: ids.slice(0, at).reverse() };
  };
  const select = (id, event) => {
    if (!togglesSelection(event)) {
      onPick(new Set([id]));
      return;
    }
    onPick((prev) => toggled(doc, prev, id));
  };
  const beginRename = (row, keys) => {
    if (frozen || !row || !doc || !canRename(doc, row.id)) return;
    setMenu(null);
    setRenaming({ id: row.id, keys });
  };
  const go = (move) => {
    if (move.open) tree.open(move.open);
    else if (move.close) tree.close(move.close);
    else if (move.rename) beginRename(rows.find(({ id }) => id === move.rename), true);
    else if (move.focus) {
      onPick(new Set([move.focus]));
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
    // All that is selected, what is in a group that is closed too: it is not among the rows.
    const ids = selectedIds.has(row.id)
      ? [...new Set([...rows.map(({ id }) => id).filter((id) => selectedIds.has(id)), ...selectedIds])]
      : [row.id];
    if (!selectedIds.has(row.id)) onPick(new Set([row.id]));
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

  // Rows dragged (dropOf): the line where they go, none where they can't. One that is selected
  // takes with it all that is.
  const endDrag = () => {
    dragRef.current = null;
    setOver(null);
  };
  const dragStart = (row, event) => {
    if (frozen || renaming) {
      event.preventDefault();
      return;
    }
    dragRef.current = selectedIds.has(row.id) ? topmost(doc, selectedIds) : [row.id];
    event.dataTransfer.effectAllowed = "move";
    try {
      event.dataTransfer.setData("text/plain", row.id);
    } catch {
      // Some drags carry no data: the rows are in dragRef.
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
    const zone = zoneUnder(row, event);
    // Asked once for each part of a row it is moved over, not with every move.
    const now = over?.id === row.id && over.zone === zone ? over : { id: row.id, zone, to: dropOf(rows, dragRef.current, row.id, zone, { allows }) };
    setOver(now);
    if (!now.to) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  };
  const dragLeave = (row, event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOver((now) => (now?.id === row.id ? null : now));
  };
  const drop = (row, event) => {
    const dragged = dragRef.current;
    if (!dragged) return;
    event.preventDefault();
    const zone = event.clientY ? zoneUnder(row, event) : over?.id === row.id ? over.zone : null;
    endDrag();
    const to = zone && dropOf(rows, dragged, row.id, zone, { allows });
    if (to) onMove?.(dragged, to);
  };

  const tabStop = focusableId(rows, selectedIds);
  const lineOn = (id) => {
    if (over?.id !== id || !over.to) return null;
    return over.to.parentId === id ? "into" : over.zone;
  };
  const dimmed = dimmedIds(rows);
  const positions = positionsOf(rows);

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
          ref={collapseRef}
          type="button"
          data-testid="layers-panel-collapse"
          title={t("layers.collapse")}
          aria-label={t("layers.collapse")}
          className="flex h-6 w-6 items-center justify-center rounded-md text-muted2 transition-colors hover:bg-hover hover:text-text"
          onClick={pressButton(onCollapse)}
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
        onKeyDown={(event) => {
          if (!ownsKeys()) return;
          rememberKeysRow(event.target);
          onTreeKey(event, rows, go);
        }}
      >
        {rows.map((row) => (
          <LayerRow
            key={row.id}
            row={row}
            t={t}
            selected={selectedIds.has(row.id)}
            dimmed={dimmed.has(row.id)}
            position={positions.get(row.id)}
            size={row.kind === "artboard" ? size : null}
            thumb={row.icon === "photo" ? photoThumb : null}
            focusable={row.id === tabStop}
            locked={frozen || row.locked || !!row.lockedBy}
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
            dropLine={lineOn(row.id)}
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
          state={menuStateOf(doc, menu.ids, menu.id, !!canPaste?.(), canCopy, actionsOf)}
          t={t}
          onAction={chooseMenu}
          onClose={() => setMenu(null)}
        />
      )}
    </section>
  );
}
