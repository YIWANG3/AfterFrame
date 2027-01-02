// The sidebar's Folders section: the folders on disk the library's photos are
// in, a read-only mirror (docs/collections-and-folders-design.md §5). It
// follows the disk and never changes it: no new folder, no rename, no
// dragging photos in. A folder opens as a place; its menu locates one that
// moved, syncs, turns auto-sync on or off, saves it as a collection, shows it
// in Finder, or takes its photos out of the library. A top folder that only
// leads to others can be hidden as a level, its folders taking its place
// (Lightroom's Hide This Parent), and shown again from them. The rows and
// their order come from components/diskFolderTree.js.
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Album, ChevronDown, ChevronRight, EyeOff, Folder, FolderCog, FolderSearch, FolderUp, FolderX, HardDrive, Plus, RefreshCw, Trash2, FolderSync, Eye } from "lucide-react";
import FaceMenu from "./FaceMenu";
import { SectionHeading, SectionSearch, SectionSearchButton, useRevealRow, useSectionOpen, useSectionSearch } from "./SidebarSection";
import { DISK_FOLDER_SORTS, ancestorsOf, canHideLevel, folderName, isSynced, isWithin, showsAutoSync, syncedBy, visibleRows } from "./diskFolderTree";
import SectionMoreMenu from "./SectionMoreMenu";
import { setSidebarHidden } from "./sidebarLayout";
import { usePref } from "../hooks/usePref";
import { oneOf, strings } from "../utils/prefs";

// Which folders are open to show those in them, remembered per library.
const EXPANDED_PREF = "sidebar.diskFolderExpanded:";
const NONE_EXPANDED = [];

