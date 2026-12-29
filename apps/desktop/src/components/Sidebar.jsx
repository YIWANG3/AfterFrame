import { useState, useRef, useEffect, Fragment } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { SearchCode, Images, Clock, Star, Copy, CornerDownRight, Download, FileSpreadsheet, FolderInput, FolderPlus, FolderCog, Trash2, Pencil, Sparkles, UsersRound, Image as ImageIcon, List, Compass, Search, ChevronDown, ChevronRight, X, Tags, BarChart3, Album, EyeOff, Settings2, Plus, Unlink } from "lucide-react";
import { DesktopHint, LOCKED_HINT_KEY } from "./DesktopOnly";
import { baseName, browseCount, formatTimestamp, navItems, localFileUrl } from "../utils/format";
import CatalogSwitcher from "./CatalogSwitcher";
import SmartCollections from "./SmartCollections";
import DiskFolders from "./DiskFolders";
import SectionMoreMenu from "./SectionMoreMenu";
import { moveSidebarEntry, openSidebarSettings, setSidebarHidden, useSidebarHidden, useSidebarOrder } from "./sidebarLayout";
import { useSidebarReorder } from "./sidebarReorder";
import FaceMenu from "./FaceMenu";
import InlineEdit from "./InlineEdit";
import { SectionHeading, useSectionOpen } from "./SidebarSection";
import { useSectionFloors } from "./sidebarSectionFloors";
import { shortcutLabel, useShortcuts } from "../shortcuts/store";
import { FOLDER_SORTS, canReorderFolders } from "./folderList";
import { ancestorIds, canDropInto, parentIdOf, siblingIds, visibleTreeRows } from "./folderTree";
import CollectionMoveMenu from "./CollectionMoveMenu";
import { draggedCollections, endCollectionDrag, startCollectionDrag } from "./collectionDrag";
// The feature modules' library views (manifest `sidebarView`), listed below the browse rows.
import { sidebarViews } from "../../features/index.js";

const FOLDER_VIEW_KEY = "sidebar.folderView"; // "list" | "covers"
const FOLDER_SORT_KEY = "sidebar.folderSort"; // one of FOLDER_SORTS
// Which folders are open to show the folders under them, per catalog.
const FOLDER_EXPANDED_KEY = "sidebar.folderExpanded";
// Dragging a folder over a closed one opens it after this long.
const HOVER_EXPAND_MS = 600;

function readExpanded(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []);
  } catch { return new Set(); }
}
function writeExpanded(key, ids) {
  try { localStorage.setItem(key, JSON.stringify([...ids])); } catch { /* private mode */ }
}

const ICON_MAP = { Archive: Images, Clock, Star, Copy };


