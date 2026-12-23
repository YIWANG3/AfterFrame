import api from "../api";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Download, Loader2, X, ChevronDown, Images, LayoutGrid, ArrowUpDown, Search, Album } from "lucide-react";
import { browseCount, fileName, localFileUrl, pathSeparator } from "../utils/format";
import ExportPresetPicker from "./ExportPresetPicker";
import { exportDirectory, exportName, exportOptions, saveTarget, useExportPresets } from "../exports/presets";
import { claimExportSet } from "../exports/exportSet";
import CollageCanvas from "./collage/CollageCanvas";
import { flattenForPicker } from "./folderTree";
import CollagePanel from "./collage/CollagePanel";
import BatchPanel from "./collage/BatchPanel";
import { TemplateGrid } from "./collage/PanelControls";
import { getTemplatesForCount } from "./collage/collageTemplates";
import { computeGroups, orderImages, shuffleImages, MAX_TEMPLATE_COUNT } from "./collage/collageBatch";
import { ensureHdInChunks, needsCollageHd } from "./collage/collageHd";
import { hdPreviews } from "../hooks/useOnDemandHdPreviews";
import { useAddToFolder } from "../hooks/useAddToFolder";
import { usePref } from "../hooks/usePref";
import { bool, hexColor, intIn, numberIn, oneOf, readPref, recordOf, text, writePref } from "../utils/prefs";
import { EXPORT_WIDTHS, MAX_SPACING_PX } from "./collage/PanelControls";
import { Button, Checkbox, Z, cx } from "../ui";
import useDismiss from "../ui/useDismiss";
import { LayerScope, insideRefs, ownsKeys, useLayer } from "../ui/layers";
import { matchShortcut, shortcutLabel, useShortcuts } from "../shortcuts/store";
import { shouldIgnoreKey } from "./editor/keys";
import { parentDir } from "./editor/pathParts";
import { saveFilters } from "../../shared/formats.mjs";

const PANEL_WIDTH = 300;
const PAGE_SIZE = 48;
// Batch page preview width: landscape/square pages are 320px wide; portrait
// pages shrink so their height matches a square page's.
const BATCH_PAGE_WIDTH = (ratio) => (ratio >= 1 ? 320 : Math.round(320 * ratio));
const PICKER_COLUMNS = 4;
const PICKER_GAP = 4;
const PICKER_HORIZONTAL_PADDING = 24;
const PICKER_OVERSCAN_PX = 600;
const PICKER_PRELOAD_PX = 1200;

// Fields Esc leaves rather than closing the collage from: what takes typing.
// (A step of the collage layer's Esc; docs/focus-design.md rule 3 will make
// it the rule everywhere.)
// A slider, checkbox or button does not, so Esc there goes on to close.
const TEXT_INPUT_TYPES = new Set(["text", "search", "number", "email", "url", "tel", "password"]);
function isTextField(element) {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable || element.tagName === "TEXTAREA") return true;
  return element.tagName === "INPUT" && TEXT_INPUT_TYPES.has(element.type);
}

// Remembered across sessions (utils/prefs.js): the canvas, the export width
// and folder, the batch grouping and naming, and the layout last picked for
// each image count. The images, the mode and per-page tweaks belong to one
// collage and start fresh.
const ORDER_OPTIONS = ["selection", "captureTime", "filename"];
const LAYOUTS_KEY = "collage.layoutByCount";
const checkLayouts = recordOf(text(64));
const checkSize = numberIn(0, MAX_SPACING_PX);

// The layout last picked for this many images, if it still exists.
function rememberedLayout(count) {
  const pool = getTemplatesForCount(count);
  const id = readPref(LAYOUTS_KEY, {}, checkLayouts)[count];
  return pool.find((tp) => tp.id === id) || pool[0] || null;
}

function rememberLayout(count, id) {
  if (!count || !id) return;
  writePref(LAYOUTS_KEY, { ...readPref(LAYOUTS_KEY, {}, checkLayouts), [count]: id });
}

// The folder the last export went to, if it is still there; else the save
// dialog's own choice.
async function rememberedExportDir() {
  const dir = readPref("collage.exportDir", null, text(4096));
  if (!dir || !api.has?.("statDirs")) return null;
  const found = await api.statDirs([dir]).catch(() => []);
  return found?.includes(dir) ? dir : null;
}

function builtInSources(summary) {
  const items = [{ id: "all", labelKey: "filterAll" }];
  if (Number(summary?.rated_count ?? 0) > 0) {
    items.push({ id: "rated", labelKey: "filterRated" });
  }
  if (Number(summary?.raw_assets ?? 0) > 0) {
    items.push({ id: "matched", labelKey: "filterMatched" });
  }
  return items;
}

// Same sort surface as the gallery toolbar (labels come from nav:toolbar.sort.*).
const PICKER_SORT_OPTIONS = ["imported-desc", "imported-asc", "captured-desc", "captured-asc", "rating-desc", "name-asc", "name-desc"];

