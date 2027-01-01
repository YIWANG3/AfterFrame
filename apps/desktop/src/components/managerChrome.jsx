// The manager page's chrome, shared by its three tabs (FoldersView for
// collections, ManagerPages.jsx for smart collections and folders): the
// gallery toolbar's icon button, and the page's empty state.
// One markup, so the skin dresses every tab as it dresses the gallery.
import { useTranslation } from "react-i18next";
import { Album, Check, LayoutGrid, List, Plus, X } from "lucide-react";
import { Button, cx, Z } from "../ui";
import { localFileUrl } from "../utils/format";
import Popover from "./filters/Popover";
import { ToolbarSortDropdown } from "./ToolbarDropdown";
import ToolbarSearch from "./ToolbarSearch";
import { coverLayout } from "./foldersPage";

export function ToolbarIconButton({ className = "", ...props }) {
  return <Button variant="icon" className={cx("cursor-pointer disabled:hover:bg-transparent", className)} {...props} />;
}

// Nothing on the tab yet: what it is, and the way to make the first one.
export function ManagerEmptyState({ icon: Icon, title, hint, action = null, testId }) {
  return (
    <div data-testid={testId} className="flex h-[260px] flex-col items-center justify-center gap-3 rounded-[18px] bg-[var(--fill)] text-center">
      <Icon className="h-8 w-8 text-muted2 stroke-[1.5]" />
      <div className="text-[13px] text-text">{title}</div>
      {hint && <div className="max-w-[360px] text-[12px] text-muted2">{hint}</div>}
      {action && <Button variant="secondary" size="sm" onClick={action.onClick}>{action.label}</Button>}
    </div>
  );
}

// Smaller in a card squeezed by a narrow window (cqi: .pocket is a container).
const MORE = "text-[length:clamp(10px,14cqi,15px)] font-medium tabular-nums";

// Up to four of the newest photos, 1 whole / 2 halves / 3 one tall + two
// stacked / 4 a 2×2; the icon when there are none. `more` ("+8") is written
// over the last of them, for a card that stands for more than it shows.
export function CoverMosaic({ paths, className = "", icon: Icon = Album, more = null }) {
  const n = coverLayout(paths?.length);
  if (!n) {
    return (
      <div className={cx("flex items-center justify-center bg-[var(--fill-2)] text-muted2", className)}>
        {more ? <span className={MORE}>{more}</span> : <Icon className="h-6 w-6 stroke-[1.5]" />}
      </div>
    );
  }
  const shown = paths.slice(0, n);
  const grid = n === 1 ? "grid-cols-1" : n === 2 ? "grid-cols-2" : "grid-cols-2 grid-rows-2";
  return (
    <div data-cover-count={n} className={cx("grid gap-px bg-[var(--pane)]", grid, className)}>
      {shown.map((path, index) => {
        const key = `${index}:${path}`;
        const photo = (
          <img
            key={key}
            src={localFileUrl(path)}
            alt=""
            draggable={false}
            loading="lazy"
            className={cx("h-full w-full min-h-0 object-cover", n === 3 && index === 0 ? "row-span-2" : "")}
          />
        );
        if (!more || index < n - 1) return photo;
        return (
          <div key={key} className="relative min-h-0 min-w-0">
            {photo}
            <span className={cx("cover-more absolute inset-0 flex items-center justify-center bg-black/55 text-white", MORE)}>{more}</span>
          </div>
        );
      })}
    </div>
  );
}

// A single-choice facet (status, last added): the chip reads the choice.
export function ChoicePopover({ label, value, options, onSelect, testId }) {
  const current = options.find((o) => o.value === value);
  return (
    <span data-testid={testId} className="contents">
      <Popover label={label} active={!!current} summary={current?.label} width={240}>
        <div className="popover-scroll -mr-2 max-h-[280px] overflow-y-auto pr-1">
          {options.map((option) => (
            <button
              key={String(option.value)}
              type="button"
              data-facet-option={String(option.value)}
              onClick={() => onSelect(option.value === value ? null : option.value)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[11px] text-muted hover:bg-hover hover:text-text"
            >
              <span className="flex h-3 w-3 items-center justify-center">{option.value === value && <Check className="h-3 w-3 text-accent" />}</span>
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.count != null && <span className="shrink-0 text-[10px] tabular-nums text-muted2">{option.count}</span>}
            </button>
          ))}
        </div>
      </Popover>
    </span>
  );
}

// The bar at the bottom while something is selected: what is, the actions
// on all of it (children), and a way out.
export function ManagerSelectionBar({ label, onClear, clearLabel, testId, children }) {
  return (
    <div
      data-testid={testId}
      className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-border/60 bg-chrome/90 py-2 pl-3.5 pr-2 text-[12px] text-text shadow-overlay backdrop-blur-md"
      style={{ zIndex: Z.dropdown }}
    >
      <span className="whitespace-nowrap">{label}</span>
      {children}
      <ToolbarIconButton size="sm" title={clearLabel} aria-label={clearLabel} onClick={onClear}>
        <X className="h-4 w-4" />
      </ToolbarIconButton>
    </div>
  );
}

// The toolbar of the smart collections and folders tabs, in the collections
// tab's markup (FoldersView): new, the tabs, a search field, the sort button,
// what `extra` adds, grid or list.
export function ManagerToolbar({ tabs, onNew, newLabel, query, setQuery, placeholder, sort, setSort, sorts, view, setView, extra = null }) {
  const { t } = useTranslation("nav");
  return (
    <div className="app-toolbar library-toolbar relative z-50 flex h-11 items-center gap-1 bg-chrome px-2.5">
      {onNew && (
        <ToolbarIconButton title={newLabel} aria-label={newLabel} data-testid="manager-new" onClick={onNew}>
          <Plus className="h-4 w-4" />
        </ToolbarIconButton>
      )}
      <div className="ml-2 mr-2 min-w-0 flex-1">{tabs}</div>
      <ToolbarSearch className="flex-1" query={query} onChange={setQuery} placeholder={placeholder} testId="manager-search" />
      <ToolbarSortDropdown
        value={sort}
        onChange={setSort}
        options={sorts.map((value) => ({ value, label: t(`manager.sorts.${value}`) }))}
        title={t("manager.sort")}
        testId="manager-sort"
      />
      {extra}
      <div className="toolbar-group flex items-center gap-0.5">
        <ToolbarIconButton title={t("folders.viewGrid")} aria-label={t("folders.viewGrid")} aria-pressed={view === "grid"} className={view === "grid" ? "bg-selected text-accent" : ""} onClick={() => setView("grid")}>
          <LayoutGrid className="h-4 w-4" />
        </ToolbarIconButton>
        <ToolbarIconButton title={t("folders.viewList")} aria-label={t("folders.viewList")} aria-pressed={view === "list"} className={view === "list" ? "bg-selected text-accent" : ""} onClick={() => setView("list")}>
          <List className="h-4 w-4" />
        </ToolbarIconButton>
      </div>
    </div>
  );
}
