import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Menu } from "lucide-react";
import { filterTitle, fileName } from "./utils/format";
import { parentDir } from "./utils/pathParts";
import { importTargets } from "./utils/importTargets";
import { skippedUnsupportedToast } from "./utils/skippedFiles";
import { countWebSkipped, droppedFolders } from "./utils/webImport";
import { maybeNoticeRawPairs, RAW_PAIRS_CHANGED } from "./hooks/rawPairsNotice";

// Web save targets are blob URLs — show the human filename (carried in the
// URL fragment) instead of the raw URL in toasts.
const toastPathLabel = (savePath) =>
  (api.capabilities.web ? decodeURIComponent(fileName(savePath)) : savePath);
import { dockedJobs } from "./hooks/useJobs";
import useWorkspace, { INSPECTOR_WIDTH_RANGE, SIDEBAR_WIDTH_RANGE } from "./hooks/useWorkspace";
import api from "./api";
import { registerRenderBridge } from "./agent/renderBridge";
import i18n from "./i18n";
import usePaneResize from "./hooks/usePaneResize";
import { usePref } from "./hooks/usePref";
import usePhoneLayout, { usePhoneLayoutAttributes } from "./hooks/usePhoneLayout";
import useBackCloses from "./hooks/useBackCloses";
import { bool, intIn, oneOf } from "./utils/prefs";
import useSelection from "./hooks/useSelection";
import { readStart } from "./hooks/lastPlace";
import useLastPlace from "./hooks/useLastPlace";
import useAgentBridge from "./hooks/useAgentBridge";
import useAssetActions from "./hooks/useAssetActions";
import useEditedFrom from "./hooks/useEditedFrom";
import useShownDetail from "./hooks/useShownDetail";
import usePickList from "./hooks/usePickList";
import useRawLinks from "./hooks/useRawLinks";
import useCatalogCatchUp from "./hooks/useCatalogCatchUp";
import useMapDrawer, { GALLERY_MIN_HEIGHT, MAP_HANDLE_HEIGHT, MAP_MIN_HEIGHT, defaultMapHeight } from "./hooks/useMapDrawer";
import CollectionPockets from "./components/CollectionPockets";
import Sidebar from "./components/Sidebar";
import SidebarToggle from "./components/SidebarToggle";
import { useSidebarPanes } from "./components/sidebarSlide";
import Toolbar, { DISPLAY_MODE_KEYS } from "./components/Toolbar";
import Gallery from "./components/Gallery";
import Inspector from "./components/Inspector";
import JobDock from "./components/JobDock";
import AudioPlayer from "./components/AudioPlayer";
import Lightbox from "./components/Lightbox";
import useLightboxPaging from "./hooks/useLightboxPaging";
import useSlideshow from "./hooks/useSlideshow";
import usePhotoLocation from "./hooks/usePhotoLocation";
import useTagShortcuts from "./hooks/useTagShortcuts";
import EditorOverlay from "./components/EditorOverlay";
import { OPENING_TOASTS, toastOf } from "./components/editor/openRecipe";
import { useEditorOpening } from "./components/editor/state/useEditorOpening";
import QuickJump from "./components/QuickJump";
import SettingsOverlay from "./components/SettingsOverlay";
import useUpdateNotice from "./hooks/useUpdateNotice";
import CatalogSources from "./components/CatalogSources";
import CatalogHistory, { showCatalogHistory } from "./components/CatalogHistory";
import FirstRunSetup from "./components/FirstRunSetup";
import WelcomeOverlay from "./components/WelcomeOverlay";
import SampleCatalogBanner from "./components/SampleCatalogBanner";
import SampleTourSpotlight from "./components/SampleTourSpotlight";
import useSampleTour from "./hooks/useSampleTour";
import AnalysisOffer from "./components/AnalysisOffer";
import useAnalysisOffer from "./hooks/useAnalysisOffer";
import MissingFilesBar from "./components/MissingFilesBar";
import useMissingFiles from "./hooks/useMissingFiles";
import useRejectedPhotos from "./hooks/useRejectedPhotos";
import GalleryCompare from "./components/GalleryCompare";
import CollageOverlay from "./components/CollageOverlay";
import DiscoverView, { prefetchDiscover } from "./components/DiscoverView";
import FilterBar from "./components/FilterBar";
import FilterGroupsDialog from "./components/FilterGroupsDialog";
import { activeFilterCount, filtersWith, refinementCount } from "./hooks/workspaceLogic";
import { diskDeletedFiles, filesOfPhotos } from "./hooks/assetMutationLogic";
import MapDrawer from "./components/map/MapDrawer";
import MapResizeHandle from "./components/map/MapResizeHandle";
// The feature modules' library views (features/<id>/manifest.mjs
// `sidebarView`): the table from the registry, and each view's state hook
// imported by name (rules of hooks).
import { sidebarViews } from "../features/index.js";
import { useView as useStickerView } from "../features/sticker/renderer/index.js";
import PeopleView from "./components/PeopleView";
import FoldersView from "./components/FoldersView";
import { ancestorIds, descendantIds, flattenForPicker, parentIdOf, pathOf } from "./components/folderTree";
import SubcollectionStrip from "./components/SubcollectionStrip";
import PeopleInspector from "./components/PeopleInspector";
import usePeopleGroups from "./hooks/usePeopleGroups";
import DesignSystemPanel from "./components/DesignSystemPanel";
import ToastStack, { useToasts } from "./components/Toast";
import { useCopySmallImage } from "./hooks/useCopySmallImage";
import CornerCards from "./components/CornerCards";
import DevStaleNotice from "./components/DevStaleNotice";
import { ConfirmHost, confirm, choose } from "./components/confirm";
import LocationDialog from "./components/LocationDialog";
import TagBatchDialog from "./components/TagBatchDialog";
import CollectionExportDialog from "./components/CollectionExportDialog";
import ExportPhotosDialog from "./components/ExportPhotosDialog";
import PickListStrip from "./components/PickListStrip";
import SearchStrip from "./components/SearchStrip";
import useSemanticStatus from "./hooks/useSemanticStatus";
import useImageSearch from "./hooks/useImageSearch";
import TagsView from "./components/TagsView";
import StatsView from "./components/StatsView";
import { isBinding, loadShortcuts, matchShortcut, shortcutLabel } from "./shortcuts/store";
import useAnnotationJob from "./components/annotation/useAnnotationJob";
import AnnotationConsent from "./components/annotation/AnnotationConsent";
import { batchEnded, forgetRuns, invalidateAnnotations } from "./components/annotation/annotationStore";
import { invalidateTags } from "./components/annotation/tagStore";
import WindowTitleBar from "./components/WindowTitleBar";
import { isField, shouldIgnoreKey } from "./components/editor/keys";
import { testHooks } from "./testHooks";
import { BUTTON_LIKE, POINTER_FOCUS_ATTR } from "./ui/buttonLike";
import { keyOwner, keyPressesControl, setAppShortcuts, useLayer, watchLayers } from "./ui/layers";
import { Z } from "./ui";
import useDiskFolders from "./hooks/useDiskFolders";
import useCollectionTransfer from "./hooks/useCollectionTransfer";
import { folderName } from "./components/diskFolderTree";
import ManagerTabs from "./components/ManagerTabs";
import { SmartCollectionsPage } from "./components/ManagerPages";
import DiskFoldersManager from "./components/DiskFoldersManager";
import { annotationErrorMessage } from "./utils/chatgptError";
import { unavailableImportSource } from "./utils/importFailure";
import { passOn } from "./utils/passOn";

// Two columns on the narrowest phone, five on one held sideways.
const COMPACT_THUMB_SIZE = 132;
// Reveal in Finder on photos from more folders than this asks first: Finder
// opens a window for each.
const REVEAL_CONFIRM_FOLDERS = 10;
// What a Delete from Disk of a collection's photos says it did
// (diskDeletedFiles): to the Trash, deleted for good, or both.
const DELETED_FOLDER_TOAST = { trash: "folders.deletedToTrash", permanent: "folders.deletedPermanently", mixed: "folders.deletedMixed" };

function hasSelfDragMarkers() {
  return window.__mediaWorkspaceDraggingAssetIds != null
    || window.__mediaWorkspaceDraggingAssetId != null;
}

function clearSelfDragMarkers() {
  window.__mediaWorkspaceDraggingAssetId = null;
  window.__mediaWorkspaceDraggingAssetIds = null;
}

function clearDetailSelection() {
  const selection = window.getSelection?.();
  if (!selection || selection.isCollapsed) return;
  const anchor = selection.anchorNode;
  const element = anchor instanceof Element ? anchor : anchor?.parentElement;
  if (element?.closest("[data-inspector-variant]")) selection.removeAllRanges();
}

// Chromium keeps selected text when clicking a nonselectable surface. Give
// Copy back to the gallery and let a fresh click activate a selected link.
function handleDetailPointerDown(event) {
  if (event.button !== 0) return;
  if (!event.target.closest("[data-inspector-variant]") || (!event.shiftKey && event.target.closest("button"))) {
    clearDetailSelection();
  }
}

// ⌘, and ⌘/ open Settings over anything, a dialog included: the layers let
// them past a modal (ui/layers.js).
setAppShortcuts((event) => !!matchShortcut(event, ["global"]));

const ZOOM_ACTIONS = { "view:zoom-in": 1, "view:zoom-out": -1, "view:actual-size": 0 };

