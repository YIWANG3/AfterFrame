// The LUTs in their groups: the photo through each, made as its cell comes into view. A big
// library has over a thousand cells, all of them in the document: so a cell is drawn again only
// for what changes in it, takes its thumbnail from a store of its own (lut/thumbStore.js), and
// one observer watches them all.

import { memo, useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, FolderOpen, History, Star } from "lucide-react";
import { lutName } from "./lutNames";

const GRID_COLUMNS = { 2: "grid-cols-2", 3: "grid-cols-3" };
// A thumbnail is asked for this long before its cell is seen.
const AHEAD = "200px 0px";

export function LogBadge({ t }) {
  return (
    <span
      className="pointer-events-none rounded bg-black/65 px-1 py-px text-[9px] font-semibold uppercase tracking-wide text-amber-300"
      title={t("logHint")}
      data-testid="lut-log-badge"
    >
      Log
    </span>
  );
}

// The cells that wait for a thumbnail, and which of them are in view: watch(el, id) until what
// it returns is called. A cell gives up only what it asked for: the LUT may be in view in
// another one, and an observer also reports a cell that starts out of view.
function useCellsInView(scrollRef, onRequest, onCancel) {
  const watchedRef = useRef(null); // { observer, cells: el → { id, isAsked } }, while there are any
  return useCallback((el, id) => {
    if (!watchedRef.current) {
      const cells = new Map();
      const report = (entries) => {
        for (const { target, isIntersecting } of entries) {
          const cell = cells.get(target);
          if (!cell || isIntersecting === cell.isAsked) continue;
          cell.isAsked = isIntersecting;
          if (isIntersecting) onRequest(cell.id);
          else onCancel(cell.id);
        }
      };
      watchedRef.current = { cells, observer: new IntersectionObserver(report, { root: scrollRef.current, rootMargin: AHEAD }) };
    }
    const watched = watchedRef.current;
    const { cells, observer } = watched;
    const cell = { id, isAsked: false };
    cells.set(el, cell);
    observer.observe(el);
    return () => {
      cells.delete(el);
      observer.unobserve(el);
      if (cell.isAsked) onCancel(id);
      if (cells.size) return;
      observer.disconnect();
      if (watchedRef.current === watched) watchedRef.current = null;
    };
  }, [scrollRef, onRequest, onCancel]);
}

// One LUT: the photo graded by it.
const LutCell = memo(function LutCell({ entry, groupKey, isSelected, isCurrent, error, aspect, thumbs, watch, onSelect, onMenu, t }) {
  const ref = useRef(null);
  const subscribe = useCallback((listener) => thumbs.subscribe(entry.id, listener), [thumbs, entry.id]);
  const thumb = useSyncExternalStore(subscribe, () => thumbs.get(entry.id));
  // One whose file was found to be no LUT gets none.
  const isWaiting = thumb === undefined && !entry.error;
  useEffect(() => (isWaiting ? watch(ref.current, entry.id) : undefined), [isWaiting, watch, entry.id]);

  // The arrow keys move the current cell: keep it in view. Not as the list comes back, which
  // is scrolled as it was left.
  const wasCurrentRef = useRef(isCurrent);
  useEffect(() => {
    if (isCurrent && !wasCurrentRef.current) ref.current?.scrollIntoView({ block: "nearest" });
    wasCurrentRef.current = isCurrent;
  }, [isCurrent]);

  const broken = error || entry.error;
  const name = lutName(entry, t);
  return (
    <button
      ref={ref}
      type="button"
      data-lut-cell={entry.id}
      data-lut-name={entry.name}
      data-lut-group-key={groupKey}
      data-selected={isSelected ? "true" : "false"}
      data-current={isCurrent ? "true" : "false"}
      onClick={() => onSelect(entry, groupKey)}
      onContextMenu={(event) => onMenu(event, entry)}
      title={broken ? `${name} · ${t(`errors.${broken}`, { defaultValue: broken })}` : name}
      className="group flex min-w-0 flex-col gap-1 text-left"
    >
      <div
        className={[
          "relative w-full overflow-hidden rounded-app bg-app transition",
          isSelected ? "ring-2 ring-[rgb(var(--accent-color))]" : "ring-1 ring-border/50 group-hover:ring-border",
        ].join(" ")}
        style={{ aspectRatio: String(Math.min(1.5, Math.max(0.75, aspect))) }}
      >
        {broken ? (
          <div className="absolute inset-0 flex items-center justify-center text-amber-400/80">
            <AlertTriangle className="h-4 w-4" />
          </div>
        ) : thumb ? (
          <img src={thumb} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          // Still: most of a big library waits out of view, and a thousand pulses there cost
          // each frame more than all else the list does.
          <div className="absolute inset-0 bg-hover/60" />
        )}
        {entry.log ? <div className="absolute left-1 top-1"><LogBadge t={t} /></div> : null}
        {entry.favorite ? (
          <div className="absolute right-1 top-1 rounded bg-black/55 p-[2px]" title={t("favorite")} data-testid="lut-favorite-badge">
            <Star className="h-3 w-3 fill-amber-300 text-amber-300" />
          </div>
        ) : null}
      </div>
      <span className={["truncate text-[10.5px] leading-tight", isSelected ? "text-text" : "text-muted"].join(" ")}>
        {name}
      </span>
    </button>
  );
});