export default function Sidebar({
  info,
  // { onSwitch, onCreate, onOpen }: what the library's name at the top opens
  // (CatalogSwitcher.jsx). Null where there is one library, the browser's.
  library = null,
  summary,
  status,
  setStatus,
  collections,
  activeCollectionId,
  activeSmartCollectionId,
  similarTo = null,
  onOpenSmartCollection,
  onEditSmartCollection,
  onSnapshotSmartCollection,
  // A new smart collection: the filter bar, whose conditions it saves.
  onNewSmartCollection,
  onSelectCollection,
  // (name, parentId): parentId makes the folder inside that folder.
  onCreateCollection,
  // (collectionId, parentId): into that folder, or to the top level with null.
  onMoveCollection,
  // (collectionIds, parentId): several at once, as one move with Undo
  // (useCollections.js moveCollections).
  onMoveCollections,
  // (collectionIds): asks, then deletes them (App.jsx deleteFolders).
  onDeleteCollections,
  // (collectionIds, parentId): the order of one level.
  onReorderCollections,
  reorderingCollections = false,
  onRenameCollection,
  onDeleteCollection,
  onAnnotateCollection,
  onReadCollectionText,
  onTransferCollection,
  onExportPickList,
  onExportTree,
  onUnlinkRaws,
  onAddToCollection,
  // (fromId, toId, assetIds): photos dragged from the collection on screen
  // with ⌘ held (Shift on Windows) move instead of being added.
  onMoveToCollection,
  // ({ paths, parentId }) → files and folders dragged in from Finder: imported,
  // each folder on disk as a folder here (inside `parentId`, or at the top level).
  onImportInto,
  // The folder the B key adds to (hooks/targetFolder.js): marked with its key.
  targetFolderId = null,
  onOpenView,
  onOpenPeople,
  onOpenDiscover,
  onOpenFolders,
  onOpenTags,
  onOpenStats,
  // The view App is showing: "assets", "people", … or a feature view's id.
  activeView = "assets",
  peopleMode = false,
  discoverMode = false,
  foldersMode = false,
  tagsMode = false,
  statsMode = false,
  // Folders on disk (hooks/useDiskFolders.js): the tree, the auto-synced
  // folders, the folder on screen, opening one and its menu's actions.
  diskFolders = null,
  activeFolderPath = null,
  onOpenDiskFolder,
  // (paths) → files and folders dragged from Finder onto the Folders section:
  // imported, appearing there as the folders they are.
  onImportToFolders,
  // Picks a folder on disk and imports it (the Folders section's +).
  onImportFolder,
}) {
  const { t, i18n } = useTranslation("nav");
  const { t: tc } = useTranslation("common");
  useShortcuts();
  const targetKey = shortcutLabel("folder.addToTarget");
  const browse = navItems(summary);
  const featureViewMode = sidebarViews.some((view) => view.id === activeView);
  const rootSummary = [];
  if (browseCount(summary)) rootSummary.push(t("sidebar.assetsCount", { count: browseCount(summary) }));
  if (summary?.updated_at) rootSummary.push(t("sidebar.updated", { time: formatTimestamp(summary.updated_at, { zoneless: "utc" }) }));

  const [creatingFolder, setCreatingFolder] = useState(false);
  // The folder a new subfolder is being named under (its field sits below its row).
  const [creatingUnder, setCreatingUnder] = useState(null);
  // The folder row right-clicked: { col, x, y }.
  const [rowMenu, setRowMenu] = useState(null);
  const [foldersOpen, toggleFolders, showFolders] = useSectionOpen("folders");
  // Folder list view: plain rows, or rows with a cover thumbnail (demo C's library list).
  const [folderView, setFolderView] = useState(() => {
    try { return localStorage.getItem(FOLDER_VIEW_KEY) === "covers" ? "covers" : "list"; } catch { return "list"; }
  });
  const toggleFolderView = () => {
    setFolderView((v) => {
      const next = v === "covers" ? "list" : "covers";
      try { localStorage.setItem(FOLDER_VIEW_KEY, next); } catch { /* private mode */ }
      return next;
    });
  };
  // Covers: the newest photo added to the folder, which the collection rows
  // carry (cover_preview_paths, db/collections.py collection_stats).
  const coverOf = (c) => c.cover_preview_paths?.[0] || null;
  const manualCollections = (collections || []).filter((c) => c.kind === "manual");
  const [folderSort, setFolderSort] = useState(() => {
    try {
      const saved = localStorage.getItem(FOLDER_SORT_KEY);
      return FOLDER_SORTS.includes(saved) ? saved : "custom";
    } catch { return "custom"; }
  });
  const changeFolderSort = (next) => {
    setFolderSort(next);
    try { localStorage.setItem(FOLDER_SORT_KEY, next); } catch { /* private mode */ }
  };
  const [searchingFolders, setSearchingFolders] = useState(false);
  const [folderQuery, setFolderQuery] = useState("");
  const closeFolderSearch = () => { setSearchingFolders(false); setFolderQuery(""); };
  // The tree: which folders are open, remembered per catalog.
  const expandedKey = `${FOLDER_EXPANDED_KEY}:${info?.catalogPath || ""}`;
  const [expandedIds, setExpandedIds] = useState(() => readExpanded(expandedKey));
  useEffect(() => { setExpandedIds(readExpanded(expandedKey)); }, [expandedKey]);
  const expand = (ids, open = true) => setExpandedIds((current) => {
    const next = new Set(current);
    for (const id of ids) { if (open) next.add(id); else next.delete(id); }
    writeExpanded(expandedKey, next);
    return next;
  });
  const toggleExpanded = (id) => expand([id], !expandedIds.has(id));
  // The folder on screen is never hidden inside a closed one.
  useEffect(() => {
    if (!activeCollectionId) return;
    const closed = ancestorIds(collections, activeCollectionId).filter((id) => !expandedIds.has(id));
    if (closed.length) expand(closed);
  }, [activeCollectionId, collections, expandedIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const treeRows = visibleTreeRows(collections, { sort: folderSort, query: folderQuery, expanded: expandedIds, locale: i18n.language });
  // A level indents 14px while the tree is shallow. Once the deepest row on
  // screen would indent past a share of the sidebar's width, every level's
  // step shrinks to fit that share, so a deep tree keeps its names readable
  // instead of walking off the right edge. (A percentage in padding is of the
  // list's width, so the share follows a resized sidebar.)
  const deepest = treeRows.reduce((max, row) => Math.max(max, row.depth), 0);
  const indentShare = folderView === "covers" ? 24 : 28;
  const indentStep = deepest > 0 ? `max(3px, min(14px, ${(indentShare / deepest).toFixed(3)}%))` : "14px";
  const indentOf = (depth, extra = 0) => `calc(${10 + extra}px + ${depth} * ${indentStep})`;
  // Dragging to reorder sets the custom order, so it needs that order on
  // screen, whole. Dragging INTO a folder works under any order.
  const reorderable = canReorderFolders({ sort: folderSort, query: folderQuery }) && !reorderingCollections;
  const reorderTitle = folderSort !== "custom"
    ? t("sidebar.reorderNeedsCustom")
    : folderQuery.trim() ? t("sidebar.reorderNeedsNoSearch") : t("sidebar.reorderHint");
  // A new folder goes on top of the custom order; under another sort it lands
  // wherever that puts it, so scroll it into view once the list has it.
  const [revealFolderId, setRevealFolderId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [dropTargetId, setDropTargetId] = useState(null);
  // The collections being dragged (a selection drags whole; collectionDrag.js
  // also carries a drag from the manager page's cards).
  const [draggingIds, setDraggingIds] = useState([]);
  const draggingFolderId = draggingIds[0] || null;
  const dragIdsOf = (event) => (draggingIds.length ? draggingIds : draggedCollections(event));
  // Rows chosen with ⌘ / Shift (a plain click opens one, as before).
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const anchorRef = useRef(null);
  const [moveMenu, setMoveMenu] = useState(null); // { sourceIds, x, y }
  // { id, mode: "before" | "after" | "into" } while a folder drags over a row.
  const [folderInsertion, setFolderInsertion] = useState(null);
  // A folder dragged over the top-level drop zone.
  const [rootDrop, setRootDrop] = useState(false);
  // A Finder drag over the Folders section (disk folders): where it lands.
  const [diskDrop, setDiskDrop] = useState(false);
  // Entries the user hid (sidebarLayout.js), and the right-click menu that
  // hides one: { id, label, x, y }.
  const hidden = useSidebarHidden();
  const [entryMenu, setEntryMenu] = useState(null);
  const hideMenu = (id, label) => ({
    onContextMenu: (event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      setEntryMenu({ id, label, x: event.clientX, y: event.clientY });
    },
  });
  // The order the user dragged the entries and sections into
  // (sidebarLayout.js, sidebarReorder.js).
  const viewIds = sidebarViews.map((view) => view.id);
  const order = useSidebarOrder(viewIds);
  const reorder = useSidebarReorder((id, target, place) => moveSidebarEntry(id, target, place, viewIds));
  const hoverExpandRef = useRef(null);
  const folderScrollRef = useRef(null);
  const navRef = useRef(null);
  useSectionFloors(navRef);
  const folderScrollSpeed = useRef(0);
  useEffect(() => {
    if (!revealFolderId) return;
    const row = [...(folderScrollRef.current?.querySelectorAll("[data-collection-id]") || [])]
      .find((el) => el.dataset.collectionId === revealFolderId);
    if (!row) return;
    row.scrollIntoView?.({ block: "nearest" });
    setRevealFolderId(null);
  }, [revealFolderId, collections]);
  // A drag that ends anywhere ends here too (one from the manager page's
  // cards never sends this tree its dragend).
  useEffect(() => {
    if (!draggingIds.length) return undefined;
    const end = () => setTimeout(endFolderDrag, 0);
    window.addEventListener("dragend", end);
    window.addEventListener("drop", end);
    return () => { window.removeEventListener("dragend", end); window.removeEventListener("drop", end); };
  }, [draggingIds.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!draggingFolderId) return undefined;
    let frame;
    const scroll = () => {
      if (folderScrollRef.current) folderScrollRef.current.scrollTop += folderScrollSpeed.current;
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    return () => { cancelAnimationFrame(frame); folderScrollSpeed.current = 0; };
  }, [draggingFolderId]);

  function clearHoverExpand() {
    if (hoverExpandRef.current) {
      clearTimeout(hoverExpandRef.current.timer);
      hoverExpandRef.current = null;
    }
  }
  // Something dragged over a closed folder with folders inside: open it
  // after a moment, so a drop can reach the folders under it.
  function armHoverExpand(row) {
    if (!row.hasChildren || row.expanded) return;
    const id = row.folder.collection_id;
    if (hoverExpandRef.current?.id === id) return;
    clearHoverExpand();
    hoverExpandRef.current = { id, timer: setTimeout(() => { hoverExpandRef.current = null; expand([id]); }, HOVER_EXPAND_MS) };
  }

  function endFolderDrag() {
    clearHoverExpand();
    setDraggingIds([]);
    endCollectionDrag();
    setFolderInsertion(null);
    setRootDrop(false);
    folderScrollSpeed.current = 0;
  }

  // Where a dragged folder would land on this row: the top and bottom
  // quarters put it before or after (custom order only), the middle puts it
  // inside. Nothing where it cannot go (itself, a folder under it).
  // Several dragged together only go inside a row.
  function folderDestination(event, row) {
    const ids = dragIdsOf(event);
    if (!ids.length) return null;
    const id = row.folder.collection_id;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientY - rect.top) / Math.max(1, rect.height);
    if (ids.length === 1 && reorderable && ratio < 0.25) return { id, mode: "before" };
    if (ids.length === 1 && reorderable && ratio > 0.75) return { id, mode: "after" };
    return ids.every((source) => canDropInto(collections, source, id)) ? { id, mode: "into" } : null;
  }

  async function moveFolder(sourceIds, destination) {
    const ids = Array.isArray(sourceIds) ? sourceIds : [sourceIds];
    if (!destination || ids.includes(destination.id)) return;
    if (destination.mode === "into") {
      if (onMoveCollections ? await onMoveCollections(ids, destination.id) : await onMoveCollection?.(ids[0], destination.id)) expand([destination.id]);
      return;
    }
    if (ids.length !== 1) return;
    const [sourceId] = ids;
    if (!reorderable) return;
    // Before / after a row of another level: the folder joins that level first.
    const parentId = parentIdOf(collections, destination.id);
    const changesLevel = parentIdOf(collections, sourceId) !== parentId;
    if (changesLevel) {
      if (!canDropInto(collections, sourceId, parentId)) return;
      if (!(await onMoveCollection?.(sourceId, parentId))) return;
    }
    const current = siblingIds(collections, destination.id);
    const ordered = current.filter((id) => id !== sourceId);
    ordered.splice(ordered.indexOf(destination.id) + (destination.mode === "after" ? 1 : 0), 0, sourceId);
    const unchanged = !changesLevel && ordered.length === current.length && ordered.every((id, index) => id === current[index]);
    if (!unchanged) void onReorderCollections?.(ordered, parentId);
  }

  function moveToRoot(sourceIds) {
    const ids = (Array.isArray(sourceIds) ? sourceIds : [sourceIds]).filter((id) => id && parentIdOf(collections, id) !== null);
    if (!ids.length) return;
    if (onMoveCollections) void onMoveCollections(ids, null);
    else void onMoveCollection?.(ids[0], null);
  }

  // The chosen rows in the tree's order (a plain click chooses none).
  const chosenIds = treeRows.map((row) => row.folder.collection_id).filter((id) => selectedIds.has(id));
  // What a row's menu, keys or drag act on: the selection it is part of, or itself.
  const targetsOf = (id) => (selectedIds.size > 1 && selectedIds.has(id) ? chosenIds : [id]);
  // ⌘ / Ctrl adds or takes one away, Shift takes the range from the last one
  // chosen, in the tree's order. True when the click only chose.
  function chooseRow(id, event) {
    if (event.metaKey || event.ctrlKey) {
      setSelectedIds((current) => {
        const next = new Set(current.size ? current : (activeCollectionId ? [activeCollectionId] : []));
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
      });
      anchorRef.current = id;
      return true;
    }
    if (event.shiftKey) {
      const order = treeRows.map((row) => row.folder.collection_id);
      const from = order.indexOf(anchorRef.current ?? activeCollectionId);
      const to = order.indexOf(id);
      if (from < 0 || to < 0) return false;
      setSelectedIds(new Set(order.slice(Math.min(from, to), Math.max(from, to) + 1)));
      return true;
    }
    setSelectedIds(new Set());
    anchorRef.current = id;
    return false;
  }
  const deleteMany = (ids) => (ids.length > 1 && onDeleteCollections ? onDeleteCollections(ids) : onDeleteCollection?.(ids[0]));

  // The app asks what it must (App.jsx deleteFolders): about the folders
  // inside, which go with it, and about the photos only this folder holds.
  async function deleteFolder(col) {
    await onDeleteCollection?.(col.collection_id);
  }


  // Files or folders dragged in from Finder (not this app's own photos on
  // their way out and back: those carry asset ids, and are read first).
  const filesDragged = (event) => !!onImportInto && !readDraggedAssetIds(event).length
    && !!event.dataTransfer?.types?.includes?.("Files");
  // A folder row's actions, in its right-click menu. On one of several chosen
  // rows: what can be done to all of them.
  const folderMenuItems = (col) => (targetsOf(col.collection_id).length > 1 ? [
    onMoveCollections && { key: "move", icon: CornerDownRight, label: t("folders.moveTo"), onClick: () => setMoveMenu({ sourceIds: targetsOf(col.collection_id), x: rowMenu?.x || 0, y: rowMenu?.y || 0 }) },
    { key: "delete", icon: Trash2, label: t("folders.deleteConfirmActionMany", { count: targetsOf(col.collection_id).length }), danger: true, onClick: () => void deleteMany(targetsOf(col.collection_id)) },
  ].filter(Boolean) : [
    {
      key: "new-subfolder",
      icon: FolderPlus,
      label: t("sidebar.newSubfolder"),
      onClick: () => {
        closeFolderSearch();
        setCreatingFolder(false);
        // Open it, so the new folder is seen the moment it exists.
        expand([col.collection_id]);
        setCreatingUnder(col.collection_id);
      },
    },
    onReadCollectionText && { key: "local-text", icon: SearchCode, label: t("ocr.collection"), onClick: () => onReadCollectionText(col.collection_id) },
    onAnnotateCollection && { key: "annotate", icon: Sparkles, label: t("sidebar.annotateFolder"), onClick: () => onAnnotateCollection(col.collection_id) },
    onExportPickList && { key: "export-csv", icon: FileSpreadsheet, label: t("pickList.collectionAction"), onClick: () => onExportPickList(col.collection_id) },
    onExportTree && { key: "export-tree", icon: Download, label: t("exportTree"), onClick: () => onExportTree(col) },
    // The files of its photos, to a folder on disk (electron/fileTransfer.js).
    onTransferCollection && { key: "copy-files", icon: Copy, label: t("sidebar.copyFilesTo"), onClick: () => void onTransferCollection(col.collection_id, "copy") },
    onTransferCollection && { key: "move-files", icon: FolderInput, label: t("sidebar.moveFilesTo"), onClick: () => void onTransferCollection(col.collection_id, "move") },
    // Its photos off the RAWs they were matched to (hooks/useRawLinks.js).
    onUnlinkRaws && { key: "unlink-raws", icon: Unlink, label: t("sidebar.unlinkRaws"), onClick: () => void onUnlinkRaws(col.collection_id) },
    { key: "rename", icon: Pencil, label: t("sidebar.rename"), onClick: () => setEditingId(col.collection_id) },
    onMoveCollections && { key: "move", icon: CornerDownRight, label: t("folders.moveTo"), onClick: () => setMoveMenu({ sourceIds: [col.collection_id], x: rowMenu?.x || 0, y: rowMenu?.y || 0 }) },
    { key: "delete", icon: Trash2, label: t("sidebar.delete"), danger: true, onClick: () => void deleteFolder(col) },
  ].filter(Boolean));

  const droppedPaths = (event) => [...(event.dataTransfer?.files || [])]
    .map((file) => api.getPathForFile?.(file) || file.path).filter(Boolean);

  // Finder's modifier for a move rather than a copy: ⌘ on a Mac, Shift elsewhere.
  const movesPhotos = (event, targetId) => !!onMoveToCollection && !!activeCollectionId && activeCollectionId !== targetId
    && (api.platform === "darwin" ? event.metaKey : event.shiftKey);

  function readDraggedAssetIds(event) {
    const raw = event.dataTransfer.getData("application/x-media-workspace-asset");
    if (raw) {
      try {
        const payload = JSON.parse(raw);
        if (Array.isArray(payload?.assetIds) && payload.assetIds.length) return payload.assetIds;
        if (payload?.assetId != null) return [payload.assetId];
      } catch {}
    }
    const plain = event.dataTransfer.getData("text/plain");
    if (plain) {
      try {
        const payload = JSON.parse(plain);
        if (Array.isArray(payload?.assetIds) && payload.assetIds.length) return payload.assetIds;
        if (payload?.assetId != null) return [payload.assetId];
      } catch {}
    }
    try {
      if (Array.isArray(window.__mediaWorkspaceDraggingAssetIds) && window.__mediaWorkspaceDraggingAssetIds.length) {
        return window.__mediaWorkspaceDraggingAssetIds;
      }
      if (window.__mediaWorkspaceDraggingAssetId != null) {
        return [window.__mediaWorkspaceDraggingAssetId];
      }
    } catch {}
    return [];
  }

  // The entries above the sections, by id. All Assets is always there and
  // first; the rest go in the user's order, each unless it is hidden.
  const browseActive = (key) => !activeCollectionId && !activeSmartCollectionId && !activeFolderPath && !similarTo
    && !featureViewMode && !peopleMode && !discoverMode && !foldersMode && !tagsMode && !statsMode && key === status;
  // `locked`: the feature is off on this platform, shown with its hint.
  const entryRow = (id, { icon: RowIcon, label, active = false, locked = false, onClick, count, testId }) => {
    const fixed = id === "all";
    return (
      <button
        key={id}
        type="button"
        data-testid={testId}
        {...(fixed ? {} : { ...hideMenu(id, label), ...reorder.handle("entries", id), ...reorder.item("entries", id) })}
        title={locked ? tc(LOCKED_HINT_KEY) : undefined}
        onClick={locked ? undefined : onClick}
        className={[
          "flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition-colors",
          locked
            ? "cursor-default text-muted2"
            : active
              ? "bg-selected text-text"
              : "text-muted hover:bg-hover/70 hover:text-text",
        ].join(" ")}
      >
        <span className="flex items-center gap-2.5">
          <RowIcon className={`h-4 w-4 stroke-[1.6] ${active ? "text-accent" : ""}`} />
          <span className="text-[13px]">{label}</span>
        </span>
        {count !== undefined && <span className={`text-[11px] tabular-nums ${active ? "text-accent" : "text-muted2"}`}>{count}</span>}
      </button>
    );
  };
  const entryRows = {};
  for (const item of browse) {
    if (item.key !== "all" && hidden.has(item.key)) continue;
    entryRows[item.key] = entryRow(item.key, {
      icon: ICON_MAP[item.icon], label: t(`browse.${item.key}`, item.label), count: item.count,
      active: browseActive(item.key), onClick: () => setStatus(item.key),
    });
  }
  if (onOpenDiscover && !hidden.has("discover")) {
    entryRows.discover = entryRow("discover", { icon: Compass, label: t("sidebar.discover"), active: discoverMode, onClick: () => onOpenDiscover() });
  }
  // The feature modules' views (today the sticker library), each locked
  // with the platform hint where its feature is off.
  for (const { id, icon, labelKey, cap, unavailable } of sidebarViews) {
    const available = api.can(cap);
    if ((!available && unavailable === "hidden") || hidden.has(id)) continue;
    entryRows[id] = entryRow(id, { icon, label: t(labelKey), active: available && activeView === id, locked: !available, onClick: () => onOpenView?.(id) });
  }
  if (!hidden.has("people")) {
    const available = api.can("people");
    entryRows.people = entryRow("people", { icon: UsersRound, label: t("sidebar.people"), active: available && peopleMode, locked: !available, onClick: () => onOpenPeople?.() });
  }
  if (onOpenTags && !hidden.has("tags")) {
    entryRows.tags = entryRow("tags", { icon: Tags, label: t("sidebar.tags"), active: tagsMode, onClick: () => onOpenTags(), testId: "sidebar-tags" });
  }
  if (onOpenStats && !hidden.has("stats")) {
    entryRows.stats = entryRow("stats", { icon: BarChart3, label: t("sidebar.stats"), active: statsMode, onClick: () => onOpenStats(), testId: "sidebar-stats" });
  }
  // The three sections in the user's order, a missing (hidden) one left out.
  const arrangeSections = (sections) => order.sections.map((id) => (sections[id] ? <Fragment key={id}>{sections[id]}</Fragment> : null));

  return (
    <aside
      className="relative flex h-full min-h-0 flex-col overflow-hidden border-r border-border/40 bg-chrome px-3 py-3"
    >
      {library && info?.catalogPath ? (
        <CatalogSwitcher current={info.catalogPath} count={browseCount(summary)} detail={rootSummary.length ? rootSummary.join(" · ") : t("sidebar.noAssets")} {...library} />
      ) : <div className="sidebar-head mb-4 flex h-11 shrink-0 flex-col justify-center px-1">
        <div className="truncate text-[13px] font-semibold tracking-[0.01em] text-text">
          {api.capabilities.web ? t("sidebar.webLibrary") : info?.catalogPath ? baseName(info.catalogPath) : t("sidebar.noCatalog")}
        </div>
        <div className="mt-1 text-[11px] text-muted2">
          {!info?.catalogPath
            ? t(api.capabilities.web ? "sidebar.webWelcomeHint" : "sidebar.noCatalogHint")
            : rootSummary.length ? rootSummary.join(" · ") : t("sidebar.noAssets")}
        </div>
      </div>}

      <nav ref={navRef} className="flex min-h-0 flex-1 flex-col gap-4" {...reorder.container}>
        <div className="shrink-0 space-y-1">
          {entryRows.all}
          {order.entries.map((id) => entryRows[id] || null)}
        </div>


        {/* Three sections: smart collections (saved filters), collections (a
            tree the user arranges) and folders on disk, top to bottom unless
            the user dragged them into another order by their headings. Each
            is as tall as its rows when everything fits; when together they
            don't fit, short sections keep all their rows, a lone long section
            expands to the foot of the sidebar, and competing long sections
            share the remaining space evenly while keeping their first rows in
            view (sidebarSectionFloors.js). The sidebar itself never scrolls. */}
        {arrangeSections({
        smartCollections: !hidden.has("smartCollections") && <SmartCollections
          headingProps={{ ...hideMenu("smartCollections", t("sidebar.smartCollections")), ...reorder.handle("sections", "smartCollections") }}
          rootProps={reorder.item("sections", "smartCollections")}
          collections={collections}
          activeId={featureViewMode || peopleMode || discoverMode || foldersMode || tagsMode || statsMode ? null : activeSmartCollectionId}
          view={folderView}
          onOpen={onOpenSmartCollection}
          onEditRules={onEditSmartCollection}
          onRename={onRenameCollection}
          onDelete={onDeleteCollection}
          onSnapshot={onSnapshotSmartCollection}
          onExportPickList={onExportPickList}
          onExportTree={onExportTree}
          onNew={onNewSmartCollection}
          onToggleView={toggleFolderView}
          onOpenManager={onOpenFolders ? () => onOpenFolders("smart") : undefined}
        />,
        collections: !hidden.has("collections") && (
        <div
          {...reorder.item("sections", "collections")}
          className={[
            foldersOpen ? "flex min-h-0 shrink flex-col" : "shrink-0",
            // The highlight shows where a Finder drop lands: the whole section.
            // Drawn on top, so a selected row's fill doesn't cover its sides;
            // it reaches into the gap above as far as the heading's own gap
            // below, so the heading sits centred at its top.
            rootDrop && !draggingFolderId
              ? "relative after:pointer-events-none after:absolute after:inset-x-0 after:-top-1.5 after:bottom-0 after:z-10 after:rounded-md after:ring-1 after:ring-inset after:ring-accent/45"
              : "",
          ].join(" ")}
          data-sidebar-folders="true"
          data-open={foldersOpen ? "true" : "false"}
          // A folder dragged in from Finder becomes a folder here. On a row it
          // goes inside that folder (the row takes the event first); anywhere
          // else in the section, to the top level.
          data-import-drop={rootDrop && !draggingFolderId ? "true" : undefined}
          onDragOver={(event) => {
            if (event.defaultPrevented || draggingFolderId || !filesDragged(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setRootDrop(true);
          }}
          onDragLeave={(event) => { if (!draggingFolderId && !event.currentTarget.contains(event.relatedTarget)) setRootDrop(false); }}
          onDrop={(event) => {
            if (draggingFolderId || !filesDragged(event)) return;
            event.preventDefault();
            setRootDrop(false);
            const paths = droppedPaths(event);
            if (paths.length) void onImportInto?.({ paths, parentId: null });
          }}
        >
          <SectionHeading
            id="folders"
            {...hideMenu("collections", t("sidebar.collections"))}
            {...reorder.handle("sections", "collections")}
            label={t("sidebar.collections")}
            open={foldersOpen}
            onToggle={toggleFolders}
            holdsActive={manualCollections.some((c) => c.collection_id === activeCollectionId)}
            // A folder dragged here goes to the top level. The heading's box
            // ends in the gap above the first row; the highlight is centred on
            // the heading itself and keeps clear of that row.
            className={rootDrop && draggingFolderId
              ? "relative before:pointer-events-none before:absolute before:inset-x-0 before:-top-[3px] before:bottom-[3px] before:rounded-md before:ring-1 before:ring-inset before:ring-accent/45"
              : ""}
            data-folder-root-drop={draggingFolderId ? "true" : undefined}
            onDragOver={(event) => {
              const ids = dragIdsOf(event);
              if (!ids.length || ids.every((id) => parentIdOf(collections, id) === null)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setFolderInsertion(null);
              setRootDrop(true);
            }}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setRootDrop(false); }}
            onDrop={(event) => {
              const ids = dragIdsOf(event);
              if (!ids.length) return;
              event.preventDefault();
              endFolderDrag();
              moveToRoot(ids);
            }}
          >
              <button
                type="button"
                className={`rounded p-0.5 transition-colors hover:bg-hover hover:text-text ${searchingFolders ? "text-text" : "text-muted2"}`}
                title={t("sidebar.searchFolders")}
                aria-pressed={searchingFolders}
                onClick={() => { if (searchingFolders) closeFolderSearch(); else { showFolders(); setSearchingFolders(true); } }}
              >
                <Search className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                className="rounded p-0.5 text-muted2 transition-colors hover:bg-hover hover:text-text"
                title={t("sidebar.newFolder")}
                aria-label={t("sidebar.newFolder")}
                onClick={() => {
                  // The field opens on top of the list: show it, and let no
                  // search hide the folder it makes.
                  closeFolderSearch();
                  setCreatingUnder(null);
                  showFolders();
                  setCreatingFolder(true);
                  if (folderScrollRef.current) folderScrollRef.current.scrollTop = 0;
                }}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <SectionMoreMenu
                testId="sidebar-more-collections"
                sort={{
                  value: folderSort,
                  options: FOLDER_SORTS.map((value) => ({ value, label: t(`sidebar.folderSort.${value}`) })),
                  onChange: changeFolderSort,
                  testId: "folder-sort-menu",
                }}
                items={[
                  { key: "view", icon: folderView === "covers" ? List : ImageIcon, label: folderView === "covers" ? t("sidebar.viewList") : t("sidebar.viewCovers"), onClick: toggleFolderView },
                  onOpenFolders && { key: "manage", testId: "sidebar-manage-folders", icon: FolderCog, label: t("sidebar.openInManager"), onClick: () => onOpenFolders("collections") },
                  null,
                  { key: "hide", icon: EyeOff, label: t("sidebar.hideSection"), onClick: () => setSidebarHidden("collections", true) },
                ].filter((item) => item !== false && item !== undefined)}
              />
          </SectionHeading>

          {foldersOpen && (<>
          {searchingFolders && (
            <div className="relative mx-2.5 mb-1.5 shrink-0">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted2" />
              <input
                autoFocus
                value={folderQuery}
                onChange={(e) => setFolderQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Escape") closeFolderSearch(); }}
                placeholder={t("sidebar.searchFolders")}
                aria-label={t("sidebar.searchFolders")}
                className="h-7 w-full rounded-md border border-border/70 bg-app pl-6 pr-6 text-[12px] text-text outline-none placeholder:text-muted2 focus:border-accent/50"
              />
              {folderQuery && (
                <button
                  type="button"
                  className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted2 hover:text-text"
                  title={t("sidebar.clearFolderSearch")}
                  onClick={() => setFolderQuery("")}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}

          <div
            ref={folderScrollRef}
            data-testid="sidebar-folder-scroll"
            onDragOver={(event) => {
              const ids = dragIdsOf(event);
              if (!ids.length) return;
              // A drag from the manager page's cards: this tree takes it up.
              if (!draggingIds.length) setDraggingIds(ids);
              event.preventDefault();
              const rect = event.currentTarget.getBoundingClientRect();
              folderScrollSpeed.current = event.clientY < rect.top + 32 ? -7 : event.clientY > rect.bottom - 32 ? 7 : 0;
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                folderScrollSpeed.current = 0;
                setFolderInsertion(null);
              }
            }}
            className="min-h-0 shrink space-y-0.5 overflow-y-auto overscroll-contain pb-2"
          >
            {creatingFolder && (
              <div className="px-2.5 py-0.5">
                <InlineEdit
                  initial=""
                  onConfirm={async (name) => {
                    const created = await onCreateCollection?.(name, null);
                    setCreatingFolder(false);
                    if (created?.collection_id) setRevealFolderId(created.collection_id);
                  }}
                  onCancel={() => setCreatingFolder(false)}
                />
              </div>
            )}

            {treeRows.map((row) => {
              const { folder: col, depth, hasChildren, expanded, pathLabel } = row;
              const active = activeCollectionId === col.collection_id;
              const indent = { paddingLeft: indentOf(depth) };
              // The field for a folder made inside this one, right under it.
              const subfolderField = creatingUnder === col.collection_id ? (
                <div key={`${col.collection_id}:new`} className="py-0.5 pr-2.5" style={{ paddingLeft: indentOf(depth + 1, 18) }} data-testid="sidebar-new-subfolder">
                  <InlineEdit
                    initial=""
                    onConfirm={async (name) => {
                      const created = await onCreateCollection?.(name, col.collection_id);
                      setCreatingUnder(null);
                      if (created?.collection_id) setRevealFolderId(created.collection_id);
                    }}
                    onCancel={() => setCreatingUnder(null)}
                  />
                </div>
              ) : null;
              // A folder with folders inside opens and closes by the chevron after
              // its count, at the row's right end. Nothing sits left of the icon
              // or cover, so a top-level row starts where the smart collections'
              // rows do, whether or not any folder is nested.
              const toggle = hasChildren ? (
                <button
                  type="button"
                  data-folder-toggle={expanded ? "open" : "closed"}
                  aria-label={expanded ? t("sidebar.collapse") : t("sidebar.expand")}
                  aria-expanded={expanded}
                  className="-mr-1 flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted2 hover:bg-hover hover:text-text"
                  onClick={(e) => { e.stopPropagation(); toggleExpanded(col.collection_id); }}
                >
                  {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                </button>
              ) : null;
              // A closed folder counts everything under it; open, only its own.
              const count = hasChildren && !expanded ? (col.subtree_count ?? col.item_count ?? 0) : (col.item_count || 0);
              const meta = pathLabel
                ? <span className="mt-0.5 block truncate text-[10px] text-muted2">{pathLabel}</span>
                : null;
              if (editingId === col.collection_id) {
                const editor = (
                  <InlineEdit
                    initial={col.name}
                    onConfirm={async (name) => {
                      await onRenameCollection?.(col.collection_id, name);
                      setEditingId(null);
                    }}
                    onCancel={() => setEditingId(null)}
                  />
                );
                // Covers view: the row keeps its shape (cover, meta line) and
                // only the name turns into a field, so nothing jumps.
                if (folderView === "covers") {
                  return (
                    <Fragment key={col.collection_id}>
                      <div className={`flex w-full items-center rounded-md py-1.5 pr-2.5 ${active ? "bg-selected" : ""}`} style={indent}>
                        <span className="flex min-w-0 flex-1 items-center gap-2.5">
                          {coverOf(col) ? (
                            <img src={localFileUrl(coverOf(col))} alt="" draggable={false} className="h-10 w-10 shrink-0 rounded-[8px] object-cover" />
                          ) : (
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-[var(--fill-2)]">
                              <Album className="h-4 w-4 stroke-[1.6] text-muted2" />
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            {editor}
                            <span className="mt-0.5 block truncate text-[11px] text-muted2">{t("sidebar.folderMeta", { count })}</span>
                          </span>
                        </span>
                      </div>
                      {subfolderField}
                    </Fragment>
                  );
                }
                return (
                  <Fragment key={col.collection_id}>
                    <div className="py-0.5 pr-2.5" style={{ paddingLeft: indentOf(depth, 18) }}>
                      {editor}
                    </div>
                    {subfolderField}
                  </Fragment>
                );
              }
              return (
                <Fragment key={col.collection_id}>
                <div
                  role="button"
                  tabIndex={0}
                  data-collection-id={col.collection_id}
                  data-folder-depth={depth}
                  data-folder-children={hasChildren ? "true" : undefined}
                  data-folder-expanded={hasChildren ? (expanded ? "true" : "false") : undefined}
                  data-target-folder={targetFolderId === col.collection_id ? "true" : undefined}
                  data-selected={selectedIds.has(col.collection_id) ? "true" : undefined}
                  data-folder-insertion={folderInsertion?.id === col.collection_id ? folderInsertion.mode : undefined}
                  draggable={!folderQuery.trim() && !reorderingCollections}
                  title={reorderTitle}
                  style={indent}
                  onDragStart={(event) => {
                    if (event.target.closest("button, input") || folderQuery.trim() || reorderingCollections) {
                      event.preventDefault();
                      return;
                    }
                    // A chosen row drags the whole choice.
                    const ids = targetsOf(col.collection_id);
                    startCollectionDrag(event.dataTransfer, ids);
                    setDropTargetId(null);
                    setDraggingIds(ids);
                  }}
                  onDragEnd={endFolderDrag}
                  onClick={(event) => { if (!chooseRow(col.collection_id, event)) onSelectCollection?.(col.collection_id); }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    // A row outside the choice is the only one the menu is for.
                    if (!selectedIds.has(col.collection_id)) setSelectedIds(new Set());
                    setRowMenu({ col, x: event.clientX, y: event.clientY });
                  }}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    const mod = event.metaKey || event.ctrlKey;
                    // Finder's keys: ⌘⌫ / Delete removes, F2 renames, ⌘⇧N makes one
                    // inside, ⌘↓ opens, ⌘↑ goes to the one it sits in; Escape
                    // lets go of the choice.
                    const handled = (() => {
                      if (event.key === "Escape" && selectedIds.size) { setSelectedIds(new Set()); return true; }
                      if (event.key === "Delete" || (mod && event.key === "Backspace")) { void deleteMany(targetsOf(col.collection_id)); return true; }
                      if (event.key === "F2") { setEditingId(col.collection_id); return true; }
                      if (mod && event.shiftKey && event.code === "KeyN") {
                        closeFolderSearch();
                        setCreatingFolder(false);
                        expand([col.collection_id]);
                        setCreatingUnder(col.collection_id);
                        return true;
                      }
                      if (mod && event.key === "ArrowDown") { onSelectCollection?.(col.collection_id); return true; }
                      if (mod && event.key === "ArrowUp") {
                        const parent = parentIdOf(collections, col.collection_id);
                        if (!parent) return true;
                        onSelectCollection?.(parent);
                        folderScrollRef.current?.querySelector(`[data-collection-id="${parent}"]`)?.focus();
                        return true;
                      }
                      return false;
                    })();
                    if (handled) { event.preventDefault(); event.stopPropagation(); return; }
                    if (event.key === "Enter") onSelectCollection?.(col.collection_id);
                    if (event.key === "ArrowRight" && hasChildren && !expanded) { event.preventDefault(); expand([col.collection_id]); }
                    if (event.key === "ArrowLeft" && hasChildren && expanded) { event.preventDefault(); expand([col.collection_id], false); }
                    if (reorderable && event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
                      event.preventDefault();
                      const siblings = siblingIds(collections, col.collection_id);
                      const after = event.key === "ArrowDown";
                      const neighbor = siblings[siblings.indexOf(col.collection_id) + (after ? 1 : -1)];
                      if (neighbor) void moveFolder(col.collection_id, { id: neighbor, mode: after ? "after" : "before" });
                    }
                  }}
                  onDragOver={(event) => {
                    if (dragIdsOf(event).length) {
                      const destination = folderDestination(event, row);
                      setRootDrop(false);
                      if (!destination || dragIdsOf(event).includes(col.collection_id)) {
                        setFolderInsertion(null);
                        return;
                      }
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      armHoverExpand(row);
                      setFolderInsertion(destination);
                      return;
                    }
                    if (!readDraggedAssetIds(event).length && !filesDragged(event)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = !filesDragged(event) && movesPhotos(event, col.collection_id) ? "move" : "copy";
                    setRootDrop(false);
                    armHoverExpand(row);
                    if (dropTargetId !== col.collection_id) {
                      setDropTargetId(col.collection_id);
                    }
                  }}
                  onDragEnter={(event) => {
                    if (dragIdsOf(event).length) { event.preventDefault(); return; }
                    if (!readDraggedAssetIds(event).length && !filesDragged(event)) return;
                    event.preventDefault();
                    setDropTargetId(col.collection_id);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) {
                      if (hoverExpandRef.current?.id === col.collection_id) clearHoverExpand();
                      setFolderInsertion((current) => current?.id === col.collection_id ? null : current);
                      setDropTargetId((current) => (current === col.collection_id ? null : current));
                    }
                  }}
                  onDrop={async (event) => {
                    if (dragIdsOf(event).length) {
                      event.preventDefault();
                      event.stopPropagation();
                      const destination = folderDestination(event, row);
                      const ids = dragIdsOf(event);
                      endFolderDrag();
                      await moveFolder(ids, destination);
                      return;
                    }
                    const assetIds = readDraggedAssetIds(event);
                    // From Finder: imported, and filed inside this folder.
                    const paths = assetIds.length ? [] : droppedPaths(event);
                    event.preventDefault();
                    event.stopPropagation();
                    clearHoverExpand();
                    setDropTargetId(null);
                    if (paths.length) {
                      expand([col.collection_id]);
                      await onImportInto?.({ paths, parentId: col.collection_id });
                      return;
                    }
                    window.__mediaWorkspaceDraggingAssetId = null;
                    window.__mediaWorkspaceDraggingAssetIds = null;
                    if (!assetIds.length) return;
                    if (movesPhotos(event, col.collection_id)) await onMoveToCollection(activeCollectionId, col.collection_id, assetIds);
                    else await onAddToCollection?.(col.collection_id, assetIds);
                  }}
                  className={[
                    "sidebar-folder-row relative flex w-full cursor-pointer items-center justify-between rounded-md py-1.5 pr-2.5 text-left transition-colors",
                    draggingIds.includes(col.collection_id) ? "opacity-50" : "",
                    dropTargetId === col.collection_id && !active
                      ? "bg-hover text-text ring-1 ring-inset ring-accent/45"
                      : "",
                    active || selectedIds.has(col.collection_id)
                      ? "bg-selected text-text"
                      : "text-muted hover:bg-hover/70 hover:text-text",
                  ].join(" ")}
                >
                  {folderView === "covers" ? (
                    <span className="flex min-w-0 items-center gap-2.5 overflow-hidden">
                      {coverOf(col) ? (
                        <img
                          src={localFileUrl(coverOf(col))}
                          alt=""
                          draggable={false}
                          className="h-10 w-10 shrink-0 rounded-[8px] object-cover"
                        />
                      ) : (
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-[var(--fill-2)]">
                          <Album className="h-4 w-4 stroke-[1.6] text-muted2" />
                        </span>
                      )}
                      <span className="min-w-0">
                        <span className="block truncate text-[13px]">{col.name}</span>
                        {meta}
                        <span className="mt-0.5 block truncate text-[11px] text-muted2">{t("sidebar.folderMeta", { count })}</span>
                      </span>
                    </span>
                  ) : (
                    <span className="flex min-w-0 items-center gap-2.5 overflow-hidden">
                      <Album className={`h-4 w-4 shrink-0 stroke-[1.6] ${active ? "text-accent" : ""}`} />
                      <span className="min-w-0">
                        <span className="block truncate text-[13px]">{col.name}</span>
                        {meta}
                      </span>
                    </span>
                  )}
                  <span className="flex shrink-0 items-center gap-1">
                    {targetFolderId === col.collection_id && targetKey && (
                      <kbd
                        className="rounded border border-border/60 px-1 font-sans text-[10px] leading-4 text-muted2"
                        title={t("sidebar.targetFolder", { keys: targetKey })}
                      >
                        {targetKey}
                      </kbd>
                    )}
                    {folderView !== "covers" && (
                      <span className={`text-[11px] tabular-nums ${active ? "text-accent" : "text-muted2"}`}>
                        {count}
                      </span>
                    )}
                    {toggle}
                  </span>
                </div>
                {subfolderField}
                </Fragment>
              );
            })}

            {!manualCollections.length && !creatingFolder && (
              <div className="px-2.5 py-2 text-[11px] text-muted2">{t("sidebar.noFolders")}</div>
            )}
            {manualCollections.length > 0 && !treeRows.length && folderQuery.trim() && (
              <div className="px-2.5 py-2 text-[11px] text-muted2">{t("sidebar.noFolderMatches", { query: folderQuery.trim() })}</div>
            )}
            {/* Empty space under the rows: a dragged folder dropped here goes to the top level. */}
            {draggingFolderId && (
              <div
                data-folder-root-zone="true"
                data-active={rootDrop ? "true" : undefined}
                className={`mx-2.5 mt-1 rounded-md border border-dashed px-2 py-1.5 text-center text-[10px] ${rootDrop ? "border-accent/70 text-text" : "border-border/60 text-muted2"}`}
                onDragOver={(event) => {
                  const ids = dragIdsOf(event);
                  if (!ids.length || ids.every((id) => parentIdOf(collections, id) === null)) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setFolderInsertion(null);
                  setRootDrop(true);
                }}
                onDragLeave={() => setRootDrop(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const ids = dragIdsOf(event);
                  endFolderDrag();
                  moveToRoot(ids);
                }}
              >
                {t("sidebar.moveToRoot")}
              </div>
            )}
          </div>
          </>)}
        </div>
        ),
        diskFolders: diskFolders && !hidden.has("diskFolders") && (
          <DiskFolders
            headingProps={{ ...hideMenu("diskFolders", t("sidebar.folders")), ...reorder.handle("sections", "diskFolders") }}
            rootProps={reorder.item("sections", "diskFolders")}
            onImport={onImportFolder}
            onOpenManager={onOpenFolders ? () => onOpenFolders("folders") : undefined}
            folders={diskFolders.folders}
            watchedDirs={diskFolders.watchedDirs}
            activePath={featureViewMode || peopleMode || discoverMode || foldersMode || tagsMode || statsMode ? null : activeFolderPath}
            onOpen={(path) => onOpenDiskFolder?.(path)}
            actions={diskFolders}
            dropActive={diskDrop}
            onDragOver={onImportToFolders ? (event) => {
              if (draggingFolderId || !filesDragged(event)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              setDiskDrop(true);
            } : undefined}
            onDragLeave={onImportToFolders ? (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDiskDrop(false); } : undefined}
            onDrop={onImportToFolders ? (event) => {
              if (draggingFolderId || !filesDragged(event)) return;
              event.preventDefault();
              setDiskDrop(false);
              const paths = droppedPaths(event);
              if (paths.length) void onImportToFolders(paths);
            } : undefined}
          />
        ),
        })}
      </nav>

      {entryMenu && (
        <FaceMenu
          testId="sidebar-entry-menu"
          position={entryMenu}
          onClose={() => setEntryMenu(null)}
          items={[
            { key: "hide", icon: EyeOff, label: t("sidebar.hideEntry", { name: entryMenu.label }), onClick: () => setSidebarHidden(entryMenu.id, true) },
            { key: "customize", icon: Settings2, label: t("sidebar.customize"), onClick: openSidebarSettings },
          ]}
        />
      )}
      {rowMenu && <FaceMenu testId="sidebar-folder-menu" position={rowMenu} items={folderMenuItems(rowMenu.col)} onClose={() => setRowMenu(null)} />}
      {moveMenu && (
        <CollectionMoveMenu
          testId="sidebar-move-menu"
          position={moveMenu}
          collections={collections}
          sourceIds={moveMenu.sourceIds}
          onPick={(parentId) => { setSelectedIds(new Set()); void onMoveCollections?.(moveMenu.sourceIds, parentId); }}
          onClose={() => setMoveMenu(null)}
        />
      )}

      {api.capabilities.web && <div className="shrink-0 pt-2"><DesktopHint /></div>}
    </aside>
  );
}
