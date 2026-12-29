import { useLayoutEffect, useEffect, useMemo, useRef, useState, useCallback } from "react";
import { LoaderCircle, Images, SearchX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui";
import { addRepair, dropHealthyRepairs, staleSourceRepairs, thumbnailNeeds } from "./galleryRepair";
import GalleryCard from "./GalleryCard";
import ContactSheet from "./ContactSheet";
import { contactLayout, groupRuns } from "./contactLayout";
import { startGalleryDrag, endGalleryDrag } from "./galleryDrag";
import { useGalleryZoom } from "./useGalleryZoom";
import { sidebarSlide } from "./sidebarSlide";
import { useSidebarReflow } from "./useSidebarReflow";
import ContextMenu from "./GalleryContextMenu";
import { CAPTION_HEIGHT, VIEW_PADDING, buildGalleryGridLayout, buildJustifiedGalleryLayout, buildTileLayout, buildWaterfallLayout, stackSections } from "./galleryLayout";

const OVERSCAN_PX = 800;
const LAYOUTS = { grid: buildGalleryGridLayout, tiles: buildTileLayout, justified: buildJustifiedGalleryLayout, waterfall: buildWaterfallLayout };
// How long the cards on screen hold still before their originals are asked about.
const SOURCE_CHECK_DELAY_MS = 250;

export default function Gallery({
  items,
  selectedAssetId,
  revealAssetRequest,
  selectedAssetIds,
  onSelect,
  onOpen,
  onSelectMany,
  onContextSelect,
  onClearSelection,
  onPrepareDragSelection,
  onLayoutItemsChange,
  loading,
  browserReady,
  loadingMore,
  hasMore,
  onLoadMore,
  // Shown above the photos, scrolling with them (SubcollectionStrip).
  header = null,
  // The items in runs ([{ key, items, foot }], together all of `items`), each
  // under a line of its own: renderSection(key, "head" | "foot"). The contact
  // sheet shows the photos alone.
  sections = null,
  renderSection,
  emptySearch = null,
  displayMode,
  thumbSize,
  sort,
  catalog,
  onZoom,
  collections,
  activeCollectionId,
  // Removing takes the photos out of the collections under it too (it shows theirs).
  removeFromSubtree = false,
  targetFolderId = null,
  onAddToCollection,
  onRemoveFromCollection,
  // (fromId, toId, assetIds): out of the collection on screen into another.
  onMoveToCollection,
  onDeleteFromCatalog,
  onDeleteFromDisk,
  onCopy,
  onCopySmallImage,
  onCopyPath,
  onCopyName,
  // (assetIds, "copy" | "move"): Copy Files To… / Move Files To… (hooks/useCollectionTransfer.js).
  onTransferFiles,
  onExport,
  onExportPickList,
  // (assetIds): Reveal in Finder.
  onReveal,
  onRefreshFromDisk,
  onEnsureThumbnails,
  // (assetIds): ask whether the originals of these cards are there now
  // (useWorkspace.checkSources); browse answered from the catalog alone.
  onCheckSources,
  // (assetIds): the cards on screen and the overscan around them, as they
  // change (useWorkspace.noteShown: where the refresh during an import asks
  // for whole rows).
  onShownChange,
  importRunning = false,
  onEdit,
  onOpenWith,
  onManageEditors,
  editors,
  onCompare,
  onSlideshow,
  onCollage,
  onAnnotate,
  onReadText,
  onFlag,
  onAddTags,
  onSetLocation,
  onRemoveTags,
  // Fingers (usePhoneLayout): a tap opens the photo, so nothing is selected,
  // dragged out or asked about by holding it.
  touch = false,
  // Only passed when the grid shows less than the whole library.
  onShowInAllAssets,
  rawLinks,
  // Only passed where the look-alike index can answer (the desktop app).
  onFindSimilar,
}) {
  const { t } = useTranslation("nav");
  const containerRef = useRef(null);
  const contentRef = useRef(null);
  const measureRef = useRef(null);
  const measured = useRef(false);
  const scrollRafRef = useRef(0);
  const [contextMenu, setContextMenu] = useState(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  // CardContent is memoized; parent callbacks change identity every render
  // (inline closures in App), so route them through a ref behind stable
  // wrappers — otherwise the memo never bails and every poll tick re-renders
  // every visible card.
  const cardHandlersRef = useRef({});
  cardHandlersRef.current = { onSelect: touch ? onOpen : onSelect, onOpen, onPrepareDragSelection, openContextMenu };
  const stableOnSelect = useCallback((id, event) => cardHandlersRef.current.onSelect?.(id, event), []);
  const stableOnOpen = useCallback((id) => cardHandlersRef.current.onOpen?.(id), []);
  const stableOnPrepareDrag = useCallback((id) => cardHandlersRef.current.onPrepareDragSelection?.(id), []);
  const stableOnContextMenu = useCallback((event, item) => cardHandlersRef.current.openContextMenu?.(event, item), []);

  // On-demand repair: when a preview <img> fails, re-read the source metadata
  // and regenerate its preview, then cache-bust the src. This uses the same
  // full refresh path as the context menu so an early 0-byte import also heals
  // its missing dimensions. Two attempts per asset tolerate one transient
  // startup/protocol error while still preventing an endless repair loop.
  // The budget is per REASON: the stale-metadata pass below re-queues the same
  // assets on every `items` change until its refresh lands, and when it shared
  // one counter with <img> errors it spent that budget during startup — a
  // thumbnail that broke afterwards could then never heal.
  const [previewBust, setPreviewBust] = useState({}); // asset_id -> cache-bust token
  const previewRegenRef = useRef({ attempts: new Map(), pending: new Map(), timer: null });
  // Vite Fast Refresh preserves useRef values. Migrate the pre-refactor shape
  // (`attempted: Set`) in place so a Gallery HMR does not require restarting
  // Electron and cannot crash on `attempts.get(...)`.
  if (!(previewRegenRef.current?.attempts instanceof Map)) {
    const previous = previewRegenRef.current || {};
    const attempts = new Map(
      previous.attempted instanceof Set
        ? [...previous.attempted].map((assetId) => [assetId, 1])
        : [],
    );
    previewRegenRef.current = {
      attempts,
      pending: previous.pending instanceof Map ? previous.pending : new Map(),
      timer: previous.timer || null,
    };
  }
  const flushPreviewRegen = useCallback(async () => {
    const st = previewRegenRef.current;
    st.timer = null;
    if (!st.pending.size) return;
    const batch = new Map(st.pending); // asset_id -> why
    st.pending.clear();
    const repaired = await onRefreshFromDisk?.([...batch.keys()], { silent: true });
    if (!repaired) return;
    setPreviewBust((cur) => {
      const next = { ...cur };
      const token = Date.now();
      for (const id of batch.keys()) next[id] = token;
      return next;
    });
  }, [onRefreshFromDisk]);
  const queueAssetRepair = useCallback((item, reason = "preview-error") => {
    const st = previewRegenRef.current;
    const id = item?.asset_id;
    if (!id || !(item.image_path || item.preview_path)) return;
    const budgetKey = `${reason}:${id}`;
    const attempts = st.attempts.get(budgetKey) || 0;
    if (attempts >= 2) return;
    st.attempts.set(budgetKey, attempts + 1);
    addRepair(st.pending, id, reason);
    if (st.timer) clearTimeout(st.timer);
    st.timer = setTimeout(flushPreviewRegen, 400); // batch a page's failures
  }, [flushPreviewRegen]);
  const stableOnPreviewError = queueAssetRepair;
  // The thumbnail loaded: hand the asset its repair budget back, so a preview
  // that breaks later in the session is treated as a new failure.
  const stableOnPreviewLoaded = useCallback((item) => {
    if (item?.asset_id) previewRegenRef.current.attempts.delete(`preview-error:${item.asset_id}`);
  }, []);

  // A partial Lightroom overwrite can still produce a valid JPEG preview, so
  // the browser never emits an image error. The browse response compares the
  // live source stat with the catalog; missing metadata is another legacy
  // signal. Repair either case as soon as the card enters the loaded page.
  useEffect(() => {
    const st = previewRegenRef.current;
    const { stale, healthyIds } = staleSourceRepairs(items);
    for (const item of stale) queueAssetRepair(item, "stale-source");
    // Healthy again: return the budget, or a second bout of staleness later
    // in the session (an external edit, a partial re-export) is refused.
    for (const id of healthyIds) st.attempts.delete(`stale-source:${id}`);
    dropHealthyRepairs(st.pending, healthyIds);
  }, [items, queueAssetRepair]);

  // Thumbnails that are missing, not broken (an import cancelled before its
  // thumbnail pass, a thumbnail that failed): made where missing, in the
  // background. Not while an import runs: its own pass is on the way. This
  // runs when a browse lands, never when the import ends, so it sees what the
  // import made. Two passes an asset, as for the repairs above; one put off
  // for an import the window had not heard of yet (ipc/browse.js) is none.
  const thumbnailsRef = useRef({ attempts: new Map(), inFlight: new Set() });
  const importRunningRef = useRef(importRunning);
  importRunningRef.current = importRunning;
  const ensureThumbnailsRef = useRef(onEnsureThumbnails);
  ensureThumbnailsRef.current = onEnsureThumbnails;
  useEffect(() => {
    const { attempts, inFlight } = thumbnailsRef.current;
    const { awaitingIds, settledIds } = thumbnailNeeds(items);
    for (const id of settledIds) attempts.delete(id);
    if (importRunningRef.current) return;
    const ids = awaitingIds.filter((id) => !inFlight.has(id) && (attempts.get(id) || 0) < 2);
    if (!ids.length) return;
    for (const id of ids) {
      attempts.set(id, (attempts.get(id) || 0) + 1);
      inFlight.add(id);
    }
    void Promise.resolve(ensureThumbnailsRef.current?.(ids))
      .then((outcome) => {
        if (outcome?.importing) for (const id of ids) attempts.set(id, Math.max(0, (attempts.get(id) || 0) - 1));
      })
      .finally(() => { for (const id of ids) inFlight.delete(id); });
  }, [items]);

  const refreshFromDisk = useCallback(async (assetIds) => {
    const result = await onRefreshFromDisk?.(assetIds);
    if (!result) return;
    const token = Date.now();
    setPreviewBust((current) => {
      const next = { ...current };
      for (const assetId of assetIds || []) next[assetId] = token;
      return next;
    });
  }, [onRefreshFromDisk]);

  // `gained`: the width that comes from hiding the sidebar (galleryLayout.js).
  // `sheet`: the contact sheet's canvas while the pane is still on its way.
  const [{ width: containerWidth, gained, sheet = 0 }, setPane] = useState({ width: 0, gained: 0 });
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [marquee, setMarquee] = useState(null);
  // The header sits above the content box: the layouts' tops are measured
  // from the content box, so the scroll position is taken less its height.
  const headerRef = useRef(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  useEffect(() => {
    const element = headerRef.current;
    if (!element) { setHeaderHeight(0); return undefined; }
    const measure = () => setHeaderHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [!!header, items.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  // The floating toolbar and filter bar change the actual top padding.
  // Paint through the scroll-edge fade, but keep labels below the controls.
  const [insets, setInsets] = useState({ top: 0, bottom: 0 });
  const contentScrollTop = Math.max(0, scrollTop - headerHeight - insets.top);
  const selectionBaseRef = useRef([]);
  const selectedIdSet = useMemo(() => new Set(selectedAssetIds || []), [selectedAssetIds]);
  const dense = thumbSize < 120;
  const isTileMode = !dense && displayMode === "tiles";

  function openContextMenu(event, item) {
    event.preventDefault();
    event.stopPropagation();
    if (touch) return;
    const contextAssetIds = selectedIdSet.has(item.asset_id)
      ? selectedAssetIds
      : [item.asset_id];
    onContextSelect?.(item.asset_id);
    const hasAudio = item.asset_type === "audio" || (contextAssetIds.length > 1
      && items.some((entry) => entry.asset_type === "audio" && selectedIdSet.has(entry.asset_id)));
    const hasImage = item.asset_type === "image" || (contextAssetIds.length > 1
      && items.some((entry) => entry.asset_type === "image" && selectedIdSet.has(entry.asset_id)));
    const hasPhoto = hasImage || item.asset_type === "raw" || (contextAssetIds.length > 1
      && items.some((entry) => entry.asset_type === "raw" && selectedIdSet.has(entry.asset_id)));
    setContextMenu({ x: event.clientX, y: event.clientY, item, assetIds: contextAssetIds, hasAudio, hasImage, hasPhoto });
  }

  useEffect(() => {
    if (!containerRef.current) return undefined;
    const element = containerRef.current;
    const update = () => {
      // The pane's width changes with every frame of the sidebar's motion;
      // only the one it ends on is laid out (useSidebarReflow).
      if (sidebarSlide.moving() && measured.current) return;
      measured.current = true;
      const style = getComputedStyle(element);
      const top = parseFloat(style.paddingTop);
      const bottom = parseFloat(style.paddingBottom);
      setInsets((last) => last.top === top && last.bottom === bottom ? last : { top, bottom });
      const next = { width: element.clientWidth, gained: sidebarSlide.gained() };
      setPane((last) => last.width === next.width && last.gained === next.gained && !last.sheet ? last : next);
      setViewportHeight(element.clientHeight);
      setScrollTop(element.scrollTop);
    };
    measureRef.current = update;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [displayMode, loading, items.length]);

  useEffect(() => {
    const element = containerRef.current;
    if (dense || !element || !hasMore || loading || loadingMore) return;
    const preloadThreshold = Math.max(element.clientHeight * 5, 4000);
    const remaining = element.scrollHeight - (element.scrollTop + element.clientHeight);
    if (remaining <= preloadThreshold) {
      void onLoadMore?.();
    }
  }, [dense, items.length, hasMore, loading, loadingMore, onLoadMore, scrollTop]);

  useEffect(
    () => () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    },
    [],
  );

  function handleScroll(event) {
    const element = event.currentTarget;
    if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    scrollRafRef.current = requestAnimationFrame(() => {
      setScrollTop(element.scrollTop);
      setViewportHeight(element.clientHeight);
    });
    if (dense || !hasMore || loading || loadingMore) return;
    const preloadThreshold = Math.max(element.clientHeight * 5, 4000);
    if (element.scrollTop + element.clientHeight >= element.scrollHeight - preloadThreshold) {
      void onLoadMore?.();
    }
  }

  function layOut(width, extra) {
    const build = (some) => LAYOUTS[displayMode](some, width, thumbSize, extra);
    return sections ? stackSections(sections, build) : build(items);
  }

  // One layout at a time. Every size uses these same positions for
  // navigation, marquee, scroll anchoring and drawing.
  const runs = useMemo(() => dense ? groupRuns(items, sort) : null, [dense, items, sort]);
  const layout = useMemo(() => {
    if (!containerWidth) return null;
    if (dense) return contactLayout(items, containerWidth, viewportHeight - insets.top - insets.bottom, thumbSize, sort, runs);
    return layOut(containerWidth, gained);
  }, [dense, displayMode, containerWidth, gained, viewportHeight, insets.top, insets.bottom, items, sections, thumbSize, sort, runs]); // eslint-disable-line react-hooks/exhaustive-deps
  const layoutItems = useMemo(() => (layout?.positions || []).map((entry, index) => ({
    assetId: entry.item.asset_id, imagePath: entry.item.image_path, index, left: entry.left,
    top: entry.top, width: entry.width, height: (entry.height ?? entry.imgHeight) + (entry.captionHeight ?? CAPTION_HEIGHT),
  })), [layout]);

  useEffect(() => {
    onLayoutItemsChange?.(layoutItems, layout?.fit);
  }, [layoutItems, layout?.fit, onLayoutItemsChange]);

  const totalHeight = Math.ceil(layout?.totalHeight ?? layout?.containerHeight ?? 0);
  const visibleItems = useMemo(() => {
    const pad = dense ? 0 : OVERSCAN_PX;
    return (layout?.positions || []).filter((entry) =>
      entry.top + (entry.height ?? entry.imgHeight) + (entry.captionHeight ?? CAPTION_HEIGHT) >= contentScrollTop - pad
      && entry.top <= contentScrollTop + viewportHeight + pad);
  }, [layout, contentScrollTop, viewportHeight, dense]);

  const tiles = useRef(null);
  const hitBoxes = useRef(null);
  function hit({ x, y }) {
    return (hitBoxes.current || visibleItems).find((e) =>
      x >= e.left && x < e.left + e.width && y >= e.top && y < e.top + (e.height ?? e.imgHeight))?.item;
  }
  const transition = useGalleryZoom({ containerRef, contentRef, layout, thumbSize, onZoom,
    // The contact sheet draws its own way to the width without a sidebar.
    displayMode: dense ? `${displayMode} ${gained}` : displayMode,
    scrollTop, setScrollTop, headerHeight, viewportHeight, selectedAssetId, hit, getContentPoint });
  useSidebarReflow({ containerRef, contentRef, layout, entries: visibleItems, gained, headerHeight, insets,
    viewportHeight, dense, measure: () => measureRef.current?.(),
    onSheet: () => {
      const width = containerWidth - gained + sidebarSlide.gained();
      setPane({ width, gained: sidebarSlide.gained(), sheet: Math.max(width, containerWidth) });
    },
    layoutAt: (width) => layOut(containerWidth - gained + width, width) });

  const prevSelectedRef = useRef(null);
  const handledRevealRef = useRef(null);
  useLayoutEffect(() => {
    const explicitReveal = revealAssetRequest?.assetId === selectedAssetId
      && handledRevealRef.current !== revealAssetRequest;
    if (prevSelectedRef.current === selectedAssetId && !explicitReveal) {
      if (layoutItems.some((item) => item.assetId === selectedAssetId)) return;
      prevSelectedRef.current = null;
    }
    if (!selectedAssetId) { prevSelectedRef.current = null; return; }
    if (!containerRef.current) return;
    // "Show in All Assets" centres the photo even when it is already in view:
    // the point is to see what comes before and after it.
    const center = explicitReveal && !!revealAssetRequest.center;
    const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(selectedAssetId) : selectedAssetId;
    const element = containerRef.current.querySelector(`[data-asset-id="${escaped}"]`);
    if (element instanceof HTMLElement && !center) {
      prevSelectedRef.current = selectedAssetId;
      handledRevealRef.current = revealAssetRequest;
      element.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }

    const target = layoutItems.find((item) => item.assetId === selectedAssetId);
    if (!target) return;
    // Mark handled only once the target exists. Selecting an unloaded version
    // comes before its page/layout; retry when that layout arrives.
    prevSelectedRef.current = selectedAssetId;
    handledRevealRef.current = revealAssetRequest;

    const viewportTop = containerRef.current.scrollTop - headerHeight;
    const viewportBottom = viewportTop + containerRef.current.clientHeight - insets.top;
    const targetTop = target.top;
    const targetBottom = target.top + target.height;
    if (!center && targetTop >= viewportTop && targetBottom <= viewportBottom) return;

    const nextScrollTop = Math.max(0, headerHeight + targetTop - Math.max(24, (containerRef.current.clientHeight - target.height) / 2));
    // A jump into a different grid has nothing to animate from, and a smooth
    // scroll across thousands of rows would load every thumbnail on the way.
    containerRef.current.scrollTo({ top: nextScrollTop, behavior: center || dense ? "auto" : "smooth" });
  }, [selectedAssetId, layoutItems, revealAssetRequest, headerHeight, insets.top, dense]);

  const pressed = useRef(null);
  const contactEvents = dense ? {
    draggable: true,
    onClick(event) {
      const item = hit(getContentPoint(event.clientX, event.clientY));
      if (item && pressed.current === item.asset_id) onSelect(item.asset_id, event);
    },
    onDoubleClick(event) {
      const item = hit(getContentPoint(event.clientX, event.clientY));
      if (item && pressed.current === item.asset_id) onOpen(item.asset_id);
    },
    onContextMenu(event) {
      const item = hit(getContentPoint(event.clientX, event.clientY));
      if (item) openContextMenu(event, item);
    },
    onDragStart(event) {
      const source = visibleItems.find((e) => e.item.asset_id === pressed.current);
      pressed.current = null;
      if (source) startGalleryDrag(event, source.item, onPrepareDragSelection);
      else event.preventDefault();
    },
    onDragEnd: endGalleryDrag,
  } : {};

  const fit = displayMode === "justified" ? "contain" : "cover";

  // The cards on screen (and the overscan around them): once the set has held
  // still for a moment, ask whether their originals are there. A missing file
  // is marked as its card scrolls into view, without browse having to stat
  // every row it returns (a network round trip each on a NAS). Asked again
  // when a browse lands too; cards with a fresh answer aren't (useWorkspace).
  const checkSourcesRef = useRef(onCheckSources);
  checkSourcesRef.current = onCheckSources;
  const shownIdsKey = dense ? "" : visibleItems.map((entry) => entry.item.asset_id).join("\n");
  useEffect(() => {
    if (!shownIdsKey) return undefined;
    const timer = setTimeout(() => { void checkSourcesRef.current?.(shownIdsKey.split("\n")); }, SOURCE_CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [shownIdsKey, items]);
  const shownChangeRef = useRef(onShownChange);
  shownChangeRef.current = onShownChange;
  useEffect(() => {
    shownChangeRef.current?.(shownIdsKey ? shownIdsKey.split("\n") : []);
  }, [shownIdsKey, loading]);

  // Marquee and layout boxes are positioned inside the content div, which sits
  // inside the scroller's padding — measure from it, not the scroller, or the
  // box starts a padding-width away from the pointer. Its rect already moves
  // with the scroll position.
  function getContentPoint(clientX, clientY) {
    const content = contentRef.current;
    if (!content) return { x: 0, y: 0 };
    const rect = content.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  useEffect(() => {
    if (!marquee) return undefined;

    function updateSelection(nextMarquee) {
      const left = Math.min(nextMarquee.originX, nextMarquee.currentX);
      const top = Math.min(nextMarquee.originY, nextMarquee.currentY);
      const right = Math.max(nextMarquee.originX, nextMarquee.currentX);
      const bottom = Math.max(nextMarquee.originY, nextMarquee.currentY);
      const intersected = layoutItems
        .filter((item) => item.left < right && item.left + item.width > left && item.top < bottom && item.top + item.height > top)
        .sort((a, b) => a.index - b.index)
        .map((item) => item.assetId);
      const nextIds = nextMarquee.additive
        ? Array.from(new Set([...selectionBaseRef.current, ...intersected]))
        : intersected;
      const primaryId = intersected[intersected.length - 1] || (nextMarquee.additive ? selectedAssetId : null);
      onSelectMany?.(nextIds, primaryId, nextMarquee.anchorId || primaryId);
    }

    function handlePointerMove(event) {
      if (!marquee) return;
      const point = getContentPoint(event.clientX, event.clientY);
      const moved =
        marquee.moved ||
        Math.abs(point.x - marquee.originX) > 4 ||
        Math.abs(point.y - marquee.originY) > 4;
      const nextMarquee = { ...marquee, currentX: point.x, currentY: point.y, moved };
      setMarquee(nextMarquee);
      updateSelection(nextMarquee);
    }

    function handlePointerUp() {
      if (!marquee) return;
      if (!marquee.moved && !marquee.additive) {
        onClearSelection?.();
      }
      setMarquee(null);
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [layoutItems, marquee, onClearSelection, onSelectMany, selectedAssetId]);

  // Show spinner only when there's truly nothing to render. If `items` already
  // has cached data (e.g. switching back to a previously-loaded status), keep
  // showing it and let the new data swap in seamlessly — avoids the
  // grid → spinner → grid double-flicker when navigating between views.
  if (!items.length && (loading || !browserReady)) {
    return (
      <div className="flex h-full items-center justify-center text-muted">
        <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
        <span className="text-[13px]">{t("gallery.loading")}</span>
      </div>
    );
  }
  if (!items.length && emptySearch) {
    const { query, place, filtered, busy, onClear, onWiden, onPictures } = emptySearch;
    return (
      <div data-testid="gallery-scroll" className="flex h-full flex-col overflow-y-auto bg-app p-2">
        {header && <div ref={headerRef}>{header}</div>}
        <div data-testid="gallery-empty-search" className="my-auto flex shrink-0 flex-col items-center px-4 py-6 text-center">
          {busy
            ? <LoaderCircle aria-hidden="true" className="mb-3 h-7 w-7 animate-spin text-muted2 stroke-[1.5]" />
            : <SearchX aria-hidden="true" className="mb-3 h-7 w-7 text-muted2 stroke-[1.5]" />}
          <div role="status" className="max-w-full">
            <div className="line-clamp-2 break-words text-[13px] font-semibold text-text" title={query}>{t(busy ? "search.looking" : "gallery.noSearchResults", { query })}</div>
            <div className="mt-1 truncate text-[12px] text-muted" title={place}>{filtered ? t("gallery.filteredPlace", { place }) : place}</div>
          </div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button onClick={onClear}>{t("gallery.clearSearch")}</Button>
            {onWiden && <Button variant={onPictures ? "secondary" : "primary"} onClick={onWiden}>{t("gallery.searchAll")}</Button>}
            {onPictures && <Button variant="primary" data-testid="empty-search-pictures" onClick={onPictures}>{t("search.inPictures")}<kbd aria-hidden="true" className="ml-1.5 opacity-70">⏎</kbd></Button>}
          </div>
        </div>
      </div>
    );
  }
  if (!items.length && header) {
    // A collection holding only collections: they still show, the note below.
    return (
      <div data-testid="gallery-scroll" className="h-full overflow-y-auto bg-app px-2 py-2">
        <div ref={headerRef}>{header}</div>
        <div data-testid="gallery-empty-here" className="px-1 py-6 text-[12px] text-muted2">{t("gallery.noPhotosHere")}</div>
      </div>
    );
  }
  if (!items.length) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6">
        <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-dashed border-border bg-chrome/50">
          <Images className="h-6 w-6 text-muted2 stroke-[1.5]" />
        </div>
        <div className="text-[13px] text-muted">{t("gallery.noAssets")}</div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      onPointerDown={(event) => {
        // A finger on the empty space scrolls; its press is never released here.
        if (event.button !== 0 || (touch && event.pointerType === "touch")) return;
        // React portals (the context menu) bubble events through the React tree,
        // not the DOM tree — so a click inside the portaled menu would otherwise
        // reach here and start a marquee that clears the selection on pointerup.
        // Ignore any pointerdown whose real DOM target is outside this container.
        if (containerRef.current && event.target instanceof Node && !containerRef.current.contains(event.target)) {
          return;
        }
        if (event.target instanceof Element && event.target.closest("[data-gallery-item='true']")) {
          return;
        }
        const point = getContentPoint(event.clientX, event.clientY);
        if (dense) {
          pressed.current = hit(point)?.asset_id;
          if (pressed.current || event.target.closest("[data-group-labels]")) return;
        }
        const additive = event.metaKey || event.ctrlKey;
        selectionBaseRef.current = additive ? selectedAssetIds || [] : [];
        setMarquee({
          originX: point.x,
          originY: point.y,
          currentX: point.x,
          currentY: point.y,
          moved: false,
          additive,
          anchorId: selectedAssetId || selectedAssetIds?.[0] || null,
        });
      }}
      data-testid="gallery-scroll"
      data-size={thumbSize} data-count={items.length} data-selected-count={selectedAssetIds.length}
      data-primary={selectedAssetId}
      className={`h-full select-none overflow-x-hidden overflow-y-auto bg-app ${isTileMode ? "px-0 py-0" : "px-2 py-2"}`}
      style={{ scrollbarGutter: "stable" }}
    >
      {header && <div ref={headerRef} onPointerDown={(event) => event.stopPropagation()}>{header}</div>}
      <div ref={contentRef} className="relative" style={{ height: totalHeight }} {...contactEvents}>
        {dense && layout ? (
          <ContactSheet layout={layout} entries={visibleItems} width={(sheet || containerWidth) - 2 * VIEW_PADDING} height={Math.max(0, Math.min(totalHeight - contentScrollTop, viewportHeight))}
            offset={scrollTop - headerHeight} inset={insets.top}
            scroll={contentScrollTop} selected={selectedIdSet} primary={selectedAssetId} catalog={catalog}
            tiles={tiles} transition={transition} hitBoxes={hitBoxes} bust={previewBust} />
        ) : visibleItems.map((entry) => {
          const item = entry.item;
          const imgHeight = entry.height ?? entry.imgHeight;
          return (
            <div key={item.asset_id} className="absolute" style={{ left: `${entry.left}px`, top: `${entry.top}px` }}>
              <GalleryCard
                item={item}
                selected={!touch && selectedIdSet.has(item.asset_id)}
                draggable={!touch}
                onSelect={stableOnSelect}
                onOpen={stableOnOpen}
                onContextMenu={stableOnContextMenu}
                onPrepareDragSelection={stableOnPrepareDrag}
                width={entry.width}
                height={imgHeight}
                fit={fit}
                containerRef={containerRef}
                captionHeight={entry.captionHeight ?? CAPTION_HEIGHT}
                compact={isTileMode}
                bustToken={previewBust[item.asset_id]}
                importRunning={importRunning}
                onPreviewError={stableOnPreviewError}
                onPreviewLoaded={stableOnPreviewLoaded}
              />
            </div>
          );
        })}
        {!dense && layout?.lines?.map((line, index) => ["head", "foot"].map((part) => (part === "head" || line.foot != null) && (
          <div key={`${line.key}:${part}`} data-section={line.key} data-section-line={index} data-section-part={part} className="absolute inset-x-0"
            style={{ top: `${part === "head" ? line.top : line.foot}px` }} onPointerDown={(event) => event.stopPropagation()}>
            {renderSection(line.key, part)}
          </div>
        )))}
        {marquee && marquee.moved && (
          <div
            data-testid="gallery-marquee"
            className="pointer-events-none absolute z-30 rounded-sm border border-accent/60 bg-accent/10"
            style={{
              left: `${Math.min(marquee.originX, marquee.currentX)}px`,
              top: `${Math.min(marquee.originY, marquee.currentY)}px`,
              width: `${Math.abs(marquee.currentX - marquee.originX)}px`,
              height: `${Math.abs(marquee.currentY - marquee.originY)}px`,
            }}
          />
        )}
      </div>
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          item={contextMenu.item}
          assetIds={contextMenu.assetIds}
          hasAudio={contextMenu.hasAudio}
          collections={collections}
          activeCollectionId={activeCollectionId}
          removeFromSubtree={removeFromSubtree}
          targetFolderId={targetFolderId}
          onAddTo={(collectionId) => onAddToCollection?.(collectionId, contextMenu.assetIds || [contextMenu.item.asset_id])}
          onRemoveFrom={() => onRemoveFromCollection?.(activeCollectionId, contextMenu.assetIds || [contextMenu.item.asset_id])}
          onMoveTo={onMoveToCollection ? (collectionId) => onMoveToCollection(activeCollectionId, collectionId, contextMenu.assetIds || [contextMenu.item.asset_id]) : undefined}
          onDeleteFromCatalog={() => onDeleteFromCatalog?.(contextMenu.assetIds || [contextMenu.item.asset_id])}
          onDeleteFromDisk={() => onDeleteFromDisk?.(contextMenu.assetIds || [contextMenu.item.asset_id])}
          onCopy={() => onCopy?.(contextMenu.assetIds || [contextMenu.item.asset_id])}
          onCopySmallImage={onCopySmallImage}
          onCopyPath={() => onCopyPath?.(contextMenu.assetIds || [contextMenu.item.asset_id])}
          onCopyName={() => onCopyName?.(contextMenu.assetIds || [contextMenu.item.asset_id])}
          onTransferFiles={onTransferFiles ? (mode) => void onTransferFiles(contextMenu.assetIds || [contextMenu.item.asset_id], mode) : undefined}
          onExport={onExport}
          onExportPickList={onExportPickList}
          onRefreshFromDisk={refreshFromDisk}
          onReveal={() => onReveal?.(contextMenu.assetIds || [contextMenu.item.asset_id])}
          onShowInAllAssets={onShowInAllAssets}
          onFindSimilar={onFindSimilar}
          editors={editors?.filter((ed) => !ed.hidden)}
          onManageEditors={onManageEditors}
          onOpenWith={(appPath) => onOpenWith?.(contextMenu.assetIds || [contextMenu.item.asset_id], appPath)}
          onEdit={onEdit}
          onCompare={onCompare}
          onSlideshow={contextMenu.hasPhoto ? onSlideshow : undefined}
          onCollage={onCollage}
          onReadText={contextMenu.hasImage ? onReadText : undefined}
          onAnnotate={(ids, opts) => onAnnotate?.(ids, opts)}
          onFlag={onFlag ? (flag) => onFlag(flag, contextMenu.assetIds || [contextMenu.item.asset_id]) : undefined}
          onAddTags={onAddTags ? () => onAddTags(contextMenu.assetIds || [contextMenu.item.asset_id]) : undefined}
          onSetLocation={onSetLocation && !contextMenu.hasAudio ? () => onSetLocation(contextMenu.assetIds || [contextMenu.item.asset_id]) : undefined}
          onRemoveTags={onRemoveTags ? () => onRemoveTags(contextMenu.assetIds || [contextMenu.item.asset_id]) : undefined}
          rawLinks={rawLinks}
          onClose={closeContextMenu}
        />
      )}
    </div>
  );
}
