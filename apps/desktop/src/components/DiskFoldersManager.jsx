// The manager page's Folders tab: the folders on disk the library's photos
// are in (docs/collections-and-folders-design.md §5), read-only, the way the
// Collections tab (FoldersView) shows collections. A click selects (⌘ / Shift
// for more, ⌘A all); a double click or Enter opens the folder in the gallery.
// Everything a folder's menu does works on a selection: sync, auto-sync,
// save as collections, take the photos out of the library. As one wall of
// every folder, or level by level (a file manager's way: the folders right in
// one, a trail back up, the top grouped by disk). The rows and their numbers
// are the sidecar's (db/folders.py list_folders); which ones show, and how,
// is diskFolderCards.js.

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check, ChevronDown, ChevronRight, Folder, FolderOpen, FolderSync, FolderTree, FolderX, MoreHorizontal, RefreshCw, Album, SlidersHorizontal, Trash2, X,
} from "lucide-react";
import { Button, cx } from "../ui";
import { usePref } from "../hooks/usePref";
import useManagerSelection from "../hooks/useManagerSelection";
import { oneOf } from "../utils/prefs";
import FaceMenu from "./FaceMenu";
import { ACTION_CHIP } from "./filters/Popover";
import { AutoSyncMark, diskFolderMenu } from "./DiskFolders";
import { hasChildren as folderHasChildren, isSynced } from "./diskFolderTree";
import {
  DEFAULT_DISK_PAGE_SORT,
  DISK_PAGE_SORTS,
  diskStatusCounts,
  diskVolumes,
  groupByVolume,
  levelTrail,
  locationLabel,
  middleEllipsis,
  selectedDiskPhotoCount,
  visibleDiskCards,
} from "./diskFolderCards";
import { formatMonthRange, formatRelativeTime, parseStamp } from "./foldersPage";
import { ChoicePopover, CoverMosaic, ManagerEmptyState, ManagerSelectionBar, ManagerToolbar, ToolbarIconButton as IconButton } from "./managerChrome";

// Tiles are appended in pages as the wall scrolls (FoldersView's pattern).
const PAGE_SIZE = 80;

// The list view's columns: [column, the sort its header sets (null: none)].
const COLUMNS = [
  ["name", "name"], ["location", "path"], ["direct", null], ["total", "count"], ["missing", "missing"], ["captured", "captured"], ["lastImported", "lastImported"],
];

