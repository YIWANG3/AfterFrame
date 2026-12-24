import { useEffect, useRef, useState } from "react";
import useDismiss from "../ui/useDismiss";
import api from "../api";
import { groupLabel, tagLabel, useTagGroups } from "./annotation/tagStore";
import { useTranslation } from "react-i18next";
import ActivityCenter from "./ActivityCenter";
import { LOCKED_HINT_KEY } from "./DesktopOnly";
import { COLLECTION_SORTS, LIBRARY_SORTS } from "../hooks/workspaceLogic";
import { Button, cx, Z } from "../ui";
import {
  CalendarDays,
  ArrowLeft,
  ChevronDown,
  Plus,
  RotateCw,
  Search,
  ScanSearch,
  TextSearch,
  X,
  ArrowUpDown,
  ListChecks,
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
  Tag,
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
        <CurrentIcon className="h-3.5 w-3.5 stroke-[1.6]" />
        <ChevronDown className="h-2.5 w-2.5 text-muted2" />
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
              <Icon className="h-3.5 w-3.5 shrink-0" />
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
function SortDropdown({ sort, setSort, inFolder = false, compact = false }) {
  const SORT_OPTIONS = inFolder ? [...COLLECTION_SORTS, ...LIBRARY_SORTS] : LIBRARY_SORTS;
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
          <ArrowUpDown className="h-3.5 w-3.5 stroke-[1.8]" />
        </IconButton>
      ) : <button
        type="button"
        title={label}
        aria-label={label}
        aria-expanded={open}
        className="toolbar-sort flex h-8 cursor-pointer items-center justify-center rounded-md border border-transparent px-2 text-[12px] text-text transition-colors"
        onClick={() => setOpen((c) => !c)}
      >
        <ArrowUpDown className="hidden h-3.5 w-3.5 stroke-[1.8]" aria-hidden="true" />
        <span className="flex items-center gap-1">
          {label}
          {(!current || current === "rating-desc") && <ChevronDown aria-hidden="true" className="h-2.5 w-2.5 text-muted" />}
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
  query,
  setQuery,
  // Opens "Find by List…" (FindByListDialog): a client's list of picks.
  onFindByList,
  onSearchReference,
  onSemanticSearch,
  reference,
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
  // Typing in the search box offers matching tags; picking one filters by it.
  onPickTag,
  // While photos are selected: removes them, as ⌫ does (App.jsx's
  // photo.delete), for a hand that stays on the mouse. Left out otherwise.
  onDeleteSelected,
  activityJobs,
  lastFinishedJob,
  onCancelJob,
  onPauseJob,
  onResumeJob,
}) {
  const { t, i18n } = useTranslation("nav");
  const tagGroups = useTagGroups();
  const dragStartSize = useRef(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [tagHits, setTagHits] = useState([]);
  useEffect(() => {
    if (!onPickTag) return undefined;
    const term = String(query || "").trim();
    if (!term) { setTagHits([]); return undefined; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const found = (await Promise.resolve(api.searchFacet({ field: "tag", q: term, limit: 6 })).catch(() => [])) || [];
      if (!cancelled) setTagHits(found);
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, onPickTag]);
  const { t: tc } = useTranslation("common");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchShown = !compact || searchOpen || Boolean(query);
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
          <Plus className="h-4 w-4 stroke-[1.8]" />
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
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${locked ? "text-muted2/70" : "text-muted"}`} />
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
        {reference?.thumbnail && (
          <button type="button" className="mr-2 shrink-0 overflow-hidden rounded-md border border-border hover:border-accent"
            data-testid="reference-thumbnail" onClick={onSearchReference} title={t("reference.replace")} aria-label={t("reference.replace")}>
            <img className="h-7 w-7 object-cover" src={"data:image/jpeg;base64," + reference.thumbnail} alt="" />
          </button>
        )}
        <div data-testid="gallery-title" title={reference?.description} className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-[-0.01em] text-text">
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
            <Trash2 className="h-3.5 w-3.5 stroke-[1.8]" />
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
            <MapIcon className="h-3.5 w-3.5 stroke-[1.6]" />
          </IconButton>
        ) : null}
      </div>

      {onSemanticSearch && (
        <IconButton data-testid="semantic-open" title={t("semantic.title")} aria-label={t("semantic.title")}
          onClick={onSemanticSearch} className={reference?.description ? "bg-selected text-accent" : ""}>
          <TextSearch className="h-4 w-4 stroke-[1.7]" />
        </IconButton>
      )}
      {/* Flexible: shrinks before anything gets clipped, but never below usable */}
      {searchShown ? <div className={cx("toolbar-search relative block min-w-[96px] flex-1", !compact && "max-w-[176px]")}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setSearchFocused(false);
        }}>
        {onSearchReference ? (
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); onSearchReference(); }}
            title={t("reference.title")}
            aria-label={t("reference.title")}
            data-testid="reference-open"
            className="absolute left-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted transition-colors hover:bg-hover hover:text-text"
          >
            <ScanSearch className="h-3.5 w-3.5 stroke-[1.6]" />
          </button>
        ) : (
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
        )}
        <input
          value={query}
          autoFocus={compact}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setSearchFocused(true)}
          // ⌘F (src/shortcuts) focuses this box.
          data-toolbar-search="true"
          aria-label={t("toolbar.search")}
          placeholder={t("toolbar.search")}
          title={t("toolbar.searchHint")}
          className={cx(
            "h-8 w-full rounded-md border border-border/70 bg-app py-0 pl-7 text-[12px] text-text outline-none placeholder:text-muted2 focus:border-accent/50",
            onFindByList ? "pr-7" : "pr-2",
          )}
        />
        {/* A whole list of names at once, where one name is typed. */}
        {onFindByList && (
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); onFindByList(); }}
            title={t("toolbar.findList")}
            aria-label={t("toolbar.findList")}
            data-testid="find-list-open"
            className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted2 transition-colors hover:bg-hover hover:text-text"
          >
            <ListChecks className="h-3.5 w-3.5 stroke-[1.6]" />
          </button>
        )}
        {/* The tags the text matches: one click turns the word into a tag filter. */}
        {searchFocused && ((onPickTag && tagHits.length > 0) || (onSemanticSearch && query.trim())) && (
          <div data-testid="search-tag-suggestions" className="absolute left-0 right-0 top-full z-50 mt-1 min-w-40 rounded-md border border-border/60 bg-chrome py-1 shadow-overlay">
            {onSemanticSearch && query.trim() && (
              <button type="button" data-testid="semantic-suggestion"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => { setSearchFocused(false); onSemanticSearch(); }}
                className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-xs text-text hover:bg-hover">
                <TextSearch size={14} className="shrink-0 text-accent" />
                {t("semantic.title")}
              </button>
            )}
            {onPickTag && tagHits.map((hit) => (
              <button
                key={hit.value}
                type="button"
                data-search-tag={hit.value}
                onMouseDown={(e) => { e.preventDefault(); onPickTag(hit.value); setSearchFocused(false); }}
                className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left text-[11px] text-muted hover:bg-hover hover:text-text"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Tag className="h-3 w-3 shrink-0 text-muted2" />
                  <span className="truncate">{tagLabel(hit.value, i18n.language)}</span>
                  {hit.group_id && <span className="shrink-0 text-[9.5px] text-muted2">{groupLabel(tagGroups.find((g) => g.group_id === hit.group_id), t)}</span>}
                </span>
                <span className="shrink-0 text-[10px] tabular-nums text-muted2">{hit.count}</span>
              </button>
            ))}
          </div>
        )}
      </div> : (
        <IconButton aria-label={t("toolbar.search")} data-testid="toolbar-search-open" onClick={() => setSearchOpen(true)}>
          <Search className="h-3.5 w-3.5 stroke-[1.8]" />
        </IconButton>
      )}
      {compact && searchShown ? (
        <IconButton
          aria-label={t("toolbar.closeSearch")}
          data-testid="toolbar-search-close"
          onClick={() => { setSearchOpen(false); setQuery(""); }}
        >
          <X className="h-3.5 w-3.5 stroke-[1.8]" />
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
          <FolderTree className="h-3.5 w-3.5 stroke-[1.8]" />
        </IconButton>
      )}
      {reference ? (
        <span data-testid="reference-ranking" className="compact-sort shrink-0 px-1.5 text-[11px] text-muted"
          title={t(reference.metadataOnly ? "semantic.latest" : reference.strongOnly ? "semantic.strongHint" : reference.description ? "semantic.hint" : reference.vision ? "reference.vision" : "reference.hash")}>
          {t(reference.metadataOnly ? "semantic.timeOrder" : reference.strongOnly ? "semantic.strongOrder" : reference.description ? "semantic.order" : "reference.order")}
        </span>
      ) : <SortDropdown sort={sort} setSort={setSort} inFolder={inFolder} compact={compact} />}

      <div className="relative">
        <IconButton
          onClick={onToggleFilters}
          aria-expanded={showFilters}
          className={filterCount > 0 ? "bg-selected text-accent" : ""}
          title={t("toolbar.filters")}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 stroke-[1.8]" />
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
        <RotateCw className="h-3.5 w-3.5 stroke-[1.8]" />
      </IconButton>}
    </div>
  );
}