// `catalogKey` is the library `folders` are of. `onImport` picks a folder on disk to import; `onOpenManager` opens the
// manager on its Folders tab. `wentBack`: the folder on screen is the one the
// user was in last, opened by this start. `headingProps` go on the heading row and
// `rootProps` on the section itself, as for the smart collections.
export default function DiskFolders({ catalogKey, folders, watchedDirs, activePath, wentBack = false, onOpen, actions, onImport, onOpenManager, onDragOver, onDragLeave, onDrop, dropActive = false, headingProps = {}, rootProps = {} }) {
  const { t } = useTranslation("nav");
  const [open, toggleOpen, showSection] = useSectionOpen("diskFolders");
  const [expandedList, setExpandedList] = usePref(EXPANDED_PREF + (catalogKey || ""), NONE_EXPANDED, strings);
  const expanded = useMemo(() => new Set(expandedList), [expandedList]);
  const [menu, setMenu] = useState(null);
  const [sort, setSort] = usePref("sidebar.diskFolderSort", "name", oneOf(DISK_FOLDER_SORTS));
  const search = useSectionSearch(open, showSection);
  const { query } = search;

  // A folder opened is visible: the folders above it open, and so does one
  // that an import puts above it later. One closed by hand stays closed, and
  // around the folder this start went back to the tree is as it was left.
  const shownRef = useRef(null);
  useEffect(() => {
    const last = shownRef.current;
    if (!activePath && last) shownRef.current = { path: null, above: [] };
    if (!activePath || !folders?.some(({ path }) => path === activePath)) return;
    const above = ancestorsOf(folders, activePath);
    // The first folder on screen, in `last`'s absence.
    const known = last ? (last.path === activePath ? last.above : []) : wentBack ? above : [];
    shownRef.current = { path: activePath, above };
    const fresh = above.filter((path) => !known.includes(path));
    if (fresh.length) setExpandedList((current) => [...new Set([...current, ...fresh])]);
  }, [activePath, folders, wentBack, setExpandedList]);

  const rows = useMemo(() => visibleRows(folders, expanded, { sort, query }), [folders, expanded, sort, query]);
  const listRef = useRef(null);
  useRevealRow(listRef, "data-disk-folder", activePath);
  const toggle = (path) => setExpandedList((current) => (
    current.includes(path) ? current.filter((entry) => entry !== path) : [...current, path]));

  const menuItems = (folder) => diskFolderMenu(folder, { t, watchedDirs, actions, tree: folders });

  return (
    <div
      className={dropActive ? "relative after:pointer-events-none after:absolute after:inset-x-0 after:-top-1.5 after:bottom-0 after:z-10 after:rounded-md after:ring-1 after:ring-inset after:ring-accent/45" : ""}
      data-disk-folders="true"
      data-open={open ? "true" : "false"}
      data-import-drop={dropActive ? "true" : undefined}
      {...rootProps}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <SectionHeading
        {...headingProps}
        id="diskFolders"
        label={t("sidebar.folders")}
        open={open}
        onToggle={toggleOpen}
        holdsActive={!!activePath}
      >
        <SectionSearchButton search={search} label={t("diskFolders.search")} />
        {onImport && (
          <button
            type="button"
            className="rounded-full p-0.5 text-muted2 transition-colors hover:bg-hover hover:text-text"
            title={t("diskFolders.import")}
            aria-label={t("diskFolders.import")}
            onClick={onImport}
          >
            <Plus className="h-4 w-4" />
          </button>
        )}
        <SectionMoreMenu
          testId="sidebar-more-folders"
          sort={{
            value: sort,
            options: DISK_FOLDER_SORTS.map((value) => ({ value, label: t(`diskFolders.sort.${value}`) })),
            onChange: setSort,
            testId: "disk-folder-sort-menu",
          }}
          items={[
            { key: "sync-all", icon: RefreshCw, label: t("diskFolders.syncAll"), onClick: () => actions.syncAll() },
            onOpenManager && { key: "manage", icon: FolderCog, label: t("sidebar.openInManager"), onClick: onOpenManager },
            null,
            { key: "hide", icon: EyeOff, label: t("sidebar.hideSection"), onClick: () => setSidebarHidden("diskFolders", true) },
          ].filter((item) => item !== false && item !== undefined)}
        />
      </SectionHeading>
      {open && search.searching && <SectionSearch search={search} label={t("diskFolders.search")} testId="disk-folder-search" />}
      {open && (
        <div ref={listRef}>
          {!folders?.length && <div className="px-2.5 py-2 text-[11px] text-muted2">{t("diskFolders.empty")}</div>}
          {query.trim() && !rows.length && <div className="px-2.5 py-2 text-[11px] text-muted2">{t("diskFolders.noMatches", { query: query.trim() })}</div>}
          {rows.map((row) => {
            if (row.kind === "volume") {
              return (
                <div key={`volume:${row.volume}`} className="flex items-center gap-1.5 pb-0.5 pl-[10px] pr-2.5 pt-1.5 text-[10px] text-muted2" data-disk-volume={row.volume || "local"}>
                  <HardDrive className="h-3 w-3 shrink-0" />
                  <span className="truncate">{row.volume || t("diskFolders.thisMac")}</span>
                </div>
              );
            }
            const { folder, depth, expandable, expanded: isOpen } = row;
            const active = activePath === folder.path;
            const syncHint = autoSyncHint(folder.path, watchedDirs, t);
            const showSyncIcon = folder.exists && showsAutoSync(folder, watchedDirs);
            const Icon = folder.exists ? Folder : FolderX;
            const rowTitle = !folder.exists
              ? `${folder.path}\n${t("diskFolders.missing")}`
              : syncHint
                ? `${folder.path}\n${syncHint}`
                : folder.path;
            // Always the photos in it and every folder under it, open or not.
            const count = folder.total;
            return (
              <div
                key={folder.path}
                role="button"
                tabIndex={0}
                data-disk-folder={folder.path}
                data-missing={folder.exists ? undefined : "true"}
                title={rowTitle}
                onClick={() => onOpen(folder.path)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") onOpen(folder.path);
                  if (expandable && event.key === "ArrowRight" && !isOpen) toggle(folder.path);
                  if (expandable && event.key === "ArrowLeft" && isOpen) toggle(folder.path);
                }}
                onContextMenu={(event) => { event.preventDefault(); setMenu({ folder, x: event.clientX, y: event.clientY }); }}
                className={[
                  "flex w-full cursor-pointer items-center justify-between rounded-md py-1.5 pr-2.5 text-left transition-colors",
                  active ? "bg-selected text-text" : "text-muted hover:bg-hover/70 hover:text-text",
                ].join(" ")}
                // Laid out like a collection row: the icon first, at the same
                // place for every top folder; the chevron after the count.
                style={{ paddingLeft: `calc(10px + ${depth} * 14px)` }}
              >
                <span className="flex min-w-0 items-center gap-2.5 overflow-hidden">
                  {showSyncIcon ? (
                    <span data-auto-synced="true" role="img" aria-label={syncHint} title={syncHint} className="inline-flex shrink-0">
                      <FolderSync aria-hidden="true" className={`h-4 w-4 ${active ? "text-accent" : "text-text"}`} />
                    </span>
                  ) : (
                    <Icon className={`h-4 w-4 shrink-0 ${active ? "text-accent" : ""} ${folder.exists ? "" : "text-muted2"}`} />
                  )}
                  <span className={`min-w-0 truncate text-[13px] ${folder.exists ? "" : "text-muted2"}`}>{folder.name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className={`text-[11px] tabular-nums ${active ? "text-accent" : "text-muted2"}`}>{count}</span>
                  {expandable ? (
                    <button
                      type="button"
                      data-disk-folder-toggle={folder.path}
                      aria-expanded={isOpen}
                      aria-label={isOpen ? t("sidebar.collapse") : t("sidebar.expand")}
                      onClick={(event) => { event.stopPropagation(); toggle(folder.path); }}
                      className="-mr-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted2 hover:bg-hover hover:text-text"
                    >
                      {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    </button>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {menu && <FaceMenu testId="sidebar-disk-folder-menu" position={menu} items={menuItems(menu.folder)} onClose={() => setMenu(null)} />}
    </div>
  );
}

function autoSyncHint(path, watchedDirs, t) {
  const by = syncedBy(path, watchedDirs);
  if (!by) return null;
  return isWithin(by, path)
    ? t("diskFolders.autoSyncedHint")
    : t("diskFolders.autoSyncedVia", { name: folderName(by) });
}

// The auto-sync status pill on the manager's Folders tab (the sidebar encodes
// auto-sync on the folder's own FolderSync icon instead). It is a read-only
// state, not a button: hovered, it explains what it means and, for a folder
// under a watched one, which folder it follows.
export function AutoSyncMark({ path, watchedDirs }) {
  const { t } = useTranslation("nav");
  const label = autoSyncHint(path, watchedDirs, t);
  if (!label) return null;
  return (
    <span
      data-auto-synced="true"
      aria-label={label}
      title={label}
      className="inline-flex shrink-0 items-center gap-1 rounded border border-border/70 px-1 text-[10px] text-muted"
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[rgb(var(--success-color))]" />
      <span>{t("diskFolders.autoSyncBadge")}</span>
    </span>
  );
}

// A folder's menu, in the sidebar and on the manager's Folders tab: locate one
// that moved, sync, auto-sync on or off, save as a collection, show in
// Finder, take its photos out of the library. In the sidebar's tree (`tree`)
// a top folder also hides as a level, or shows the level hidden above it.
export function diskFolderMenu(folder, { t, watchedDirs, actions, tree = null }) {
  const synced = isSynced(folder.path, watchedDirs);
  return [
    !folder.exists && { key: "locate", icon: FolderSearch, label: t("diskFolders.locate"), onClick: () => actions.locate(folder) },
    { key: "sync", icon: RefreshCw, label: t("diskFolders.sync"), onClick: () => actions.sync(folder) },
    folder.exists && {
      key: "auto-sync",
      icon: FolderSync,
      label: synced ? t("diskFolders.autoSyncOff") : t("diskFolders.autoSyncOn"),
      onClick: () => actions.setAutoSync(folder, !synced),
    },
    { key: "save-collection", icon: Album, label: t("diskFolders.saveAsCollection"), onClick: () => actions.saveAsCollection(folder) },
    folder.exists && { key: "reveal", icon: Eye, label: t("diskFolders.reveal"), onClick: () => actions.reveal(folder) },
    tree && canHideLevel(tree, folder) && { key: "hide-level", icon: EyeOff, label: t("diskFolders.hideLevel"), onClick: () => actions.hideLevel(folder) },
    tree && folder.hiddenParent && { key: "show-level", icon: FolderUp, label: t("diskFolders.showLevelAbove"), onClick: () => actions.showLevelAbove(folder) },
    { key: "remove", icon: Trash2, label: t("diskFolders.remove"), danger: true, onClick: () => actions.remove(folder) },
  ].filter(Boolean);
}