export default function DiskFoldersManager({ diskFolders, tabs, onOpen, onImport }) {
  const { t, i18n } = useTranslation("nav");
  const locale = i18n.language || undefined;
  const { folders = [], watchedDirs = [] } = diskFolders || {};

  const [query, setQuery] = useState("");
  const [sort, setSort] = usePref("manager.folderSort", DEFAULT_DISK_PAGE_SORT, oneOf(DISK_PAGE_SORTS));
  const [view, setView] = usePref("manager.folderView", "grid", oneOf(["grid", "list"]));
  // "all": every folder as one wall (as before); "levels": one folder at a time.
  const [browse, setBrowse] = usePref("manager.folderBrowse", "all", oneOf(["all", "levels"]));
  const [level, setLevel] = useState(null);
  const [filters, setFilters] = useState({});
  const [showFilters, setShowFilters] = useState(false);
  const [menu, setMenu] = useState(null); // { folder, x, y }
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const scrollRef = useRef(null);
  const sentinelRef = useRef(null);

  const byPath = useMemo(() => new Map(folders.map((folder) => [folder.path, folder])), [folders]);
  // A level that went away (removed, or its disk unplugged and synced) is the top again.
  const currentLevel = browse === "levels" && level && byPath.has(level) ? level : null;
  const searching = !!query.trim();
  const byLevel = browse === "levels" && !searching;
  const options = { browse, level: currentLevel, sort, query, filters, watchedDirs, locale };
  const cards = useMemo(() => visibleDiskCards(folders, options), [folders, browse, currentLevel, sort, query, filters, watchedDirs, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => diskStatusCounts(folders, options), [folders, browse, currentLevel, sort, query, filters, watchedDirs, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const volumes = useMemo(() => diskVolumes(folders), [folders]);
  const filterCount = (filters.status ? 1 : 0) + (filters.volume != null ? 1 : 0);
  const trail = byLevel ? levelTrail(folders, currentLevel) : [];

  useEffect(() => { setVisibleCount(PAGE_SIZE); }, [query, sort, filters, view, browse, currentLevel]);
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

  const hasKids = (path) => folderHasChildren(folders, path);
  const open = (path) => onOpen?.(path);
  function enter(path) {
    setLevel(path);
    selection.clear();
    scrollRef.current?.scrollTo({ top: 0 });
  }
  const up = () => { if (currentLevel) enter(byPath.get(currentLevel)?.parent ?? null); };
  // Level by level, a double click goes into a folder that has folders inside
  // (as in Finder); anything else opens it in the gallery.
  const activate = (path) => (byLevel && hasKids(path) ? enter(path) : open(path));
  const foldersOf = (paths) => paths.map((path) => byPath.get(path)).filter(Boolean);

  const selection = useManagerSelection({
    order: cards.map((folder) => folder.path),
    known: byPath,
    keys: {
      onOpen: open,
      onDelete: (paths) => void diskFolders?.removeMany(foldersOf(paths)),
      // ⌘↓ goes into the selected folder, ⌘↑ back up a level (Finder's keys).
      onKey: (event, chosen) => {
        if (!byLevel || !(event.metaKey || event.ctrlKey)) return false;
        if (event.key === "ArrowDown" && chosen.length === 1 && hasKids(chosen[0])) { event.preventDefault(); enter(chosen[0]); return true; }
        if (event.key === "ArrowUp" && currentLevel) { event.preventDefault(); up(); return true; }
        return false;
      },
    },
  });
  const { selected } = selection;
  const selectedFolders = foldersOf(selected);

  const openMenu = (folder, event) => {
    event.preventDefault();
    event.stopPropagation();
    selection.ensure(folder.path);
    const rect = event.currentTarget.getBoundingClientRect?.();
    setMenu({ folder, x: event.clientX || rect?.right || 0, y: event.clientY || rect?.bottom || 0 });
  };
  // Right-clicking one of several selected folders acts on all of them; open,
  // locate and show in Finder only make sense for one.
  const menuItems = (folder) => {
    const targets = selected.length > 1 && selected.includes(folder.path) ? selectedFolders : [folder];
    if (targets.length === 1) {
      return [
        { key: "open", icon: Album, label: t("manager.openInGallery"), onClick: () => open(folder.path) },
        ...(byLevel && hasKids(folder.path) ? [{ key: "enter", icon: FolderOpen, label: t("manager.showInside"), onClick: () => enter(folder.path) }] : []),
        ...diskFolderMenu(folder, { t, watchedDirs, actions: diskFolders }),
      ];
    }
    const anySynced = targets.some((target) => isSynced(target.path, watchedDirs));
    const anyNot = targets.some((target) => target.exists && !isSynced(target.path, watchedDirs));
    return [
      { key: "sync", icon: RefreshCw, label: t("diskFolders.sync"), onClick: () => void diskFolders.syncMany(targets) },
      ...(anyNot ? [{ key: "auto-sync", icon: FolderSync, label: t("diskFolders.autoSyncOn"), onClick: () => void diskFolders.setAutoSyncMany(targets, true) }] : []),
      ...(anySynced ? [{ key: "auto-sync-off", icon: FolderSync, label: t("diskFolders.autoSyncOff"), onClick: () => void diskFolders.setAutoSyncMany(targets, false) }] : []),
      { key: "save-collection", icon: Album, label: t("diskFolders.saveAsCollection"), onClick: () => void diskFolders.saveManyAsCollections(targets) },
      { key: "remove", icon: Trash2, label: t("diskFolders.remove"), danger: true, onClick: () => void diskFolders.removeMany(targets) },
    ];
  };

  const volumeName = (volume) => volume || t("diskFolders.thisMac");
  const span = (folder) => formatMonthRange(folder.captured_from, folder.captured_to, locale);
  const metaLine = (folder) => {
    const count = t("sidebar.folderMeta", { count: folder.total || 0 });
    return span(folder) ? `${count} · ${span(folder)}` : count;
  };
  const badges = (folder) => (
    <>
      {!folder.exists && <span className="shrink-0 rounded border border-[rgba(239,159,39,0.42)] px-1 text-[10px] text-[#EF9F27]" data-folder-missing="true">{t("manager.notFound")}</span>}
      {folder.exists && folder.missing > 0 && (
        <span className="shrink-0 rounded border border-[rgba(239,159,39,0.42)] px-1 text-[10px] tabular-nums text-[#EF9F27]" data-folder-missing-count={folder.missing}>
          {t("manager.missingCount", { count: folder.missing })}
        </span>
      )}
      {isSynced(folder.path, watchedDirs) && <AutoSyncMark path={folder.path} watchedDirs={watchedDirs} />}
    </>
  );

  // The handlers a grid tile and a list row share.
  const rowProps = (folder) => ({
    "data-manager-folder": folder.path,
    "data-selected": selection.isSelected(folder.path) ? "true" : undefined,
    role: "button",
    tabIndex: 0,
    onClick: (event) => { if (!event.target.closest("button, input")) selection.select(folder.path, event); },
    onDoubleClick: (event) => { if (!event.target.closest("button, input")) activate(folder.path); },
    onContextMenu: (event) => openMenu(folder, event),
    onKeyDown: (event) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === " ") { event.preventDefault(); selection.select(folder.path, event); }
    },
  });

  const checkButton = (folder, isSelected, className) => (
    <button
      type="button"
      aria-pressed={isSelected}
      aria-label={folder.name}
      onClick={(event) => { event.stopPropagation(); selection.select(folder.path, { metaKey: true }); }}
      className={className}
    >
      <Check className="h-3 w-3 stroke-[2.5]" />
    </button>
  );

  const tile = (folder) => {
    const isSelected = selection.isSelected(folder.path);
    const kids = byLevel && hasKids(folder.path);
    return (
      <div key={folder.path} {...rowProps(folder)} data-focus-ring="first-child" className="group/card relative cursor-default select-none">
        <div className={cx(
          "relative aspect-square overflow-hidden rounded-xl border border-border/40 transition",
          isSelected ? "ring-2 ring-accent/80" : "group-hover/card:border-accent/40",
          folder.exists ? "" : "opacity-60",
        )}>
          <CoverMosaic paths={folder.cover_preview_paths} icon={folder.exists ? Folder : FolderX} className="h-full w-full" />
          {checkButton(folder, isSelected, cx(
            "absolute left-2 top-2 flex h-[18px] w-[18px] items-center justify-center rounded-full border transition",
            isSelected ? "border-accent bg-accent text-accentInk opacity-100" : "border-white/70 bg-black/35 text-white opacity-0 group-hover/card:opacity-100",
          ))}
          <button type="button" aria-label={t("manager.more")} onClick={(event) => openMenu(folder, event)} className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded bg-black/45 text-white opacity-0 transition group-hover/card:opacity-100">
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="mt-2 min-w-0">
          <div className="flex items-center gap-1.5">
            <span data-folder-name="true" className="min-w-0 truncate text-[13px] text-text" title={folder.path}>{folder.name}</span>
            {kids && <ChevronRight data-has-folders="true" className="h-3 w-3 shrink-0 text-muted2" />}
            {badges(folder)}
          </div>
          {!byLevel && locationLabel(folders, folder.path) && (
            <div data-folder-location="true" className="truncate text-[10px] text-muted2" title={folder.path}>{locationLabel(folders, folder.path)}</div>
          )}
          <div data-folder-meta="true" className="mt-0.5 truncate text-[11px] text-muted2">{metaLine(folder)}</div>
        </div>
      </div>
    );
  };

  const listRow = (folder) => {
    const isSelected = selection.isSelected(folder.path);
    const cell = "px-2 py-1.5 whitespace-nowrap";
    return (
      <tr
        key={folder.path}
        {...rowProps(folder)}
        className={cx(
          "cursor-default select-none border-t border-border/30 outline-none transition-colors [&:focus-visible:not([data-pointer-focus])]:bg-hover",
          isSelected ? "bg-selected text-text" : "text-muted hover:bg-hover hover:text-text",
        )}
      >
        <td className="px-2 py-1.5">
          {checkButton(folder, isSelected, cx("flex h-3.5 w-3.5 items-center justify-center rounded-sm border [&>svg]:h-2.5 [&>svg]:w-2.5", isSelected ? "border-accent bg-accent text-accentInk" : "border-muted2 [&>svg]:opacity-0"))}
        </td>
        <td className="px-2 py-1.5"><CoverMosaic paths={folder.cover_preview_paths?.slice(0, 1)} icon={folder.exists ? Folder : FolderX} className="h-7 w-7 overflow-hidden rounded-md" /></td>
        <td className="max-w-[280px] px-2 py-1.5 text-text">
          <span className="flex min-w-0 items-center gap-1.5">
            <span data-folder-name="true" className="truncate" title={folder.path}>{folder.name}</span>
            {byLevel && hasKids(folder.path) && <ChevronRight className="h-3 w-3 shrink-0 text-muted2" />}
            {badges(folder)}
          </span>
        </td>
        <td className="max-w-[260px] px-2 py-1.5"><span data-folder-path="true" className="block truncate" title={folder.path}>{middleEllipsis(folder.path)}</span></td>
        <td className={cx(cell, "text-right tabular-nums")}>{folder.direct || 0}</td>
        <td className={cx(cell, "text-right tabular-nums")}>{folder.total || 0}</td>
        <td className={cx(cell, "text-right tabular-nums", folder.missing ? "text-[#EF9F27]" : "")} data-column="missing">{folder.missing || 0}</td>
        <td className={cell}>{span(folder) || "—"}</td>
        <td className={cell} title={folder.last_imported_at ? parseStamp(folder.last_imported_at, { zoneless: "utc" })?.toLocaleString(locale) : undefined}>
          {formatRelativeTime(folder.last_imported_at, { locale }) || "—"}
        </td>
      </tr>
    );
  };

  const groups = byLevel && !currentLevel ? groupByVolume(visible, volumes) : [{ volume: null, cards: visible }];

  return (
    <div data-testid="workspace-split" data-manager-page="folders" className="library-view relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <ManagerToolbar
        tabs={tabs}
        onNew={onImport}
        newLabel={t("diskFolders.import")}
        query={query}
        setQuery={setQuery}
        placeholder={t("manager.searchFolders")}
        sort={sort}
        setSort={setSort}
        sorts={DISK_PAGE_SORTS}
        view={view}
        setView={setView}
        extra={(
          <>
            <IconButton
              title={t("manager.byLevel")}
              aria-label={t("manager.byLevel")}
              aria-pressed={browse === "levels"}
              data-testid="manager-by-level"
              className={browse === "levels" ? "bg-selected text-accent" : ""}
              onClick={() => { setBrowse(browse === "levels" ? "all" : "levels"); setLevel(null); selection.clear(); }}
            >
              <FolderTree className="h-3.5 w-3.5 stroke-[1.8]" />
            </IconButton>
            <div className="relative">
              <IconButton
                onClick={() => setShowFilters((c) => !c)}
                className={showFilters || filterCount > 0 ? "bg-selected text-accent" : ""}
                title={t("folders.filters")}
                aria-label={t("folders.filters")}
                data-testid="manager-filters-toggle"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 stroke-[1.8]" />
              </IconButton>
              {filterCount > 0 && (
                <span className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-accent px-1 text-[9px] font-semibold text-accentInk">
                  {filterCount}
                </span>
              )}
            </div>
            <IconButton title={t("diskFolders.syncAll")} aria-label={t("diskFolders.syncAll")} data-testid="manager-sync-all" onClick={() => diskFolders?.syncAll()}>
              <RefreshCw className="h-3.5 w-3.5 stroke-[1.8]" />
            </IconButton>
          </>
        )}
      />

      {(showFilters || filterCount > 0) && (
        <div data-filter-bar="true" data-testid="manager-filter-bar" className="flex flex-wrap items-center gap-1.5 border-b border-border/60 bg-chrome/60 px-2 py-1.5">
          <div className="filter-bar-scroll flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <ChoicePopover
              testId="manager-facet-status"
              label={t("folders.status")}
              value={filters.status || null}
              options={["missing", "notFound", "synced", "notSynced"].map((value) => ({ value, label: t(`manager.status.${value}`), count: counts[value] }))}
              onSelect={(value) => setFilters((f) => ({ ...f, status: value || undefined }))}
            />
            {volumes.length > 1 && (
              <ChoicePopover
                testId="manager-facet-volume"
                label={t("manager.volume")}
                value={filters.volume ?? null}
                options={volumes.map((entry) => ({ value: entry.volume, label: entry.offline ? `${volumeName(entry.volume)} · ${t("manager.offline")}` : volumeName(entry.volume), count: entry.count }))}
                onSelect={(value) => setFilters((f) => ({ ...f, volume: value ?? undefined }))}
              />
            )}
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

      <main ref={scrollRef} data-testid="gallery-scroll" className="min-h-0 flex-1 overflow-y-auto p-6 pb-24">
        {byLevel && (
          <nav data-testid="manager-trail" aria-label={t("manager.trail")} className="-mt-2 mb-4 flex h-8 items-center gap-1 text-[12px]">
            <button type="button" data-trail-level="" onClick={() => enter(null)} className={cx("rounded px-1.5 py-0.5 transition-colors hover:bg-hover", currentLevel ? "text-muted hover:text-text" : "text-text")}>
              {t("manager.allFolders")}
            </button>
            {trail.map((folder, index) => (
              <span key={folder.path} className="flex min-w-0 items-center gap-1">
                <ChevronRight className="h-3 w-3 shrink-0 text-muted2" />
                <button
                  type="button"
                  data-trail-level={folder.path}
                  onClick={() => enter(folder.path)}
                  title={folder.path}
                  className={cx("truncate rounded px-1.5 py-0.5 transition-colors hover:bg-hover", index === trail.length - 1 ? "text-text" : "text-muted hover:text-text")}
                >
                  {folder.name}
                </button>
              </span>
            ))}
            {currentLevel && (
              <Button variant="secondary" size="sm" className="ml-auto" data-testid="manager-open-level" onClick={() => open(currentLevel)}>
                <Album className="mr-1.5 h-3 w-3" />{t("manager.openInGallery")}
              </Button>
            )}
          </nav>
        )}
        {!folders.length ? (
          <ManagerEmptyState
            testId="manager-empty"
            icon={Folder}
            title={t("manager.noFolders")}
            hint={t("manager.noFoldersHint")}
            action={onImport ? { label: t("diskFolders.import"), onClick: onImport } : null}
          />
        ) : !cards.length ? (
          <div className="px-1 py-6 text-[12px] text-muted2">
            {searching ? t("manager.noMatches", { query: query.trim() }) : t("manager.noFilterMatches")}
          </div>
        ) : view === "grid" ? (
          groups.map((group) => (
            <section key={group.volume ?? "all"} data-volume={group.volume ?? undefined} className="mb-6 last:mb-0">
              {group.volume != null && (
                <h2 className="mb-3 flex items-center gap-2 text-[11px] font-medium text-muted2">
                  {volumeName(group.volume)}
                  {group.offline && <span data-volume-offline="true" className="rounded border border-border/60 px-1 text-[10px]">{t("manager.offline")}</span>}
                </h2>
              )}
              <div data-testid="manager-folder-grid" className="grid gap-x-4 gap-y-5 [grid-template-columns:repeat(auto-fill,minmax(168px,1fr))]">
                {group.cards.map(tile)}
              </div>
            </section>
          )).concat(hasMore ? [<div key="more" ref={sentinelRef} className="h-px w-full" />] : [])
        ) : (
          <table data-testid="manager-folder-list" className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="text-left text-[11px] text-muted2">
                <th className="w-7 px-2 py-1.5 font-medium" />
                <th className="w-10 px-2 py-1.5 font-medium" />
                {COLUMNS.map(([column, sortKey]) => {
                  const numeric = ["direct", "total", "missing"].includes(column);
                  return (
                    <th key={column} className={cx("whitespace-nowrap px-2 py-1.5 font-medium", numeric ? "text-right" : "")}>
                      {sortKey ? (
                        <button
                          type="button"
                          data-sort-column={sortKey}
                          onClick={() => setSort(sortKey)}
                          className={cx("inline-flex items-center gap-1 rounded px-1 transition-colors hover:text-text", sort === sortKey ? "text-text" : "")}
                        >
                          {t(`manager.columns.${column}`)}
                          {sort === sortKey && <ChevronDown className="h-2.5 w-2.5" />}
                        </button>
                      ) : <span className="px-1">{t(`manager.columns.${column}`)}</span>}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {groups.flatMap((group) => [
                ...(group.volume != null ? [(
                  <tr key={`volume:${group.volume}`} data-volume={group.volume}>
                    <td colSpan={COLUMNS.length + 2} className="px-2 pb-1 pt-3 text-[11px] font-medium text-muted2">
                      {volumeName(group.volume)}
                      {group.offline && <span data-volume-offline="true" className="ml-2 rounded border border-border/60 px-1 text-[10px]">{t("manager.offline")}</span>}
                    </td>
                  </tr>
                )] : []),
                ...group.cards.map(listRow),
              ])}
              {hasMore && <tr><td colSpan={COLUMNS.length + 2}><div ref={sentinelRef} className="h-px w-full" /></td></tr>}
            </tbody>
          </table>
        )}
      </main>

      {selected.length > 0 && diskFolders && (
        <ManagerSelectionBar
          testId="manager-selection-bar"
          label={t("manager.selected", { count: selected.length, photos: selectedDiskPhotoCount(folders, selected).toLocaleString(locale) })}
          clearLabel={t("folders.clearSelection")}
          onClear={selection.clear}
        >
          <Button variant="secondary" size="sm" className="whitespace-nowrap" data-testid="manager-sync-selected" onClick={() => void diskFolders.syncMany(selectedFolders)}>
            <RefreshCw className="mr-1.5 h-3 w-3" />{t("diskFolders.sync")}
          </Button>
          <Button variant="secondary" size="sm" className="whitespace-nowrap" data-testid="manager-save-selected" onClick={() => void diskFolders.saveManyAsCollections(selectedFolders)}>
            <Album className="mr-1.5 h-3 w-3" />{t("diskFolders.saveAsCollection")}
          </Button>
          <Button variant="danger" size="sm" className="whitespace-nowrap" data-testid="manager-remove-selected" onClick={() => void diskFolders.removeMany(selectedFolders)}>
            <Trash2 className="mr-1.5 h-3 w-3" />{t("diskFolders.remove")}
          </Button>
        </ManagerSelectionBar>
      )}

      {menu && diskFolders && (
        <FaceMenu testId="manager-folder-menu" position={menu} items={menuItems(menu.folder)} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}