function ImagePickerModal({ excludeIds, collections, summary, onAdd, onClose, replaceMode = false }) {
  const { t } = useTranslation("collage");
  const { t: tNav } = useTranslation("nav");
  const scrollRef = useRef(null);
  const requestIdRef = useRef(0);
  const [source, setSource] = useState("all");
  const [sort, setSort] = useState("imported-desc");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [sourceItems, setSourceItems] = useState([]);
  const [selectedItemsById, setSelectedItemsById] = useState(() => new Map());
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [offset, setOffset] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [showDropdown, setShowDropdown] = useState(false);
  const [showSortDropdown, setShowSortDropdown] = useState(false);
  const dropdownRef = useRef(null);
  const sortDropdownRef = useRef(null);

  // Same debounce cadence as the gallery search — one query per typing burst.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Folders nest: depth-first with the depth, for the indented dropdown.
  const manualCollections = useMemo(
    () => flattenForPicker(collections).map(({ folder, depth }) => ({ ...folder, depth })),
    [collections],
  );

  const builtInItems = useMemo(() => builtInSources(summary), [summary]);

  const activeLabel = useMemo(() => {
    const built = builtInItems.find((s) => s.id === source);
    if (built) return t(built.labelKey);
    const col = manualCollections.find((c) => c.collection_id === source);
    return col?.name || t("filterAll");
  }, [source, builtInItems, manualCollections, t]);

  const sourceTotal = useMemo(() => {
    const totalSummary = summary || {};
    if (source === "all") return browseCount(totalSummary);
    if (source === "matched") return Number(totalSummary.confirmed_matches || 0);
    if (source === "rated") return Number(totalSummary.rated_count || 0);
    const col = manualCollections.find((c) => c.collection_id === source);
    return Number(col?.item_count || 0);
  }, [source, summary, manualCollections]);

  const loadPage = useCallback(async ({ append = false } = {}) => {
    if (append && (loading || loadingMore || !hasMore)) return;
    const nextOffset = append ? offset : 0;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }
    try {
      const isCollection = !builtInItems.some((s) => s.id === source);
      const batch = isCollection
        ? await api.browseCollection(source, {
          limit: PAGE_SIZE,
          offset: nextOffset,
        })
        : await api.browseImages({
          status: source,
          limit: PAGE_SIZE,
          offset: nextOffset,
          sort,
          search: search || undefined,
        });
      if (requestIdRef.current !== requestId) return;
      const nextBatch = batch || [];
      setSourceItems((current) => (append ? [...current, ...nextBatch] : nextBatch));
      setOffset(nextOffset + nextBatch.length);
      setHasMore(nextBatch.length === PAGE_SIZE);
    } catch (err) {
      console.error("[Collage] failed to load source items:", err);
      if (requestIdRef.current === requestId) setHasMore(false);
    } finally {
      if (requestIdRef.current === requestId) {
        if (append) {
          setLoadingMore(false);
        } else {
          setLoading(false);
        }
      }
    }
  }, [builtInItems, hasMore, loading, loadingMore, offset, source, sort, search]);

  // A new scope restarts paging from the top. Effect event: loadPage's
  // identity follows offset/loading, and listing it here would re-run the
  // reset after every page that lands.
  const restartPaging = useEffectEvent(() => {
    requestIdRef.current += 1;
    setSourceItems([]);
    setSelectedItemsById(new Map());
    setOffset(0);
    setHasMore(true);
    setScrollTop(0);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    void loadPage({ append: false });
  });
  useEffect(() => { restartPaging(); }, [source, sort, search]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    const update = () => {
      setViewportWidth(Math.max(0, element.clientWidth - PICKER_HORIZONTAL_PADDING));
      setViewportHeight(element.clientHeight);
      setScrollTop(element.scrollTop);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The picker is a modal layer over the collage (ui/layers.js): Escape
  // closes an open dropdown first, then the picker, then the collage's own
  // steps; the canvas's arrows stand aside while it is open.
  const pickerRef = useRef(null);
  const pickerLayer = useLayer(true, { kind: "modal", z: Z.overlayTop, onEscape: () => onClose?.(), contains: insideRefs(pickerRef) });
  useDismiss(dropdownRef, () => setShowDropdown(false), { enabled: showDropdown });
  useDismiss(sortDropdownRef, () => setShowSortDropdown(false), { enabled: showSortDropdown });

  // Items already on the canvas stay VISIBLE but disabled (grayed + check) —
  // hiding them read as "photos missing" rather than "already added".
  const usedIds = useMemo(
    () => (excludeIds instanceof Set ? excludeIds : new Set(excludeIds || [])),
    [excludeIds]
  );
  const items = sourceItems;

  const selectedItems = useMemo(() => Array.from(selectedItemsById.values()), [selectedItemsById]);
  const selectedIds = useMemo(() => new Set(selectedItemsById.keys()), [selectedItemsById]);

  const toggleSelected = useCallback((item) => {
    if (usedIds.has(item.asset_id)) return;
    setSelectedItemsById((current) => {
      // Replace targets exactly one photo — picking another swaps the choice.
      if (replaceMode) {
        return current.has(item.asset_id) ? new Map() : new Map([[item.asset_id, item]]);
      }
      const next = new Map(current);
      if (next.has(item.asset_id)) {
        next.delete(item.asset_id);
      } else {
        next.set(item.asset_id, item);
      }
      return next;
    });
  }, [usedIds, replaceMode]);

  const addSelected = useCallback(() => {
    if (!selectedItems.length) return;
    onAdd(selectedItems);
  }, [onAdd, selectedItems]);

  const itemSize = useMemo(() => {
    if (!viewportWidth) return 0;
    return Math.max(0, (viewportWidth - PICKER_GAP * (PICKER_COLUMNS - 1)) / PICKER_COLUMNS);
  }, [viewportWidth]);

  const rowStride = itemSize + PICKER_GAP;
  const totalRows = Math.ceil(items.length / PICKER_COLUMNS);
  const totalHeight = itemSize ? Math.max(0, totalRows * itemSize + Math.max(0, totalRows - 1) * PICKER_GAP) : 0;

  const visibleItems = useMemo(() => {
    if (!itemSize || !viewportHeight) return [];
    const startRow = Math.max(0, Math.floor((scrollTop - PICKER_OVERSCAN_PX) / rowStride));
    const endRow = Math.min(
      totalRows,
      Math.ceil((scrollTop + viewportHeight + PICKER_OVERSCAN_PX) / rowStride),
    );
    return items.slice(startRow * PICKER_COLUMNS, endRow * PICKER_COLUMNS).map((item, localIndex) => {
      const index = startRow * PICKER_COLUMNS + localIndex;
      const row = Math.floor(index / PICKER_COLUMNS);
      const col = index % PICKER_COLUMNS;
      return {
        item,
        left: col * rowStride,
        top: row * rowStride,
      };
    });
  }, [itemSize, items, rowStride, scrollTop, totalRows, viewportHeight]);

  const loadMoreIfNeeded = useCallback(() => {
    if (!hasMore || loading || loadingMore || !viewportHeight) return;
    const remaining = totalHeight - (scrollTop + viewportHeight);
    if (remaining <= PICKER_PRELOAD_PX) {
      void loadPage({ append: true });
    }
  }, [hasMore, loadPage, loading, loadingMore, scrollTop, totalHeight, viewportHeight]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    setViewportHeight(el.clientHeight);
  }, []);

  useEffect(() => {
    loadMoreIfNeeded();
  }, [items.length, loadMoreIfNeeded]);

  const countLabel = sourceTotal > 0 ? sourceTotal : sourceItems.length;
  const showingTotalLabel = sourceTotal > 0 ? sourceTotal : hasMore ? `${sourceItems.length}+` : sourceItems.length;

  return (
    <LayerScope layer={pickerLayer}>
    <div ref={pickerRef} className="fixed inset-0 flex items-center justify-center bg-black/35 backdrop-blur-[2px]" style={{ zIndex: Z.overlayTop }}>
      <div className="flex h-[70vh] w-full max-w-[500px] flex-col overflow-hidden rounded-xl border border-border/60 bg-panel text-text shadow-overlay">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
              {replaceMode ? t("replaceImageTitle") : t("addImagesTitle")}
              <span className="ml-2 text-muted2">{loading ? "…" : countLabel}</span>
            </div>
          </div>
          <Button variant="icon" size="xs" className="text-muted2" onClick={onClose}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Source / sort / search controls */}
        <div className="flex items-center gap-1.5 px-3 pb-2">
          <div className="relative shrink-0" ref={dropdownRef}>
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-lg bg-app px-3 py-1.5 text-[11px] font-medium text-muted transition-colors hover:bg-hover hover:text-text"
            onClick={() => setShowDropdown((v) => !v)}
          >
            <Images className="h-3 w-3 text-muted2" />
            {activeLabel}
            <ChevronDown className="ml-0.5 h-3 w-3 text-muted2" />
          </button>

          {showDropdown && (
            <div className="absolute left-0 top-full z-10 mt-1 min-w-[180px] overflow-hidden rounded-lg border border-border/60 bg-chrome py-1 shadow-menu">
              {builtInItems.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={cx(
                    "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[12px] transition-colors",
                    source === s.id
                      ? "bg-selected text-text"
                      : "text-muted hover:bg-hover hover:text-text",
                  )}
                  onClick={() => { setSource(s.id); setShowDropdown(false); }}
                >
                  <Images className="h-3.5 w-3.5 shrink-0 text-muted2" />
                  {t(s.labelKey)}
                </button>
              ))}

              {manualCollections.length > 0 && (
                <>
                  <div className="mx-3 my-1 border-t border-border/60" />
                  <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted2">
                    {t("folders")}
                  </div>
                  {manualCollections.map((col) => (
                    <button
                      key={col.collection_id}
                      type="button"
                      className={cx(
                        "flex w-full items-center gap-2.5 py-2 pr-3 text-left text-[12px] transition-colors",
                        source === col.collection_id
                          ? "bg-selected text-text"
                          : "text-muted hover:bg-hover hover:text-text",
                      )}
                      style={{ paddingLeft: `${12 + (col.depth || 0) * 14}px` }}
                      onClick={() => { setSource(col.collection_id); setShowDropdown(false); }}
                    >
                      <Album className="h-3.5 w-3.5 shrink-0 text-muted2" />
                      <span className="truncate">{col.name}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
          </div>

          {/* Sort + search don't apply to collection browsing (fixed manual
              order on the desktop backend), so they hide there. */}
          {builtInItems.some((s) => s.id === source) && (
            <>
              <div className="relative shrink-0" ref={sortDropdownRef}>
                <button
                  type="button"
                  className="flex items-center gap-1.5 rounded-lg bg-app px-2.5 py-1.5 text-[11px] font-medium text-muted transition-colors hover:bg-hover hover:text-text"
                  title={tNav(`toolbar.sort.${sort}`)}
                  onClick={() => setShowSortDropdown((v) => !v)}
                >
                  <ArrowUpDown className="h-3 w-3 text-muted2" />
                  <span className="max-w-[90px] truncate">{tNav(`toolbar.sort.${sort}`)}</span>
                  <ChevronDown className="ml-0.5 h-3 w-3 text-muted2" />
                </button>
                {showSortDropdown && (
                  <div className="absolute left-0 top-full z-10 mt-1 min-w-[160px] overflow-hidden rounded-lg border border-border/60 bg-chrome py-1 shadow-menu">
                    {PICKER_SORT_OPTIONS.map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={cx(
                          "flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] transition-colors",
                          sort === value ? "bg-selected text-text" : "text-muted hover:bg-hover hover:text-text",
                        )}
                        onClick={() => { setSort(value); setShowSortDropdown(false); }}
                      >
                        <span className="flex h-3 w-3 items-center justify-center">
                          {sort === value && <Check className="h-3 w-3 text-accent" />}
                        </span>
                        {tNav(`toolbar.sort.${value}`)}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex h-[26px] min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-app px-2.5 focus-within:ring-1 focus-within:ring-accent/40">
                <Search className="h-3 w-3 shrink-0 text-muted2" />
                <input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={tNav("toolbar.search")}
                  className="min-w-0 flex-1 bg-transparent text-[11px] text-text outline-none placeholder:text-muted2"
                />
                {searchInput && (
                  <button type="button" className="text-muted2 hover:text-text" onClick={() => setSearchInput("")}>
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Image grid */}
        {/* Tiles derive their height from the available width. Reserve the
            scrollbar gutter so overflow cannot repeatedly resize the grid. */}
        <div
          ref={scrollRef}
          data-testid="collage-picker-scroll"
          className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-2"
          style={{ scrollbarGutter: "stable" }}
          onScroll={handleScroll}
        >
          {loading && items.length === 0 ? (
            <div className="flex items-center justify-center py-8 text-muted2">
              <Loader2 className="h-4 w-4 animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <div className="py-8 text-center text-[12px] text-muted2">{t("noMore")}</div>
          ) : (
            <div className="relative" style={{ height: `${totalHeight}px` }}>
              {visibleItems.map(({ item, left, top }) => {
                const src = item.preview_path || item.image_preview_path || item.raw_preview_path;
                const selected = selectedIds.has(item.asset_id);
                const used = usedIds.has(item.asset_id);
                return (
                  <button
                    key={item.asset_id}
                    data-picker-item={item.asset_id}
                    type="button"
                    disabled={used}
                    title={used ? t("alreadyAdded") : undefined}
                    className={cx(
                      "group absolute overflow-hidden rounded-app bg-panel2 transition",
                      used
                        ? "cursor-default"
                        : selected
                          ? "ring-2 ring-[rgb(var(--accent-color))]"
                          : "hover:ring-2 hover:ring-[rgb(var(--accent-color)/0.6)]",
                    )}
                    style={{
                      left: `${left}px`,
                      top: `${top}px`,
                      width: `${itemSize}px`,
                      height: `${itemSize}px`,
                    }}
                    onClick={() => toggleSelected(item)}
                  >
                    {src ? (
                      <img
                        src={localFileUrl(src)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className={cx(
                          "absolute inset-0 h-full w-full object-cover",
                          used ? "opacity-40 saturate-50" : "",
                        )}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-app text-[10px] text-muted2">{t("noPreview")}</div>
                    )}
                    <span
                      className={cx(
                        "absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full border text-accentInk shadow-sm transition",
                        used || selected
                          ? "border-[rgb(var(--accent-color))] bg-[rgb(var(--accent-color))] opacity-100"
                          : "border-text/55 bg-app/70 opacity-75 group-hover:opacity-100",
                      )}
                    >
                      {used || selected ? <Check className="h-3.5 w-3.5" /> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex h-12 shrink-0 items-center justify-between border-t border-border/60 px-3">
          <div className="flex items-center gap-2 text-[11px] text-muted2">
            {loadingMore ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
            {items.length > 0 ? `${items.length} / ${showingTotalLabel}` : null}
          </div>
          <button
            type="button"
            className={cx(
              "inline-flex h-8 items-center justify-center rounded-md px-3 text-[12px] font-medium transition-colors",
              selectedItems.length
                ? "bg-[rgb(var(--accent-color))] text-accentInk hover:brightness-110"
                : "cursor-default bg-app text-muted2",
            )}
            disabled={!selectedItems.length}
            onClick={addSelected}
          >
            {replaceMode
              ? t("replace")
              : `${t("addAction")}${selectedItems.length ? ` ${selectedItems.length}` : ""}`}
          </button>
        </div>
      </div>
    </div>
    </LayerScope>
  );
}

export default function CollageOverlay({ open, items, catalogKey = null, collections, summary, sourceCollectionId, onAddToCollection, onClose, onExportComplete, pushToast }) {
  const { t } = useTranslation("collage");
  const canvasRef = useRef(null);
  const [images, setImages] = useState([]);
  const [template, setTemplate] = useState(null);
  const [canvasRatio, setCanvasRatio, resetCanvasRatio] = usePref("collage.ratio", 1, numberIn(0.1, 10));
  const [gap, setGap, resetGap] = usePref("collage.gap", 0, checkSize);
  const [padding, setPadding, resetPadding] = usePref("collage.padding", 0, checkSize);
  const [borderRadius, setBorderRadius, resetBorderRadius] = usePref("collage.radius", 0, checkSize);
  // Neighbouring photos cross-fade into each other across a band this many
  // export px wide, centred between their cells.
  const [edgeBlend, setEdgeBlend, resetEdgeBlend] = usePref("collage.edgeBlend", 0, checkSize);
  const [bgColor, setBgColor, resetBgColor] = usePref("collage.background", "#000000", hexColor);
  const [exportWidth, setExportWidth] = usePref("collage.exportWidth", 4096, oneOf(EXPORT_WIDTHS));
  // Highlight the parts of a cell its photo does not reach (a zoomed-out or
  // panned photo exports with background showing there). The canvases report
  // how many cells are short either way; the panel's Export section has the
  // box and shows the count while it is on.
  const [showGaps, setShowGaps] = usePref("collage.showGaps", false, bool);
  const [singleGapCells, setSingleGapCells] = useState(0);
  const [batchGapCells, setBatchGapCells] = useState({}); // page index -> count
  const presets = useExportPresets();
  const preset = api.can("fileSystem") ? presets.preset : null;
  const [choosing, setChoosing] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Opened from a folder, the exports can join it. On the web, an export is a
  // download, not a catalog asset, so there is nothing to add.
  const { folder: sourceFolder, addToFolder, setAddToFolder, joinFolder: joinSourceFolder } = useAddToFolder({
    open, collections, sourceCollectionId, onAddToCollection,
  });
  const canAddToFolder = !!sourceFolder && api.can("fileSystem");
  const [showPicker, setShowPicker] = useState(false);
  const [replaceIndex, setReplaceIndex] = useState(-1);
  const [selectedCellIdx, setSelectedCellIdx] = useState(-1);
  const [selectedCellState, setSelectedCellState] = useState({ pan: { x: 0, y: 0 }, zoom: 1 });

  // Batch mode
  const [mode, setMode] = useState("single");
  const [groupSize, setGroupSize] = usePref("collage.groupSize", 4, intIn(2, MAX_TEMPLATE_COUNT));
  // Not usePref: a drag-swap drops back to the selection order for this
  // collage only. The order the user picks is what is remembered.
  const [orderBy, setOrderBy] = useState(() => readPref("collage.order", "selection", oneOf(ORDER_OPTIONS)));
  const [remainderMode, setRemainderMode] = usePref("collage.remainder", "own", oneOf(["own", "merge", "drop"]));
  const [batchTemplateId, setBatchTemplateId] = useState(null);
  const [pageOverrides, setPageOverrides] = useState({});
  const [layoutPopoverPage, setLayoutPopoverPage] = useState(-1);
  const [namePrefix, setNamePrefix] = usePref("collage.namePrefix", "collage", text(80));
  const [exportProgress, setExportProgress] = useState(null);
  const batchPageRefs = useRef([]);
  // Cross-page drag: { fromPage, fromCell, item, x, y, target: {page, cell} | null }
  const [cellDrag, setCellDrag] = useState(null);
  const cellDragRef = useRef(null);
  // Pan/zoom per image, shared by every batch page canvas (keyed by asset).
  const batchCellStates = useRef(new Map());

  // HD previews for the cells are made per collage session. The overlay stays
  // mounted, so every open starts a new session (hdSessionRef, mirrored in
  // state so the HD effect can tell the new session's images from the last
  // one's); work still running for an old session stops and is dropped.
  // hdRequestedRef: assets asked for (or made) THIS session. Reset on every
  // open: the incoming items come from the gallery cache (no HD path even when
  // the file exists), so a stale set would leave those cells on the 512px
  // thumbnail forever. One that fails is taken out again, so it is retried.
  const hdRequestedRef = useRef(new Set());
  const hdSessionRef = useRef(0);
  const [hdSession, setHdSession] = useState(0);
  const hdAbortRef = useRef(null);
  // Chunk loops still running; an export waits for them.
  const hdWorkRef = useRef(new Set());
  // Resolvers for HD patches waiting on the commit that applies them.
  const hdPatchWaitersRef = useRef([]);

  // Initialize from items prop
  useEffect(() => {
    if (!open || !items?.length) return undefined;
    hdRequestedRef.current = new Set();
    hdSessionRef.current += 1;
    setHdSession(hdSessionRef.current);
    const hdAbort = new AbortController();
    hdAbortRef.current = hdAbort;
    setImages(items);
    setTemplate(rememberedLayout(items.length));
    setOrderBy(readPref("collage.order", "selection", oneOf(ORDER_OPTIONS)));
    // Single mode can only lay out up to MAX_TEMPLATE_COUNT images on one
    // canvas; anything beyond that must be split, so default to batch.
    setMode(items.length > MAX_TEMPLATE_COUNT ? "batch" : "single");
    setPageOverrides({});
    setLayoutPopoverPage(-1);
    // A picker left open by the last collage (and its replace target) is not
    // this one's.
    setShowPicker(false);
    setReplaceIndex(-1);
    return () => {
      // Closed, or reopened on other photos: HD chunks still queued for this
      // session are never sent, and results still to come are dropped.
      hdAbort.abort();
      hdSessionRef.current += 1;
    };
  }, [open, items]);

  // ── Batch derivations ──
  const orderedImages = useMemo(() => orderImages(images, orderBy), [images, orderBy]);
  const groups = useMemo(
    () => computeGroups(orderedImages, groupSize, remainderMode),
    [orderedImages, groupSize, remainderMode],
  );

  // Keep the global batch template valid for the current group size
  useEffect(() => {
    const pool = getTemplatesForCount(groupSize);
    if (!pool.some((tp) => tp.id === batchTemplateId)) {
      setBatchTemplateId(rememberedLayout(groupSize)?.id || null);
    }
  }, [groupSize, batchTemplateId]);

  // Per-page layouts are indexed by page; anything that changes the page
  // structure (image count, grouping) invalidates them. Reordering (drag swap,
  // sort) and the HD-preview patch keep the structure, so they don't.
  useEffect(() => {
    setPageOverrides({});
    setLayoutPopoverPage(-1);
  }, [images.length, groupSize, remainderMode]);

  // Shared batch pan/zoom store: drop entries for images no longer in the pool.
  useEffect(() => {
    const live = new Set(images.map((img) => img.asset_id || img.image_path));
    for (const key of batchCellStates.current.keys()) {
      if (!live.has(key)) batchCellStates.current.delete(key);
    }
  }, [images]);

  // Panel layout = every page. Picking it also clears per-page tweaks, so the
  // model stays "panel sets all, card sets one" with no override bookkeeping.
  function applyLayoutToAllPages(tmplId) {
    setBatchTemplateId(tmplId);
    setPageOverrides({});
    rememberLayout(groupSize, tmplId);
  }

  function chooseTemplate(tmpl) {
    setTemplate(tmpl);
    rememberLayout(images.length, tmpl?.id);
  }

  function chooseOrder(next) {
    setOrderBy(next);
    writePref("collage.order", next);
  }

  const canvasChanged = Math.abs(canvasRatio - 1) > 0.001 || gap > 0 || padding > 0 || borderRadius > 0 || edgeBlend > 0
    || bgColor.toLowerCase() !== "#000000";
  function resetCanvas() {
    resetCanvasRatio();
    resetGap();
    resetPadding();
    resetBorderRadius();
    resetEdgeBlend();
    resetBgColor();
  }
  // Cells not fully covered on what is on screen: the one canvas, or every
  // batch page (a page that is gone keeps its last count, so only the pages
  // that exist count).
  const gapCells = mode === "batch"
    ? groups.reduce((sum, _group, gi) => sum + (batchGapCells[gi] || 0), 0)
    : singleGapCells;
  const coverage = { show: showGaps, setShow: setShowGaps, gapCells };
  // The canvas settings as one object for the panels (CanvasSection).
  const canvasSettings = {
    ratio: canvasRatio, gap, padding, radius: borderRadius, edgeBlend, bg: bgColor,
    setRatio: setCanvasRatio, setGap, setPadding, setRadius: setBorderRadius, setEdgeBlend, setBg: setBgColor,
    onReset: canvasChanged ? resetCanvas : null,
  };

  function templateForPage(pageIdx, group) {
    const pool = getTemplatesForCount(group.length);
    const overrideId = pageOverrides[pageIdx];
    if (overrideId) {
      const found = pool.find((tp) => tp.id === overrideId);
      if (found) return found;
    }
    return pool.find((tp) => tp.id === batchTemplateId) || pool[0] || null;
  }

  // Lazily generate HD previews for cells that lack one, so the canvas and
  // export render from HD rather than the 512px thumbnail (a RAW's isn't made
  // at import). They go through the app's one HD queue (hdPreviews), a chunk
  // at a time, and each chunk is patched in as it lands.
  useEffect(() => {
    if (!open || !images.length || hdSession !== hdSessionRef.current) return;
    hdPreviews.setCatalog(catalogKey);
    const requested = hdRequestedRef.current;
    const targets = images.filter((img) => needsCollageHd(img) && !requested.has(img.asset_id));
    if (!targets.length) return;
    for (const img of targets) requested.add(img.asset_id);
    const signal = hdAbortRef.current?.signal;
    const work = ensureHdInChunks(targets, {
      ensureBatch: (chunk) => hdPreviews.ensureBatch(chunk, { catalogKey, signal }),
      isCancelled: () => hdSession !== hdSessionRef.current,
      onChunk: (made, missed) => {
        // Failed, timed out, or failed moments ago: forget it was asked for,
        // so a later pass (or the next open) tries again.
        for (const img of missed) requested.delete(img.asset_id);
        if (!made.size) return undefined;
        // Resolves once the commit that applies the patch has run: the
        // canvases (children, whose effects run first) have started loading
        // the HD images by then, so an export that waited draws from them.
        return new Promise((resolve) => {
          hdPatchWaitersRef.current.push(resolve);
          setImages((prev) => prev.map((img) => (made.has(img.asset_id)
            ? { ...img, image_preview_hd_path: made.get(img.asset_id) }
            : img)));
        });
      },
    });
    const done = () => hdWorkRef.current.delete(work);
    hdWorkRef.current.add(work);
    work.then(done, done);
  }, [open, images, hdSession, catalogKey]);

  useEffect(() => {
    const waiters = hdPatchWaitersRef.current.splice(0);
    for (const resolve of waiters) resolve();
  }, [images]);

  // An export draws whatever each cell has loaded at that moment, so wait for
  // the HD previews still being made rather than export those cells from
  // their thumbnails.
  async function waitForHdPreviews() {
    while (hdWorkRef.current.size) await Promise.all([...hdWorkRef.current]);
  }

  // Auto-select template when the image COUNT changes; a template the user
  // picks is left alone, so the current template is read, not depended on.
  const ensureTemplateForCount = useEffectEvent((count) => {
    const templates = getTemplatesForCount(count);
    if (template && templates.some((t) => t.id === template.id)) return;
    setTemplate(rememberedLayout(count));
  });
  const imageCount = images.length;
  useEffect(() => {
    if (imageCount) ensureTemplateForCount(imageCount);
  }, [imageCount]);

  // A surface layer (ui/layers.js). Esc takes one step back: what is open
  // inside the collage (the cell menu, a colour picker, a picker dropdown,
  // the image picker) is a layer above this one and closes first; then this
  // layer's own steps: the batch layout popover, out of a text field (focus
  // back to the page, the way Enter leaves one), the selected cell, and only
  // then the collage itself. Settings or a confirm over the collage take Esc
  // before any of it.
  const collageLayer = useLayer(open, {
    kind: "surface",
    z: Z.overlay,
    onEscape: () => {
      if (mode === "batch" && layoutPopoverPage >= 0) {
        setLayoutPopoverPage(-1);
        return;
      }
      const focused = document.activeElement;
      if (isTextField(focused)) {
        focused.blur();
        return;
      }
      if (mode === "single" && selectedCellIdx >= 0) {
        canvasRef.current?.deselect();
        return;
      }
      onClose?.();
    },
  });

  async function handleExport() {
    if (!canvasRef.current || exporting) return;
    setExporting(true);
    try {
      await waitForHdPreviews();
      const blob = await canvasRef.current?.exportToBlob(exportWidth);
      if (!blob) return;

      // Derive filename from source images: the ones drawn, which past
      // the largest layout is not all of them.
      const drawn = images.slice(0, template?.cells?.length ?? images.length);
      const sourceAssetIds = drawn.map((img) => img.asset_id).filter(Boolean);
      const firstStem = drawn[0]?.stem || fileName(drawn[0]?.image_path).replace(/\.[^.]+$/, "") || "collage";
      const allSameSet = drawn.length > 1 && drawn.every((img) => img.resource_set_id && img.resource_set_id === drawn[0].resource_set_id);
      const baseStem = allSameSet ? (drawn[0].primary_stem || firstStem) : firstStem;
      const defaultName = `${baseStem}_collage.jpg`;
      const ask = !preset || preset.destination === "ask";
      const lastDir = ask ? await rememberedExportDir() : null;
      const firstSrc = drawn[0]?.image_path || null;
      setChoosing(ask);
      const savePath = await saveTarget(preset, firstSrc, {
        title: t("saveDialogTitle"),
        defaultPath: lastDir ? `${lastDir}${pathSeparator(lastDir)}${defaultName}` : defaultName,
        filters: saveFilters(["jpeg", "png"]),
      }, t);
      setChoosing(false);
      if (!savePath) return;
      const savedDir = parentDir(savePath);
      if (ask && savedDir) writePref("collage.exportDir", savedDir);

      const buffer = await blob.arrayBuffer();
      const saved = await api.saveImage(savePath, buffer, firstSrc, exportOptions(preset));
      const actual = saved?.path ?? savePath;
      const registered = await api.quickRegister(actual, firstSrc, { collageSourceIds: sourceAssetIds, editRecipe: null });
      await joinSourceFolder([registered?.asset_id]);
      onExportComplete?.(actual);
    } catch (err) {
      console.error("[Collage] export failed:", err);
      pushToast?.({ title: t("exportFail"), message: String(err?.message || err), tone: "error", ttl: 7000 });
    } finally {
      setChoosing(false);
      setExporting(false);
    }
  }

  // Batch cells reference items from the ordered/grouped view — map them back
  // to their position in the flat images pool before mutating it.
  function imageIndexOf(item) {
    if (!item) return -1;
    const byIdentity = images.indexOf(item);
    if (byIdentity >= 0) return byIdentity;
    return images.findIndex((img) => img.asset_id && img.asset_id === item.asset_id);
  }

  // The picker replaces the photo at replaceIndex, or adds when it is -1.
  // However it closes (X, Esc, a pick), it goes back to adding.
  function openReplacePicker(idx) {
    if (idx < 0) return;
    setReplaceIndex(idx);
    setShowPicker(true);
  }

  function openAddPicker() {
    setReplaceIndex(-1);
    setShowPicker(true);
  }

  function closePicker() {
    setShowPicker(false);
    setReplaceIndex(-1);
  }

  function beginReplace(item) {
    openReplacePicker(imageIndexOf(item));
  }

  function removeBatchImage(item) {
    const idx = imageIndexOf(item);
    if (idx < 0) return;
    setImages((prev) => prev.filter((_, i) => i !== idx));
  }

  // ── Cross-page drag & swap ──
  // Same gesture family as single mode: dragging inside a cell pans the photo
  // (the canvas handles that); dragging OUT of the cell becomes a swap —
  // releasing over any cell on any page swaps the two images. Swapping is a
  // reorder of the flat pool, so grouping re-derives and both pages update.
  function swapImages(a, b) {
    if (!a || !b || a === b) return;
    // A custom sort would immediately undo the swap — bake the current order
    // in and switch to manual ordering first.
    const base = orderBy === "selection" ? images : orderedImages;
    const ia = base.indexOf(a);
    const ib = base.indexOf(b);
    if (ia < 0 || ib < 0) return;
    const next = [...base];
    [next[ia], next[ib]] = [next[ib], next[ia]];
    if (orderBy !== "selection") setOrderBy("selection");
    setImages(next);
  }

  // Shuffle: a random order of the pool, baked in as manual ordering the way
  // a swap is, so a custom sort cannot immediately undo it. Both modes.
  function shuffleOrder() {
    const base = orderBy === "selection" ? images : orderedImages;
    if (base.length < 2) return;
    if (orderBy !== "selection") setOrderBy("selection");
    setImages(shuffleImages(base));
  }

  function findDropTarget(clientX, clientY) {
    const refs = batchPageRefs.current;
    for (let p = 0; p < groups.length; p++) {
      const cell = refs[p]?.hitTestClient?.(clientX, clientY) ?? -1;
      if (cell >= 0 && cell < groups[p].length) return { page: p, cell };
    }
    return null;
  }

  // Called by a page canvas once a drag leaves its source cell (drags that
  // stay inside the cell are pans, handled by the canvas itself).
  function beginCellDrag(pageIdx, cellIdx, e) {
    const item = groups[pageIdx]?.[cellIdx];
    if (!item) return;
    e.preventDefault();
    const start = { fromPage: pageIdx, fromCell: cellIdx, item, x: e.clientX, y: e.clientY, moved: true, target: findDropTarget(e.clientX, e.clientY) };
    if (start.target && start.target.page === pageIdx && start.target.cell === cellIdx) start.target = null;
    cellDragRef.current = start;
    setCellDrag(start);
    setLayoutPopoverPage(-1);

    const onMove = (ev) => {
      const d = cellDragRef.current;
      if (!d) return;
      const target = findDropTarget(ev.clientX, ev.clientY);
      const sameAsSource = target && target.page === d.fromPage && target.cell === d.fromCell;
      cellDragRef.current = { ...d, x: ev.clientX, y: ev.clientY, target: sameAsSource ? null : target };
      setCellDrag(cellDragRef.current);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      const d = cellDragRef.current;
      cellDragRef.current = null;
      setCellDrag(null);
      if (d?.moved && d.target) {
        const other = groups[d.target.page]?.[d.target.cell];
        swapImages(d.item, other);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  async function handleBatchExport() {
    if (!groups.length || exporting) return;
    setExporting(true);
    const prefix = (namePrefix || "collage").replace(/[/\\:]/g, "_").trim() || "collage";
    let exportedAny = false;
    let failed = 0;
    let spaceMessage;
    const exportedIds = [];
    try {
      const ask = !preset || preset.destination === "ask";
      setChoosing(ask);
      const dir = preset
        ? await exportDirectory(preset, groups[0]?.[0]?.image_path, t)
        : await api.pickDirectory({ defaultPath: (await rememberedExportDir()) || undefined });
      setChoosing(false);
      if (!dir) return;
      if (ask) writePref("collage.exportDir", dir);
      // Pages of these names there already (an earlier batch into the remembered folder):
      // Replace, Keep Both or Cancel, once for the batch (a preset's takes a free name).
      const names = groups.map((_, i) => exportName(`${prefix}_${String(i + 1).padStart(2, "0")}.jpg`, preset));
      const set = await claimExportSet({ dir, names, preset, t });
      if (!set) return;
      const options = { ...exportOptions(preset, true), ...set.output };
      setExportProgress({ done: 0, total: groups.length });
      await waitForHdPreviews();
      for (let i = 0; i < groups.length; i++) {
        const group = groups[i];
        try {
          const blob = await batchPageRefs.current[i]?.exportToBlob?.(exportWidth);
          if (!blob) { failed += 1; continue; }
          const savePath = set.paths[i];
          const buffer = await blob.arrayBuffer();
          const firstSrc = group[0]?.image_path || null;
          const sourceAssetIds = group.map((g) => g.asset_id).filter(Boolean);
          const saved = await api.saveImage(savePath, buffer, firstSrc, options);
          const registered = await api.quickRegister(saved?.path ?? savePath, firstSrc, { collageSourceIds: sourceAssetIds, editRecipe: null });
          exportedIds.push(registered?.asset_id);
          exportedAny = true;
        } catch (err) {
          if (err.spaceError) {
            failed += groups.length - i;
            spaceMessage = err.message;
            break;
          }
          failed += 1;
          console.error(`[Collage] batch export page ${i + 1} failed:`, err);
        }
        setExportProgress({ done: i + 1, total: groups.length });
      }
      if (failed > 0) {
        console.warn(`[Collage] batch export: ${failed}/${groups.length} pages failed`);
        pushToast?.({ title: t("exportPartialFail", { failed, total: groups.length }), message: spaceMessage, tone: "error", ttl: 7000 });
      }
      await joinSourceFolder(exportedIds);
      if (exportedAny) onExportComplete?.(dir);
    } catch (err) {
      pushToast?.({ title: t("exportFail"), message: String(err?.message || err), tone: "error", ttl: 7000 });
    } finally {
      setChoosing(false);
      setExporting(false);
      setExportProgress(null);
    }
  }

  useShortcuts();
  const exportCurrent = mode === "batch" ? handleBatchExport : handleExport;
  const canExport = !exporting && (mode === "batch" ? groups.length > 0 : images.length >= 2);
  const onExportKey = useEffectEvent((event) => {
    if (event.defaultPrevented || !ownsKeys(collageLayer) || shouldIgnoreKey(event)) return;
    if (matchShortcut(event, ["global"])?.id !== "app.export") return;
    event.preventDefault();
    if (!event.repeat && canExport) void exportCurrent();
  });
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => onExportKey(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // Exclude IDs for picker
  const excludeIds = useMemo(() => new Set(images.map((img) => img.asset_id)), [images]);

  if (!open) return null;

  // Single mode lays out at most the largest template's cells; the photos
  // past them are not drawn, exported or recorded as sources.
  const leftOut = mode === "single" ? Math.max(0, images.length - MAX_TEMPLATE_COUNT) : 0;

  const content = (
    <div className="fixed inset-0 flex flex-col bg-app text-text" style={{ zIndex: Z.overlay }} data-layer="overlay">
      {/* Header */}
      <div className="collage-header flex h-10 shrink-0 items-center justify-between border-b border-border/60 bg-chrome px-4">
        <div className="col-start-2 flex min-w-0 items-center gap-3.5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{t("title")}</div>
          <div className="flex rounded-md bg-app p-0.5">
            {[
              { id: "single", label: t("singleMode") },
              { id: "batch", label: t("batchMode") },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                className={cx(
                  "rounded px-3 py-0.5 text-[11px] transition-colors",
                  mode === m.id ? "bg-panel2 text-text" : "text-muted hover:text-text",
                )}
                onClick={() => setMode(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
          {mode === "batch" && (
            <div className="truncate text-[11px] text-muted">
              {t("batchSummary", { images: images.length, size: groupSize, pages: groups.length })}
            </div>
          )}
        </div>
        <div className="col-start-3 flex items-center justify-self-end gap-2">
          {canAddToFolder && (
            <Checkbox
              className="max-w-[260px]"
              label={t("addToFolder", { name: sourceFolder.name })}
              checked={addToFolder}
              onChange={setAddToFolder}
              testId="collage-add-to-folder"
            />
          )}
          {api.can("fileSystem") && <ExportPresetPicker disabled={exporting} />}
          <Button
            variant="tint"
            pill
            size="sm"
            title={shortcutLabel("app.export") || undefined}
            onClick={exportCurrent}
            disabled={!canExport}
          >
            {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            {choosing ? t("exports.waiting", { ns: "settings" }) : exporting
              ? (exportProgress ? t("exportingProgress", exportProgress) : t("exporting"))
              : (mode === "batch" ? t("exportBatch", { n: groups.length }) : t("export"))}
          </Button>
          <Button variant="icon" size="sm" className="text-muted2" onClick={onClose} title={t("close")}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Body */}
      <div className="flex min-h-0 flex-1">
        {/* Canvas area */}
        {mode === "batch" ? (
          <div
            className="min-w-0 flex-1 overflow-y-auto p-6"
            data-testid="batch-pages-area"
            onClick={(e) => {
              // Click on empty space closes any open per-page layout popover.
              if (!(e.target instanceof Element) || !e.target.closest("[data-testid='batch-page-card']")) {
                setLayoutPopoverPage(-1);
              }
            }}
          >
            {/* Grid as a whole is centered in the area; pages fill each row
                left→right so a partial last row stays left-aligned. Fixed
                auto-fit columns give exactly that (flex-wrap can't). */}
            <div
              className="grid content-start gap-5"
              style={{
                gridTemplateColumns: `repeat(auto-fit, ${BATCH_PAGE_WIDTH(canvasRatio)}px)`,
                justifyContent: "center",
              }}
            >
              {groups.map((group, gi) => {
                const tmpl = templateForPage(gi, group);
                const w = BATCH_PAGE_WIDTH(canvasRatio);
                const pool = getTemplatesForCount(group.length);
                const popoverOpen = layoutPopoverPage === gi;
                const dragTarget = cellDrag?.target?.page === gi ? cellDrag.target.cell : -1;
                const dragSource = cellDrag?.moved && cellDrag.fromPage === gi ? cellDrag.fromCell : -1;
                return (
                  <div key={gi} className="group/page relative" data-testid="batch-page-card">
                    <div
                      className={cx(
                        "relative overflow-hidden rounded-app ring-1 transition-shadow",
                        dragTarget >= 0 ? "ring-[rgb(var(--accent-color))]" : "ring-border/80",
                      )}
                      style={{ width: `${w}px`, aspectRatio: canvasRatio }}
                    >
                      <CollageCanvas
                        ref={(el) => { batchPageRefs.current[gi] = el; }}
                        images={group}
                        template={tmpl}
                        canvasRatio={canvasRatio}
                        gap={gap}
                        padding={padding}
                        borderRadius={borderRadius}
                        edgeBlend={edgeBlend}
                        bgColor={bgColor}
                        exportWidth={exportWidth}
                        mode="batch"
                        sharedStates={batchCellStates.current}
                        highlightCell={dragTarget}
                        dimCell={dragSource}
                        showGaps={showGaps}
                        onCoverageChange={(n) => setBatchGapCells((prev) => (prev[gi] === n ? prev : { ...prev, [gi]: n }))}
                        className="h-full w-full"
                        onCellDragOut={(cellIdx, e) => beginCellDrag(gi, cellIdx, e)}
                        onReplace={(cellIdx) => beginReplace(group[cellIdx])}
                        onRemove={(cellIdx) => removeBatchImage(group[cellIdx])}
                      />
                      {/* Per-page layout: lives on the card, so "only this page"
                          needs no explanation. Shown on hover / while open. */}
                      <button
                        type="button"
                        title={t("pageLayoutBtn")}
                        data-testid="page-layout-btn"
                        className={cx(
                          "absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-md bg-black/55 text-white/85 backdrop-blur-sm transition-opacity hover:bg-black/75",
                          popoverOpen ? "opacity-100" : "opacity-0 group-hover/page:opacity-100",
                        )}
                        onClick={(e) => { e.stopPropagation(); setLayoutPopoverPage(popoverOpen ? -1 : gi); }}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {popoverOpen && (
                      <div
                        className="absolute right-0 top-9 z-20 w-[196px] rounded-lg border border-border/60 bg-chrome p-2 shadow-menu"
                        data-testid="page-layout-popover"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="px-1 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted2">
                          {t("pageTitle", { n: gi + 1, imgs: group.length })}
                        </div>
                        <TemplateGrid
                          templates={pool}
                          activeId={tmpl?.id}
                          ratio={canvasRatio || 1}
                          onSelect={(picked) => setPageOverrides((prev) => ({ ...prev, [gi]: picked.id }))}
                        />
                      </div>
                    )}
                    <div className="mt-1.5 px-0.5 text-[11px] text-muted">
                      {t("pageTitle", { n: gi + 1, imgs: group.length })}
                    </div>
                  </div>
                );
              })}
            </div>
            {/* Drag ghost: thumbnail of the picked-up image following the cursor */}
            {cellDrag?.moved && (
              <div
                className="pointer-events-none fixed h-16 w-16 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-app shadow-overlay ring-2 ring-[rgb(var(--accent-color))]"
                style={{ left: cellDrag.x, top: cellDrag.y, zIndex: Z.overlayDrag }}
              >
                {(() => {
                  const src = cellDrag.item?.preview_path || cellDrag.item?.image_preview_path || cellDrag.item?.image_path;
                  return src ? <img src={localFileUrl(src)} alt="" className="h-full w-full object-cover" /> : null;
                })()}
              </div>
            )}
          </div>
        ) : (
        <div className="flex min-w-0 flex-1 items-center justify-center p-8">
          <div
            className="relative"
            style={{
              aspectRatio: canvasRatio,
              maxWidth: "100%",
              maxHeight: "100%",
              width: canvasRatio >= 1 ? "100%" : "auto",
              height: canvasRatio < 1 ? "100%" : "auto",
            }}
          >
            <CollageCanvas
              ref={canvasRef}
              images={images}
              template={template}
              canvasRatio={canvasRatio}
              gap={gap}
              padding={padding}
              borderRadius={borderRadius}
              edgeBlend={edgeBlend}
              bgColor={bgColor}
              exportWidth={exportWidth}
              showGaps={showGaps}
              onCoverageChange={setSingleGapCells}
              // No CSS radius on the element: it clipped the corner of whatever
              // ran to the edge (the photo, the selection ring) that the export
              // itself does not clip.
              className="h-full w-full"
              onSwap={(a, b) => {
                setImages((prev) => {
                  const next = [...prev];
                  [next[a], next[b]] = [next[b], next[a]];
                  return next;
                });
              }}
              onReplace={openReplacePicker}
              // The cell under the pointer goes; the side list's Remove is the
              // same operation, but there the row has to be matched to a cell first.
              onRemove={(idx) => setImages((prev) => prev.filter((_, i) => i !== idx))}
              onSelectionChange={setSelectedCellIdx}
              onSelectedStateChange={setSelectedCellState}
            />
          </div>
        </div>
        )}

        {/* Right panel */}
        <div
          className="shrink-0 overflow-hidden border-l border-border/60 bg-chrome"
          style={{ width: `${PANEL_WIDTH}px` }}
        >
          {mode === "batch" ? (
            <BatchPanel
              imageCount={images.length}
              groups={groups}
              groupSize={groupSize}
              onGroupSizeChange={setGroupSize}
              orderBy={orderBy}
              onOrderByChange={chooseOrder}
              remainderMode={remainderMode}
              onRemainderModeChange={setRemainderMode}
              templateId={batchTemplateId}
              onTemplateIdChange={applyLayoutToAllPages}
              canvas={canvasSettings}
              coverage={coverage}
              exportWidth={exportWidth}
              onExportWidthChange={setExportWidth}
              namePrefix={namePrefix}
              onNamePrefixChange={setNamePrefix}
              images={orderedImages}
              onRemoveImage={removeBatchImage}
              onAddImages={openAddPicker}
              onShuffle={shuffleOrder}
            />
          ) : (
          <CollagePanel
            images={images}
            onImagesChange={setImages}
            template={template}
            onTemplateChange={chooseTemplate}
            canvas={canvasSettings}
            coverage={coverage}
            exportWidth={exportWidth}
            onExportWidthChange={setExportWidth}
            onAddImages={openAddPicker}
            onShuffle={shuffleOrder}
            leftOut={leftOut}
            onSwitchToBatch={() => setMode("batch")}
            selectedCellIdx={selectedCellIdx}
            selectedCellZoom={selectedCellState.zoom}
            onSelectedZoomChange={(z) => canvasRef.current?.setSelectedZoom(z)}
            onCenterSelected={() => canvasRef.current?.centerSelected()}
            onResetSelected={() => canvasRef.current?.resetSelected()}
            onDeselect={() => canvasRef.current?.deselect()}
          />
          )}
        </div>
      </div>

      {showPicker && (
        <ImagePickerModal
          excludeIds={excludeIds}
          collections={collections}
          summary={summary}
          replaceMode={replaceIndex >= 0}
          onAdd={(pickedItems) => {
            if (replaceIndex >= 0 && pickedItems.length > 0) {
              setImages((prev) => {
                const next = [...prev];
                next[replaceIndex] = pickedItems[0];
                return next;
              });
            } else {
              setImages((prev) => [...prev, ...pickedItems]);
            }
            closePicker();
          }}
          onClose={closePicker}
        />
      )}
    </div>
  );
  return <LayerScope layer={collageLayer}>{content}</LayerScope>;
}
