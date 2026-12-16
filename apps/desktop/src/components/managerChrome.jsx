// The manager page's chrome, shared by its three tabs (FoldersView for
// collections, ManagerPages.jsx for smart collections and folders): the
// gallery toolbar's icon button and sort button, and the page's empty state.
// One markup, so the skin dresses every tab as it dresses the gallery.
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Album, Check, LayoutGrid, List, Plus, Search, X } from "lucide-react";
import { Button, cx, Z } from "../ui";
import useDismiss from "../ui/useDismiss";
import { localFileUrl } from "../utils/format";
import Popover from "./filters/Popover";
import { coverLayout } from "./foldersPage";

export function ToolbarIconButton({ className = "", ...props }) {
  return <Button variant="icon" className={cx("cursor-pointer disabled:hover:bg-transparent", className)} {...props} />;
}

// Toolbar.jsx's sort button. `options`: [{ value, label }].
export function ToolbarSortDropdown({ value, onChange, options, title, testId }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useDismiss(ref, () => setOpen(false), { enabled: open, z: Z.dropdown });
  const current = options.find((option) => option.value === value) || options[0];
  return (
    <div ref={ref} className="relative ml-1">
      <button
        type="button"
        data-testid={testId}
        title={title}
        className="flex h-8 w-[120px] cursor-pointer items-center justify-center rounded-md border border-border/70 bg-app px-2 text-[12px] text-text transition-colors hover:border-border"
        onClick={() => setOpen((c) => !c)}
      >
        <span className="truncate">{current?.label}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1.5 min-w-[170px] rounded-lg border border-border/60 bg-chrome p-1 shadow-overlay" style={{ zIndex: Z.dropdown }}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              className={cx(
                "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-hover",
                value === option.value ? "text-text" : "text-muted",
              )}
              onClick={() => { onChange(option.value); setOpen(false); }}
            >
              <span className="flex h-3.5 w-3.5 items-center justify-center">
                {value === option.value && <Check className="h-3 w-3 text-accent" />}
              </span>
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Nothing on the tab yet: what it is, and the way to make the first one.
export function ManagerEmptyState({ icon: Icon, title, hint, action = null, testId }) {
  return (
    <div data-testid={testId} className="flex h-[260px] flex-col items-center justify-center gap-3 rounded-[18px] bg-[var(--fill)] text-center">
      <Icon className="h-8 w-8 stroke-[1.4] text-muted2" />
      <div className="text-[13px] text-text">{title}</div>
      {hint && <div className="max-w-[360px] text-[12px] text-muted2">{hint}</div>}
      {action && <Button variant="secondary" size="sm" onClick={action.onClick}>{action.label}</Button>}
    </div>
  );
}

// Up to four of the newest photos, 1 whole / 2 halves / 3 one tall + two
// stacked / 4 a 2×2; the icon when there are none.
export function CoverMosaic({ paths, className = "", icon: Icon = Album }) {
  const n = coverLayout(paths?.length);
  if (!n) {
    return (
      <div className={cx("flex items-center justify-center bg-[var(--fill-2)] text-muted2", className)}>
        <Icon className="h-6 w-6 stroke-[1.4]" />
      </div>
    );
  }
  const shown = paths.slice(0, n);
  const grid = n === 1 ? "grid-cols-1" : n === 2 ? "grid-cols-2" : "grid-cols-2 grid-rows-2";
  return (
    <div data-cover-count={n} className={cx("grid gap-px bg-[var(--pane)]", grid, className)}>
      {shown.map((path, index) => (
        <img
          key={`${index}:${path}`}
          src={localFileUrl(path)}
          alt=""
          draggable={false}
          loading="lazy"
          className={cx("h-full w-full min-h-0 object-cover", n === 3 && index === 0 ? "row-span-2" : "")}
        />
      ))}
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
        <X className="h-3.5 w-3.5" />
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
          <Plus className="h-4 w-4 stroke-[1.8]" />
        </ToolbarIconButton>
      )}
      <div className="ml-2 mr-2 min-w-0 flex-1">{tabs}</div>
      <label className="relative block min-w-[96px] max-w-[176px] flex-1">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Escape" && query) { event.stopPropagation(); setQuery(""); } }}
          placeholder={placeholder}
          aria-label={placeholder}
          data-toolbar-search="true"
          data-testid="manager-search"
          className="h-8 w-full rounded-md border border-border/70 bg-app py-0 pl-7 pr-2 text-[12px] text-text outline-none placeholder:text-muted2 focus:border-accent/50"
        />
      </label>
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
          <LayoutGrid className="h-3.5 w-3.5 stroke-[1.6]" />
        </ToolbarIconButton>
        <ToolbarIconButton title={t("folders.viewList")} aria-label={t("folders.viewList")} aria-pressed={view === "list"} className={view === "list" ? "bg-selected text-accent" : ""} onClick={() => setView("list")}>
          <List className="h-3.5 w-3.5 stroke-[1.6]" />
        </ToolbarIconButton>
      </div>
    </div>
  );
}
