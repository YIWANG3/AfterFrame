// The folder page (docs/folders-page-plan.md): every folder at once, with the
// columns the sidebar cannot fit — cover mosaic, capture span, when a photo
// last joined — searchable, sortable, filterable, and selectable in bulk.
// Opened from the sidebar's folder header (FolderCog) or Discover's Albums
// row. A folder dragged in from Finder becomes a folder here, as on the
// sidebar: on a card it goes inside that folder, anywhere else to the top
// level. The header is the gallery's two rows — Toolbar, then FilterBar — in
// the same markup, so the skin dresses it the same way (index.css §5).

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check, ChevronDown, ChevronRight, Copy, CornerDownRight, FolderCog, Download, FileSpreadsheet, FolderInput, FolderOpen, FolderPlus, FolderTree, LayoutGrid, List, MoreHorizontal, Pencil, Plus, Search, SlidersHorizontal, Sparkles, Trash2, X, Album,
} from "lucide-react";
import api from "../api";
import { Button, cx } from "../ui";
import FaceMenu from "./FaceMenu";
import { ManagerEmptyState, ToolbarIconButton, ToolbarSortDropdown } from "./managerChrome";
import { canDropInto, parentPathOf } from "./folderTree";
import InlineEdit from "./InlineEdit";
import { ACTION_CHIP } from "./filters/Popover";
import RangePopover from "./filters/RangePopover";
import { ancestorIds, parentIdOf } from "./folderTree";
import DateRangePopover, { RELATIVE_DAY_PRESETS } from "./filters/DateRangePopover";
import { setOrDelete } from "./filters/filterValues";
import { ChoicePopover, CoverMosaic, ManagerSelectionBar } from "./managerChrome";
import CollectionMoveMenu from "./CollectionMoveMenu";
import { draggedCollections, endCollectionDrag, startCollectionDrag } from "./collectionDrag";
import useManagerSelection from "../hooks/useManagerSelection";
import {
  DEFAULT_FOLDER_PAGE_SORT,
  FOLDER_PAGE_SORTS,
  folderFilterCount,
  folderPhotoCount,
  formatMonthRange,
  formatRelativeTime,
  parseStamp,
  selectedPhotoCount,
  statusCounts,
  visibleFolderCards,
} from "./foldersPage";

// This page's own habits, apart from the sidebar's (a sidebar in custom order
// next to a page by last addition is a sensible pair).
const SORT_KEY = "folders.sort";
const VIEW_KEY = "folders.view"; // "grid" | "list"
// "all": every collection as one wall; "levels": the ones right in one, a
// trail back up (the Folders tab's way, DiskFoldersManager.jsx).
const BROWSE_KEY = "folders.browse";
// Tiles are appended in pages as the wall scrolls (PeopleView's pattern).
const PAGE_SIZE = 80;

const readPref = (key, allowed, fallback) => {
  try {
    const saved = localStorage.getItem(key);
    return allowed.includes(saved) ? saved : fallback;
  } catch { return fallback; }
};
const writePref = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

const IconButton = ToolbarIconButton;

// Toolbar.jsx's sort button, over this page's sorts.
function SortDropdown({ sort, setSort }) {
  const { t } = useTranslation("nav");
  return (
    <ToolbarSortDropdown
      value={sort}
      onChange={setSort}
      options={FOLDER_PAGE_SORTS.map((value) => ({ value, label: t(`folders.sort.${value}`) }))}
      title={t("folders.sortTitle")}
      testId="folders-sort"
    />
  );
}

