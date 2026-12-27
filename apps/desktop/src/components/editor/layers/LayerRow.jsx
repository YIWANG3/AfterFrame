// One row of the layers panel (docs/edit-document.md 8.2): an arrow where it has rows in
// it, what kind of thing it is, its name, its marks, and two buttons that are always
// there, to show or hide it and to lock it. The artboard and the photo are neither hidden
// nor locked: their row keeps the buttons' room empty, so the names line up.

import { useEffect, useRef } from "react";
import {
  Blend, ChevronDown, Eye, EyeOff, Group, Image, Layers, Lock, LockOpen, RectangleHorizontal, Type,
} from "lucide-react";
import InlineEdit from "../../InlineEdit";
import { PhotoFrame } from "../photoFrameIcon";
import { SHAPE_ICONS } from "../shapeIcons";
import PhotoThumb from "./PhotoThumb";
import { opens } from "./treeKeys";

const ICONS = {
  artboard: RectangleHorizontal, photo: Image, logo: Image, text: Type, image: Image, overlay: Blend, frame: PhotoFrame, group: Group,
  ...SHAPE_ICONS,
};

export const ROW_HEIGHT = 30;
// Each level in from the artboard's row, and how many there is room for: a row further in than
// that starts where those do, and its name keeps some of the panel's width.
export const ROW_INDENT = 14;
const MAX_INDENTS = 6;

