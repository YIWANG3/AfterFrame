import { useRef, useState } from "react";
import useDismiss from "../ui/useDismiss";
import api from "../api";
import { useTranslation } from "react-i18next";
import ActivityCenter from "./ActivityCenter";
import SearchBox from "./SearchBox";
import { LOCKED_HINT_KEY } from "./DesktopOnly";
import { COLLECTION_SORTS, LIBRARY_SORTS, RELEVANCE } from "../hooks/workspaceLogic";
import { Button, cx, Z } from "../ui";
import {
  CalendarDays,
  ArrowLeft,
  ChevronDown,
  Plus,
  RotateCw,
  Search,
  X,
  ArrowUpDown,
  LayoutGrid,
  Grid2x2,
  LayoutDashboard,
  Columns2,
  FolderInput,
  FolderPlus,
  ImagePlus,
  Play,
  Sparkles,
  Images,
  Check,
  Tags,
  SlidersHorizontal,
  Map as MapIcon,
  FolderTree,
  Trash2,
} from "lucide-react";

// Labels resolved at render via t(`toolbar.*`); these consts carry i18n keys.
const DISPLAY_MODES = [
  { key: "grid", icon: LayoutGrid },
  { key: "tiles", icon: Grid2x2 },
  { key: "justified", icon: LayoutDashboard },
  { key: "waterfall", icon: Columns2 },
];
export const DISPLAY_MODE_KEYS = DISPLAY_MODES.map((mode) => mode.key);


// Windows and Linux dialogs can't pick files and folders at once, so Import
// is two entries there (electron/importDialog.js). Not on the web: no platform.
const SPLIT_IMPORT = Boolean(api.platform) && api.platform !== "darwin";

// `cap` marks entries a bridge may declare unavailable (api.can) — the web
// bridge hides RAW sources, sidecar tasks and AI annotation.
const MENU_SECTIONS = [
  {
    key: "library",
    items: [
      ...(SPLIT_IMPORT
        ? [
          { key: "importFiles", icon: ImagePlus, action: "processedFiles" },
          { key: "importFolder", icon: FolderInput, action: "processedFolders" },
        ]
        : [{ key: "import", icon: ImagePlus, action: "processed" }]),
      { key: "addRawSources", icon: FolderPlus, action: "sources", cap: "rawSources" },
    ],
  },
  {
    key: "tasks",
    cap: "sidecarJobs",
    items: [
      { key: "runImport", icon: Play, action: "import" },
      { key: "runEnrichment", icon: Sparkles, action: "enrichment" },
      { key: "generatePreviews", icon: Images, action: "previews" },
    ],
  },
  {
    key: "ai",
    cap: "annotation",
    items: [
      { key: "annotateMissing", icon: Tags, action: "annotateMissing" },
      { key: "reannotateAll", icon: Tags, action: "annotateAll" },
    ],
  },
];

function IconButton({ className = "", ...props }) {
  return <Button variant="icon" className={cx("cursor-pointer disabled:hover:bg-transparent", className)} {...props} />;
}