export default function FoldersView({
  collections,
  onOpenFolder,
  // (name, parentId): parentId makes the folder inside that folder.
  onCreateFolder,
  // (collectionIds, parentId): into that folder, or to the top level with
  // null, as one move (useCollections.js moveCollections).
  onMoveFolders,
  onRenameFolder,
  // (ids) → asks, deletes, and resolves true when they are gone (App.jsx deleteFolders).
  onDeleteFolders,
  onAnnotateFolder,
  // (collectionId, "copy" | "move"): its photos' files to a folder on disk
  // (hooks/useCollectionTransfer.js). Absent where there is no file system.
  onTransferFolder,
  onExportPickList,
  onExportTree,
  // ({ paths, parentId }): import what was dragged in from Finder and file it
  // (App.jsx importIntoFolders). Absent where there is no file system.
  onImportInto,
  // The manager's tabs (ManagerTabs.jsx), shown where the title was.
  tabs = null,
}) {
  const { t, i18n } = useTranslation("nav");
  const locale = i18n.language || undefined;
  const canAnnotate = api.can("annotation");

  const [query, setQuery] = useState("");
  const [sort, setSortState] = useState(() => readPref(SORT_KEY, FOLDER_PAGE_SORTS, DEFAULT_FOLDER_PAGE_SORT));
  const setSort = (next) => { setSortState(next); writePref(SORT_KEY, next); };
  const [view, setViewState] = useState(() => readPref(VIEW_KEY, ["grid", "list"], "grid"));
  const setView = (next) => { setViewState(next); writePref(VIEW_KEY, next); };
  const [browse, setBrowseState] = useState(() => readPref(BROWSE_KEY, ["all", "levels"], "all"));
  const setBrowse = (next) => { setBrowseState(next); writePref(BROWSE_KEY, next); };
  const [level, setLevel] = useState(null);
  const [filters, setFilters] = useState({});
  const [showFilters, setShowFilters] = useState(false);
  const [menu, setMenu] = useState(null); // { folder, x, y }
  const [moveMenu, setMoveMenu] = useState(null); // { sourceIds, x, y }
  const [editingId, setEditingId] = useState(null);
  // false, or { parentId }: the folder the new one goes in (null = top level).
  const [creating, setCreating] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  // What a drag from Finder is over: null, "page", or a folder's id.
  const [importDrop, setImportDrop] = useState(null);
  const scrollRef = useRef(null);
  const sentinelRef = useRef(null);

  const manual = useMemo(() => (collections || []).filter((c) => c.kind === "manual"), [collections]);
  // Level by level, the collections right in the one on screen; a search
  // looks everywhere. A level that went away is the top again.
  const currentLevel = browse === "levels" && level && manual.some((c) => c.collection_id === level) ? level : null;
  const byLevel = browse === "levels" && !query.trim();
  const cards = useMemo(() => {
    const all = visibleFolderCards(collections, { sort, query, filters, locale });
    return byLevel ? all.filter((c) => parentIdOf(collections, c.collection_id) === currentLevel) : all;
  }, [collections, sort, query, filters, locale, byLevel, currentLevel]);
  const hasKids = (id) => manual.some((c) => c.parent_collection_id === id);
  const filterCount = folderFilterCount(filters);
  const counts = useMemo(() => statusCounts(collections, { sort, query, filters, locale }), [collections, sort, query, filters, locale]);
  const byId = useMemo(() => new Map(manual.map((c) => [c.collection_id, c])), [manual]);
  const maxCount = manual.reduce((max, c) => Math.max(max, folderPhotoCount(c)), 0);
  const captureRange = useMemo(() => {
    const stamps = manual.flatMap((c) => [c.captured_from, c.captured_to]).filter(Boolean).sort();
    return { min: stamps[0]?.slice(0, 10), max: stamps[stamps.length - 1]?.slice(0, 10) };
  }, [manual]);

  // A folder that went away (deleted here or elsewhere) leaves the selection.
  // Esc clears; ⌘A selects what the page shows; Enter opens a lone selection;
  // Delete / Backspace asks about the selection (hooks/useManagerSelection.js).
  const selection = useManagerSelection({
    order: cards.map((c) => c.collection_id),
    known: byId,
    busy: !!editingId || !!creating,
    keys: {
      onOpen: (id) => onOpenFolder?.(id),
      onDelete: (ids) => void deleteFolders(ids),
      // ⌘↓ goes into the selected collection, ⌘↑ back up a level (Finder's keys).
      onKey: (event, chosen) => {
        if (!byLevel || !(event.metaKey || event.ctrlKey)) return false;
        if (event.key === "ArrowDown" && chosen.length === 1 && hasKids(chosen[0])) { event.preventDefault(); enter(chosen[0]); return true; }
        if (event.key === "ArrowUp" && currentLevel) { event.preventDefault(); enter(parentIdOf(collections, currentLevel)); return true; }
        return false;
      },
    },
  });
  const { selected } = selection;
  const selectedPhotos = selectedPhotoCount(manual, selected);

  useEffect(() => { setVisibleCount(PAGE_SIZE); }, [query, sort, filters, view, browse, currentLevel]);
  function enter(id) {
    setLevel(id || null);
    selection.clear();
    scrollRef.current?.scrollTo({ top: 0 });
  }
  const trail = byLevel && currentLevel ? [...ancestorIds(collections, currentLevel).reverse(), currentLevel].map((id) => byId.get(id)).filter(Boolean) : [];
  const visible = cards.slice(0, visibleCount);
  const hasMore = cards.length > visibleCount;
  useEffect(() => {
    if (!hasMore || !sentinelRef.current) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisibleCount((count) => count + PAGE_SIZE);
    }, { root: scrollRef.current, rootMargin: "600px" });
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [hasMore, visibleCount]);

  const select = selection.select;
  const clearSelection = selection.clear;

  async function deleteFolders(ids) {
    if (await onDeleteFolders?.(ids)) clearSelection();
  }

  function annotateFolders(ids) {
    for (const id of ids) onAnnotateFolder?.(id);
  }

  // In the page's order, so they keep it in their new place. Only the topmost
  // of them move (folderTree.js topmostIds); the hook toasts a failure.
  async function moveFolders(ids, parentId) {
    const chosen = new Set(ids);
    const ordered = cards.map((c) => c.collection_id).filter((id) => chosen.has(id));
    const rest = ids.filter((id) => !ordered.includes(id));
    await onMoveFolders?.([...ordered, ...rest], parentId);
  }

  const metaLine = (folder) => {
    const count = folderPhotoCount(folder);
    if (!count) return t("folders.empty");
    const span = formatMonthRange(folder.captured_from, folder.captured_to, locale);
    return span ? `${t("sidebar.folderMeta", { count })} · ${span}` : t("sidebar.folderMeta", { count });
  };
  // Where a nested folder sits ("Trips / Japan"); nothing at the top level.
  const locationOf = (folder) => parentPathOf(collections, folder.collection_id);
  const createdLabel = (folder) => parseStamp(folder.created_at, { zoneless: "utc" })?.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" }) || "";

  // Right-clicking one of several selected folders acts on the whole
  // selection; open and rename only make sense for one.
  const menuItems = (folder) => {
    const targets = selected.length > 1 && selected.includes(folder.collection_id) ? selected : [folder.collection_id];
    const single = targets.length === 1;
    return [
      ...(single ? [
        { key: "open", icon: Album, label: t("folders.open"), onClick: () => onOpenFolder?.(folder.collection_id) },
        { key: "rename", icon: Pencil, label: t("folders.rename"), onClick: () => setEditingId(folder.collection_id) },
        { key: "subfolder", icon: FolderPlus, label: t("folders.newSubfolder"), onClick: () => { setCreating({ parentId: folder.collection_id }); scrollRef.current?.scrollTo({ top: 0 }); } },
      ] : []),
      ...(onMoveFolders ? [{ key: "move", icon: CornerDownRight, label: t("folders.moveTo"), onClick: () => setMoveMenu({ sourceIds: targets, x: menu?.x || 0, y: menu?.y || 0 }) }] : []),
      ...(single && onExportPickList ? [
        { key: "export-csv", icon: FileSpreadsheet, label: t("pickList.collectionAction"), onClick: () => onExportPickList(folder.collection_id) },
      ] : []),
      ...(single && onExportTree ? [
        { key: "export-tree", icon: Download, label: t("exportTree"), onClick: () => onExportTree(folder) },
      ] : []),
      ...(single && onTransferFolder ? [
        { key: "copy-files", icon: Copy, label: t("sidebar.copyFilesTo"), onClick: () => void onTransferFolder(folder.collection_id, "copy") },
        { key: "move-files", icon: FolderInput, label: t("sidebar.moveFilesTo"), onClick: () => void onTransferFolder(folder.collection_id, "move") },
      ] : []),
      ...(canAnnotate ? [{ key: "annotate", icon: Sparkles, label: single ? t("folders.annotateFolder") : t("folders.annotateHint"), onClick: () => annotateFolders(targets) }] : []),
      { key: "delete", icon: Trash2, label: single ? t("folders.delete") : t("folders.deleteConfirmActionMany", { count: targets.length }), danger: true, onClick: () => void deleteFolders(targets) },
    ];
  };

  const openMenu = (folder, event) => {
    event.preventDefault();
    event.stopPropagation();
    selection.ensure(folder.collection_id);
    const rect = event.currentTarget.getBoundingClientRect?.();
    setMenu({ folder, x: event.clientX || rect?.right || 0, y: event.clientY || rect?.bottom || 0 });
  };

  const statusOptions = [
    { value: "empty", label: t("folders.statusEmpty"), count: counts.empty },
    { value: "recent", label: t("folders.statusRecent"), count: counts.recent },
  ];
  const addedOptions = RELATIVE_DAY_PRESETS.map((days) => ({ value: days, label: t("filter.lastDays", { count: days }) }));

  const nameEditor = (folder) => (
    <InlineEdit
      initial={folder.name}
      onConfirm={async (name) => { await onRenameFolder?.(folder.collection_id, name); setEditingId(null); }}
      onCancel={() => setEditingId(null)}
    />
  );

  // Files or folders on their way in from Finder, not this app's own photos.
  const filesDragged = (event) => !!onImportInto
    && !!event.dataTransfer?.types?.includes?.("Files")
    && !event.dataTransfer.types.includes("application/x-media-workspace-asset");
  const importDropped = (event, parentId) => {
    event.preventDefault();
    event.stopPropagation();
    setImportDrop(null);
    const paths = [...(event.dataTransfer?.files || [])].map((file) => api.getPathForFile?.(file) || file.path).filter(Boolean);
    if (paths.length) void onImportInto({ paths, parentId });
  };
  // The page takes the drag wherever no card does (a card stops the event).
  const pageDropProps = {
    "data-import-drop": importDrop === "page" ? "true" : undefined,
    onDragOver: (event) => {
      if (!filesDragged(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setImportDrop("page");
    },
    onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setImportDrop(null); },
    onDrop: (event) => { if (filesDragged(event)) importDropped(event, null); },
  };

  // The card's shared handlers, for the grid tile and the list row alike.
  // A card drags the selection it is part of, or itself: onto another card
  // it goes inside, onto a sidebar row too (collectionDrag.js).
  const canTake = (event, targetId) => {
    const ids = draggedCollections(event);
    return ids.length > 0 && !ids.includes(targetId) && ids.every((id) => canDropInto(collections, id, targetId));
  };
  const rowProps = (folder) => ({
    "data-folder-id": folder.collection_id,
    "data-selected": selection.isSelected(folder.collection_id) ? "true" : undefined,
    "data-import-drop": importDrop === folder.collection_id ? "true" : undefined,
    draggable: !!onMoveFolders && editingId !== folder.collection_id,
    onDragStart: (event) => {
      if (event.target.closest?.("button, input")) { event.preventDefault(); return; }
      const ids = selected.includes(folder.collection_id) ? selected : [folder.collection_id];
      startCollectionDrag(event.dataTransfer, ids);
    },
    onDragEnd: () => { endCollectionDrag(); setImportDrop(null); },
    onDragOver: (event) => {
      if (canTake(event, folder.collection_id)) {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setImportDrop(folder.collection_id);
        return;
      }
      if (!filesDragged(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      setImportDrop(folder.collection_id);
    },
    onDragLeave: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setImportDrop((current) => (current === folder.collection_id ? null : current));
    },
    onDrop: (event) => {
      if (canTake(event, folder.collection_id)) {
        event.preventDefault();
        event.stopPropagation();
        const ids = draggedCollections(event);
        setImportDrop(null);
        endCollectionDrag();
        void moveFolders(ids, folder.collection_id);
        return;
      }
      if (filesDragged(event)) importDropped(event, folder.collection_id);
    },
    role: "button",
    tabIndex: 0,
    onClick: (event) => { if (!event.target.closest("button, input")) select(folder.collection_id, event); },
    // Level by level, a double click goes into a collection with others inside
    // (as in Finder); otherwise it opens in the gallery.
    onDoubleClick: (event) => {
      if (event.target.closest("button, input")) return;
      if (byLevel && hasKids(folder.collection_id)) enter(folder.collection_id);
      else onOpenFolder?.(folder.collection_id);
    },
    onContextMenu: (event) => openMenu(folder, event),
    onKeyDown: (event) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === " ") { event.preventDefault(); select(folder.collection_id, event); }
    },
  });

  return (
    <div data-testid="workspace-split" className="library-view relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="app-toolbar library-toolbar relative z-50 flex h-11 items-center gap-1 bg-chrome px-2.5">
        <IconButton title={t("folders.newFolder")} aria-label={t("folders.newFolder")} data-testid="folders-new" onClick={() => { setCreating({ parentId: byLevel ? currentLevel : null }); scrollRef.current?.scrollTo({ top: 0 }); }}>
          <Plus className="h-4 w-4 stroke-[1.8]" />
        </IconButton>
        {tabs ? (
          <div className="ml-2 mr-2 min-w-0 flex-1">
            {tabs}
            <span data-testid="folders-count" className="sr-only">· {manual.length}</span>
          </div>
        ) : (
          <div className="ml-2 mr-2 flex min-w-0 flex-1 items-center gap-2 text-muted2">
            <FolderCog className="h-4 w-4 shrink-0" />
            <h1 className="truncate text-[13px] font-semibold tracking-[-0.01em] text-text">{t("folders.title")}</h1>
            <span data-testid="folders-count" className="shrink-0 text-[12px] text-muted3">· {manual.length}</span>
          </div>
        )}

        <label className="relative block min-w-[96px] max-w-[176px] flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape" && query) { event.stopPropagation(); setQuery(""); } }}
            placeholder={t("folders.searchPlaceholder")}
            aria-label={t("folders.searchPlaceholder")}
            className="h-8 w-full rounded-md border border-border/70 bg-app py-0 pl-7 pr-2 text-[12px] text-text outline-none placeholder:text-muted2 focus:border-accent/50"
          />
        </label>

        <SortDropdown sort={sort} setSort={setSort} />

        <IconButton
          title={t("manager.byLevel")}
          aria-label={t("manager.byLevel")}
          aria-pressed={browse === "levels"}
          data-testid="folders-by-level"
          className={browse === "levels" ? "bg-selected text-accent" : ""}
          onClick={() => { setBrowse(browse === "levels" ? "all" : "levels"); setLevel(null); selection.clear(); }}
        >
          <FolderTree className="h-3.5 w-3.5 stroke-[1.8]" />
        </IconButton>

        {/* Not `toolbar-modes`: the skin hides that class on a narrow toolbar
            (index.css container query), and this toggle must stay reachable.
            `toolbar-group` is the same glass pill, never hidden. */}
        <div className="toolbar-group flex items-center gap-0.5">
          <IconButton title={t("folders.viewGrid")} aria-label={t("folders.viewGrid")} aria-pressed={view === "grid"} data-testid="folders-view-grid" className={view === "grid" ? "bg-selected text-accent" : ""} onClick={() => setView("grid")}>
            <LayoutGrid className="h-3.5 w-3.5 stroke-[1.6]" />
          </IconButton>
          <IconButton title={t("folders.viewList")} aria-label={t("folders.viewList")} aria-pressed={view === "list"} data-testid="folders-view-list" className={view === "list" ? "bg-selected text-accent" : ""} onClick={() => setView("list")}>
            <List className="h-3.5 w-3.5 stroke-[1.6]" />
          </IconButton>
        </div>

        <div className="relative">
          <IconButton
            onClick={() => setShowFilters((c) => !c)}
            className={showFilters || filterCount > 0 ? "bg-selected text-accent" : ""}
            title={t("folders.filters")}
            aria-label={t("folders.filters")}
            data-testid="folders-filters-toggle"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 stroke-[1.8]" />
          </IconButton>
          {filterCount > 0 && (
            <span className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-accent px-1 text-[9px] font-semibold text-accentInk">
              {filterCount}
            </span>
          )}
        </div>
      </div>

      {(showFilters || filterCount > 0) && (
        <div data-filter-bar="true" data-testid="folders-filter-bar" className="flex flex-wrap items-center gap-1.5 border-b border-border/60 bg-chrome/60 px-2 py-1.5">
          <div className="filter-bar-scroll flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <ChoicePopover
              testId="folders-facet-status"
              label={t("folders.status")}
              value={filters.status || null}
              options={statusOptions}
              onSelect={(value) => setFilters((f) => setOrDelete(f, "status", value || undefined))}
            />
            {maxCount > 0 && (
              <RangePopover label={t("folders.count")} bounds={{ min: 0, max: maxCount }} step={1} minKey="count_min" maxKey="count_max" filters={filters} onChange={setFilters} />
            )}
            {captureRange.min && (
              <DateRangePopover captureRange={captureRange} filters={filters} onChange={setFilters} />
            )}
            <ChoicePopover
              testId="folders-facet-added"
              label={t("folders.lastAdded")}
              value={filters.added_within_days || null}
              options={addedOptions}
              onSelect={(value) => setFilters((f) => setOrDelete(f, "added_within_days", value || undefined))}
            />
          </div>
          {filterCount > 0 && (
            <div data-filter-actions="true" className="filter-bar-actions flex shrink-0 items-center gap-1.5">
              <button type="button" onClick={() => setFilters({})} className={ACTION_CHIP}>
                <X className="h-2.5 w-2.5" />
                {t("filter.clear", { count: filterCount })}
              </button>
            </div>
          )}
        </div>
      )}

      <main
        ref={scrollRef}
        data-testid="gallery-scroll"
        {...pageDropProps}
        className={cx("min-h-0 flex-1 overflow-y-auto p-6 pb-24", importDrop === "page" && "ring-2 ring-inset ring-accent/45")}
      >
        {byLevel && (
          <nav data-testid="folders-trail" aria-label={t("manager.trail")} className="-mt-2 mb-4 flex h-8 items-center gap-1 text-[12px]">
            <button type="button" data-trail-level="" onClick={() => enter(null)} className={cx("rounded px-1.5 py-0.5 transition-colors hover:bg-hover", currentLevel ? "text-muted hover:text-text" : "text-text")}>
              {t("folders.allCollections")}
            </button>
            {trail.map((folder, index) => (
              <span key={folder.collection_id} className="flex min-w-0 items-center gap-1">
                <ChevronRight className="h-3 w-3 shrink-0 text-muted2" />
                <button
                  type="button"
                  data-trail-level={folder.collection_id}
                  onClick={() => enter(folder.collection_id)}
                  className={cx("truncate rounded px-1.5 py-0.5 transition-colors hover:bg-hover", index === trail.length - 1 ? "text-text" : "text-muted hover:text-text")}
                >
                  {folder.name}
                </button>
              </span>
            ))}
            {currentLevel && (
              <Button variant="secondary" size="sm" className="ml-auto" data-testid="folders-open-level" onClick={() => onOpenFolder?.(currentLevel)}>
                <FolderOpen className="mr-1.5 h-3 w-3" />{t("folders.open")}
              </Button>
            )}
          </nav>
        )}
        {creating && (
          <div className="mb-4 max-w-[320px]" data-testid="folders-create" data-parent-id={creating.parentId || undefined}>
            {creating.parentId && byId.get(creating.parentId) && (
              <div className="mb-1 truncate text-[11px] text-muted2">{byId.get(creating.parentId).path || byId.get(creating.parentId).name} /</div>
            )}
            <InlineEdit
              initial=""
              placeholder={t("folders.newFolderPlaceholder")}
              onConfirm={async (name) => {
                const created = await onCreateFolder?.(name, creating.parentId || null);
                setCreating(false);
                if (created?.collection_id) selection.selectOnly([created.collection_id]);
              }}
              onCancel={() => setCreating(false)}
            />
          </div>
        )}

        {!manual.length && !creating ? (
          <ManagerEmptyState
            icon={Album}
            title={t("folders.noFolders")}
            hint={t("folders.noFoldersHint")}
            action={{ label: t("folders.newFolder"), onClick: () => setCreating({ parentId: null }) }}
          />
        ) : !cards.length ? (
          <div className="px-1 py-6 text-[12px] text-muted2">
            {query.trim() ? t("folders.noMatches", { query: query.trim() }) : t("folders.noFilterMatches")}
          </div>
        ) : view === "grid" ? (
          <div data-testid="folders-grid" className="grid gap-x-4 gap-y-5 [grid-template-columns:repeat(auto-fill,minmax(168px,1fr))]">
            {visible.map((folder) => {
              const isSelected = selection.isSelected(folder.collection_id);
              return (
                <div
                  key={folder.collection_id}
                  {...rowProps(folder)}
                  data-focus-ring="first-child"
                  className="group/card relative cursor-default select-none"
                >
                  <div className={cx(
                    "relative aspect-square overflow-hidden rounded-xl border border-border/40 transition",
                    isSelected || importDrop === folder.collection_id ? "ring-2 ring-accent/80" : "group-hover/card:border-accent/40",
                  )}>
                    <CoverMosaic paths={folder.cover_preview_paths} className="h-full w-full" />
                    <button
                      type="button"
                      aria-label={isSelected ? t("folders.clearSelection") : folder.name}
                      aria-pressed={isSelected}
                      onClick={(event) => { event.stopPropagation(); select(folder.collection_id, { metaKey: true }); }}
                      className={cx(
                        "absolute left-2 top-2 flex h-[18px] w-[18px] items-center justify-center rounded-full border transition",
                        isSelected
                          ? "border-accent bg-accent text-accentInk opacity-100"
                          : "border-white/70 bg-black/35 text-white opacity-0 group-hover/card:opacity-100",
                      )}
                    >
                      <Check className="h-3 w-3 stroke-[2.5]" />
                    </button>
                    <button
                      type="button"
                      aria-label={t("folders.open")}
                      onClick={(event) => openMenu(folder, event)}
                      className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded bg-black/45 text-white opacity-0 transition group-hover/card:opacity-100"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-2 min-w-0">
                    {editingId === folder.collection_id ? nameEditor(folder) : (
                      <div className="flex min-w-0 items-center gap-1">
                        <div data-folder-name="true" className="truncate text-[13px] text-text" title={folder.name}>{folder.name}</div>
                        {byLevel && hasKids(folder.collection_id) && <ChevronRight data-has-collections="true" className="h-3 w-3 shrink-0 text-muted2" />}
                      </div>
                    )}
                    {!byLevel && locationOf(folder) && (
                      <div data-folder-location="true" className="truncate text-[10px] text-muted2" title={locationOf(folder)}>{locationOf(folder)}</div>
                    )}
                    <div data-folder-meta="true" className="mt-0.5 truncate text-[11px] text-muted2">{metaLine(folder)}</div>
                  </div>
                </div>
              );
            })}
            {hasMore && <div ref={sentinelRef} className="h-px w-full" />}
          </div>
        ) : (
          <table data-testid="folders-list" className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="text-left text-[11px] text-muted2">
                <th className="w-7 px-2 py-1.5 font-medium" />
                <th className="w-10 px-2 py-1.5 font-medium" />
                {[
                  ["name", "name"], ["location", "name"], ["count", "largest"], ["captured", "captured"], ["lastAdded", "lastAdded"], ["created", "newest"],
                ].map(([column, sortKey]) => (
                  <th key={column} className={cx("whitespace-nowrap px-2 py-1.5 font-medium", column === "count" ? "text-right" : "")}>
                    <button
                      type="button"
                      onClick={() => setSort(sortKey)}
                      className={cx("inline-flex items-center gap-1 rounded px-1 transition-colors hover:text-text", sort === sortKey ? "text-text" : "")}
                    >
                      {t(`folders.columns.${column}`)}
                      {sort === sortKey && <ChevronDown className="h-2.5 w-2.5" />}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((folder) => {
                const isSelected = selection.isSelected(folder.collection_id);
                return (
                  <tr
                    key={folder.collection_id}
                    {...rowProps(folder)}
                    className={cx(
                      "cursor-default select-none border-t border-border/30 outline-none transition-colors [&:focus-visible:not([data-pointer-focus])]:bg-hover",
                      isSelected ? "bg-selected text-text" : "text-muted hover:bg-hover hover:text-text",
                      importDrop === folder.collection_id && "bg-selected text-text shadow-[inset_0_0_0_1px_rgb(var(--accent-color)/0.8)]",
                    )}
                  >
                    <td className="px-2 py-1.5">
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={folder.name}
                        onClick={(event) => { event.stopPropagation(); select(folder.collection_id, { metaKey: true }); }}
                        className={cx("flex h-3.5 w-3.5 items-center justify-center rounded-sm border", isSelected ? "border-accent bg-accent text-accentInk" : "border-muted2")}
                      >
                        {isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                      </button>
                    </td>
                    <td className="px-2 py-1.5"><CoverMosaic paths={folder.cover_preview_paths?.slice(0, 1)} className="h-7 w-7 overflow-hidden rounded-md" /></td>
                    <td className="max-w-[320px] px-2 py-1.5 text-text">
                      {editingId === folder.collection_id ? nameEditor(folder) : <span data-folder-name="true" className="block truncate">{folder.name}</span>}
                    </td>
                    <td className="max-w-[240px] px-2 py-1.5"><span className="block truncate" title={locationOf(folder) || undefined}>{locationOf(folder) || "—"}</span></td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{folderPhotoCount(folder)}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{formatMonthRange(folder.captured_from, folder.captured_to, locale) || t("folders.captureUnknown")}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap" title={folder.last_added_at ? parseStamp(folder.last_added_at, { zoneless: "utc" })?.toLocaleString(locale) : undefined}>
                      {formatRelativeTime(folder.last_added_at, { locale }) || t("folders.captureUnknown")}
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{createdLabel(folder)}</td>
                  </tr>
                );
              })}
              {hasMore && <tr><td colSpan={8}><div ref={sentinelRef} className="h-px w-full" /></td></tr>}
            </tbody>
          </table>
        )}
      </main>

      {selected.length > 0 && (
        <ManagerSelectionBar
          testId="folders-selection-bar"
          label={t("folders.selected", { count: selected.length, photos: selectedPhotos.toLocaleString(locale) })}
          clearLabel={t("folders.clearSelection")}
          onClear={clearSelection}
        >
          {canAnnotate && (
            <Button variant="secondary" size="sm" title={t("folders.annotateHint")} onClick={() => annotateFolders(selected)}>
              <Sparkles className="mr-1.5 h-3 w-3" />{t("folders.annotate")}
            </Button>
          )}
          {onMoveFolders && (
            <Button
              variant="secondary"
              size="sm"
              data-testid="folders-move-selected"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                setMoveMenu({ sourceIds: selected, x: rect.left, y: rect.top - 310 });
              }}
            >
              <CornerDownRight className="mr-1.5 h-3 w-3" />{t("folders.moveTo")}
            </Button>
          )}
          <Button variant="danger" size="sm" data-testid="folders-delete-selected" onClick={() => void deleteFolders(selected)}>
            <Trash2 className="mr-1.5 h-3 w-3" />{t("folders.delete")}
          </Button>
        </ManagerSelectionBar>
      )}

      {menu && (
        <FaceMenu position={menu} items={menuItems(menu.folder)} onClose={() => setMenu(null)} />
      )}
      {moveMenu && (
        <CollectionMoveMenu
          position={moveMenu}
          collections={collections}
          sourceIds={moveMenu.sourceIds}
          onPick={(parentId) => void moveFolders(moveMenu.sourceIds, parentId)}
          onClose={() => setMoveMenu(null)}
        />
      )}
    </div>
  );
}