/**
 * Drawn again only for what it is given: all of it has to stay the same object until it is
 * another (useLutTool's is).
 * @param {object} props
 *   groups, collapsed, cursor, errors, thumbs: useLutTool's; aspect: its thumbAspect
 *   lutId: the LUT that is on, or null; columns: 2 or 3
 *   scrollRef: what the list scrolls in
 *   onRequest(id), onCancel(id): a cell of that LUT waits for its thumbnail in view, or no more
 *   onSelect(entry, groupKey), onMenu(event, entry), onToggle(groupKey)
 */
export default memo(function LutList({
  groups, collapsed, cursor, errors, thumbs, aspect, lutId, columns, scrollRef, onRequest, onCancel, onSelect, onMenu, onToggle, t,
}) {
  const watch = useCellsInView(scrollRef, onRequest, onCancel);
  return groups.map((group) => {
    const isCollapsed = collapsed.has(group.key);
    return (
      <div key={group.key} className="mb-2" data-lut-group={group.special || group.title || "library"}>
        <button
          type="button"
          className="flex w-full items-center gap-1 rounded px-1 py-1 text-left text-[10.5px] font-medium text-muted2 hover:text-text"
          onClick={() => onToggle(group.key)}
          title={group.source === "folder" ? group.root : undefined}
        >
          {isCollapsed ? <ChevronRight className="h-3 w-3 shrink-0" /> : <ChevronDown className="h-3 w-3 shrink-0" />}
          {group.special === "favorites" ? <Star className="h-3 w-3 shrink-0 fill-amber-300/80 text-amber-300/80" /> : null}
          {group.special === "recent" ? <History className="h-3 w-3 shrink-0" /> : null}
          <span className="min-w-0 flex-1 truncate">
            {group.special ? t(`${group.special}`) : group.title || t("ungrouped")}
          </span>
          {group.source === "folder" ? <FolderOpen className="h-3 w-3 shrink-0 opacity-60" /> : null}
          <span className="tabular-nums opacity-70">{group.luts.length}</span>
        </button>
        {!isCollapsed ? (
          <div className={["mt-1 grid gap-x-1.5 gap-y-2", GRID_COLUMNS[columns]].join(" ")}>
            {group.luts.map((entry) => (
              <LutCell
                key={`${group.key}:${entry.id}`}
                entry={entry}
                groupKey={group.key}
                isSelected={lutId === entry.id}
                isCurrent={!!cursor && cursor.groupKey === group.key && cursor.id === entry.id}
                error={errors[entry.id]}
                aspect={aspect}
                thumbs={thumbs}
                watch={watch}
                onSelect={onSelect}
                onMenu={onMenu}
                t={t}
              />
            ))}
          </div>
        ) : null}
      </div>
    );
  });
});