// The four layout modes live in one compact dropdown (trigger shows the
// current mode's icon) instead of four toolbar buttons.
function DisplayModeDropdown({ displayMode, setDisplayMode }) {
  const { t } = useTranslation("nav");
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useDismiss(ref, () => setOpen(false), { enabled: open, z: Z.dropdown });

  const current = DISPLAY_MODES.find((mode) => mode.key === displayMode) || DISPLAY_MODES[0];
  const CurrentIcon = current.icon;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        data-testid="display-mode-trigger"
        aria-expanded={open}
        className="flex h-8 cursor-pointer items-center gap-1 rounded-md px-1.5 text-muted transition-colors hover:bg-hover hover:text-text"
        title={t("toolbar.displayMode")}
        onClick={() => setOpen((c) => !c)}
      >
        <CurrentIcon className="h-4 w-4" />
        <ChevronDown className="h-3 w-3 text-muted2" />
      </button>
      {open && (
        <div className="motion-popover motion-from-right absolute right-0 top-full mt-1.5 min-w-[150px] rounded-lg border border-border/60 bg-chrome p-1 shadow-overlay" style={{ zIndex: Z.dropdown }}>
          {DISPLAY_MODES.map(({ key, icon: Icon }) => (
            <button
              key={key}
              type="button"
              data-testid={`display-mode-${key}`}
              className={cx(
                "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-hover",
                displayMode === key ? "text-text" : "text-muted",
              )}
              onClick={() => { setDisplayMode(key); setOpen(false); }}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="flex-1">{t(`toolbar.display.${key}`)}</span>
              {displayMode === key && <Check className="h-3 w-3 text-accent" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// "Added" only means something inside a folder, so it is only offered there.
// `searching`: a search's photos, the best first until another order is picked.
function SortDropdown({ sort, setSort, inFolder = false, searching = false, compact = false }) {
  const SORT_OPTIONS = [...(searching ? [RELEVANCE] : []), ...(inFolder ? COLLECTION_SORTS : []), ...LIBRARY_SORTS];
  const { t } = useTranslation("nav");
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useDismiss(ref, () => setOpen(false), { enabled: open, z: Z.dropdown });

  const current = SORT_OPTIONS.includes(sort) ? sort : null;
  const label = current ? t(`toolbar.sort.${current}`) : t("toolbar.sortFallback");

  return (
    <div ref={ref} className={cx("relative ml-1", compact && "compact-sort")}>
      {compact ? (
        <IconButton
          aria-label={t("toolbar.sortFallback")}
          aria-expanded={open}
          title={label}
          onClick={() => setOpen((c) => !c)}
        >
          <ArrowUpDown className="h-4 w-4" />
        </IconButton>
      ) : <button
        type="button"
        title={label}
        aria-label={label}
        aria-expanded={open}
        className="toolbar-sort flex h-8 cursor-pointer items-center justify-center rounded-md border border-transparent px-2 text-[12px] text-text transition-colors"
        onClick={() => setOpen((c) => !c)}
      >
        <ArrowUpDown className="hidden h-4 w-4" aria-hidden="true" />
        <span className="flex items-center gap-1">
          {label}
          {(!current || current === "rating-desc" || current === RELEVANCE) && <ChevronDown aria-hidden="true" className="h-3 w-3 text-muted" />}
        </span>
      </button>}
      {open && (
        <div className="motion-popover motion-from-right absolute right-0 top-full mt-1.5 min-w-[160px] rounded-lg border border-border/60 bg-chrome p-1 shadow-overlay" style={{ zIndex: Z.dropdown }}>
          {SORT_OPTIONS.map((value) => (
            <button
              key={value}
              type="button"
              className={cx(
                "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-hover",
                sort === value ? "text-text" : "text-muted",
              )}
              onClick={() => { setSort(value); setOpen(false); }}
            >
              <span className="flex h-3.5 w-3.5 items-center justify-center">
                {sort === value && <Check className="h-3 w-3 text-accent" />}
              </span>
              {t(`toolbar.sort.${value}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Toolbar({
  // A small screen: the title and what finds photos, the search box behind
  // its button. How the grid looks, and refreshing it, are left out.
  compact = false,
  title,
  // Inside a nested collection: [{ id, name }] from the top down to it. The
  // ones above are links back up (onOpenTrail(id)), Finder's path bar.
  titleTrail = null,
  onOpenTrail,
  onReturnToSearch,
  // The search box's props (SearchBox.jsx), as App.jsx makes them.
  searchBox,
  // The grid shows what looks like an image (useWorkspace `reference`): in
  // that order, so there is nothing to sort by.
  reference,
  // The grid shows a search: the best first is one more order.
  searching = false,
  sort,
  setSort,
  inFolder = false,
  // In a folder on disk (not a collection: no custom order to sort by).
  inDiskFolder = false,
  // Inside a collection or a folder with others under it: whether their photos show too.
  hasSubfolders = false,
  includeDescendants = true,
  onToggleDescendants,
  refreshAll,
  onAddProcessed,
  onAddSources,
  onRunImport,
  onRunEnrichment,
  onRunPreviews,
  onAnnotateMissing,
  onAnnotateAll,
  displayMode,
  setDisplayMode,
  thumbSize,
  regularSize,
  setThumbSize,
  mapExpanded,
  onToggleMap,
  showFilters,
  onToggleFilters,
  filterCount = 0,
  // While photos are selected: removes them, as ⌫ does (App.jsx's
  // photo.delete), for a hand that stays on the mouse. Left out otherwise.
  onDeleteSelected,
  activityJobs,
  lastFinishedJob,
  onCancelJob,
  onPauseJob,
  onResumeJob,
}) {
  const { t } = useTranslation("nav");
  const dragStartSize = useRef(null);
  const { t: tc } = useTranslation("common");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchShown = !compact || searchOpen || Boolean(searchBox.query);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  useDismiss(menuRef, () => setMenuOpen(false), { enabled: menuOpen, z: Z.dropdown });
  const actionMap = {
    processed: onAddProcessed,
    processedFiles: () => onAddProcessed?.("files"),
    processedFolders: () => onAddProcessed?.("folders"),
    sources: onAddSources,
    import: onRunImport,
    enrichment: onRunEnrichment,
    previews: onRunPreviews,
    annotateMissing: onAnnotateMissing,
    annotateAll: onAnnotateAll,
  };

  const addMenu = (
      <div ref={menuRef} className={cx("relative", compact && "compact-add")}>
        <IconButton title={t("toolbar.addMenu")} aria-label={t("toolbar.addMenu")} aria-expanded={menuOpen} onClick={() => setMenuOpen((c) => !c)}>
          <Plus className="h-4 w-4" />
        </IconButton>
        {menuOpen ? (
          <>
            <div className={cx("motion-popover absolute top-full mt-2.5 w-[248px]", compact ? "motion-from-right right-0" : "motion-from-left", "rounded-lg border border-border/60 bg-chrome p-1.5 shadow-overlay")} style={{ zIndex: Z.dropdown }}>
              {MENU_SECTIONS.map((section, sectionIndex) => (
                <div key={section.key} className={sectionIndex > 0 ? "mt-1 border-t border-border/80 pt-1.5" : ""}>
                  <div className="px-2.5 pb-1 text-[10px] font-medium uppercase tracking-[0.14em] text-muted2">
                    {t(`toolbar.menu.${section.key}`)}
                  </div>
                  {section.items.map(({ key, icon: Icon, action, cap }) => {
                    const locked = !api.can(section.cap) || !api.can(cap);
                    return (
                      <button
                        key={key}
                        type="button"
                        className={cx(
                          "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[12px] font-medium transition-colors",
                          locked ? "cursor-default text-muted2" : "cursor-pointer text-text hover:bg-hover",
                        )}
                        title={locked ? tc(LOCKED_HINT_KEY) : undefined}
                        onClick={async () => {
                          if (locked) return;
                          setMenuOpen(false);
                          await actionMap[action]?.();
                        }}
                      >
                        <Icon className={`h-4 w-4 shrink-0 ${locked ? "text-muted2/70" : "text-muted"}`} />
                        <span className="min-w-0 flex-1 truncate">{t(`toolbar.menu.${key}`)}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </>
        ) : null}
      </div>
  );

  return (
    <div className="app-toolbar gallery-toolbar relative z-50 flex h-11 items-center gap-1 bg-chrome px-2.5" data-search-open={compact && searchShown ? "true" : undefined}>
      {compact ? null : addMenu}
      {onReturnToSearch && (
        <IconButton className="shrink-0" aria-label={t("gallery.returnToSearch")} title={t("gallery.returnToSearch")} onClick={onReturnToSearch}>
          <ArrowLeft className="h-4 w-4" />
        </IconButton>
      )}

      {compact && searchShown ? null : <div className="ml-2 mr-2 flex min-w-0 flex-1 items-center">
        <div data-testid="gallery-title" className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-[-0.01em] text-text">
          {titleTrail?.length > 1 ? titleTrail.map((step, index) => (
            index < titleTrail.length - 1 ? (
              <span key={step.id}>
                <button
                  type="button"
                  data-trail-id={step.id}
                  onClick={() => onOpenTrail?.(step.id)}
                  className="cursor-pointer rounded font-medium text-muted transition-colors hover:text-text"
                >
                  {step.name}
                </button>
                <span className="text-muted3"> / </span>
              </span>
            ) : <span key={step.id}>{step.name}</span>
          )) : title}
        </div>
        {/* At the end of the title's room, which it takes from the title
            alone: nothing else moves as it comes and goes with the selection.
            (-mr-2 puts it the toolbar's gap from the next control.) */}
        {onDeleteSelected ? (
          <IconButton
            data-testid="toolbar-delete"
            aria-label={t("toolbar.delete")}
            title={t("toolbar.delete")}
            className="toolbar-title-action -mr-2 ml-1.5 shrink-0"
            onClick={onDeleteSelected}
          >
            <Trash2 className="h-4 w-4" />
          </IconButton>
        ) : null}
      </div>}

      {!compact && api.has("yearThumbnails") && (
        <IconButton data-testid="zoom-fit" className="toolbar-fit" title={t(thumbSize < 120 ? "zoom.back" : "zoom.fit")}
          aria-label={t(thumbSize < 120 ? "zoom.back" : "zoom.fit")} aria-pressed={thumbSize < 120}
          onClick={() => setThumbSize(thumbSize < 120 ? regularSize : 0)}>
          <CalendarDays size={16} />
        </IconButton>
      )}
      <div className="toolbar-thumbsize flex h-8 items-center gap-1.5 text-muted2">
        <span className="relative -top-px flex h-8 w-4 items-center justify-center text-[13px] leading-none">−</span>
        <input
          type="range"
          min={api.has("yearThumbnails") ? 0 : 120}
          max="300"
          step="4"
          value={thumbSize}
          onPointerDown={() => { dragStartSize.current = regularSize; }}
          onLostPointerCapture={() => { dragStartSize.current = null; }}
          onChange={(e) => setThumbSize(Number(e.target.value), dragStartSize.current)}
          className="w-16"
          aria-label={t("toolbar.thumbnailSize")}
        />
        <span className="relative -top-px flex h-8 w-4 items-center justify-center text-[13px] leading-none">+</span>
      </div>

      <div className="toolbar-modes flex items-center gap-1">
        <DisplayModeDropdown displayMode={displayMode} setDisplayMode={setDisplayMode} />
        {onToggleMap ? (
          <IconButton
            onClick={onToggleMap}
            aria-expanded={mapExpanded}
            title={mapExpanded ? t("toolbar.map.hide") : t("toolbar.map.show")}
            data-testid="map-toggle"
          >
            <MapIcon className="h-4 w-4" />
          </IconButton>
        ) : null}
      </div>

      {/* Flexible: shrinks before anything gets clipped, but never below usable */}
      {searchShown ? (
        <SearchBox {...searchBox} autoFocus={compact} className={cx("min-w-[132px]", compact ? "flex-1" : "max-w-[320px] flex-[1.6]")} />
      ) : (
        <IconButton aria-label={t("toolbar.search")} data-testid="toolbar-search-open" onClick={() => setSearchOpen(true)}>
          <Search className="h-4 w-4" />
        </IconButton>
      )}
      {compact && searchShown ? (
        <IconButton
          aria-label={t("toolbar.closeSearch")}
          data-testid="toolbar-search-close"
          onClick={() => { setSearchOpen(false); searchBox.setQuery(""); }}
        >
          <X className="h-4 w-4" />
        </IconButton>
      ) : null}

      {(inFolder || inDiskFolder) && hasSubfolders && onToggleDescendants && (
        <IconButton
          data-testid="toolbar-subfolders"
          aria-pressed={includeDescendants}
          aria-label={includeDescendants ? t("toolbar.withSubfolders") : t("toolbar.thisFolderOnly")}
          title={includeDescendants ? t("toolbar.withSubfolders") : t("toolbar.thisFolderOnly")}
          onClick={() => onToggleDescendants(!includeDescendants)}
        >
          <FolderTree className="h-4 w-4" />
        </IconButton>
      )}
      {reference ? (
        <span data-testid="reference-ranking" className="compact-sort shrink-0 px-1.5 text-[11px] text-muted"
          title={t(reference.vision ? "reference.vision" : "reference.hash")}>
          {t("reference.order")}
        </span>
      ) : <SortDropdown sort={sort} setSort={setSort} inFolder={inFolder} searching={searching} compact={compact} />}

      <div className="relative">
        <IconButton
          onClick={onToggleFilters}
          aria-expanded={showFilters}
          className={filterCount > 0 ? "bg-selected text-accent" : ""}
          title={t("toolbar.filters")}
        >
          <SlidersHorizontal className="h-4 w-4" />
        </IconButton>
        {filterCount > 0 && (
          <span data-filter-count="true" className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-accent px-1 text-[9px] font-semibold text-accentInk">
            {filterCount}
          </span>
        )}
      </div>

      {compact ? addMenu : null}

      {compact ? null : <ActivityCenter jobs={activityJobs} lastFinishedJob={lastFinishedJob} onCancel={onCancelJob} onPause={onPauseJob} onResume={onResumeJob} />}

      {compact ? null : <IconButton onClick={() => void refreshAll()} title={t("toolbar.refresh")}>
        <RotateCw className="h-4 w-4" />
      </IconButton>}
    </div>
  );
}