export default function App() {
  // Toasts must exist before useWorkspace so menu actions (e.g. Verify Files)
  // can report their result.
  const { toasts, pushToast, dismissToast, dismissToasts, updateToast } = useToasts();
  const { t } = useTranslation("app");
  const { t: tNav } = useTranslation("nav");
  const { t: tInspector } = useTranslation("inspector");
  // A new version found by the daily check (Settings ▸ About).
  useUpdateNotice({ t, pushToast });
  // The Verify Files toast's View button opens the Missing Originals view,
  // which App owns (openDiscoverTarget, defined further down).
  const showMissingRef = useRef(null);
  const editorOpenRef = useRef(false);
  // The repaint whose end the open editor's AI Repaint panel tells (useRepaintJob).
  const followedRepaintRef = useRef(null);
  const [regularSize, setRegularSize] = usePref("gallery.thumbSize", 180, intIn(120, 300));
  const [smallSize, setSmallSize] = useState(null);
  const thumbSize = smallSize ?? regularSize;
  const dense = smallSize != null;
  const fitSize = useRef(0);
  function setThumbSize(value, restoreSize) {
    if (value < 120 && api.has("yearThumbnails")) {
      if (restoreSize != null) setRegularSize(restoreSize);
      setSmallSize(Math.max(0, value));
    } else {
      setSmallSize(null);
      setRegularSize(Math.min(300, Math.max(120, value)));
    }
  }
  function stepThumbSize(direction) {
    const steps = [0, 8, 12, 16, 24, 40, 64, 96, 120];
    if (thumbSize > 120 || (thumbSize === 120 && direction > 0)) {
      setThumbSize(Math.max(120, thumbSize + direction * 20));
    } else {
      const pitch = Math.max(thumbSize, fitSize.current);
      setThumbSize(direction > 0 ? steps.find((v) => v > pitch)
        : steps.findLast((v) => v < pitch && v > fitSize.current) ?? 0);
    }
  }
  // Opens where the user was last (hooks/lastPlace.js): on a page at once, on
  // a place of the gallery when it is known to be there still.
  const [start] = useState(readStart);
  const workspace = useWorkspace({
    dense, pushToast, onShowMissing: () => showMissingRef.current?.(), editorOpenRef,
    startPlace: start.place?.view ? null : start.place,
    onPersonOpened: (group) => {
      setPeopleGroup(group);
      setShowFilters(true);
    },
  });
  // The library from the first render on, before the workspace has it.
  const catalogKey = workspace.info ? workspace.info.catalogPath || null : start.catalogPath;
  // The latest workspace, for what must not run again with each render's new object.
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  // Folders on disk: the tree the sidebar mirrors, asked again whenever the
  // library's counts change (an import, a relink, a removal).
  const diskFolders = useDiskFolders({ workspaceRef, pushToast, refreshKey: workspace.summary, busy: Boolean(workspace.importTask?.running) });
  // Copy Files To… / Move Files To… on a collection or the photos selected. A
  // move changes paths, not counts, so the gallery and the folders on disk
  // are asked again here.
  const collectionTransfer = useCollectionTransfer({
    pushToast, updateToast, dismissToast,
    onMoved: async () => {
      await workspaceRef.current.refreshAll({ preserveView: true });
      await diskFolders.refresh();
    },
  });
  const transferCollection = collectionTransfer.available ? collectionTransfer.transfer : undefined;
  const transferAssets = collectionTransfer.available ? collectionTransfer.transferAssets : undefined;
  const managerCounts = {
    smart: (workspace.collections || []).filter((c) => c.kind === "smart").length,
    collections: (workspace.collections || []).filter((c) => c.kind === "manual").length,
    // The Folders tab lists every folder (DiskFoldersManager.jsx).
    folders: diskFolders.folders.length,
  };
  // How the gallery shows photos is remembered (utils/prefs.js), and so is the
  // place it shows (useLastPlace below); the filters start fresh.
  const [displayMode, setDisplayMode] = usePref("gallery.displayMode", "grid", oneOf(DISPLAY_MODE_KEYS));
  const audioPlayer = useRef(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const requestLightboxClose = useRef(null);
  // A phone or a tablet held upright (the web build): one pane at a time.
  const phoneLayout = usePhoneLayout();
  const { compact, touch } = phoneLayout;
  usePhoneLayoutAttributes(phoneLayout);
  const [drawerWanted, setDrawerWanted] = useState(false);
  const drawerOpen = compact && drawerWanted;
  // Turned to a size that has no drawer: it does not come back open.
  if (drawerWanted && !compact) setDrawerWanted(false);
  const closeDrawer = () => setDrawerWanted(false);
  useLayer(drawerOpen, { kind: "popover", z: Z.drawer, onEscape: closeDrawer });
  useBackCloses(drawerOpen, closeDrawer);
  useBackCloses(touch && lightboxOpen, () => closeLightbox());
  const editorOpening = useEditorOpening();
  const editorItem = editorOpening.editing?.item ?? null;
  const setEditorItem = editorOpening.setItem;
  useBackCloses(touch && !!editorItem, () => setEditorItem(null));
  // What was said of the edit that was open is not of what is there after it.
  useEffect(() => {
    if (!editorItem) dismissToasts(Object.values(OPENING_TOASTS));
  }, [editorItem, dismissToasts]);
  editorOpenRef.current = !!editorItem;
  // The folder the editor was opened from (null in any other view): what it
  // saves can join that folder, so it is taken at open time, like the collage's.
  const [editorSourceId, setEditorSourceId] = useState(null);
  const [externalEditors, setExternalEditors] = useState([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The tab Settings opens on when something asks for one (⌘/ → shortcuts);
  // null opens the tab it was left on.
  const [settingsTab, setSettingsTab] = useState(null);
  const [connection, setConnection] = useState(null);
  const [exportCollection, setExportCollection] = useState(null);
  const onExportTree = api.has("planCollectionExport") ? setExportCollection : null;
  const [exportItems, setExportItems] = useState(null);
  if (exportItems && exportItems.catalog !== workspace.info?.catalogPath) setExportItems(null);
  // The photos "Add Tags…" is open for (null when it's closed).
  const [tagDialog, setTagDialog] = useState(null); // { ids, mode: "add" | "remove" }
  // Quick Jump while it is open, with the catalog it is over. As the app starts that one
  // is still being read, for seconds on a slow disk: null until it is in.
  const [jump, setJump] = useState(null);
  const jumpOrigin = useRef(null);
  if (jump && workspace.info && (!workspace.info.catalogPath || jump.catalog !== workspace.info.catalogPath)) {
    setJump(workspace.info.catalogPath && !jump.catalog ? { catalog: workspace.info.catalogPath } : null);
  }
  // How far the visual search is prepared, counted only while someone searches.
  const [searchActive, setSearchActive] = useState(false);
  const semantic = useSemanticStatus(workspace.info?.catalogPath, searchActive || workspace.found?.pictures === "used");
  const [sampleBusy, setSampleBusy] = useState(false);
  const [proofMode, setProofMode] = useState(false);
  // The lightbox's details pane: left as it was, in or out.
  const [lightboxInfo, setLightboxInfo] = usePref("lightbox.info", false, bool);
  const [layoutItems, setLayoutItems] = useState([]);
  const updateLayout = useCallback((items, fit) => {
    fitSize.current = fit ?? 0;
    setLayoutItems(items);
  }, []);
  const [compareState, setCompareState] = useState(null);
  const [collageItems, setCollageItems] = useState(null);
  // The folder the collage was opened from (null in any other view): its
  // export can join that folder, so it is taken at open time, not at export.
  const [collageSourceId, setCollageSourceId] = useState(null);
  function openCollage(items) {
    if (items.some((item) => item.asset_type === "audio")) return;
    setCollageSourceId(workspace.activeCollectionId || null);
    setCollageItems(items);
  }
  const [viewMode, setViewMode] = useState(start.place?.view ?? "assets"); // "assets" | "people" | "discover" | "folders" | "tags" | "stats" | a feature view's id ("stickers")
  const [peopleGroup, setPeopleGroup] = useState(null);
  const [showFilters, setShowFilters] = useState(false);
  // The manager page's tab (FoldersView): smart, collections or folders.
  const [managerTab, setManagerTab] = useState(start.place?.tab ?? "collections");
  useLastPlace({ workspace, viewMode, managerTab, personGroup: peopleGroup?.inFilterBar ? null : peopleGroup?.group_id });
  const workspaceSplitRef = useRef(null);
  const mapDrawer = useMapDrawer({
    workspaceRef,
    filters: workspace.filters,
    splitRef: workspaceSplitRef,
    pushToast,
  });
  // Its button is among what a small screen's toolbar leaves out.
  const mapExpanded = mapDrawer.mapExpanded && !compact;

  // Back to the gallery from another view (People, Stickers, Discover): the
  // person a view opened is forgotten with it.
  // Both come from the sidebar's rows, so the drawer it is in closes.
  function goToGallery() {
    closeDrawer();
    setViewMode("assets");
    setPeopleGroup(null);
  }
  // One of the other views: a folder is left behind (useWorkspace browses
  // the library behind the view, so the gallery is right on the way back).
  // A smart collection is a saved filter: a new one starts in the library
  // with the filter bar open, and is saved from there.
  function newSmartCollection() {
    goToGallery();
    clearPeopleGroupFilter();
    workspace.setStatusFilter("all");
    setShowFilters(true);
    pushToast({ title: tNav("sidebar.newSmartHint"), ttl: 6000 });
  }

  async function snapshotSmartCollection(collection) {
    try {
      const name = t("smartCollection.snapshotName", { name: collection.name });
      const folder = await workspace.snapshotSmartCollection(collection, name);
      if (folder) pushToast({ title: t("smartCollection.snapshotDone", { count: folder.count, name }), ttl: 5000 });
    } catch (error) {
      pushToast({ title: t("smartCollection.failed"), message: String(error?.message || error), tone: "error", ttl: 7000 });
    }
  }

  function openView(mode) {
    closeDrawer();
    setViewMode(mode);
    setPeopleGroup(null);
    workspace.clearCollection();
    featureViewStates[mode]?.refresh?.();
  }

  const clearPeopleGroupFilter = () => {
    if (!workspace.filters?.person_group) return workspace.filters || {};
    const { person_group, ...remaining } = workspace.filters;
    workspace.setFilters(remaining);
    return remaining;
  };

  // The person chip lives in the filter bar; when the filter goes away by any
  // route (chip ×, clear-all), the remembered group must not linger.
  useEffect(() => {
    if (!workspace.filters?.person_group) setPeopleGroup(null);
  }, [workspace.filters?.person_group]);

  // The map's viewport chip lives in the filter bar too — reveal the bar when
  // the geo filter first engages, or the filter would be active but invisible.
  // Boolean dep: the geo object itself changes on every map move.
  const hasGeoFilter = !!workspace.filters?.geo;
  useEffect(() => {
    if (hasGeoFilter) setShowFilters(true);
  }, [hasGeoFilter]);

  // One-shot per catalog: when the map first opens, resolve any pre-existing
  // AI annotation locations into map points (offline gazetteer backfill).
  // New annotations resolve inline at save time in the sidecar.
  const activeCatalogPath = workspace.info?.catalogPath || null;
  const copySmallImage = useCopySmallImage(activeCatalogPath, pushToast, dismissToast);
  const tagShortcuts = useTagShortcuts(activeCatalogPath, workspace.applyTagShortcut, pushToast);
  useCatalogCatchUp(mapExpanded ? activeCatalogPath : null, async () => {
    const stats = await api.resolveAiLocations();
    if ((stats?.resolved || 0) + (stats?.cleared_stale || 0) > 0) {
      workspaceRef.current.bumpCatalogRevision?.();
    }
  });

  const peopleJobActive = workspace.jobs.some((job) => job.jobType === "people_index");
  const peopleGroups = usePeopleGroups({
    pushToast,
    enabled: viewMode === "people" || viewMode === "discover",
    catalogKey,
    settingsOpen,
    peopleJobActive,
  });

  // Warm the Discover page in the background: its data depends only on the
  // catalog state, so once the library is ready (and after every revision
  // bump) fetch it during idle time instead of on first click.
  const discoverCatalogKey = workspace.info?.catalogPath || null;
  useEffect(() => {
    if (!discoverCatalogKey || !workspace.browserReady) return undefined;
    const timer = setTimeout(() => {
      void prefetchDiscover({ catalogKey: discoverCatalogKey, catalogRevision: workspace.catalogRevision });
    }, 300);
    return () => clearTimeout(timer);
  }, [discoverCatalogKey, workspace.catalogRevision, workspace.browserReady]);

  // Once per catalog, after the grid is up: a background job the sidecar
  // answers without one when there is nothing to do. The poller follows it.
  const readyCatalogKey = workspace.browserReady ? discoverCatalogKey : null;
  const followJob = (jobType) => (started) => {
    if (started?.jobId && started.running !== false) {
      workspaceRef.current.pokeJobs?.({ jobId: started.jobId, jobType });
    }
  };
  // Photos whose preview predates the colour filter get their dominant
  // colours. New previews bring their colours as they are rendered.
  useCatalogCatchUp(api.can("colors") ? readyCatalogKey : null, async () => {
    followJob("colors")(await api.startColorAnalysis({ auto: true }));
  });
  // Photos whose preview has no look-alike hash yet get one (and, on a Mac,
  // a feature print): after an import, and once for an existing library.
  useCatalogCatchUp(api.has("startVisualAnalysis") ? readyCatalogKey : null, async () => {
    followJob("visual")(await api.startVisualAnalysis({ auto: true }));
  });
  // Thumbnails made before the photo's shape was recorded get it read
  // (portrait / landscape, for the orientation filter and the layouts).
  useCatalogCatchUp(api.has("startOrientationScan") ? readyCatalogKey : null, async () => {
    followJob("orientation")(await api.startOrientationScan());
  });
  // Files that landed in the synced (watched) folders while the app was
  // closed or another catalog was open, whose folders are the only ones
  // watched: so each time a catalog is opened, not once per catalog. A cheap
  // check, not a re-import: a job lists the folders and
  // looks their files up in the catalog (no EXIF, no matching), and only
  // what it finds new is imported, when it is over (onJobFinished). An
  // unchanged library shows nothing but the job while it runs. A job, not
  // a sidecar request, because on a network share the listing takes a
  // minute and more: as a request it timed out every time and held up the
  // grid while it ran (docs/review/2026-12-05-前后台资源争用梳理.md, A1).
  // Folders to check asked for while another watched_scan was already running
  // (a drive mounted, or the catalog was left and opened again: what is
  // running may be past the folder a file landed in since) wait here, so they
  // get their own catch-up pass once it finishes.
  const pendingWatchedCatchUpRef = useRef(new Set());
  const runWatchedCatchUpRef = useRef(null);
  runWatchedCatchUpRef.current = async (dirs) => {
    const list = [...new Set((dirs || []).filter(Boolean))];
    if (!list.length) return;
    if (!api.has("startWatchedScan")) {
      workspaceRef.current.addImagesFromPaths(list, { auto: true });
      return;
    }
    const status = await api.startWatchedScan(list);
    if (status?.alreadyRunning) {
      for (const dir of list) pendingWatchedCatchUpRef.current.add(dir);
    }
    followJob("watched_scan")(status);
  };
  useCatalogCatchUp(readyCatalogKey ? workspace.catalogOpening : null, async () => {
    pendingWatchedCatchUpRef.current.clear();
    const dirs = await api.getWatchedDirs?.();
    if (!dirs?.length) return;
    await runWatchedCatchUpRef.current?.(dirs);
  });

  // Discover entries open the gallery as a clean destination: no inherited
  // collection/status/query/facets, filter bar shown when there is something
  // to show, map drawer opened (and flown) only for map-shaped entries.
  const openDiscoverTarget = ({ status = "all", filters = {}, collectionId = null, map = null } = {}) => {
    goToGallery();
    workspace.browseTo({ status, filters, collectionId });
    setShowFilters(Object.keys(filters).length > 0);
    mapDrawer.showMapFor(map);
  };
  // The library filtered to missing originals. Its first page sweeps the
  // library first (the sidecar, for any browse that asks for them), so it
  // shows what is missing now.
  showMissingRef.current = () => openDiscoverTarget({ filters: { missing: true } });

  const openPersonGroup = (group) => {
    if (!group?.group_id) return;
    setViewMode("assets");
    setPeopleGroup(group);
    workspace.filterByPerson(group.group_id);
    setShowFilters(true);
  };

  async function createAlbumFromPerson(group) {
    const name = group.name?.trim() || tNav("filter.person");
    try {
      const rows = await api.browseImages({
        status: "all",
        limit: 100000,
        filters: { person_group: group.group_id },
      });
      const assetIds = [...new Set((rows || []).map((row) => row.asset_id).filter(Boolean))];
      if (!assetIds.length) throw new Error(tNav("people.searchEmpty"));
      const collection = await workspace.createCollection(name);
      await workspace.addToCollection(collection.collection_id, assetIds);
      pushToast?.({
        title: tInspector("peoplePanel.albumCreated", { name, count: assetIds.length }),
        ttl: 5000,
      });
    } catch (error) {
      pushToast?.({
        title: tInspector("peoplePanel.albumFailed"),
        message: error?.message || String(error),
        ttl: 6000,
        tone: "error",
      });
    }
  }

  // The test api's own methods (openEditor, closeEditor …, src/testing/testApi.js): with the
  // e2e launchers' flag only. They are merged into what EditorOverlay puts there: its effects
  // run before this one.
  useEffect(() => {
    testHooks()?.installApp({ editorItem, setEditorItem, setEditorSourceId, workspaceRef, openEditor: (...args) => openEditorRef.current(...args) });
  }, [editorItem, setEditorItem]);
  // The feature modules' library views: App holds each one's state for as
  // long as it runs (its useView hook, called by name), and the active one,
  // if any, takes the centre pane, the inspector and the Lightbox's items.
  const stickerView = useStickerView({ lightboxOpen, setLightboxOpen });
  const featureViewStates = { stickers: stickerView };
  const featureView = sidebarViews.find((view) => view.id === viewMode) || null;
  const featureViewState = featureView ? featureViewStates[featureView.id] : null;
  if (featureView && !featureViewState) throw new Error(`App.jsx: no state hook for the "${featureView.id}" view — call its useView above`);
  const resizeSidebar = usePaneResize(workspace.setSidebarWidth, ...SIDEBAR_WIDTH_RANGE);
  // Dragged from the right edge, so the value grows leftwards.
  const resizeInspector = usePaneResize((value) => workspace.setInspectorWidth(-value), -INSPECTOR_WIDTH_RANGE[1], -INSPECTOR_WIDTH_RANGE[0]);
  const currentItems = workspace.filteredItems;
  const galleryReady = viewMode === "assets" && currentItems.length > 0;
  const orderedIds = useMemo(() => currentItems.map((item) => item.asset_id), [currentItems]);
  const itemById = useMemo(
    () => new Map(currentItems.map((item) => [item.asset_id, item])),
    [currentItems],
  );
  const {
    selectedIds, setSelectedIds, setAnchorId: setSelectionAnchorId,
    selectedIndex,
    selectSingle, selectRelatedAsset, handleItemSelect, selectByIndex,
    handleContextSelect, handleSelectionGroup, clearSelection,
    prepareDragSelection, selectByDirection,
  } = useSelection({
    orderedIds,
    itemById,
    currentItems,
    layoutItems,
    displayMode: dense ? "contact" : displayMode,
    primaryId: workspace.selectedAssetId,
    setPrimaryId: workspace.setSelectedAssetId,
    setRelatedPrimaryId: workspace.revealAsset,
  });
  const lastCatalog = useRef(activeCatalogPath);
  useEffect(() => {
    if (lastCatalog.current && lastCatalog.current !== activeCatalogPath) {
      setSelectedIds([]);
      setSelectionAnchorId(null);
      setEditorItem(null);
      setLightboxOpen(false);
      invalidateAnnotations();
      forgetRuns();
      invalidateTags();
    }
    lastCatalog.current = activeCatalogPath;
  }, [activeCatalogPath, setSelectedIds, setSelectionAnchorId, setEditorItem]);
  const selectedAssetIds = selectedIds;
  const canPlaySlideshow = viewMode === "assets" && !featureView;
  const { start: startSlideshow, show } = useSlideshow({
    open: lightboxOpen && canPlaySlideshow,
    suspended: Boolean(editorItem || settingsOpen || proofMode),
    catalog: activeCatalogPath,
    rows: currentItems,
    itemById,
    currentId: workspace.selectedAssetId,
    select: selectSingle,
    onStart() {
      setProofMode(false);
      setLightboxOpen(true);
    },
    onEmpty() {
      setLightboxOpen(false);
      pushToast({ key: "slideshow", title: tNav("slideshow.empty"), ttl: 4000 });
    },
    onSkip: () => pushToast({ key: "slideshow", title: tNav("slideshow.skipped"), ttl: 3000 }),
  });

  const paging = useLightboxPaging(lightboxOpen && !show && !featureView, activeCatalogPath, workspace.selectedAssetId);

  // The normal filmstrip and card grid share the same rows, even beyond
  // the first page. Only the visible window needs the extra metadata.
  const showFilmstrip = useEffectEvent(() => {
    if (!lightboxOpen || selectedIndex < 0 || featureView) return;
    const index = show?.index ?? selectedIndex;
    const start = Math.max(0, index - 16);
    void workspace.noteShown(show
      ? show.items.slice(start, index + 17).map((item) => item.asset_id)
      : orderedIds.slice(start, index + 17));
  });
  useEffect(() => { showFilmstrip(); }, [lightboxOpen, selectedIndex, workspace.browserLoading, show?.index]);

  // Gallery menu "Show in All Assets": just this photo stays selected, so the
  // next action doesn't pick up the rest of what was selected in the search.
  function findSimilar(assetId) {
    goToGallery();
    setSelectedIds([assetId]);
    setSelectionAnchorId(assetId);
    workspace.findSimilarTo(assetId);
  }

  function showInAllAssets(assetId) {
    setSelectedIds([assetId]);
    setSelectionAnchorId(assetId);
    void workspace.revealInAllAssets(assetId);
  }

  const [dropActive, setDropActive] = useState(false);
  const { annotate: runAnnotation, request: labelRequest, dismiss: dismissLabels } = useAnnotationJob(activeCatalogPath);
  const canSetLocation = api.has("setAssetLocations");
  const photoLocation = usePhotoLocation({ workspaceRef, pushToast });
  const canReadText = api.has("startLocalOcr") && ["darwin", "win32"].includes(api.platform);
  const textJob = workspace.jobs.find((job) => job.jobType === "local_ocr");
  const pausedTextJob = textJob?.status === "paused" ? textJob.jobId : null;
  useEffect(() => {
    // Completed rows are already searchable while the worker is paused.
    if (!pausedTextJob) return;
    void workspaceRef.current.reloadDetail();
    void workspaceRef.current.refreshAll({ preserveView: true });
  }, [pausedTextJob]);

  async function recognizeText(options) {
    const catalog = workspace.info?.catalogPath;
    try {
      const started = await api.startLocalOcr(options);
      if (workspaceRef.current.info?.catalogPath !== catalog) return;
      if (started?.busy) pushToast({ title: tNav("ocr.busy"), ttl: 4000 });
      else followJob("local_ocr")(started);
    } catch {
      if (workspaceRef.current.info?.catalogPath !== catalog) return;
      pushToast({ title: tNav("ocr.failed"), tone: "error", ttl: 6000 });
    }
  }

  async function removeLocalText(assetId) {
    const catalog = workspace.info?.catalogPath;
    const approved = await confirm({
      title: tNav("ocr.clearTitle"), message: tNav("ocr.clearMessage"),
      confirmLabel: tNav("ocr.clear"), danger: true,
    });
    if (!approved || workspaceRef.current.info?.catalogPath !== catalog) return;
    try {
      await api.clearLocalText(assetId);
      if (workspaceRef.current.info?.catalogPath !== catalog) return;
      await workspaceRef.current.refreshAll({ preserveView: true });
      if (workspaceRef.current.info?.catalogPath === catalog) await workspaceRef.current.reloadDetail();
    } catch {
      if (workspaceRef.current.info?.catalogPath !== catalog) return;
      pushToast({ title: tNav("ocr.clearFailed"), tone: "error", ttl: 5000 });
    }
  }
  const rawLinks = useRawLinks({ workspaceRef, itemById, pushToast });
  const { exportPickList, exportCollectionList } = usePickList({ workspaceRef, itemById, pushToast });
  const { deleteAssets, deleteFromDisk, copyAssetField, ensureThumbnails, refreshAssetsFromDisk } = useAssetActions({ workspaceRef, itemById, pushToast });

  // webContents.startDrag only starts the OS drag; its IPC response is not a
  // drag-finished signal. Keep the self-drag markers alive until an actual
  // end/cancel signal so native file dragovers cannot look like Finder imports.
  useEffect(() => {
    function finishSelfDrag(event) {
      if (event?.type === "keydown" && event.key !== "Escape") return;
      if (!hasSelfDragMarkers()) return;
      clearSelfDragMarkers();
      setDropActive(false);
    }

    window.addEventListener("mousedown", finishSelfDrag, true);
    window.addEventListener("mouseup", finishSelfDrag, true);
    window.addEventListener("blur", finishSelfDrag);
    window.addEventListener("keydown", finishSelfDrag);
    return () => {
      window.removeEventListener("mousedown", finishSelfDrag, true);
      window.removeEventListener("mouseup", finishSelfDrag, true);
      window.removeEventListener("blur", finishSelfDrag);
      window.removeEventListener("keydown", finishSelfDrag);
    };
  }, []);

  // Agent ↔ UI bridges (reveal / agent-change toast / selection mirror) live
  // in one hook so the contract is explicit — see useAgentBridge.
  useAgentBridge({
    revealAssets: workspace.revealAssets,
    lastAgentChange: workspace.lastAgentChange,
    selectedIds,
    setSelectedIds,
    setAnchorId: setSelectionAnchorId,
    primaryId: workspace.selectedAssetId,
    itemById,
    pushToast,
    onBeforeReveal: () => {
      goToGallery();
      setLightboxOpen(false);
    },
  });

  // ── Edit-menu / keyboard asset actions ──────────────────────────────────
  // Shared by the gallery keyboard shortcuts and the native Edit menu (which
  // routes through onMenuAction). The native menu items send IPC actions so
  // ⌘A / Delete / Copy can be resolved against the live React selection.

  // The photo the lightbox still shows while the one picked is not among its rows
  // (shownInLightboxRef), or null: what is done meanwhile is done to the photo on screen.
  const stillShownId = () => (lightboxOpen && !featureView && !show && selectedIndex < 0 ? shownInLightbox?.asset_id ?? null : null);

  // The multi-selection, else the primary one.
  const targetAssetIds = () => {
    if (stillShownId()) return [stillShownId()];
    if (selectedIds.length) return selectedIds;
    if (workspace.selectedAssetId) return [workspace.selectedAssetId];
    return [];
  };

  const selectAllAssets = () => {
    if (editorItem || viewMode !== "assets") return false;
    if (!orderedIds.length) return false;
    handleSelectionGroup(orderedIds, itemById.has(workspace.selectedAssetId) ? workspace.selectedAssetId : orderedIds[0]);
    return true;
  };

  // What copying and removing (⌘C, ⌫, Edit › Copy and Delete) act on: in the
  // lightbox the photo on screen, not the others selected behind it; else the
  // selection. (A RAW pair is one item; a merged RAW+JPG pair copies both
  // files.)
  const shownTargetIds = () => (lightboxOpen && workspace.selectedAssetId ? [stillShownId() ?? workspace.selectedAssetId] : targetAssetIds());

  // The gallery panel stays mounted behind the lightbox. Its text should
  // never win Copy after opening a different view or stepping to a new photo.
  useEffect(clearDetailSelection, [workspace.selectedAssetId, lightboxOpen]);

  // What the Trash shortcut and Edit › Move to Trash act on: the same, and
  // only photos of the grid, whose files are known (the Inspector can show one
  // that isn't in it: a version the search leaves out).
  const trashTargetIds = () => (api.can("fileSystem") ? shownTargetIds().filter((id) => itemById.has(id)) : []);

  // The photos as files on the clipboard — what Finder's Copy does: ⌘V in
  // Finder makes copies, WeChat / Notes get the file. Files the catalog knows
  // are gone (exists_on_disk false) are left out and said so in the toast.
  const copyAssets = async (ids) => {
    if (!api.can("fileSystem")) return;
    const items = [...new Set((ids || []).filter(Boolean))].map((id) => itemById.get(id)).filter(Boolean);
    if (!items.length) return;
    const gone = items.filter((item) => item.exists_on_disk === false).length;
    // A merged RAW+JPG pair is one photo, two files: both go.
    const paths = items.filter((item) => item.exists_on_disk !== false).flatMap((item) => [item.image_path, item.pair_raw_path]).filter(Boolean);
    let result = { copied: [], missing: [] };
    try {
      if (paths.length) result = (await api.copyFiles(paths)) || result;
    } catch (error) {
      pushToast?.({ title: t("copyFilesFailed"), message: String(error?.message || error), tone: "error", ttl: 5000 });
      return;
    }
    const copied = result.copied?.length || 0;
    const skipped = gone + (result.missing?.length || 0);
    if (!copied) {
      pushToast?.({ title: t("copyFilesNone", { count: skipped || items.length }), tone: "error", ttl: 4000 });
      return;
    }
    pushToast?.({
      title: t("copiedFiles", { count: copied }),
      message: skipped ? t("copiedFilesMissing", { count: skipped }) : undefined,
      ttl: skipped ? 4000 : 2000,
    });
  };

  // View ▸ Zoom In / Zoom Out / Actual Size (1, -1, 0): the picture in front, the
  // lightbox's or the editor's, and with nothing open over the grid its thumbnails,
  // which have no actual size.
  const zoomPictures = (direction) => {
    const owner = keyOwner();
    if (owner) owner.options.onZoom?.(direction);
    else if (direction && viewMode === "assets" && !featureView) stepThumbSize(direction);
  };

  // Whether the menu's deletes may ask about the photos: in the grid and in the
  // lightbox, not from under the editor, a dialog or anything else open over them. The
  // menu can be reached over a question, and asking another would cancel that one.
  const photosInFront = () => {
    const owner = keyOwner();
    return !owner || owner.options.name === "lightbox";
  };

  // Fresh-closure handle so the menu subscription below can stay a one-time
  // effect (mirrors useWorkspace's menuActionRef pattern).
  const editMenuRef = useRef(null);
  editMenuRef.current = (action) => {
    const el = document.activeElement;
    const editable = isField(el) && el.tagName !== "SELECT"; // a list box has nothing to select or copy
    if (action in ZOOM_ACTIONS) {
      zoomPictures(ZOOM_ACTIONS[action]);
    } else if (action === "edit:select-all") {
      // In a text field the menu's ⌘A should select text, like role:selectAll.
      if (editable) {
        if (typeof el.select === "function") el.select();
        else document.execCommand?.("selectAll");
        return;
      }
      selectAllAssets();
    } else if (action === "edit:delete") {
      if (editable || editorItem || viewMode !== "assets" || !photosInFront()) return;
      void deleteAssets(shownTargetIds());
    } else if (action === "edit:trash") {
      if (editable || viewMode !== "assets" || !photosInFront()) return;
      void deleteFromDisk(trashTargetIds());
    } else if (action === "edit:delete-rejected") {
      if (editorItem || !photosInFront()) return;
      deleteRejected();
    } else if (action === "edit:copy") {
      // Edit › Copy (the menu item, or ⌘C the renderer left to it).
      // Text first, as role:"copy" would: a text field's selection — also
      // inside the editor's panels, whose ⌘C the editor leaves alone — or
      // text selected anywhere on the page. (The field's own ⌘C copy on
      // macOS is the Edit menu's doing, so this stands in for it.)
      const pageSelection = () => String(window.getSelection?.()?.toString() || "");
      if (editable) {
        const text = typeof el.selectionStart === "number" && el.selectionEnd > el.selectionStart
          ? String(el.value).slice(el.selectionStart, el.selectionEnd)
          : el.isContentEditable ? pageSelection() : "";
        if (text) void api.copyText(text);
        return;
      }
      // The editor's own ⌘C (copy layers) never reaches here: its keydown
      // preventDefaults. A mouse click on the menu item while it is open
      // copies nothing rather than the photo behind it.
      if (editorItem) return;
      const text = pageSelection();
      if (text) { void api.copyText(text); return; }
      if (viewMode !== "assets") return;
      void copyAssets(shownTargetIds());
    } else if (action === "edit:copy-path") {
      void copyAssetField(targetAssetIds(), "path");
    } else if (action === "edit:copy-name") {
      void copyAssetField(targetAssetIds(), "name");
    }
  };
  useEffect(() => {
    if (!api.has("onMenuAction")) return undefined;
    return api.onMenuAction((action) => editMenuRef.current?.(action));
  }, []);

  // Unified finish handling: annotation results (toast + cache invalidation)
  // and failures react to the workspace's finish events. What follows an
  // import (people, annotation) is the main process's (electron/pipeline.js),
  // whether the import ended well or not and whether a window saw it end;
  // the jobs it starts reach the dock through the "jobs" broadcast.
  // Effect event: fires once per finish event, with the current toast/i18n/
  // annotation closures rather than the ones from that render.
  const onJobFinished = useEffectEvent((fin) => {
    if (fin.jobType === "local_ocr") {
      void workspaceRef.current.reloadDetail();
      const r = fin.result || {};
      if (fin.auto && fin.status !== "failed") return; // after an import, nobody asked just now
      if (fin.status === "cancelled") {
        pushToast({ title: tNav("ocr.cancelled"), ttl: 4000 });
      } else if (fin.status === "succeeded") {
        const message = ["recognized", "empty", "cached", "changed", "unavailable", "skipped", "failed"]
          .filter((key) => r[key]).map((key) => tNav("ocr.result." + key, { count: r[key] })).join(" · ");
        pushToast({ title: tNav("ocr.done"), message: message || tNav("ocr.noPhotos"), ttl: 6000 });
      } else {
        pushToast({ title: tNav("ocr.failed"), tone: "error", ttl: 6000 });
      }
    } else if (fin.jobType === "annotation") {
      invalidateAnnotations();
      // The run's tags joined the photos' own, and its captions show where
      // the user wrote no description.
      invalidateTags();
      void workspaceRef.current.reloadDetail?.();
      const r = fin.result || {};
      batchEnded(r.errors);
      if (fin.status === "succeeded") {
        const failed = Number(r.failed || 0);
        pushToast?.({
          title: t("annotationComplete"),
          message: failed
            ? t("annotation:sentences", {
              first: t("annotationCompleteWithFailed", { count: Number(r.succeeded || 0), failed }), second: annotationErrorMessage(t, r.reason),
            })
            : t("annotationCompleteMsg", { count: Number(r.succeeded || 0) }),
          ttl: 5000,
        });
      } else if (fin.status === "cancelled") {
        pushToast?.({ title: t("annotationCancelled"), message: t("annotationKept"), ttl: 4000 });
      } else if (fin.status === "failed") {
        pushToast?.({ title: t("annotationFailed"), message: annotationErrorMessage(t, fin.error), ttl: 7000, tone: "error" });
      }
    } else if (fin.jobType === "watched_scan") {
      // The synced folders' catch-up (with the catalog catch-ups above) found
      // files that landed in them while the app was closed or another catalog
      // was open: imported now, as the folders' own imports are. An unchanged
      // library found nothing, and nothing is said.
      const newFiles = (fin.status === "succeeded" && fin.result?.new_files) || [];
      // The folders to check again, asked for while this catch-up ran.
      const queued = [...pendingWatchedCatchUpRef.current];
      pendingWatchedCatchUpRef.current.clear();
      void (async () => {
        try {
          if (newFiles.length) {
            pushToast?.({ title: t("watchedCatchUpTitle", { count: newFiles.length }), message: t("watchedCatchUpMsg"), ttl: 5000 });
            await workspace.addImagesFromPaths(importTargets(newFiles), { auto: true });
          }
        } finally {
          // After the import is asked for, which the next check then waits for
          // (tasks.js): at once, it would find the same files again.
          if (queued.length) void runWatchedCatchUpRef.current?.(queued);
        }
      })();
    } else if (fin.jobType === "import" && (
      (fin.status === "succeeded" && fin.result?.partial) ||
      (fin.status === "failed" && unavailableImportSource(fin.error))
    )) {
      const partial = fin.status === "succeeded";
      const folder = unavailableImportSource(fin.error);
      const failed = fin.result?.failed_sources || [folder];
      pushToast?.({
        title: partial ? tNav("activity.importPartial") : t("importSourceGone", { name: fileName(folder) || folder }),
        message: partial || failed.length > 1
          ? t(partial ? "importPartialRetry" : "importSourcesRetry", { names: failed.map((path) => fileName(path) || path).join(" · ") })
          : t("importSourceGoneMsg"),
        ttl: 15_000,
        tone: "error",
      });
    } else if (fin.status === "failed" && fin.jobId === followedRepaintRef.current?.jobId) {
      followedRepaintRef.current.failed(fin.error);
    } else if (fin.status === "failed") {
      // Generic failure surfacing for the other job types, and for a repaint
      // no open panel tells the end of: an agent's, or one whose editor was closed.
      pushToast?.({
        title: t("jobTypeFailed", { job: tNav(`activity.jobs.${fin.jobType}`, fin.jobType) }),
        message: fin.error || t("jobFailed"),
        ttl: 7000,
        tone: "error",
      });
    }
  });
  useEffect(() => {
    if (workspace.lastFinishedJob) onJobFinished(workspace.lastFinishedJob);
  }, [workspace.lastFinishedJob]);

  // Drag-and-drop import: works for files dropped from Finder onto the gallery,
  // and (via main.js `open-file`) for files dropped onto the dock icon, or on
  // Windows the files a launch names. Subscribe once the catalog info has
  // loaded: files that start the app arrive before it, and importing then
  // would report "no catalog". The bridge holds them until we listen.
  const externalImportRef = useRef(null);
  externalImportRef.current = (paths, opts) => {
    if (paths?.length) workspace.addImagesFromPaths(paths, opts);
  };
  const catalogInfoLoaded = Boolean(workspace.info);
  useEffect(() => {
    if (!catalogInfoLoaded || !api.has("onExternalImport")) return undefined;
    // Register once; the old deps re-registered on every render (fresh
    // function identity) which would now accumulate listeners.
    return api.onExternalImport((paths) => externalImportRef.current?.(paths));
  }, [catalogInfoLoaded]);

  // Watched directories: live FSEvents adds/overwrites (main → renderer) reuse the same
  // import path as drag-drop / Finder-open (via externalImportRef). Marked
  // auto so they honor delete-tombstones (won't resurrect removed-on-disk files).
  useEffect(() => {
    if (!api.has("onWatchedImport")) return undefined;
    return api.onWatchedImport((paths) => externalImportRef.current?.(paths, { auto: true }));
  }, []);
  const diskFoldersRefreshRef = useRef(null);
  diskFoldersRefreshRef.current = () => { void diskFolders.refresh(); };
  useEffect(() => {
    if (!api.has("onWatchedDirsAvailable")) return undefined;
    return api.onWatchedDirsAvailable((dirs) => {
      if (!dirs?.length) return;
      void runWatchedCatchUpRef.current?.(dirs);
      diskFoldersRefreshRef.current?.();
    });
  }, []);
  const catalogPath = workspace.info?.catalogPath;

  // Same-shot RAW+JPG pairs: an upgraded catalog is told it has some once;
  // merging or separating them (here or in Settings) redraws everything.
  const noticeRawPairs = useEffectEvent(() => maybeNoticeRawPairs({ t, pushToast }));
  useEffect(() => {
    if (catalogPath) void noticeRawPairs();
  }, [catalogPath]);
  const refreshAfterRawPairs = useEffectEvent(() => workspace.refreshAll({ inPlace: true }));
  useEffect(() => {
    const onChanged = () => refreshAfterRawPairs();
    window.addEventListener(RAW_PAIRS_CHANGED, onChanged);
    return () => window.removeEventListener(RAW_PAIRS_CHANGED, onChanged);
  }, []);

  // Native menu → Settings (⌘,). onMenuAction is a multi-listener ipcRenderer
  // channel, so this coexists with useWorkspace's own menu handler.
  useEffect(() => {
    if (!api.has("onMenuAction")) return undefined;
    return api.onMenuAction((action) => {
      if (action === "app:open-settings") openSettings();
      // AfterFrame ▸ Check for Updates…: the answer shows in Settings ▸ About.
      if (action === "app:check-updates") {
        openSettings("about");
        if (api.has("checkForUpdates")) void api.checkForUpdates();
      }
    });
  }, []);
  // A toast's way to a settings tab (the import summary's "Supported formats"
  // → Library), from code with no line to this component.
  useEffect(() => {
    const onOpen = (event) => openSettings(event.detail?.tab || null);
    window.addEventListener("afterframe:open-settings", onOpen);
    return () => window.removeEventListener("afterframe:open-settings", onOpen);
  }, []);

  // The user's rebound keys (Settings → Keyboard Shortcuts), before the
  // first key press if they can be.
  useEffect(() => { void loadShortcuts(); }, []);

  // A new profile starts in setup. Remember an interrupted setup even if
  // choosing a language has since created settings.json. A successful catalog
  // switch (including via the native menu) finishes it, a cancelled picker doesn't.
  const noCatalog = !!workspace.info && !workspace.info.catalogPath;
  const isSampleCatalog = !!workspace.info?.isSampleCatalog;
  const [setupComplete, setSetupComplete] = usePref("setup.complete", null, bool);
  const tour = useSampleTour({
    isSample: isSampleCatalog, inGallery: viewMode === "assets", hasPhotos: currentItems.length > 0,
    lightboxOpen, editorOpen: !!editorItem, query: workspace.query, collections: workspace.collections,
    selected: selectedIds.length > 0,
    select: (another) => selectSingle(orderedIds[another ? (orderedIds.indexOf(workspace.selectedAssetId) + 1) % orderedIds.length : 0]),
    focusSearch,
  });
  const beginTour = tour.setStep;
  const analysisOffer = useAnalysisOffer({
    catalogPath, isSample: isSampleCatalog, hasPhotos: workspace.summary?.browse_assets > 0,
    finished: workspace.lastFinishedJob, pushToast, updateToast, dismissToasts, openSettings,
  });
  const armAnalysisOffer = analysisOffer.arm;
  const showSetup = noCatalog && !api.capabilities.web && (setupComplete === null ? workspace.info.firstRun : !setupComplete);
  useEffect(() => {
    if (showSetup && setupComplete === null) {
      setSetupComplete(false);
      armAnalysisOffer();
    }
    if (catalogPath && setupComplete === false) {
      setSetupComplete(true);
      if (isSampleCatalog) beginTour("view");
    }
  }, [showSetup, setupComplete, catalogPath, isSampleCatalog, setSetupComplete, beginTour, armAnalysisOffer]);

  async function handleCreateCatalog() {
    const created = await api.createCatalog();
    if (created) await workspace.switchCatalog(created);
  }
  // For setup, which catches: it says in place that a folder can't be opened.
  // workspace.openCatalog says it in a toast.
  async function handleOpenCatalog() {
    const selected = await api.pickCatalog();
    if (selected) await workspace.switchCatalog(selected);
  }

  // Sample catalog: main creates/populates it on first use (openSampleCatalog)
  // and makes it the current catalog; switchCatalog then resets renderer state
  // and follows the import main started. Reset deletes and rebuilds the same
  // catalog.
  async function runSampleCatalogAction(action) {
    if (sampleBusy) return;
    setSampleBusy(true);
    try {
      const res = await action();
      if (res?.path) await workspace.switchCatalog(res.path, { switched: res });
    } catch (err) {
      pushToast({ title: t("sample.failed"), message: String(err?.message || err), tone: "error", ttl: 6000 });
    } finally {
      setSampleBusy(false);
    }
  }
  function handleOpenSampleCatalog() {
    return runSampleCatalogAction(() => api.openSampleCatalog());
  }
  async function handleResetSampleCatalog() {
    const ok = await confirm({
      title: t("sample.resetConfirmTitle"),
      message: t("sample.resetConfirmMsg"),
      confirmLabel: t("sample.resetConfirm"),
      cancelLabel: t("cancel"),
      danger: true,
    });
    if (!ok) return;
    await runSampleCatalogAction(() => api.resetSampleCatalog());
  }

  // Agent render bridge (MCP render_collage / edit_asset / apply_frame /
  // get_editor_capabilities / show_in_app views). Handlers live in
  // src/agent/renderBridge.js; only open_view needs UI state, injected here
  // through a ref so the subscription survives re-renders without re-binding.
  const agentViewRef = useRef(null);
  agentViewRef.current = async ({ view, assetIds }) => {
    const ids = (assetIds || []).map(String);
    const items = ids.map((id) => itemById.get(id)).filter(Boolean);
    if (["editor", "collage"].includes(view) && items.some((item) => item.asset_type === "audio")) {
      throw new Error("cannot edit audio");
    }
    switch (view) {
      case "editor": {
        if (!items[0]) throw new Error("asset not found in the current gallery view");
        if (items[0].asset_type === "video") throw new Error("cannot edit a video");
        const { opened, editing, reason, via } = await openEditor(items[0]);
        return { opened: opened ? "editor" : null, asset_id: items[0].asset_id, editing, reason, via };
      }
      case "collage": {
        if (items.length < 2) throw new Error("collage view needs at least 2 asset_ids");
        const count = await handleCollage(ids);
        if (!count) throw new Error("collage assets no longer available");
        return { opened: "collage", count };
      }
      case "people":
        setViewMode("people");
        return { opened: "people" };
      default:
        // The feature modules' views, by their sidebarView id.
        if (sidebarViews.some((row) => row.id === view)) {
          setViewMode(view);
          return { opened: view };
        }
        throw new Error(`unknown view: ${view}`);
    }
  };
  useEffect(() => {
    return registerRenderBridge({ openView: (payload) => agentViewRef.current(payload) });
  }, []);

  // Settings and the gallery share the same list, including hidden built-ins.
  useEffect(() => {
    Promise.resolve(api.detectEditors?.())
      .then((list) => setExternalEditors(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, []);
  async function handleOpenWith(assetIds, appPath) {
    const paths = assetIds.map((id) => itemById.get(id)?.image_path).filter(Boolean);
    try {
      const res = await api.openInEditor(paths, appPath);
      if (!res?.ok) {
        pushToast({ title: t("openWithFailed"), message: res?.unavailable ? t("openWithUnavailable") : t("openWithCheckApp"), tone: "error", ttl: 5000 });
      } else if (res.count < assetIds.length) {
        pushToast({ title: t("openWithPartial", { sent: res.count, total: assetIds.length }), message: t("openWithUnavailable"), ttl: 5000 });
      }
    } catch (err) {
      pushToast({ title: t("openWithFailed"), message: err.message, tone: "error", ttl: 5000 });
    }
  }

  // Block the browser's default behavior on file drops anywhere outside the
  // gallery drop zone — without this, dropping a file on the sidebar/inspector
  // would navigate away from the app and replace the UI with a file preview.
  useEffect(() => {
    function block(e) {
      // The gallery's own handler runs first and sets dropEffect="copy" then
      // calls preventDefault. Only intercept if no descendant claimed it.
      if (e.defaultPrevented) return;
      if (e.dataTransfer?.types?.includes?.("Files")) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
      }
    }
    window.addEventListener("dragover", block);
    window.addEventListener("drop", block);
    return () => {
      window.removeEventListener("dragover", block);
      window.removeEventListener("drop", block);
    };
  }, []);

  // Native drag-out sessions carry real file paths, so a drag that started in
  // our own gallery looks exactly like an external file drag. The in-app drag
  // markers distinguish them — never offer/import our own drag as new files.
  function isSelfDrag() {
    return hasSelfDragMarkers();
  }
  function handleGalleryDragOver(event) {
    if (isSelfDrag()) {
      // A native drag-out can re-enter the gallery after a previous dragover
      // already activated the import affordance. Never leave that stale
      // external-import state visible for a drag that began in this gallery.
      setDropActive(false);
      return;
    }
    if (event.dataTransfer?.types?.includes?.("Files")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      if (!dropActive) setDropActive(true);
    }
  }
  function handleGalleryDragLeave(event) {
    // Only deactivate when the cursor leaves the section entirely.
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setDropActive(false);
  }
  function handleGalleryDrop(event) {
    setDropActive(false);
    if (isSelfDrag()) {
      event.preventDefault();
      clearSelfDragMarkers();
      return;
    }
    if (!event.dataTransfer?.files?.length) return;
    event.preventDefault();
    const paths = [];
    const left = [];
    // The desktop imports a dropped folder by its path. The web shell takes
    // files only, and a folder would read as a file of no known type.
    const folders = api.can("fileSystem") ? new Set() : droppedFolders(event.dataTransfer);
    let skippedFolders = 0;
    for (const [index, file] of Array.from(event.dataTransfer.files).entries()) {
      if (folders.has(index)) {
        skippedFolders += 1;
        continue;
      }
      const p = api.getPathForFile(file) || file.path;
      if (p) paths.push(p);
      else left.push(file);
    }
    if (skippedFolders > 0) pushToast({ title: t("webFolderSkipped", { count: skippedFolders }), ttl: 6000 });
    // The web bridge takes the photo formats only (utils/webImport.js): say
    // what it left instead of dropping it without a word, RAW, video and audio
    // as the desktop app's, any other type by extension. The desktop resolves
    // a path for everything.
    if (left.length && !api.can("video")) {
      const { desktop, unsupported } = countWebSkipped(left);
      if (desktop > 0) pushToast({ title: t("webUnsupportedFiles", { count: desktop }), ttl: 6000 });
      if (unsupported.count > 0) pushToast(skippedUnsupportedToast(t, unsupported));
    }
    if (paths.length) workspace.addImagesFromPaths(paths);
  }

  // The Folders, Tags and Statistics pages have no photo to select, so the
  // Inspector would only ever show its empty state: the pane is left out and
  // the page takes its width.
  // On a small screen there is no room beside the gallery for it either.
  const inspectorHidden = compact || viewMode === "folders" || viewMode === "tags" || viewMode === "stats";
  const layoutStyle = {
    // Beside a sidebar the columns are sidebarSlide.js's to write.
    ...(compact ? { gridTemplateColumns: "minmax(0, 1fr)" } : null),
    gridTemplateRows: "minmax(0, 1fr)",
    "--sidebar": `${workspace.sidebarWidth}px`,
  };
  const panesRef = useRef(null);
  useSidebarPanes(panesRef, {
    width: workspace.sidebarWidth,
    columns: compact ? null : (sidebar) => [
      `${sidebar}px`,
      "minmax(0, 1fr)",
      ...(inspectorHidden ? [] : [`${workspace.inspectorWidth}px`]),
    ].join(" "),
  });

  function openLightboxForItem(assetId) {
    if (!assetId) return;
    selectSingle(assetId);
    const item = itemById.get(assetId);
    if (item?.asset_type === "audio") {
      audioPlayer.current?.audition(item);
      return;
    }
    setProofMode(false);
    setLightboxOpen(true);
  }

  // Shift held with a rating or flag key: on to the next photo once it's set
  // (Lightroom's "set and advance"). One photo at a time only.
  function advanceAfter(targetIds) {
    if (targetIds.length !== 1) return;
    if (show) return show.goTo(show.index + 1);
    if (selectedIndex >= 0 && selectedIndex < currentItems.length - 1) selectByIndex(selectedIndex + 1);
  }

  // A rating or flag key acts on the selection, else the photo shown.
  function applyRating(nextRating, { advance = false, ids = null } = {}) {
    const targetIds = ids?.length ? ids : targetAssetIds();
    if (!targetIds.length) return;
    const saved = workspace.setAssetRating(targetIds, nextRating);
    if (advance) advanceAfter(targetIds);
    if (nextRating > 0) void saved.then((written) => { if (written) tour.rated(); });
  }

  // flag: "pick" | "reject" | "none" (P / X / U).
  function applyFlag(flag, { advance = false, ids = null } = {}) {
    const targetIds = ids?.length ? ids : targetAssetIds();
    if (!targetIds.length) return;
    void workspace.setAssetFlag(targetIds, flag);
    if (advance) advanceAfter(targetIds);
  }

  // B: the selected photos join the target folder, the one last made or last
  // added to (hooks/targetFolder.js). Without one, a hint says how to get one.
  async function addToTargetFolder(ids, { advance = false } = {}) {
    const folder = workspace.targetFolder;
    if (!folder) {
      pushToast({
        title: t("targetFolder.none"),
        message: t("targetFolder.noneHint", { key: shortcutLabel("folder.addToTarget") || "B" }),
        ttl: 5000,
      });
      return;
    }
    if (advance) advanceAfter(ids);
    try {
      await workspace.addToCollection(folder.collection_id, ids);
      pushToast({ title: t("targetFolder.added", { count: ids.length, name: folder.name }), ttl: 3000 });
    } catch (error) {
      pushToast({ title: t("targetFolder.failed", { name: folder.name }), message: String(error?.message || error), tone: "error", ttl: 6000 });
    }
  }

  function openQuickJump() {
    // Restore a keyboard user's focus, never a button the pointer just
    // activated. Space should still open the selected photo after Escape.
    const origin = document.activeElement;
    jumpOrigin.current = origin?.hasAttribute(POINTER_FOCUS_ATTR) && origin.matches(BUTTON_LIKE) ? null : origin;
    setJump({ catalog: workspace.info?.catalogPath || null });
  }

  function chooseJump(row) {
    setJump(null);
    closeDrawer();
    switch (row.kind) {
      case "settings": openSettings(row.id === "home" ? null : row.id); break;
      case "view": openView(row.id); break;
      case "status": goToGallery(); workspace.setStatusFilter(row.id); break;
      case "manual": goToGallery(); workspace.selectCollection(row.id); break;
      case "smart": goToGallery(); workspace.openSmartCollection(row.collection); break;
      case "folder": goToGallery(); workspace.openFolder(row.id); break;
      case "person": openPersonGroup(row.group); break;
      case "tag": openDiscoverTarget({ filters: { tag: row.id } }); break;
      case "action":
        if (row.id === "newSmart") newSmartCollection();
        break;
    }
  }

  function openSettings(tab = null, connect = null) {
    setConnection(connect);
    setJump(null);
    setSettingsTab(tab);
    setSettingsOpen(true);
  }

  // The photos a client's list names (PickListStrip) go into a folder, an
  // existing one or a new one (made inside the folder on screen, when there
  // is one), and that folder is where the user lands to look them over.
  async function addPickList({ folderId, newFolderName }) {
    try {
      const assetIds = await workspaceRef.current.collectListed();
      const folder = folderId
        ? workspace.collections.find((c) => c.collection_id === folderId)
        : await workspace.createCollection(newFolderName, workspace.activeCollectionId || null);
      if (!folder?.collection_id) throw new Error("folder not found");
      await workspace.addToCollection(folder.collection_id, assetIds);
      pushToast({ title: tNav("findList.added", { count: assetIds.length, name: folder.name }), ttl: 5000 });
      goToGallery();
      clearPeopleGroupFilter();
      workspace.selectCollection(folder.collection_id);
    } catch (error) {
      pushToast({ title: tNav("findList.failed"), message: String(error?.message || error), tone: "error", ttl: 6000 });
    }
  }

  function openTagDialog(ids, mode = "add") {
    const list = (ids?.length ? ids : targetAssetIds()).filter(Boolean);
    if (list.length) setTagDialog({ ids: list, mode });
  }

  async function applyBatchTags(tags, mode = "add") {
    const ids = tagDialog?.ids || [];
    const removing = mode === "remove";
    try {
      const result = removing ? await workspace.removeTagsFromAssets(ids, tags) : await workspace.addTagsToAssets(ids, tags);
      setTagDialog(null);
      pushToast({
        title: t(removing ? "batchTags.removed" : "batchTags.added", { count: result?.asset_ids?.length ?? ids.length }),
        message: tags.join(t("batchTags.separator")),
        ttl: 3500,
      });
    } catch (error) {
      pushToast({ title: t(removing ? "batchTags.removeFailed" : "batchTags.failed"), message: String(error?.message || error), tone: "error", ttl: 6000 });
    }
  }

  // Files and folders dragged from Finder onto the sidebar's folders: an
  // import like any other (the photos are in the library), that also files
  // them. Each folder on disk becomes a folder here of the same name, inside
  // the folder it was dropped on or at the top level; one already there by
  // that name is used again, so dropping a shoot twice makes one folder.
  // Loose files go into the folder they were dropped on. A folder with
  // subfolders asks first: all of it in one folder, or a folder inside it
  // for each subfolder on disk (`mirror`, made as their photos arrive).
  async function importIntoFolders({ paths, parentId = null }) {
    const dropped = [...new Set((paths || []).filter(Boolean))];
    if (!dropped.length) return;
    const dirs = new Set((await Promise.resolve(api.statDirs?.(dropped)).catch(() => null)) || []);
    const dropDirs = dropped.filter((path) => dirs.has(path));
    let mirror = false;
    const nested = dropDirs.length && api.has?.("dirsWithSubfolders")
      ? (await Promise.resolve(api.dirsWithSubfolders(dropDirs)).catch(() => null)) || []
      : [];
    if (nested.length) {
      const choice = await choose({
        title: nested.length === 1 && dropDirs.length === 1
          ? tNav("folders.dropHasSubfoldersOne", { name: fileName(nested[0]) || nested[0] })
          : tNav("folders.dropHasSubfoldersMany"),
        choices: [
          { id: "flat", label: tNav("folders.dropFlatten") },
          { id: "mirror", label: tNav("folders.dropKeepSubfolders") },
        ],
        cancelLabel: tNav("folders.deleteCancel"),
      });
      if (!choice) return;
      mirror = choice === "mirror";
    }
    const fileInto = [];
    try {
      for (const dir of dropDirs) {
        const name = fileName(dir) || dir;
        const existing = workspaceRef.current.collections.find((c) => c.kind === "manual"
          && (c.parent_collection_id || null) === (parentId || null) && c.name === name);
        const folder = existing || await workspaceRef.current.createCollection(name, parentId || null);
        if (folder?.collection_id) fileInto.push({ collectionId: folder.collection_id, paths: [dir], mirror });
      }
    } catch (error) {
      pushToast({ title: tNav("folders.importFolderFailed"), message: String(error?.message || error), tone: "error", ttl: 6000 });
      return;
    }
    const files = dropped.filter((path) => !dirs.has(path));
    if (files.length && parentId) fileInto.push({ collectionId: parentId, paths: files });
    await workspaceRef.current.addImagesFromPaths(dropped, { fileInto });
    // One folder made: open it, and watch it fill.
    const made = fileInto.filter((filing) => filing.collectionId !== parentId);
    if (made.length === 1) {
      goToGallery();
      clearPeopleGroupFilter();
      workspaceRef.current.selectCollection(made[0].collectionId);
    }
  }

  // Deleting folders: the sidebar's row tool (`quiet`: a folder nothing hangs
  // on goes without a question, as it always has) and the Folders page.
  // A shoot filed in a folder often has no other reason to be in the library,
  // so when a folder is the only one holding some photos the question is what
  // becomes of them: they stay, they leave the library, or their files go to
  // the Trash, the same two ways a photo is deleted. A photo some other folder
  // holds too is never taken. Resolves true once the folders are gone.
  async function deleteFolders(ids, { quiet = false } = {}) {
    const all = workspace.collections;
    const picked = [...new Set(ids || [])].map((id) => all.find((c) => c.collection_id === id)).filter(Boolean);
    if (!picked.length) return false;
    const pickedIds = new Set(picked.map((c) => c.collection_id));
    // A folder inside another one being deleted goes with it.
    const roots = picked.filter((c) => !ancestorIds(all, c.collection_id).some((id) => pickedIds.has(id)));
    const rootIds = roots.map((c) => c.collection_id);
    const under = new Set(roots.flatMap((c) => descendantIds(all, c.collection_id))).size;
    const contents = (await Promise.resolve(api.collectionContents(rootIds)).catch(() => null)) || { total: 0, shared: 0, photos: [] };
    const own = contents.photos || [];
    const { files, raw } = filesOfPhotos(own);
    const many = roots.length > 1;
    const catalogPath = workspace.info?.catalogPath;
    const title = many ? tNav("folders.deleteConfirmTitleMany", { count: roots.length }) : tNav("folders.deleteConfirmTitleOne", { name: roots[0].name });
    const cancelLabel = tNav("folders.deleteCancel");
    let choice = "folder";
    if (own.length) {
      choice = await choose({
        title,
        message: tNav("folders.deleteHolds", { count: contents.total }),
        detail: [
          contents.shared > 0 ? tNav("folders.deleteShared", { count: contents.shared }) : null,
          under > 0 ? tNav("folders.deleteSubfolders", { count: under }) : null,
          raw > 0 && api.can("fileSystem") ? t("trashIncludesRaw", { raw: t("pairedRawFiles", { count: raw }) }) : null,
        ].filter(Boolean).join(" ") || undefined,
        choices: [
          { id: "folder", label: tNav(many ? "folders.deleteOnlyFolders" : "folders.deleteOnlyFolder") },
          { id: "library", label: tNav("folders.deleteFromLibrary", { count: own.length }) },
          ...(api.can("fileSystem") ? [{ id: "trash", label: tNav("folders.deleteToTrash", { count: files }), danger: true }] : []),
        ],
        cancelLabel,
        danger: true,
      });
      if (!choice) return false;
    } else if (!quiet || under > 0 || many) {
      const approved = await confirm({
        title,
        message: under > 0 ? tNav("folders.deleteConfirmMessageTree") : many ? tNav("folders.deleteConfirmMessageMany") : tNav("folders.deleteConfirmMessageOne"),
        confirmLabel: many ? tNav("folders.deleteConfirmActionMany", { count: roots.length }) : tNav("folders.deleteConfirmActionOne"),
        cancelLabel,
        danger: true,
      });
      if (!approved) return false;
    }
    try {
      let summary = null;
      if (choice === "library") {
        // Photos that changed while the question was open stay, and the folder with them.
        const { kept } = await workspaceRef.current.deleteImageAssets(own, { catalogPath });
        if (kept) return false;
      }
      if (choice === "trash") {
        const result = await workspaceRef.current.deleteImageAssetsFromDisk(own, { catalogPath });
        const failed = result?.failed?.length || 0;
        if (failed) pushToast({ title: t(result.permanentFailed ? "diskDeletePermanentFailed" : "diskDeleteFailed", { count: failed }), tone: "error", ttl: 5000 });
        // Photos whose files couldn't be deleted, on an offline drive, of a
        // cancelled permanent-delete, or that changed while the question was
        // open stayed: keep the folder that holds them too.
        if (failed || result?.offline?.length || result?.cancelled || result?.changed?.length) return false;
        summary = diskDeletedFiles(result);
      }
      for (const id of rootIds) await workspaceRef.current.deleteCollection(id);
      if (choice === "library") pushToast({ title: tNav("folders.deletedFromLibrary", { count: own.length }), ttl: 4000 });
      else if (choice === "trash") pushToast({ title: tNav(DELETED_FOLDER_TOAST[summary.kind], { count: summary.count, permanent: summary.permanent }), ttl: 4000 });
      return true;
    } catch (error) {
      pushToast({ title: tNav("folders.deleteFailed"), message: String(error?.message || error), tone: "error", ttl: 7000 });
      return false;
    }
  }

  function deleteRejected() {
    if (viewMode === "assets" && !noCatalog) void deleteRejectedPhotos();
  }

  // Reveal in Finder (⌘↩, the right-click menu): the photos' files, every one
  // selected (electron/revealFiles.js). Finder opens a window for each folder
  // they are in, so past REVEAL_CONFIRM_FOLDERS it asks first: ⌘A then ⌘↩ in
  // a library of many shoots would bury the screen in windows. One photo goes
  // as it always has.
  async function showInFinder(ids) {
    if (!api.can("fileSystem")) return;
    const paths = [...new Set((ids || []).map((id) => itemById.get(id)?.image_path).filter(Boolean))];
    if (!paths.length) return;
    if (paths.length === 1) {
      void api.revealPath(paths[0]);
      return;
    }
    const folders = new Set(paths.map(parentDir)).size;
    if (folders > REVEAL_CONFIRM_FOLDERS && !(await confirm({
      title: t("revealManyTitle", { folders }),
      message: t("revealManyMsg", { folders }),
      confirmLabel: t("revealManyConfirm"),
      cancelLabel: t("cancel"),
    }))) return;
    void api.revealPaths(paths);
  }

  // ⌘↩ and Photo › Reveal in Finder: in the lightbox the photo on screen,
  // else the selection.
  function revealSelected() {
    void showInFinder(shownTargetIds());
  }

  function compareSelected() {
    const ids = targetAssetIds();
    if (ids.length !== 2) {
      pushToast({ title: t("compareNeedsTwo"), ttl: 3000 });
      return;
    }
    handleCompare(ids);
  }

  function focusSearch() {
    const input = document.querySelector("[data-toolbar-search='true']");
    if (!input) {
      // On a small screen it is behind its button, and takes the focus itself.
      document.querySelector("[data-testid='toolbar-search-open']")?.click();
      return;
    }
    input.focus();
    input.select?.();
  }


  // The row of what the editor is asked to open.
  function editorRow(target) {
    const item =
      typeof target === "string"
        // The gallery context menu passes image_path; the lightbox passes an
        // asset_id. itemById is keyed by asset_id, so fall back to a path match.
        ? itemById.get(target) || [...itemById.values()].find((it) => it.image_path === target)
        // Merged over the catalog's copy, not replaced by it: the lightbox
        // passes the RAW HD preview it made on demand (preview_hd_path). The
        // Inspector passes a detail, which may be of no photo of the grid.
        : target?.asset_id
          ? { ...itemById.get(target.asset_id), ...target }
          : itemById.get(workspace.selectedAssetId);
    if (!item?.indexed) return item;
    return workspace.completeRows([item]).then(([full]) => {
      if (full && item.preview_hd_path) full.preview_hd_path = item.preview_hd_path;
      return full;
    });
  }

  // Where the user is, by the latest render. The editor opens once it is known what of a photo
  // it opens, which can take the library a while: not over another photo, another view or
  // something that was opened meanwhile.
  const placeRef = useRef(null);
  placeRef.current = [workspace.selectedAssetId, lightboxOpen, viewMode];
  function watchPlace() {
    const place = placeRef.current;
    const hasOpened = watchLayers();
    return () => !hasOpened() && place.every((part, i) => part === placeRef.current[i]);
  }

  /**
   * Opens the editor on a photo (its path, its id or a row of it; the one selected by
   * default), once it is known what of it: `from` "original", the photo it was saved from
   * with that edit on it, or "file", itself; by default the first, where neither has
   * changed since. Resolves to useEditorOpening's { opened, editing, reason }.
   */
  async function openEditor(target, { from } = {}) {
    if (phoneLayout.phone) return { opened: false, editing: null, reason: "unavailable" };
    return editorOpening.open({
      find: () => editorRow(target), from, shownDetail: workspace.detail, isWanted: watchPlace(),
      onOpen: (isAnother) => {
        setEditorSourceId(workspace.activeCollectionId || null);
        if (isAnother) dismissToasts(Object.values(OPENING_TOASTS)); // of the edit it opens over
      },
      onMissing: () => pushToast?.({
        title: t("missingTitle"),
        message: t("missingMsg"),
        ttl: 6000,
        tone: "error",
      }),
      onSay: (says) => pushToast?.(toastOf(says, (key, values) => t(key, { ns: "editor", ...values }))),
    });
  }
  const openEditorRef = useRef(null);
  openEditorRef.current = openEditor;

  async function handleCompare(assetIds) {
    if (assetIds?.length !== 2) return;
    const [a, b] = await workspace.completeRows(assetIds.map((id) => itemById.get(id)).filter(Boolean));
    if (!a?.image_path || !b?.image_path || a.asset_type === "audio" || b.asset_type === "audio") return;
    setCompareState({ items: [a, b] });
  }

  // An active filter must be on screen: a hidden bar that is still filtering is
  // how a folder comes to look empty for no visible reason.
  const filterBarVisible = showFilters || workspace.hasRefinement || workspace.editingSmartCollection;
  const activeSmartCollection = workspace.activeSmartCollectionId
    ? (workspace.collections || []).find((c) => c.collection_id === workspace.activeSmartCollectionId) || null
    : null;
  // A search keeps the name of the place it looks in: what it is for is in
  // the search box.
  const galleryTitle = workspace.returning ? "" : workspace.activeCollectionId
    ? (pathOf(workspace.collections, workspace.activeCollectionId) || tNav("filter.folder"))
    : workspace.activeFolderPath ? folderName(workspace.activeFolderPath)
    : workspace.reference ? tNav("reference.results")
    : (activeSmartCollection?.name
      || (workspace.similarTo ? tNav("browse.similar")
        : peopleGroup ? (peopleGroup.name?.trim() || tNav("filter.person")) : tNav(`browse.${workspace.status}`, filterTitle(workspace.status))));
  // The search box: what it can do here, and what it found.
  const canSearch = !!workspace.info?.catalogPath && !workspace.editingSmartCollection;
  const pictures = canSearch && semantic?.available ? semantic : null;
  const canSearchImages = canSearch && api.has("searchReference");
  const imageSearch = useImageSearch({
    workspaceRef, workspace, catalogPath: workspace.info?.catalogPath, personGroup: peopleGroup,
    onShown: () => {
      setSelectedIds([]);
      setSelectionAnchorId(null);
    },
  });
  function returnToSearch() {
    const { scope, personGroup } = workspace.returnToSearch();
    setPeopleGroup(personGroup);
    if (scope.filters.geo && !scope.filters.geo.label && !mapExpanded) mapDrawer.restoreViewport(scope.filters.geo);
  }
  // A view of missing originals (the filter bar's Missing files, in any
  // place, or a smart collection saved with it): its bar relinks or removes
  // them in bulk.
  const missingView = viewMode === "assets" && workspace.showsMissingOnly;
  const missingFiles = useMissingFiles({ workspaceRef, pushToast });
  const deleteRejectedPhotos = useRejectedPhotos({ workspaceRef, pushToast });
  // What its bar acts on: a multi-selection of photos still in the view (a
  // relinked one has just left it), else the whole view. One photo is always
  // selected (the Inspector's); it has the Inspector's Relink and the context
  // menu's Delete from Catalog of its own.
  const missingTargets = () => {
    const picked = selectedIds.filter((id) => itemById.has(id));
    return picked.length > 1 ? picked : [];
  };
  // The folders a filter can name ("in / not in"), and the dialog that edits
  // the bar's "any of these groups".
  // Folders nest: the pickers list them depth-first with their depth, so a
  // menu can indent them and a chip can show the path.
  const manualFolders = useMemo(
    () => flattenForPicker(workspace.collections, { locale: i18n.language }).map(({ folder, depth }) => ({ ...folder, depth })),
    [workspace.collections],
  );
  const [filterGroupsOpen, setFilterGroupsOpen] = useState(false);

  async function rewriteSmartCollection() {
    try {
      await workspace.updateSmartCollectionRules(workspace.activeSmartCollectionId);
      pushToast({ title: t("smartCollection.updated"), message: activeSmartCollection?.name, ttl: 4000 });
    } catch (error) {
      pushToast({ title: t("smartCollection.failed"), message: String(error?.message || error), tone: "error", ttl: 7000 });
    }
  }

  async function openPhotoExport(ids) {
    // Video and audio have no picture for the export presets to render.
    const photos = ids.map((id) => itemById.get(id)).filter((item) => item && item.asset_type !== "video" && item.asset_type !== "audio");
    if (photos.length) {
      const full = await workspace.completeRows(photos);
      if (full.length) setExportItems({ catalog: workspace.info?.catalogPath, photos: full });
    }
    else if (ids.length) pushToast({ title: t("exportPhotos.noPhotos"), ttl: 4000 });
  }

  async function handleCollage(assetIds) {
    if (!assetIds?.length || assetIds.length < 2) return;
    const items = await workspace.completeRows(assetIds.map((id) => itemById.get(id)).filter(Boolean));
    if (items.length < 2) return;
    openCollage(items);
    return items.length;
  }

  useEffect(() => {
    if (!workspace.selectedAssetId) {
      setLightboxOpen(false);
      setProofMode(false);
      setEditorItem(null);
    }
  }, [workspace.selectedAssetId, setEditorItem]);

  // An overwrite can take the photo being edited out of the view. The editor
  // keeps it; a lightbox behind the editor would show another photo than the
  // one its keys act on.
  useEffect(() => {
    if (!editorItem || featureView || !workspace.selectedAssetId || selectedIndex >= 0) return;
    setLightboxOpen(false);
    setProofMode(false);
  }, [editorItem, featureView, workspace.selectedAssetId, selectedIndex]);

  // A library shortcut's action (src/shortcuts has the keys, which the user
  // can rebind). Returns false when it had nothing to act on, so the key is
  // left to whatever else wants it.
  function runLibraryShortcut(id, advance) {
    const hasTarget = selectedAssetIds.length > 0 || !!workspace.selectedAssetId;
    if (id.startsWith("rating.")) {
      if (!hasTarget) return false;
      applyRating(Number(id.slice("rating.".length)), { advance });
      return true;
    }
    switch (id) {
      case "flag.pick":
      case "flag.reject":
      case "flag.none":
        if (!hasTarget) return false;
        applyFlag(id.slice("flag.".length), { advance });
        return true;
      case "photo.addTags":
        if (!hasTarget) return false;
        openTagDialog();
        return true;
      case "photo.removeTags":
        if (!hasTarget) return false;
        openTagDialog(null, "remove");
        return true;
      case "photo.edit":
        if (!lightboxOpen && !workspace.selectedAssetId) return false;
        openEditor();
        return true;
      case "photo.openExternal": {
        if (!api.has("openInEditor")) return false;
        const ids = shownTargetIds().filter((assetId) => itemById.has(assetId));
        if (!ids.length) return false;
        const editor = externalEditors.find((ed) => ed.isDefault && !ed.hidden);
        if (editor) void handleOpenWith(ids, editor.appPath);
        else openSettings("integrations");
        return true;
      }
      case "photo.compare":
        compareSelected();
        return true;
      case "photo.reveal":
        revealSelected();
        return true;
      case "photo.delete": {
        const ids = shownTargetIds();
        if (!ids.length) return false;
        void deleteAssets(ids);
        return true;
      }
      case "photo.trash": {
        const ids = trashTargetIds();
        if (!ids.length) return false;
        void deleteFromDisk(ids);
        return true;
      }
      case "photo.deleteRejected":
        deleteRejected();
        return true;
      case "folder.up": {
        const parent = workspace.activeCollectionId ? parentIdOf(workspace.collections, workspace.activeCollectionId) : null;
        if (!parent) return false;
        workspace.selectCollection(parent);
        return true;
      }
      case "folder.addToTarget": {
        const ids = targetAssetIds();
        if (!ids.length) return false;
        void addToTargetFolder(ids, { advance });
        return true;
      }
      case "select.all":
        return selectAllAssets();
      case "select.none":
        clearSelection();
        return true;
      case "lightbox.toggle":
        if (!workspace.selectedAssetId) return false;
        if (!lightboxOpen && itemById.get(workspace.selectedAssetId)?.asset_type === "audio") {
          audioPlayer.current?.audition(itemById.get(workspace.selectedAssetId));
          return true;
        }
        if (lightboxOpen && !proofMode && requestLightboxClose.current) requestLightboxClose.current();
        else setLightboxOpen((current) => !current);
        return true;
      case "lightbox.proof":
        setProofMode((current) => !current);
        return true;
      case "lightbox.info":
        setLightboxInfo((current) => !current);
        return true;
      case "view.search":
        focusSearch();
        return true;
      case "view.filters":
        setShowFilters((current) => !current);
        return true;
      case "view.map":
        mapDrawer.toggleMap();
        return true;
      case "view.thumbLarger":
      case "view.thumbSmaller": {
        stepThumbSize(id === "view.thumbLarger" ? 1 : -1);
        return true;
      }
      default:
        return false;
    }
  }

  // Global shortcuts. An effect event so the handler reads the current
  // selection / view / lightbox state while the listener is bound once.
  const onGlobalKeyDown = useEffectEvent((event) => {
    const typing = shouldIgnoreKey(event);
    // App-wide keys first: they work over the editor and the other views too.
    // In a text field only one with a modifier (⌘,) — a bare key is typing.
    // The native menu answers its own keys (⌘N, ⌘R…) before they get here.
    const global = matchShortcut(event, ["global"]);
    if (global && !(typing && !event.metaKey && !event.ctrlKey && !event.altKey)) {
      if (global.id === "app.settings") {
        event.preventDefault();
        if (settingsOpen) setSettingsOpen(false);
        else openSettings();
        return;
      }
      if (global.id === "app.shortcuts") {
        event.preventDefault();
        openSettings("shortcuts");
        return;
      }
    }
    // The rest belong to the grid and the lightbox: not while anything else
    // is open over them (ui/layers.js): the editor, a compare, a collage,
    // Settings, a dialog, a menu. The people view has keys of its own.
    const owner = keyOwner();
    if (owner && owner.options.name !== "lightbox") return;
    // A keyboard-focused button still owns Space or Return after rebinding.
    if (keyPressesControl(event)) return;
    // Available across library pages, including from the toolbar search.
    // Leave text editing, composition and every overlay to their own keys.
    // Also before the catalog is in: a press then is not made again.
    if (!owner && !lightboxOpen && !noCatalog && !event.defaultPrevented &&
      !event.isComposing && event.keyCode !== 229 &&
      (!typing || ((event.metaKey || event.ctrlKey) && event.target?.hasAttribute?.("data-toolbar-search"))) &&
      matchShortcut(event, ["gallery"])?.id === "view.quickJump") {
      event.preventDefault();
      if (!event.repeat) openQuickJump();
      return;
    }
    if (viewMode === "people") return;
    if (event.defaultPrevented || typing) return;

    if (featureView) {
      if (matchShortcut(event, ["library"])?.id === "lightbox.toggle") {
        if (!featureViewState.selected) return;
        event.preventDefault();
        if (lightboxOpen && requestLightboxClose.current) requestLightboxClose.current();
        else setLightboxOpen((current) => !current);
        return;
      }
      featureViewState.handleKey(event);
      return;
    }

    if (viewMode !== "assets") return;
    if (global?.id === "app.export" && api.can("fileSystem")) {
      event.preventDefault();
      if (!event.repeat) openPhotoExport(shownTargetIds());
      return;
    }
    if (show && (event.isComposing || event.keyCode === 229)) return;
    if (show && event.code === "Space" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) show.toggle();
      return;
    }
    const hit = matchShortcut(event, lightboxOpen ? ["library", "lightbox"] : ["library", "gallery"]);
    if (hit) {
      if (event.repeat && (hit.id === "photo.openExternal" ||
        hit.id === "lightbox.toggle")) {
        event.preventDefault();
        return;
      }
      if (runLibraryShortcut(hit.id, hit.advance)) event.preventDefault();
      return;
    }
    if (tagShortcuts?.handleKey(event, shownTargetIds)) {
      event.preventDefault();
      return;
    }
    // Share Edit > Copy's text-first precedence. Prevent the accelerator
    // from firing twice and leave browser copy to the web build.
    if (isBinding(event, "Mod+KeyC")) {
      if (!api.can("fileSystem") || !shownTargetIds().length) return;
      event.preventDefault();
      editMenuRef.current("edit:copy");
      return;
    }

    if (dense && !lightboxOpen && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (event.key === "Escape" || event.key === "Enter") {
        event.preventDefault();
        if (event.key === "Enter" && workspace.selectedAssetId) workspace.centerAsset(workspace.selectedAssetId);
        setSmallSize(null);
        return;
      }
      if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        const index = event.key === "Home" ? 0 : orderedIds.length - 1;
        if (orderedIds[index]) workspace.centerAsset(orderedIds[index]);
        selectByIndex(index);
        return;
      }
    }
    // The fixed keys: the arrows move. (Escape is the lightbox layer's: it
    // leaves proof, then the lightbox.)
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      if (show) show.goTo(show.index - 1);
      else {
        paging.step(event);
        selectByDirection(event.key === "ArrowLeft" ? "left" : "up");
      }
    } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      if (show) show.goTo(show.index + 1);
      else {
        paging.step(event);
        selectByDirection(event.key === "ArrowRight" ? "right" : "down");
      }
    }
  });
  useEffect(() => {
    const handleKeyDown = (event) => onGlobalKeyDown(event);
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // The photo the lightbox shows: the selected one. One picked that is not among the rows yet
  // (the original's name in the details, outside the search) has the one before stay until it
  // is, not the first of the rows.
  const shownInLightboxRef = useRef(null);
  if (selectedIndex >= 0) shownInLightboxRef.current = workspace.selectedAssetId;
  const lightboxIndex = selectedIndex >= 0 || !lightboxOpen ? selectedIndex
    : currentItems.findIndex(({ asset_id: id }) => id === shownInLightboxRef.current);

  const closeLightbox = () => {
    setProofMode(false);
    setLightboxOpen(false);
  };
  // The details of the photo shown: the grid's right pane, and the lightbox's.
  const shownInLightbox = show ? show.items[show.index] : currentItems[Math.max(lightboxIndex, 0)];
  const shownDetail = useShownDetail(workspace.detail, {
    assetId: lightboxOpen ? shownInLightbox?.asset_id : workspace.selectedAssetId,
    row: lightboxOpen ? shownInLightbox : itemById.get(workspace.selectedAssetId),
    isBesidePicture: lightboxOpen,
  });
  const editedFrom = useEditedFrom(shownDetail);
  // The photo before, where its details are still there: what is pressed beside it is for it.
  const besideIds = shownDetail && shownDetail.asset_id !== workspace.selectedAssetId ? [shownDetail.asset_id] : null;
  const inspectorProps = {
    onRequestAnnotation: runAnnotation,
    // Behind the lightbox the pane waits: what it asks of each photo (the look-alikes) would be
    // asked of those paged past.
    detail: lightboxOpen ? workspace.detail : shownDetail,
    // The gallery's row, not the detail: the player compares the two.
    onAudition: (assetId) => {
      const item = itemById.get(assetId);
      if (item) audioPlayer.current?.audition(item);
    },
    // The folder on disk the photo is in, opened as a place.
    onOpenFolder: api.has("listFolders") ? (path) => {
      goToGallery();
      clearPeopleGroupFilter();
      workspace.openFolder(path);
    } : undefined,
    onRatingChange: (rating) => applyRating(rating, { ids: besideIds }),
    onFlagChange: (flag) => applyFlag(flag, { ids: besideIds }),
    onDescriptionChange: (assetId, text) => workspace.setAssetDescription([assetId], text),
    onAnnotated: () => workspace.reloadDetail?.(),
    onReadText: canReadText ? recognizeText : undefined,
    onRemoveText: removeLocalText,
    readingText: !!textJob,
    onSelectAsset: selectRelatedAsset,
    onRelinked: () => workspace.refreshAll({ inPlace: true }),
    onRawSourceChanged: () => workspace.refreshAll({ inPlace: true }),
    rawLinks,
    onOpenPersonGroup: openPersonGroup,
    onPeopleChanged: () => workspace.reloadDetail?.(),
    onJumpToLocation: mapDrawer.jumpToAssetLocation,
    onLocationChanged: () => workspace.bumpCatalogRevision(),
    onSetLocation: canSetLocation ? photoLocation.open : undefined,
    onClearLocation: canSetLocation ? photoLocation.clear : undefined,
    pushToast,
    onTagFilter: (tag) => {
      if (!tag) return;
      workspace.setFilters(filtersWith(workspace.filters, "tag", tag));
      setShowFilters(true);
    },
    onColorFilter: (hex) => {
      if (!hex) return;
      workspace.setFilters(filtersWith(workspace.filters, "color", hex));
      setShowFilters(true);
    },
    editedFrom,
    onEdit: openEditor,
  };

  return (
    <div className="noise-overlay h-full overflow-hidden bg-app text-text" onPointerDownCapture={handleDetailPointerDown}>
      {api.platform === "win32" ? <WindowTitleBar /> : null}
      {showSetup ? (
        <FirstRunSetup
          theme={workspace.theme}
          setTheme={workspace.setTheme}
          settingsOpen={settingsOpen}
          onCreate={handleCreateCatalog}
          onOpen={handleOpenCatalog}
          onSample={handleOpenSampleCatalog}
          onSkip={() => setSetupComplete(true)}
        />
      ) : (
      <div ref={panesRef} className="relative grid h-full min-w-0 overflow-hidden" style={layoutStyle} data-drawer={compact ? (drawerOpen ? "open" : "closed") : undefined}>
        {compact ? (
          <div className="compact-scrim" data-testid="drawer-scrim" aria-hidden="true" onClick={closeDrawer} />
        ) : null}
        <Sidebar
          info={workspace.info}
          library={api.has("catalogHistory") ? { onSwitch: workspace.switchCatalog, onCreate: handleCreateCatalog, onOpen: workspace.openCatalog } : null}
          summary={workspace.summary}
          catalogKey={catalogKey}
          status={workspace.returning ? null : workspace.status}
          setStatus={(next) => {
            goToGallery();
            workspace.setStatusFilter(next);
          }}
          collections={workspace.collections}
          activeCollectionId={workspace.activeCollectionId}
          activeSmartCollectionId={workspace.activeSmartCollectionId}
          similarTo={workspace.similarTo || !!workspace.reference}
          onOpenSmartCollection={(collection) => {
            goToGallery();
            workspace.openSmartCollection(collection);
          }}
          onEditSmartCollection={(collection) => {
            goToGallery();
            workspace.editSmartCollection(collection);
          }}
          onSnapshotSmartCollection={snapshotSmartCollection}
          onSelectCollection={(id) => {
            goToGallery();
            clearPeopleGroupFilter();
            workspace.selectCollection(id);
          }}
          onCreateCollection={workspace.createCollection}
          onMoveCollection={workspace.moveCollection}
          onMoveCollections={workspace.moveCollections}
          onDeleteCollections={(ids) => deleteFolders(ids)}
          onReorderCollections={workspace.reorderCollections}
          reorderingCollections={workspace.reorderingCollections}
          onRenameCollection={workspace.renameCollection}
          onDeleteCollection={(id) => deleteFolders([id], { quiet: true })}
          onReadCollectionText={canReadText ? (collectionId) => recognizeText({ collectionId, includeDescendants: workspace.readIncludeDescendants() }) : undefined}
          onAnnotateCollection={(collectionId) => runAnnotation(null, { scope: "collection", collectionId, onlyMissing: true })}
          onTransferCollection={transferCollection}
          onExportPickList={exportCollectionList}
          onExportTree={onExportTree}
          onUnlinkRaws={rawLinks?.unlinkCollection}
          onAddToCollection={workspace.addToCollection}
          onMoveToCollection={workspace.moveToCollection}
          onImportInto={api.can("fileSystem") ? importIntoFolders : undefined}
          diskFolders={api.has("listFolders") ? diskFolders : null}
          activeFolderPath={workspace.activeFolderPath}
          wentBack={workspace.wentBack}
          onOpenDiskFolder={(path) => {
            goToGallery();
            clearPeopleGroupFilter();
            workspace.openFolder(path);
          }}
          onImportToFolders={api.can("fileSystem") ? (paths) => workspace.addImagesFromPaths(paths) : undefined}
          onImportFolder={api.can("fileSystem") ? () => workspace.addImages("folders") : undefined}
          targetFolderId={workspace.targetFolder?.collection_id || null}
          activeView={viewMode}
          peopleMode={viewMode === "people"}
          discoverMode={viewMode === "discover"}
          foldersMode={viewMode === "folders"}
          tagsMode={viewMode === "tags"}
          onOpenTags={() => openView("tags")}
          statsMode={viewMode === "stats"}
          onOpenStats={api.has("catalogStats") ? () => openView("stats") : undefined}
          onOpenDiscover={() => openView("discover")}
          onOpenView={openView}
          onOpenPeople={() => openView("people")}
          onOpenFolders={(tab) => { setManagerTab(tab || "collections"); openView("folders"); }}
        />

        <section
          data-testid="gallery-drop-zone"
          className="relative flex min-w-0 min-h-0 flex-col overflow-hidden bg-app"
          onDragStart={() => setDropActive(false)}
          onDragOver={viewMode === "assets" ? handleGalleryDragOver : undefined}
          onDragLeave={viewMode === "assets" ? handleGalleryDragLeave : undefined}
          onDrop={viewMode === "assets" ? handleGalleryDrop : undefined}
        >
          {compact ? (
            <button
              type="button"
              className="compact-menu"
              data-testid="drawer-open"
              aria-label={tNav("sidebar.open")}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerWanted(true)}
            >
              <Menu className="h-4 w-4" />
            </button>
          ) : null}
          {tour.shown && !tour.underway && !lightboxOpen && !editorItem && !settingsOpen && (
            <SampleTourSpotlight step={tour.step} layout={layoutItems} />
          )}
          {!noCatalog && isSampleCatalog ? (
            <SampleCatalogBanner
              onCreateOwn={handleCreateCatalog}
              onReset={handleResetSampleCatalog}
              busy={sampleBusy}
              galleryReady={galleryReady}
              touring={tour.shown}
              step={tour.step}
              setStep={tour.setStep}
            />
          ) : null}
          {analysisOffer.due && viewMode === "assets" && (
            <AnalysisOffer key={catalogPath} catalogPath={catalogPath} revision={workspace.catalogRevision}
              offer={analysisOffer} onAccount={() => openSettings("ai")} />
          )}
          {noCatalog ? (
            <WelcomeOverlay
              web={!!api.capabilities.web}
              compact={compact}
              onSetup={() => setSetupComplete(false)}
              onCreate={handleCreateCatalog}
              onOpen={workspace.openCatalog}
              onHistory={showCatalogHistory}
              onSample={handleOpenSampleCatalog}
              sampleBusy={sampleBusy}
            />
          ) : featureView ? (
            <featureView.View view={featureViewState} />
          ) : viewMode === "people" ? (
            <PeopleView
              people={peopleGroups}
              onOpenGroup={openPersonGroup}
              onOpenSettings={openSettings}
              catalogKey={catalogKey}
            />
          ) : viewMode === "discover" ? (
            <>
              <DiscoverView
                collections={workspace.collections}
                people={peopleGroups.groups}
                catalogRevision={workspace.catalogRevision}
                catalogKey={catalogKey}
                onOpen={openDiscoverTarget}
                onOpenPerson={openPersonGroup}
                onOpenFolders={() => { setManagerTab("collections"); openView("folders"); }}
              />
            </>
          ) : viewMode === "stats" ? (
            <StatsView catalogRevision={workspace.catalogRevision} onOpenGallery={openDiscoverTarget} />
          ) : viewMode === "tags" ? (
            <TagsView
              catalogRevision={workspace.catalogRevision}
              onOpenTag={(tag) => {
                goToGallery();
                workspace.setFilters(filtersWith(clearPeopleGroupFilter(), "tag", tag));
                setShowFilters(true);
              }}
              pushToast={pushToast}
            />
          ) : viewMode === "folders" && managerTab === "smart" ? (
            <SmartCollectionsPage
              collections={workspace.collections}
              tab={managerTab}
              onTab={setManagerTab}
              counts={managerCounts}
              onOpen={(collection) => { goToGallery(); workspace.openSmartCollection(collection); }}
              onEditRules={(collection) => { goToGallery(); workspace.editSmartCollection(collection); }}
              onRename={workspace.renameCollection}
              onDelete={(id) => deleteFolders([id], { quiet: true })}
              onSnapshot={snapshotSmartCollection}
              onExportPickList={exportCollectionList}
              onExportTree={onExportTree}
              onNew={newSmartCollection}
            />
          ) : viewMode === "folders" && managerTab === "folders" ? (
            <DiskFoldersManager
              diskFolders={api.has("listFolders") ? diskFolders : null}
              tabs={<ManagerTabs tab={managerTab} onTab={setManagerTab} counts={managerCounts} />}
              onOpen={(path) => { goToGallery(); clearPeopleGroupFilter(); workspace.openFolder(path); }}
              onImport={api.can("fileSystem") ? () => workspace.addImages("folders") : undefined}
            />
          ) : viewMode === "folders" ? (
            <FoldersView
              tabs={<ManagerTabs tab={managerTab} onTab={setManagerTab} counts={managerCounts} />}
              collections={workspace.collections}
              onOpenFolder={(id) => {
                goToGallery();
                clearPeopleGroupFilter();
                workspace.selectCollection(id);
              }}
              onCreateFolder={workspace.createCollection}
              onMoveFolders={workspace.moveCollections}
              onRenameFolder={workspace.renameCollection}
              onDeleteFolders={deleteFolders}
              onImportInto={api.can("fileSystem") ? importIntoFolders : undefined}
              onAnnotateFolders={(collectionId) => runAnnotation(null, { scope: "collection", collectionId, onlyMissing: true })}
              onTransferFolder={transferCollection}
              onExportPickList={exportCollectionList}
              onExportTree={onExportTree}
            />
          ) : (
            <>
              <Toolbar
                compact={compact}
                titleTrail={workspace.activeCollectionId
                  ? [...ancestorIds(workspace.collections, workspace.activeCollectionId).reverse(), workspace.activeCollectionId]
                    .map((id) => ({ id, name: workspace.collections.find((c) => c.collection_id === id)?.name || "" }))
                  : null}
                onOpenTrail={(id) => workspace.selectCollection(id)}
                title={galleryTitle}
                onReturnToSearch={workspace.returnToSearch ? returnToSearch : null}
                reference={workspace.reference}
                searchBox={{
                  query: workspace.query,
                  setQuery: workspace.setQuery,
                  onSubmit: workspace.searchNow,
                  image: imageSearch,
                  pictures,
                  canSearchImages,
                  reference: workspace.reference,
                  onClearReference: returnToSearch,
                  found: workspace.found,
                  onFindAsList: () => workspace.findAsList(),
                  onPickTag: (tag) => {
                    workspace.setQuery("");
                    workspace.setFilters(filtersWith(workspace.filters, "tag", tag));
                    setShowFilters(true);
                  },
                  onSetUp: () => openSettings("analysis"),
                  onOpen: canSearch && api.has("warmFind") ? () => { void api.warmFind().catch(() => {}); } : null,
                  onActive: setSearchActive,
                  onImageOver: () => setDropActive(false),
                }}
                onDeleteSelected={selectedIds.length ? () => void deleteAssets(shownTargetIds()) : null}
                sort={workspace.sort}
                searching={workspace.searching}
                inFolder={!!workspace.activeCollectionId}
                inDiskFolder={!!workspace.activeFolderPath}
                hasSubfolders={workspace.activeCollectionId
                  ? descendantIds(workspace.collections, workspace.activeCollectionId).length > 0
                  : !!workspace.activeFolderPath && diskFolders.hasChildren(workspace.activeFolderPath)}
                includeDescendants={workspace.includeDescendants}
                onToggleDescendants={workspace.setIncludeDescendants}
                setSort={workspace.setSort}
                refreshAll={() => workspace.refreshAll()}
                onAddProcessed={workspace.addImages}
                onAddSources={workspace.addSources}
                onRunImport={workspace.runImportPipeline}
                onRunEnrichment={workspace.runEnrichment}
                onRunPreviews={workspace.runPreviewGeneration}
                onAnnotateMissing={() => runAnnotation(null, { scope: "all", onlyMissing: true })}
                onAnnotateAll={() => runAnnotation(null, { scope: "all", onlyMissing: false })}
                displayMode={displayMode}
                setDisplayMode={(mode) => { setSmallSize(null); setDisplayMode(mode); }}
                regularSize={regularSize}
                thumbSize={thumbSize}
                setThumbSize={setThumbSize}
                onStepThumbSize={stepThumbSize}
                mapExpanded={mapExpanded}
                onToggleMap={mapDrawer.toggleMap}
                showFilters={filterBarVisible}
                onToggleFilters={() => setShowFilters((v) => !v)}
                filterCount={refinementCount({ filters: workspace.filters, query: workspace.query })}
                activityJobs={workspace.jobs}
                lastFinishedJob={workspace.lastFinishedJob}
                onCancelJob={workspace.cancelJob}
                onPauseJob={workspace.pauseJob}
                onResumeJob={workspace.resumeJob}
              />
              {filterBarVisible && (
                <FilterBar
                  facetValues={workspace.facetValues}
                  facetsReady={workspace.facetsReady}
                  filters={workspace.filters}
                  onChange={(next) => {
                    // A slider says that it moves before the filters change
                    // (useFilterDraft); what does change them ends the search itself.
                    if (typeof next === "function") imageSearch.cancel();
                    workspace.setFilters(next);
                  }}
                  searching={!!workspace.query.trim()}
                  onClear={workspace.clearRefinement}
                  personGroup={peopleGroup}
                  onPersonGroup={(group) => setPeopleGroup(group && { ...group, inFilterBar: true })}
                  facetScope={workspace.facetScope}
                  visit={workspace.visit}
                  folders={manualFolders}
                  onEditGroups={() => setFilterGroupsOpen(true)}
                  // A list of names goes back to the search box.
                  onEditNames={(names) => {
                    workspace.editNames(names);
                    focusSearch();
                  }}
                  smart={{
                    canSave: workspace.canSaveSmartCollection,
                    saving: workspace.savingSmartCollection,
                    dirty: workspace.smartCollectionDirty,
                    activeName: activeSmartCollection?.name || null,
                    onSave: async (name) => {
                      try {
                        await workspace.saveSmartCollection(name);
                        pushToast({ title: t("smartCollection.saved"), message: name, ttl: 4000 });
                      } catch (error) {
                        pushToast({ title: t("smartCollection.failed"), message: String(error?.message || error), tone: "error", ttl: 7000 });
                      }
                    },
                    editing: workspace.editingSmartCollection,
                    // Rewrites the open collection from what is showing: while
                    // viewing it narrows it to the refinement, while editing it
                    // saves the bar's conditions.
                    onNarrow: () => rewriteSmartCollection(),
                    onSaveEdit: () => rewriteSmartCollection(),
                    onCancelEdit: () => { if (activeSmartCollection) workspace.openSmartCollection(activeSmartCollection); },
                  }}
                />
              )}
              {filterGroupsOpen && (
                <FilterGroupsDialog
                  groups={workspace.filters?.any_of}
                  folders={manualFolders}
                  onClose={() => setFilterGroupsOpen(false)}
                  onApply={(groups) => {
                    setFilterGroupsOpen(false);
                    const next = { ...(workspace.filters || {}) };
                    if (groups.length) next.any_of = groups;
                    else delete next.any_of;
                    workspace.setFilters(next);
                  }}
                />
              )}
              <div
                ref={workspaceSplitRef}
                className="grid min-h-0 flex-1 overflow-hidden"
                data-testid="workspace-split"
                style={{
                  // min() keeps the gallery visible even if the window shrinks
                  // below the saved drawer height.
                  gridTemplateRows: mapExpanded
                    ? `min(${mapDrawer.mapHeight}px, calc(100% - ${GALLERY_MIN_HEIGHT + MAP_HANDLE_HEIGHT}px)) ${MAP_HANDLE_HEIGHT}px minmax(0, 1fr)`
                    : "0px 0px minmax(0, 1fr)",
                  transition:
                    mapDrawer.mapResizing || window.matchMedia("(prefers-reduced-motion: reduce)").matches
                      ? "none"
                      : "grid-template-rows 400ms cubic-bezier(0.45, 0, 0.55, 1)",
                }}
              >
                <MapDrawer
                  expanded={mapExpanded}
                  status={workspace.status}
                  collectionId={workspace.activeCollectionId}
                  includeDescendants={workspace.includeDescendants}
                  search={workspace.mapSearch.search}
                  filters={workspace.filters}
                  base={workspace.mapSearch.base}
                  catalogKey={workspace.info?.catalogPath || null}
                  refreshToken={workspace.catalogRevision}
                  onViewportChange={mapDrawer.handleViewportChange}
                  onSelectAsset={selectSingle}
                  flyTo={mapDrawer.mapFlyTo}
                  fitBounds={mapDrawer.mapFitBounds}
                />
                {mapExpanded ? (
                  <MapResizeHandle
                    mapHeight={mapDrawer.mapHeight}
                    onHeightChange={mapDrawer.setMapHeight}
                    onResizingChange={mapDrawer.setMapResizing}
                    minHeight={MAP_MIN_HEIGHT}
                    maxHeight={mapDrawer.maxMapHeight()}
                    defaultHeight={defaultMapHeight()}
                    label={tNav("map.resize")}
                  />
                ) : (
                  <div aria-hidden="true" />
                )}
                <div className="min-h-0 overflow-hidden">
                <Gallery
                  emptySearch={!currentItems.length && workspace.searchSettled && !workspace.found?.list ? {
                    query: workspace.query.trim(), place: galleryTitle, filtered: activeFilterCount(workspace.filters) > 0,
                    weaker: workspace.found?.showWeaker ? 0 : workspace.found?.weaker.length || 0,
                    onWeaker: workspace.showWeaker,
                    onClear: () => workspace.setQuery(""),
                    onWiden: workspace.searchAllAssets ? () => workspace.searchAllAssets(peopleGroup) : null,
                  } : null}
                  header={workspace.found?.list ? (
                    <PickListStrip key={workspace.query} found={workspace.found} folders={manualFolders} onApply={addPickList}
                      onDropCondition={workspace.dropCondition} pending={workspace.searchPending} onRetry={workspace.searchNow}
                      onRemove={workspace.dropName}
                      onSearchAll={workspace.inPlace && workspace.searchAllAssets ? () => workspace.searchAllAssets(peopleGroup) : null} />
                  ) : workspace.found && (workspace.searching || workspace.found.failed || workspace.found.stale) && !workspace.reference ? (
                    <SearchStrip
                      found={currentItems.length ? workspace.found : { ...workspace.found, weaker: [] }}
                      pending={workspace.searchPending}
                      prepared={workspace.found.pictures === "used" && semantic?.indexed < semantic?.total
                        ? { indexed: semantic.indexed, total: semantic.total } : null}
                      onDrop={workspace.dropCondition}
                      onShowWeaker={workspace.showWeaker}
                      onRetry={workspace.searchNow}
                      onSearchAll={currentItems.length && workspace.inPlace && workspace.searchAllAssets
                        ? () => workspace.searchAllAssets(peopleGroup) : null} />
                  ) : workspace.activeCollectionId && descendantIds(workspace.collections, workspace.activeCollectionId).length ? (
                    <SubcollectionStrip
                      collections={workspace.collections}
                      parentId={workspace.activeCollectionId}
                      onOpen={(id) => workspace.selectCollection(id)}
                      onAddPhotos={workspace.addToCollection}
                      onMovePhotos={(toId, assetIds) => workspace.moveToCollection(workspace.activeCollectionId, toId, assetIds)}
                    />
                  ) : null}
                  items={currentItems}
                  selectedAssetId={workspace.selectedAssetId}
                  revealAssetRequest={workspace.revealAssetRequest}
                  selectedAssetIds={selectedAssetIds}
                  onSelect={handleItemSelect}
                  onOpen={openLightboxForItem}
                  onSelectMany={handleSelectionGroup}
                  onContextSelect={handleContextSelect}
                  onClearSelection={clearSelection}
                  onPrepareDragSelection={prepareDragSelection}
                  onLayoutItemsChange={updateLayout}
                  loading={workspace.browserLoading || (!currentItems.length && workspace.searchPending)}
                  browserReady={workspace.browserReady}
                  loadingMore={workspace.browserLoadingMore}
                  hasMore={workspace.browserHasMore}
                  onLoadMore={workspace.loadMoreBrowser}
                  displayMode={displayMode}
                  thumbSize={compact ? COMPACT_THUMB_SIZE : thumbSize}
                  sort={workspace.gallerySort}
                  place={workspace.gridPlace}
                  catalog={workspace.info?.catalogPath}
                  onZoom={stepThumbSize}
                  touch={touch}
                  collections={workspace.collections}
                  activeCollectionId={workspace.activeCollectionId}
                  removeFromSubtree={!!workspace.activeCollectionId && workspace.removesFromSubtree(workspace.activeCollectionId)}
                  targetFolderId={workspace.targetFolder?.collection_id || null}
                  onAddToCollection={workspace.addToCollection}
                  onRemoveFromCollection={workspace.removeFromCollection}
                  onMoveToCollection={workspace.moveToCollection}
                  onDeleteFromCatalog={deleteAssets}
                  onDeleteFromDisk={deleteFromDisk}
                  onCopy={copyAssets}
                  onCopySmallImage={copySmallImage}
                  onCopyPath={(ids) => copyAssetField(ids, "path")}
                  onCopyName={(ids) => copyAssetField(ids, "name")}
                  onTransferFiles={transferAssets}
                  onExport={api.can("fileSystem") ? openPhotoExport : undefined}
                  onExportPickList={exportPickList}
                  rawLinks={rawLinks}
                  onReveal={showInFinder}
                  onRefreshFromDisk={refreshAssetsFromDisk}
                  onEnsureThumbnails={ensureThumbnails}
                  onCheckSources={workspace.checkSources}
                  onShownChange={workspace.noteShown}
                  importRunning={Boolean(workspace.importTask?.running)}
                  onEdit={openEditor}
                  onOpenWith={handleOpenWith}
                  editors={externalEditors}
                  onManageEditors={api.has("addEditor") ? () => openSettings("integrations") : undefined}
                  onCompare={handleCompare}
                  onSlideshow={canPlaySlideshow ? startSlideshow : undefined}
                  onCollage={handleCollage}
                  onReadText={canReadText ? recognizeText : undefined}
                  onAnnotate={(ids, opts) => runAnnotation(ids, opts)}
                  onFlag={(flag, ids) => applyFlag(flag, { ids })}
                  onAddTags={openTagDialog}
                  onSetLocation={canSetLocation ? photoLocation.open : undefined}
                  onRemoveTags={(ids) => openTagDialog(ids, "remove")}
                  onFindSimilar={api.has("findSimilar") ? findSimilar : undefined}
                  onShowInAllAssets={workspace.narrowed ? showInAllAssets : undefined}
                />
                </div>
              </div>
              {missingView && (currentItems.length || workspace.missingChecking) ? (
                <MissingFilesBar
                  selected={missingTargets().length}
                  busy={missingFiles.busy}
                  checking={workspace.missingChecking}
                  onRelink={currentItems.length && api.has("relinkFromFolder") ? () => missingFiles.relink(missingTargets()) : undefined}
                  onRemove={currentItems.length ? () => missingFiles.remove(missingTargets()) : undefined}
                />
              ) : null}
              {compact ? null : (
                <CollectionPockets collections={workspace.collections} activeCollectionId={workspace.activeCollectionId}
                  photoOf={(id) => itemById.get(id)} onAdd={workspace.dropIntoCollection} />
              )}
              {dropActive && (
                <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-app/85 backdrop-blur-sm">
                  <div className="rounded-xl border-2 border-dashed border-[rgb(var(--accent-color))] bg-chrome/90 px-8 py-6 text-center shadow-overlay">
                    <div className="text-[15px] font-medium text-text">{t("drop.title")}</div>
                    {/* The web shell takes photos, not folders (handleGalleryDrop). */}
                    <div className="mt-1 text-[12px] text-muted2">{t(api.can("fileSystem") ? "drop.subtitle" : "drop.subtitleWeb")}</div>
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {inspectorHidden ? null : featureView ? (
          <featureView.Inspector view={featureViewState} />
        ) : viewMode === "people" ? (
          <PeopleInspector
            people={peopleGroups}
            onOpenGroup={openPersonGroup}
            onCreateAlbum={createAlbumFromPerson}
            pushToast={pushToast}
          />
        ) : (
          <Inspector {...inspectorProps} />
        )}

        {!compact && <SidebarToggle />}
        {!compact && (
          <div
            data-value={workspace.sidebarWidth}
            onMouseDown={resizeSidebar}
            className="pane-resize-handle sidebar-resize absolute inset-y-0 z-20 w-3 -translate-x-1/2 cursor-col-resize"
            style={{ left: `${workspace.sidebarWidth}px` }}
          />
        )}

        {!inspectorHidden && (
          <div
            data-value={-workspace.inspectorWidth}
            onMouseDown={resizeInspector}
            className="pane-resize-handle absolute inset-y-0 z-20 w-3 translate-x-1/2 cursor-col-resize"
            style={{ right: `${workspace.inspectorWidth}px` }}
          />
        )}
      </div>
      )}

      <CornerCards>
        <JobDock inline jobs={dockedJobs(workspace.jobs, !!editorItem)} queuedNote={workspace.queuedImportNote} onCancel={workspace.cancelJob} onPause={workspace.pauseJob} onResume={workspace.resumeJob} />
        <ToastStack inline toasts={toasts} onDismiss={dismissToast} />
        {!api.isPackaged && <DevStaleNotice />}
      </CornerCards>
      <AudioPlayer key={activeCatalogPath} ref={audioPlayer} dark={lightboxOpen} />
      <Lightbox
        onAudition={(item) => audioPlayer.current?.audition(item)}
        open={lightboxOpen}
        items={featureView ? featureViewState.lightboxItems : show?.items ?? currentItems}
        currentIndex={featureView ? featureViewState.lightboxIndex : show?.index ?? Math.max(lightboxIndex, 0)}
        slideshow={show}
        deferDetail={paging.deferDetail}
        onStartSlideshow={canPlaySlideshow ? () => startSlideshow(selectedIds, workspace.selectedAssetId) : undefined}
        catalogKey={activeCatalogPath}
        proofMode={featureView ? false : proofMode}
        onToggleProof={featureView ? undefined : (() => setProofMode((current) => !current))}
        onEdit={featureView ? undefined : openEditor}
        touch={touch}
        sheet={phoneLayout.sheet}
        onPassOn={phoneLayout.phone ? async () => {
          const how = await passOn();
          if (how === "copied") pushToast({ title: t("passOn.copied"), message: t("passOn.copiedHint"), ttl: 6000 });
          else if (how === "failed") pushToast({ title: t("passOn.failed"), message: window.location.href, tone: "error", ttl: 12_000 });
        } : undefined}
        onLeave={editorOpening.drop}
        onClose={closeLightbox}
        closeRef={requestLightboxClose}
        onEscape={proofMode && !featureView ? () => setProofMode(false) : undefined}
        onIndexChange={featureView ? featureViewState.onLightboxIndexChange : show?.goTo ?? selectByIndex}
        // A feature view (stickers, discover) has a pane of its own kind.
        // What leads out of the lightbox (a tag's photos, the map) closes it.
        info={featureView ? null : (
          <Inspector
            {...inspectorProps}
            detail={shownDetail}
            variant="lightbox"
            onTagFilter={(tag) => { closeLightbox(); inspectorProps.onTagFilter(tag); }}
            onJumpToLocation={compact ? undefined : (assetId) => { closeLightbox(); mapDrawer.jumpToAssetLocation(assetId); }}
            onOpenFolder={inspectorProps.onOpenFolder ? (path) => { closeLightbox(); inspectorProps.onOpenFolder(path); } : undefined}
          />
        )}
        infoOpen={lightboxInfo}
        onToggleInfo={() => setLightboxInfo((current) => !current)}
        editedFrom={editedFrom}
      />
      {api.has("catalogSource") && <CatalogSources key={`sources:${activeCatalogPath}`} target={activeCatalogPath}
        onShow={() => setSettingsOpen(false)} onApplied={() => {
          invalidateTags();
          invalidateAnnotations();
          void workspace.refreshAll({ preserveView: true });
          void diskFolders.refresh();
        }} />}
      {api.has("catalogHistory") && <CatalogHistory current={catalogPath} onShow={() => setSettingsOpen(false)} onSwitch={workspace.switchCatalog} />}
      {labelRequest && labelRequest.catalogPath === activeCatalogPath && (
        <AnnotationConsent key={labelRequest.id} suspended={settingsOpen} request={labelRequest} onClose={dismissLabels} onConnect={(type) => openSettings("ai", type)}
          pokeJobs={workspace.pokeJobs} />
      )}
      <SettingsOverlay
        tagShortcuts={tagShortcuts}
        open={settingsOpen}
        initialTab={settingsTab}
        initialConnection={labelRequest ? connection : null}
        editors={externalEditors}
        onEditorsChange={setExternalEditors}
        onClose={() => { setSettingsOpen(false); setSettingsTab(null); setConnection(null); }}
        theme={workspace.theme}
        setTheme={workspace.setTheme}
        info={workspace.info}
        summary={workspace.summary}
        onSwitchCatalog={workspace.switchCatalog}
        rawSources={rawLinks ? { revision: workspace.catalogRevision, onAdd: workspace.addSources, onRemove: rawLinks.removeSource } : null}
      />
      {exportCollection && (
        <CollectionExportDialog collection={exportCollection} onClose={() => setExportCollection(null)} />
      )}
      {exportItems && (
        <ExportPhotosDialog items={exportItems.photos} onClose={() => setExportItems(null)} pushToast={pushToast} />
      )}
      {tagDialog && (
        <TagBatchDialog
          assetIds={tagDialog.ids}
          count={tagDialog.ids.length}
          mode={tagDialog.mode}
          onApply={applyBatchTags}
          onClose={() => setTagDialog(null)}
        />
      )}
      {photoLocation.assetIds && (
        <LocationDialog
          assetIds={photoLocation.assetIds}
          onPlace={(place, options) => photoLocation.place(photoLocation.assetIds, place, options)}
          onClear={() => photoLocation.clear(photoLocation.assetIds)}
          onClose={photoLocation.close}
        />
      )}
      {jump && (
        <QuickJump
          ready={workspace.catalogRevision > 0}
          collections={workspace.collections}
          folders={diskFolders.folders}
          summary={workspace.summary}
          gallery={viewMode === "assets"}
          onChoose={chooseJump}
          onClose={() => {
            setJump(null);
            jumpOrigin.current?.focus?.({ preventScroll: true });
          }}
        />
      )}
      <ConfirmHost />
      <EditorOverlay
        open={!!editorItem}
        item={editorItem}
        source={editorOpening.editing?.source}
        recipe={editorOpening.editing?.recipe}
        collections={workspace.collections}
        sourceCollectionId={editorSourceId}
        onAddToCollection={workspace.addToCollection}
        catalogKey={activeCatalogPath}
        followedRepaint={followedRepaintRef}
        onRepaintStarted={({ jobId }) => workspace.pokeJobs({ jobId, jobType: "ai_repaint" })}
        repaintingAssetId={workspace.jobs.find((job) => job.jobType === "ai_repaint")?.origin?.assetId ?? null}
        onClose={() => setEditorItem(null)}
        pushToast={pushToast}
        onSaveComplete={async (savePath, notice) => {
          // preserveView keeps the user's selection and scroll depth; without it
          // the refresh only refetches page 1 and selection jumps to the first asset.
          await workspace.refreshAll?.({ preserveView: true });
          // Overwritten: a photo the Inspector shows may not be in the grid
          // (a version of one), which is all the refresh compares it with.
          if (savePath && savePath === workspace.detail?.image_path) workspace.refreshShownDetail?.();
          if (savePath) {
            pushToast({
              key: "saved",
              title: notice?.title ?? t("saved"),
              message: notice?.message ?? toastPathLabel(savePath),
              ttl: 20_000,
              actions: api.has("revealPath") ? [{
                label: t("showInFinder"),
                primary: true,
                onClick: () => api.revealPath(savePath),
              }] : [],
            });
          }
        }}
      />
      {compareState && (
        <GalleryCompare
          items={compareState.items}
          catalogKey={activeCatalogPath}
          layout={compareState.layout}
          onClose={() => setCompareState(null)}
          onLayoutChange={(layout) => setCompareState((s) => s ? { ...s, layout } : s)}
        />
      )}
      <CollageOverlay
        open={!!collageItems}
        items={collageItems}
        catalogKey={activeCatalogPath}
        collections={workspace.collections}
        summary={workspace.summary}
        sourceCollectionId={collageSourceId}
        onAddToCollection={workspace.addToCollection}
        onClose={() => setCollageItems(null)}
        pushToast={pushToast}
        onExportComplete={async (savePath) => {
          await workspace.refreshAll?.({ inPlace: true });
          if (savePath) {
            pushToast({
              key: "collage-exported",
              title: t("collageExported"),
              message: toastPathLabel(savePath),
              ttl: 20_000,
              actions: api.has("revealPath") ? [{
                label: t("showInFinder"),
                primary: true,
                onClick: () => api.revealPath(savePath),
              }] : [],
            });
          }
        }}
      />
      {!api.isPackaged && <DesignSystemPanel />}
    </div>
  );
}