// A button of a row: 22 px, drawn faintly until it is on (hidden, locked). A toggle: its
// name stays and aria-pressed says whether it is on; its title says what a click does.
function RowButton({ testId, on, label, title, disabled, onClick, children }) {
  return (
    <button
      type="button"
      data-testid={testId}
      tabIndex={-1}
      title={title}
      aria-label={label}
      aria-pressed={on}
      aria-disabled={disabled || undefined}
      draggable={false}
      onClick={(event) => {
        event.stopPropagation();
        if (!disabled) onClick?.();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      className={[
        "flex h-[22px] w-[22px] flex-none items-center justify-center rounded transition-colors",
        disabled ? "cursor-default text-muted2/50"
          : on ? "bg-[var(--fill-2)] text-text" : "text-muted2 hover:bg-hover hover:text-text",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

/**
 * @param {object} props
 *   row: layerTree's; selected; dimmed: hidden, or in what is hidden; position: { at, of },
 *     which one it is of those in its parent; size: the artboard's export size
 *     ("3000 × 2000"), on its row
 *   thumb: the photo's picture in place of its icon (PhotoThumb's source and onDrawn),
 *     on its row only
 *   focusable: the tree's one Tab stop
 *   locked: as it is shown (every row is in the Split tool, an element of a locked
 *     template is, what is in a locked group); frozen: its buttons can't be pressed, nor is it
 *     dragged or named, and they say why (the Split tool). What is locked with what it is in
 *     has no lock of its own to press.
 *   renaming: its name is being typed; dropLine: where rows dragged over it go, "above" or
 *     "below" it, or "into" it
 *   onSelect(event), onToggleOpen(), onShow(), onLock(), onHover(entered)
 *   onBeginRename(), onRename(name), onCancelRename(); onMenu(event): a right click
 *   onDragStart(event), onDragOver(event), onDragLeave(event), onDrop(event), onDragEnd()
 */
export default function LayerRow({
  row, selected = false, dimmed = false, position = null, size = null, thumb = null, focusable = false, locked = row.locked, frozen = false, t,
  renaming = false, dropLine = null,
  onSelect, onToggleOpen, onShow, onLock, onHover, onBeginRename, onRename, onCancelRename, onMenu,
  onDragStart, onDragOver, onDragLeave, onDrop, onDragEnd,
}) {
  const Icon = ICONS[row.icon] ?? Layers;
  const fixed = row.icon === "artboard" || row.icon === "photo";
  const indent = 6 + ROW_INDENT * Math.min(row.depth, MAX_INDENTS);
  const z = row.marks.z;
  // A row taken away from under the pointer (into a group that is closed) is told of no leave,
  // and its layer would stay outlined on the canvas.
  const hover = useRef(onHover);
  useEffect(() => { hover.current = onHover; });
  useEffect(() => () => hover.current?.(false), []);
  const glyph = <Icon className={`h-3.5 w-3.5 flex-none ${selected ? "text-text" : "text-muted"}${dimmed ? " opacity-40" : ""}`} strokeWidth={1.75} />;
  return (
    <div
      role="treeitem"
      aria-level={row.depth + 1}
      aria-posinset={position?.at}
      aria-setsize={position?.of}
      aria-selected={selected}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      tabIndex={focusable ? 0 : -1}
      data-layer-row={row.id}
      data-layer-id={row.id}
      data-layer-kind={row.kind}
      data-layer-depth={row.depth}
      data-layer-parent={row.parentId ?? undefined}
      data-testid={row.kind === "artboard" ? "artboard-row" : undefined}
      draggable={row.draggable && !frozen && !renaming}
      className={[
        "relative flex flex-none items-center gap-1.5 rounded-md pr-1 outline-offset-[-2px] transition-colors",
        selected ? "bg-[var(--fill-2)]" : "hover:bg-hover",
      ].join(" ")}
      style={{ height: ROW_HEIGHT, paddingLeft: indent }}
      onClick={onSelect}
      onDoubleClick={() => {
        if (!renaming && !frozen) onBeginRename?.();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu?.(event);
      }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      // pointerFocus lets go of a press at dragstart, and no pointerup follows: a row
      // dragged gives its focus up itself, so the arrows are not the tree's after it.
      onDragEnd={(event) => {
        event.currentTarget.blur();
        onDragEnd?.();
      }}
      onPointerEnter={() => onHover?.(true)}
      onPointerLeave={() => onHover?.(false)}
    >
      {dropLine === "into" ? (
        <span data-layer-drop-line="into" className="pointer-events-none absolute inset-0 rounded-md ring-1 ring-inset ring-[rgb(var(--accent-color))]" />
      ) : dropLine && (
        // From where the rows of its level begin: it is among those that it goes.
        <span
          data-layer-drop-line={dropLine}
          className={`pointer-events-none absolute right-2 h-0.5 rounded-full bg-[rgb(var(--accent-color))] ${dropLine === "above" ? "-top-px" : "-bottom-px"}`}
          style={{ left: indent }}
        />
      )}
      {opens(row) ? (
        <button
          type="button"
          tabIndex={-1}
          draggable={false}
          title={t(row.expanded ? "layers.collapseRow" : "layers.expandRow")}
          aria-label={t(row.expanded ? "layers.collapseRow" : "layers.expandRow")}
          className="flex h-3 w-3 flex-none items-center justify-center text-muted2 hover:text-text"
          onClick={(event) => {
            event.stopPropagation();
            onToggleOpen?.();
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <ChevronDown className={`h-3 w-3 transition-transform ${row.expanded ? "" : "-rotate-90"}`} strokeWidth={2} />
        </button>
      ) : <span className="w-3 flex-none" />}
      {/* One width for what a row is, so the names line up: the photo's picture is
          20 px, an icon 14 px in the middle of it. */}
      <span className="flex w-5 flex-none items-center justify-center">
        {thumb && row.icon === "photo" ? (
          <PhotoThumb source={thumb} onDrawn={thumb.onDrawn} fallback={glyph} dimmed={dimmed} />
        ) : glyph}
      </span>
      {renaming ? (
        // A click in the field is the field's: it neither selects nor opens the menu.
        <span
          className="min-w-0 flex-1"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <InlineEdit initial={row.label} placeholder={row.auto} allowEmpty onConfirm={onRename} onCancel={onCancelRename} />
        </span>
      ) : (
        <span className={`min-w-0 flex-1 truncate text-[12px] ${selected ? "text-text" : "text-muted"}${dimmed ? " opacity-40" : ""}`}>
          {row.label}
        </span>
      )}
      {/* A group with a name of its own: only its icon says what it is. */}
      {row.kind === "group" && row.label !== row.auto && <span className="sr-only">{row.auto}</span>}
      {/* Changed of its template: a dot, no words, as Edited is a mark of its own. */}
      {row.marks.changed && (
        <span
          data-testid={row.kind === "instance" ? "instance-overridden" : "instance-override"}
          className="h-[5px] w-[5px] flex-none rounded-full bg-warn"
          title={t("layers.marks.changed")}
          aria-label={t("layers.marks.changed")}
        />
      )}
      {row.icon === "photo" && (
        <span data-testid="layer-main" className="flex-none rounded bg-[var(--fill)] px-[5px] py-px text-[10px] text-muted" title={t("layers.mainPhotoHint")}>
          {t("layers.marks.main")}
        </span>
      )}
      {size && <span className="flex-none text-[10px] tabular-nums text-muted2">{size}</span>}
      {row.marks.lut && (
        <span className="flex-none rounded bg-[var(--fill)] px-[5px] py-px text-[10px] text-muted" title={t("layers.marks.lut")}>
          {t("layers.marks.lut")}
        </span>
      )}
      {row.marks.depth && (
        <span className="flex-none text-muted" title={t("layers.marks.depth")} aria-label={t("layers.marks.depth")}>
          <Layers className="h-2.5 w-2.5" strokeWidth={2} />
        </span>
      )}
      {z != null && (
        <span
          className="flex-none rounded bg-[var(--fill)] px-[5px] py-px text-[10px] tabular-nums text-muted"
          title={t("layers.marks.z", { value: Math.round(z * 100) })}
        >
          {Math.round(z * 100)}%
        </span>
      )}
      {fixed ? <span className="w-[50px] flex-none" /> : (
        <>
          <RowButton
            testId="layer-visibility"
            on={!row.visible}
            disabled={frozen}
            label={t("layers.hide", { name: row.label })}
            title={frozen ? t("layers.lockedInSplit") : t(row.visible ? "layers.hide" : "layers.show", { name: row.label })}
            onClick={onShow}
          >
            {row.visible ? <Eye className="h-[13px] w-[13px]" strokeWidth={1.75} /> : <EyeOff className="h-[13px] w-[13px]" strokeWidth={1.75} />}
          </RowButton>
          <RowButton
            testId="layer-lock"
            on={locked}
            disabled={frozen || !!row.lockedBy}
            label={t("layers.lock", { name: row.label })}
            title={frozen ? t("layers.lockedInSplit") : t(locked ? "layers.unlock" : "layers.lock", { name: row.label })}
            onClick={onLock}
          >
            {locked ? <Lock className="h-[13px] w-[13px]" strokeWidth={1.75} /> : <LockOpen className="h-[13px] w-[13px]" strokeWidth={1.75} />}
          </RowButton>
        </>
      )}
    </div>
  );
}
