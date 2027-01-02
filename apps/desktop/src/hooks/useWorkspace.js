import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { invalidateAnnotations, seedAnnotations } from "../components/annotation/annotationStore";
import { invalidateTagGroups, invalidateTags, seedTags } from "../components/annotation/tagStore";
import api from "../api";
import useJobs from "./useJobs";
import useCollections from "./useCollections";
import useAssetMutations from "./useAssetMutations";
import useImportPipeline from "./useImportPipeline";
import { usePref } from "./usePref";
import { sidebarSlide } from "../components/sidebarSlide";
import { createSourceCheckQueue, createSourcePresence, detailWithSeenSource } from "./sourcePresence";
import { createRefreshGate } from "./refreshGate";
import { adoptLegacyPref, bool, intIn, oneOf, readPref, writePref } from "../utils/prefs";
import { isEmptyValue,
  DEFAULT_SCOPE, LIBRARY_SORTS, appendPage, folderBase, chooseSelectionAfterReload, detailIsStale, editScopeFromRules, filterItemsByQuery, facetScopeOf, hasRefinement, isNarrowedScope, rulesDirty,
  rulesFromScope, scopeFromRules, scopeKeyOf, searchScopeOf, rejectedFilters, showsRejected, sortOutsideFolder,
  isUnknownAsset, scopeShowsMissingOnly, shouldResetScopeForReveal, stillInCatalog,
  readGalleryRows, unchangedGalleryRows,
  GOES_BY, NO_SEARCH, RELEVANCE, searchFor, foundFor, isAnswered, isAnsweredAgain, isSameChoice, isSearch, questionKey, questionOf, sortOf,
} from "./workspaceLogic";
import { findPlace } from "./lastPlace";
import { listText, pickedAssetIds } from "../utils/pickList";
import { closeQuestion } from "../components/confirm";

const PAGE_SIZE = 180;
const MAX_PAGES = 12; // as far as a photo is looked for, and read up to
const READ_ON_MS = 2000; // as long as the grid waits for the page of the photo picked
// How long the grid waits for a search before it shows the words' photos alone.
const FIND_PATIENCE_MS = 1500;
const NO_CHANGES = Object.fromEntries(["words", "pictures", "photos", "again", ...Object.keys(GOES_BY)].map((what) => [what, 0]));
// How long the sidebar counts wait after a rating for the next one.
const SUMMARY_REFRESH_DELAY_MS = 250;
// How long the grid waits to try a view again that failed twice, and the Inspector a photo's details.
const RETRY_READ_MS = 5000;

// The library sort is remembered (utils/prefs.js): the app opens, and a
// catalog switch lands, on All Assets in the order last picked.
const SORT_PREF = "gallery.sort";
// Inside a folder, whether the folders under it show too (the toolbar's
// switch); one choice for every folder, remembered.
const SUBFOLDERS_PREF = "folder.includeDescendants";
const readIncludeDescendants = () => readPref(SUBFOLDERS_PREF, true, bool);
const startScope = () => ({ ...DEFAULT_SCOPE, sort: readPref(SORT_PREF, DEFAULT_SCOPE.sort, oneOf(LIBRARY_SORTS)) });

// The theme and the pane widths are remembered too. Earlier versions kept
// them under bare localStorage keys; those move under the pref keys once.
export const THEMES = ["dark", "light", "system"];
// The ranges usePaneResize drags within (App.jsx).
export const SIDEBAR_WIDTH_RANGE = [200, 360];
export const INSPECTOR_WIDTH_RANGE = [240, 420];
adoptLegacyPref("afterframe-theme", "theme");
adoptLegacyPref("afterframe-sidebar-width", "sidebarWidth", Number);
adoptLegacyPref("afterframe-inspector-width", "inspectorWidth", Number);

// editorOpenRef: is a photo being edited? Read by a refresh when it lands.
// startPlace: where the user was last (lastPlace.js), for the gallery to open
// on; null: All Assets. onPersonOpened(group): it is a person.
export default function useWorkspace({ dense = false, pushToast, onShowMissing, editorOpenRef = null, startPlace = null, onPersonOpened } = {}) {
  const { t } = useTranslation("app");
  const [theme, setTheme] = usePref("theme", "dark", oneOf(THEMES));
  const [sidebarWidth, setSidebarWidth] = usePref("sidebarWidth", 240, intIn(...SIDEBAR_WIDTH_RANGE));
  const [inspectorWidth, setInspectorWidth] = usePref("inspectorWidth", 300, intIn(...INSPECTOR_WIDTH_RANGE));
  const [info, setInfo] = useState(null);
  const [summary, setSummary] = useState(null);
  const [roots, setRoots] = useState([]);
  const [items, setItems] = useState([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // Whether the cards' originals are there, as last asked (sourcePresence.js):
  // browse rows carry the catalog's stored flag, the grid asks about the cards
  // in view, and a refreshed page keeps what was seen.
  const sourcePresenceRef = useRef(null);
  if (!sourcePresenceRef.current) sourcePresenceRef.current = createSourcePresence();
  const sourceCheckQueueRef = useRef(null);
  if (!sourceCheckQueueRef.current) {
    sourceCheckQueueRef.current = createSourceCheckQueue({
      presence: sourcePresenceRef.current,
      checkSources: api.has("checkSources") ? (options) => api.checkSources(options) : null,
      apply: () => {
        setItems((current) => sourcePresenceRef.current.overlay(current));
        setDetail((current) => (current ? detailWithSeenSource(sourcePresenceRef.current, current) : current));
      },
    });
  }
  const [detail, setDetail] = useState(null);
  // What the Inspector shows right now, for code that runs after an await.
  const detailRef = useRef(null);
  detailRef.current = detail;
  // The browse destination is ONE value. Every way of changing what the grid
  // shows (sidebar status, a collection, typed search, facet chips, sort, the
  // Discover tiles, a person, an agent reveal) writes this object; one effect
  // below browses it. Nothing reads status/filters/query as separate state
  // across an await any more — that is what let a background refresh, or an
  // older click, land last with a scope the user had already left (#68).
  // `visit`: how many times the gallery was taken to a place, were it the same one again.
  const [{ scope, visit }, drawScope] = useState(() => ({ scope: startScope(), visit: 0 }));
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  // The last one written, which React draws a moment later: until then `scope`
  // and scopeRef are the one before it. A click goes by this one.
  const latestScopeRef = useRef(scope);
  // The times what is written came to another choice of the user's: a place, a
  // text, or how it is asked.
  const movesRef = useRef(0);
  const latestVisitRef = useRef(0);
  // The browse effect left the place on screen as it is, for one written since.
  const leftUnreadRef = useRef(false);
  // The place this start goes back to, until it is known whether it is still
  // there: the scope is All Assets so far, and nothing is browsed, or All
  // Assets would show first. Whatever is opened, searched or filtered
  // meanwhile (every one a write below) is what the user wants instead.
  const [returning, setReturning] = useState(startPlace);
  const returningRef = useRef(returning);
  const endReturn = useCallback(() => {
    returningRef.current = null;
    setReturning(null);
  }, []);
  const setScopeState = useCallback((write) => {
    endReturn();
    const last = latestScopeRef.current;
    const next = typeof write === "function" ? write(last) : write;
    if (next === write) latestVisitRef.current += 1;
    const key = scopeKeyOf(last);
    const isOther = scopeKeyOf(next) !== key;
    if (isOther || !isSameChoice(last, next)) movesRef.current += 1;
    if (isOther) {
      // Written over before it was drawn, with its photos in the grid, or the
      // place on screen not read for it: that one may be the next one drawn.
      const undrawn = key !== scopeKeyOf(scopeRef.current);
      if (undrawn && (key === loadedScopeRef.current || leftUnreadRef.current)) setNavigation((count) => count + 1);
    }
    latestScopeRef.current = next;
    const at = latestVisitRef.current;
    drawScope((drawn) => (drawn.scope === next && drawn.visit === at ? drawn : { scope: next, visit: at }));
  }, [endReturn]);
  const updateScope = useCallback((patch) => setScopeState((current) => ({ ...current, ...patch })), [setScopeState]);
  const replaceScope = useCallback((next) => setScopeState({ ...DEFAULT_SCOPE, ...next }), [setScopeState]);
  // What the search box holds. It narrows the current page locally at once and
  // becomes scope.query after the debounce. The ref has the last text written,
  // drawn or not, as latestScopeRef has the scope.
  const [typedQuery, drawTypedQuery] = useState("");
  const typedQueryRef = useRef(typedQuery);
  const setTypedQuery = useCallback((text) => {
    if (text !== typedQueryRef.current) {
      movesRef.current += 1;
      endReturn();
    }
    typedQueryRef.current = text;
    drawTypedQuery(text);
  }, [endReturn]);
  const [facetValues, setFacetValues] = useState(null); // dropdown/slider options
  const [selectedAssetId, setSelectedAssetIdState] = useState(null);
  const selectedAssetIdRef = useRef(null);
  const relatedNavigationRef = useRef(0);
  const detailRequestRef = useRef(0);
  const switchesRef = useRef(0); // to another library, that are on their way
  const [detailRetries, setDetailRetries] = useState(0);
  const [revealAssetRequest, setRevealAssetRequest] = useState(null);
  // Inspector relationships may point outside the active search/filter page.
  // Keep that explicit selection authoritative while background browse
  // requests settle; otherwise a late response replaces it with the first
  // visible gallery item and briefly clears the inspector.
  const relatedSelectionRef = useRef(false);
  const setSelectedAssetId = useCallback((value) => {
    relatedNavigationRef.current += 1;
    relatedSelectionRef.current = false;
    setSelectedAssetIdState((current) => {
      const next = typeof value === "function" ? value(current) : value;
      selectedAssetIdRef.current = next;
      return next;
    });
  }, []);
  const setRelatedAssetId = useCallback((assetId) => {
    relatedSelectionRef.current = Boolean(assetId);
    selectedAssetIdRef.current = assetId || null;
    setSelectedAssetIdState(assetId || null);
  }, []);
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserReady, setBrowserReady] = useState(false);
  // Which opening of a catalog the window shows: 1 for the one it started
  // with, one more for each switch, back to a catalog opened before too. It
  // moves when all of the new catalog is in; `browserReady` with `info` can't
  // tell, as the first photos come before the new catalog's path does.
  const [catalogOpening, setCatalogOpening] = useState(1);
  const latestOpeningRef = useRef(1);
  const [browserLoadingMore, setBrowserLoadingMore] = useState(false);
  const [browserHasMore, setBrowserHasMore] = useState(true);
  const [browserOffset, setBrowserOffset] = useState(0);
  // How far the grid (itemsRef) reaches into its view, for what waited since.
  const reachRef = useRef(null);
  reachRef.current = { hasMore: browserHasMore, rows: browserOffset };
  // Monotonic catalog-content revision: bumped on every refreshAll, every
  // catalog-changed event (imports, metadata refresh, agent writes) AND every
  // in-UI mutation below (deletes, collection membership, ratings) — those
  // update local React state directly without a catalog-changed broadcast.
  // Consumers (the map point cache) use it as an invalidation token — asset
  // COUNTS can stay identical across real changes, so counting is not enough.
  const [catalogRevision, setCatalogRevision] = useState(0);
  const bumpCatalogRevision = () => setCatalogRevision((revision) => revision + 1);
  // The sidebar counts after an in-UI write that moves one (a rating: Rated,
  // and the entry itself, shown once something is rated). Those writes send
  // no catalog-changed, so nothing else asks. One ask after a run of key
  // presses, not one per key: the sidecar is serial.
  const summaryTimerRef = useRef(null);
  const refreshSummarySoon = () => {
    clearTimeout(summaryTimerRef.current);
    summaryTimerRef.current = setTimeout(() => {
      void api.getSummary().then((next) => next && setSummary(next)).catch(() => {});
    }, SUMMARY_REFRESH_DELAY_MS);
  };
  // Supersession: every browse takes the next id; a response whose id is no
  // longer current is dropped. The later request always wins, whoever sent it.
  const browserRequestIdRef = useRef(0);
  // (Of a reveal, which reads one page after another, there is no telling.)
  const readsBegun = () => (revealRef.current ? null : browserRequestIdRef.current);
  // Takes photos out of the library, or out of the folder on screen. → what
  // `call` answers, and which reads had begun by then (photosDropped).
  async function takeOut(call) {
    const since = readsBegun();
    const written = writing("photos");
    try {
      return [await call(), since];
    } finally {
      written(true);
    }
  }
  // The last browse to read a page rather than every row, unless its answer
  // was the end of them: while it is the latest, more may be to come than
  // browserHasMore, drawn before it landed, says. 0 for none.
  const pageRequestRef = useRef(0);
  // Key of the scope the grid currently shows. The browse effect compares the
  // rendered scope against it; a reveal that loads a scope itself sets it
  // first so the effect does not browse the same destination again.
  const loadedScopeRef = useRef(null);
  // That scope, its answer with it, for as long as its photos are in the grid: also while
  // another is read. Null in a grid that was cleared. And which place that is: `id` is another
  // with the photos of another, and not for a read that keeps the view; `answer` counts a
  // search's answers there, each of which may put the same photos in another order.
  const shownScopeRef = useRef(null);
  const [gridPlace, setGridPlace] = useState({ id: 0, answer: 0 });
  function showsScope(next, { keepsView = false } = {}) {
    const shown = shownScopeRef.current;
    if (!keepsView || !shown || !isSameChoice(shown, next)) setGridPlace(({ id }) => ({ id: id + 1, answer: 0 }));
    else if (isAnsweredAgain(shown, next)) setGridPlace(({ id, answer }) => ({ id, answer: answer + 1 }));
    shownScopeRef.current = next;
  }
  // The reads of that scope's photos, from the first on: `wanted`, the last
  // one there was a reason for; `shown`, the one the grid has; `request`, its
  // number while it is out; `words`, which of the library's `changes` it
  // knows of. Whatever is done to all of a view is done to what the grid
  // shows, so not while there is another read to come (settledView). `page` is
  // the number of a next page that is out.
  const readRef = useRef({ wanted: 0, shown: 0, request: 0, words: 0, page: 0 });
  function wantRead() {
    const read = readRef.current;
    read.words = changesRef.current.words;
    return ++read.wanted;
  }
  const isReadShown = () => readRef.current.shown === readRef.current.wanted;
  const isReadOut = () => readRef.current.request === browserRequestIdRef.current;
  // The scope to read again: also one a reveal has just brought, not drawn yet.
  const scopeShown = () => (scopeKeyOf(latestScopeRef.current) === loadedScopeRef.current ? latestScopeRef : scopeRef).current;
  // A read given up for a reveal, or not begun during one, is begun again.
  async function readWhatWasMissed() {
    if (isReadShown() || revealRef.current || isReadOut()) return;
    await loadBrowser({ scope: scopeShown(), preserveView: true });
  }
  // Numbers every loadedBrowse set. The rendered loadedBrowse carries its
  // number, so a reveal can tell whether the last one set has been drawn.
  const loadedBrowseTokenRef = useRef(0);
  // What goes with the last loadedBrowse set: its rows, and how far into its
  // scope they reach (`offset`). They are set in the same batch, and React
  // draws them later; until it has, a reveal reads them here instead of the
  // last render's. `rows` is a function, so an appended page is only joined
  // to the rows before it when a reveal asks; it returns null while the rows
  // are still to come (revealAssets).
  const loadedRowsRef = useRef(null);
  // A reveal in flight owns the gallery: background catalog-changed refreshes
  // must not supersede it mid-way ("Selected N photos" with nothing selected).
  // User scope changes still win — they go through the effect, not this gate.
  const revealRef = useRef(null);
  // revealAsset's: whether that one still has the gallery (`holds`), and
  // whether it began in the contact sheet (`dense`).
  const revealHoldRef = useRef(null);
  // Settles when the reveal in flight ends (holdReveal): a background
  // refresh waits for it instead of superseding it (refreshAll).
  const revealSettledRef = useRef(null);
  function holdReveal(id, hold = null) {
    revealRef.current = id;
    revealHoldRef.current = hold;
    let settle;
    revealSettledRef.current = new Promise((resolve) => { settle = resolve; });
    return () => {
      if (revealRef.current === id) revealRef.current = revealHoldRef.current = null;
      settle();
    };
  }
  async function revealSettled() {
    while (revealRef.current && revealSettledRef.current) await revealSettledRef.current;
  }

  const rawDirs = useMemo(
    () => roots.filter((item) => item.root_type === "raw").map((item) => item.path),
    [roots],
  );
  const imageDirs = useMemo(
    () => roots.filter((item) => item.root_type === "image").map((item) => item.path),
    [roots],
  );

  // Unified job polling lives in useJobs; domain reactions flow through this
  // bridge ref (reassigned every render → the timer never sees stale closures).
  const jobsBridgeRef = useRef({});
  const { activeJobs, lastFinishedJob, pokeJobs, cancelJob, pauseJob, resumeJob, resetJobs } = useJobs(jobsBridgeRef);

  // The three domain hooks below read this hook's state through the same
  // kind of ref: assigned after the state they need exists, before anything
  // can call them (the first calls come from effects and events).
  const importBridgeRef = useRef({});
  const importPipeline = useImportPipeline(importBridgeRef, activeJobs, lastFinishedJob);
  const { importTask } = importPipeline;
  const collectionsBridgeRef = useRef({});
  const collectionsApi = useCollections(collectionsBridgeRef, info?.catalogPath || null);
  const { collections, setCollections, hasSmartCollections, loadCollections } = collectionsApi;
  const mutationsBridgeRef = useRef({});
  const assetMutations = useAssetMutations(mutationsBridgeRef);
  const { dropLoadedItems } = assetMutations;

  jobsBridgeRef.current = {
    refreshAll: (opts) => refreshAll(opts),
    // Colours changed nothing about which photos are in the grid or their
    // order: only the Colour chip (options exist now) and the open photo's
    // palette. A full refresh would re-browse and lose a scrolled position.
    // The look-alike index grew: the open photo's similar strip and the
    // sidebar's count; a grid showing look-alikes gets its new members.
    visualReady: () => {
      refreshShownDetail();
      void api.getSummary().then((next) => next && setSummary(next)).catch(() => {});
      if (scopeRef.current.status === "lookalikes") void refreshBrowse();
    },
    colorsReady: () => {
      loadFacetValues();
      refreshShownDetail();
      // A grid narrowed by colour was answered from the colours the catalog
      // had at the time; new ones can change its membership.
      if (!isEmptyValue(scopeRef.current.filters?.color)) void refreshBrowse();
    },
  };
  importBridgeRef.current = {
    t, pushToast, info, summary, rawDirs, imageDirs, setRoots, pokeJobs,
    refreshAll: (opts) => refreshAll(opts),
    refreshDuringImport: () => refreshBrowse([]),
    setSummary,
  };
  collectionsBridgeRef.current = {
    t, pushToast, scopeRef, updateScope,
    goTo: (next) => goTo(next),
    openSmartCollection: (collection) => openSmartCollection(collection),
    scopeToSave: () => answeredNow(scopeAsTyped()),
    bumpCatalogRevision,
    refreshBrowse: (ids) => refreshBrowse(ids),
    takeOut, dropLoadedItems,
  };
  mutationsBridgeRef.current = {
    t, pushToast, itemsRef, detailRef, setItems, setDetail, scopeRef,
    refreshBrowse: (ids) => {
      // A version picked in the Inspector, once it is among the rows, leaves the view with what was
      // written to it, and the selection, as any other photo does.
      const selected = selectedAssetIdRef.current;
      if (ids.includes(selected) && itemsRef.current.some(({ asset_id: id }) => id === selected)) relatedSelectionRef.current = false;
      return refreshBrowse(ids);
    },
    writing,
    takeOut, refreshShownDetail,
    // Rows that were asked for before a photo was written to, and are still
    // to come, have what it was before.
    readsBegun: () => browserRequestIdRef.current,
    photosWritten: (ids, since) => {
      const { request, page } = readRef.current;
      if (revealRef.current || [request, page].some((out) => out && out <= since)) void readAgain(ids);
    },
    // Photos that were taken out are gone from the grid already. A read that
    // is out would bring them back, and a page that was asked for meanwhile
    // (after `since`) left out as many.
    photosDropped: (since) => {
      changed("photos");
      if (since !== browserRequestIdRef.current || !isReadShown() || revealRef.current || readRef.current.page === since) void refreshBrowse();
    },
    loadCollections, hasSmartCollections,
    loadFacetValues: () => loadFacetValues(),
    refreshSummarySoon,
    missingChecked: () => missingChanged(),
    bumpCatalogRevision, selectedAssetIdRef, setSelectedAssetId, setBrowserOffset,
  };

  // Settings starts people indexing outside the import/annotation hooks. Wake
  // the shared job poller so the Activity Center and dock appear immediately.
  useEffect(() => {
    const onPeopleIndexStarted = (event) => {
      const job = event.detail;
      pokeJobs(job?.jobId ? { jobId: job.jobId, jobType: "people_index" } : undefined);
    };
    // Settings ▸ Photo Analysis, which says the type.
    const onAnalysisStarted = ({ detail }) => pokeJobs(detail);
    window.addEventListener("analysis:started", onAnalysisStarted);
    window.addEventListener("people-index:started", onPeopleIndexStarted);
    return () => {
      window.removeEventListener("analysis:started", onAnalysisStarted);
      window.removeEventListener("people-index:started", onPeopleIndexStarted);
    };
  }, [pokeJobs]);

  // theme is a *preference*: "dark" | "light" | "system". "system" follows the
  // OS color scheme live; explicit values pin it. The applied value lands on
  // documentElement.dataset.theme (the only thing the CSS keys off).
  useEffect(() => {
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const effective = theme === "system" ? (mql.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = effective;
      // Desktop: keep the native window appearance in step (traffic-light colours).
      api.setTheme?.(theme);
    };
    apply();
    if (theme !== "system") return undefined;
    mql.addEventListener("change", apply);
    return () => mql.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    document.documentElement.style.setProperty("--sidebar-width", `${sidebarWidth}px`);
  }, [sidebarWidth]);

  useEffect(() => {
    document.documentElement.style.setProperty("--inspector-width", `${inspectorWidth}px`);
  }, [inspectorWidth]);

  // Project only while typing or awaiting the new result. Even a full card
  // lacks some searchable fields (e.g. tag aliases), so trust every server
  // match once the query lands, whether paged or in the compact index.
  const [indexedScope, setIndexedScope] = useState(null);
  const indexedKey = useMemo(() => indexedScope && scopeKeyOf(indexedScope), [indexedScope]);
  const [loadedBrowse, setLoadedBrowse] = useState(null);
  // Sets loadedBrowse, numbered, and notes the rows that go with it.
  function noteLoadedBrowse(key, query, rows, offset) {
    loadedRowsRef.current = { query, rows, offset };
    setLoadedBrowse({ key, query, token: ++loadedBrowseTokenRef.current });
  }
  const isLoadedDrawn = () => (loadedBrowse?.token ?? 0) === loadedBrowseTokenRef.current;
  const scopeKey = useMemo(() => scopeKeyOf(scope), [scope]);
  // What found the loaded photos: the text of the scope on screen if they are
  // its photos. They may have been read for the same search in other words.
  const loadedFor = loadedBrowse?.key === scopeKey ? scope.query.trim() : loadedBrowse?.query ?? "";
  const projecting = typedQuery.trim() !== loadedFor;
  // None of the loaded photos has the words: what was there stays until the
  // answer comes. It may know a photo by what it shows.
  const filteredItems = useMemo(() => {
    const matching = projecting ? filterItemsByQuery(items, typedQuery) : items;
    return matching.length ? matching : items;
  }, [items, typedQuery, projecting]);

  // Typed search → scope.query after 250ms. Programmatic scope changes set
  // both at once (browseTo, reveals), so this only fires for keystrokes. The
  // timer is kept in a ref so a reveal can cancel it: a click on a related
  // version while the search is still debouncing must not be overridden by
  // that search landing 200 ms later.
  const searchTimerRef = useRef(null);
  useEffect(() => {
    searchSoon();
    return () => clearTimeout(searchTimerRef.current);
  }, [typedQuery]); // eslint-disable-line react-hooks/exhaustive-deps
  const isTypedAhead = ({ query }) => typedQueryRef.current.trim() !== query.trim();
  function searchSoon() {
    clearTimeout(searchTimerRef.current);
    if (isTypedAhead(latestScopeRef.current)) searchTimerRef.current = setTimeout(searchTyped, 250);
  }
  function searchTyped() {
    clearTimeout(searchTimerRef.current);
    if (isTypedAhead(latestScopeRef.current)) updateScope(searchFor(latestScopeRef.current, typedQueryRef.current));
  }
  // What the user means at a click: also what is typed and not asked yet.
  function scopeAsTyped() {
    const now = latestScopeRef.current;
    return isTypedAhead(now) ? { ...now, ...searchFor(now, typedQueryRef.current) } : now;
  }

  // The text in the scope, asked of the search (find.py) in the place on
  // screen. The grid waits for the answer (browseCurrentScope), so that each
  // question draws it once: the photos that have the words, and with the
  // picture model the ones that show what they say, the best first; or the
  // ones a list of names is of.
  //
  // One question is out at a time, and what is asked next is read off the
  // scope when it is back: a text typed over is not asked, and no answer lands
  // that the scope doesn't ask for. An answer is good until the library
  // changes (`changes`): then the same is asked again, with it still there.
  const question = useMemo(() => questionKey(scope), [scope]);
  const unanswered = question != null && !isAnswered(scope);
  // How often words of photos were indexed, their pictures compared or the
  // photos in the grid changed, and Enter asked again; and how often each
  // thing was written to photos (GOES_BY). A list names its photos one by one;
  // whatever else was found, the grid reads again by itself.
  const changesRef = useRef(NO_CHANGES);
  const [changes, setChanges] = useState(NO_CHANGES);
  function changed(what) {
    changesRef.current = { ...changesRef.current, [what]: changesRef.current[what] + 1 };
    setChanges(changesRef.current);
  }
  // Whether the scope's answer is of before. What a text says of the photos,
  // such as their stars, is known when it is answered: a write made until then
  // is looked at once more.
  const isOutdated = (scope) => {
    const { asOf, pictures, list } = scope.found;
    const now = changesRef.current;
    return asOf?.words !== now.words || asOf.again !== now.again || (pictures !== "unused" && asOf.pictures !== now.pictures)
      || (!!list && (asOf.photos !== now.photos || Object.keys(GOES_BY).some((kind) => asOf[kind] !== now[kind] && GOES_BY[kind](scope))));
  };
  // The writes that are on their way: the grid shows them already, and what is
  // read meanwhile may not have them.
  const writesRef = useRef(new Set());
  function writing(kind) {
    let settle;
    const write = new Promise((resolve) => { settle = resolve; });
    writesRef.current.add(write);
    return (written) => {
      writesRef.current.delete(write);
      if (written) changed(kind);
      settle();
    };
  }
  async function writesIn() {
    while (writesRef.current.size) await Promise.all(writesRef.current);
  }
  // A first question can take seconds on a cold disk: its words are looked up
  // by themselves meanwhile. This is the question that takes that long. Not
  // while a reveal is in flight: a version clicked before the answer has the
  // grid, and reading the words would take it from the click.
  const [slow, setSlow] = useState(null);
  const awaitingFind = unanswered && slow !== question;
  useEffect(() => {
    if (!unanswered) return undefined;
    let over = false;
    const waited = setTimeout(async () => {
      await revealSettled();
      if (!over) setSlow(question);
    }, FIND_PATIENCE_MS);
    return () => { over = true; clearTimeout(waited); setSlow(null); };
  }, [question, unanswered]);

  async function answerFor(asked) {
    const asOf = changesRef.current;
    const answer = await Promise.resolve(api.find(questionOf(asked))).catch((error) => {
      console.warn("[search] looked up as words:", error?.message || error);
      return null;
    });
    return foundFor(asked, answer, asOf);
  }
  const askingRef = useRef(false);
  const [round, setRound] = useState(0);
  // What was asked last, and which changes it knew of: a question that fails,
  // or is answered in part, is not asked on and on, only for the next change
  // or when the user comes back to it.
  const triedRef = useRef(null);
  useEffect(() => { triedRef.current = null; }, [question]);
  const askQuestion = useEffectEvent(async () => {
    if (askingRef.current || question == null) return;
    const lacking = () => scope.found.failed || scope.found.stale || scope.found.partial || isOutdated(scope);
    if (!unanswered && (triedRef.current === changesRef.current || !lacking())) return;
    askingRef.current = true;
    triedRef.current = changesRef.current;
    const opening = latestOpeningRef.current;
    const found = await answerFor(scope);
    // What it brings is another scope to browse: a reveal in flight, which
    // asks for itself, is let finish first. It may leave the search.
    await revealSettled();
    askingRef.current = false;
    setRound((count) => count + 1);
    if (opening !== latestOpeningRef.current) return;
    setScopeState((now) => {
      if (questionKey(now) !== found.key) return now;
      const held = isAnswered(now) ? now.found : null;
      // Asked again and not answered: what is there stays, for what it is.
      if (held && !held.failed && found.failed) return { ...now, found: { ...held, stale: true } };
      return { ...now, found: { ...found, showWeaker: !!held?.showWeaker } };
    });
  });
  useEffect(() => { void askQuestion(); }, [question, scope.found, changes, round]);
  // A scope that is about to be read by something else than the grid.
  async function answered(asked) {
    return questionKey(asked) == null || isAnswered(asked) ? asked : { ...asked, found: await answerFor(asked) };
  }
  // One whose text is about to be kept for what it says (a smart collection).
  // The words alone, which the grid makes do with when there is no answer,
  // would lose its conditions for good, and an answer from before the library
  // changed what is there since: no answer of now, nothing kept.
  async function answeredNow(asked) {
    const opening = latestOpeningRef.current;
    for (let turn = 0; ; turn += 1) {
      await writesIn();
      if (opening !== latestOpeningRef.current) break;
      if (questionKey(asked) == null || (isAnswered(asked) && !asked.found.failed && !asked.found.stale && !isOutdated(asked))) return asked;
      if (turn === 4) break;
      asked = { ...asked, found: await answerFor(asked) };
      if (asked.found.failed) throw new Error(t("searchNotRead"));
    }
    throw new Error(t("stillSearching"));
  }
  // There is a model now, or photos it had not seen.
  useEffect(() => {
    const onCompared = () => changed("pictures");
    window.addEventListener("semantic:changed", onCompared);
    return () => window.removeEventListener("semantic:changed", onCompared);
  }, []);

  // `navigation` has the effect below look at the grid again although the scope
  // is of the place it was of. It counts the times goTo cleared the grid: a
  // cleared grid is always browsed again, even when the scope it ends on is the
  // one it started from (away and back within one batch of updates). The scopes
  // written over before they were drawn that the grid had changed for, or the
  // effect had waited for. And the reveals that ended: one may have brought no
  // photos, or not all a contact sheet shows.
  const [navigation, setNavigation] = useState(0);
  // The one place a scope change turns into a browse. Runs after the render
  // that committed the new scope, so it always browses what the user sees in
  // the sidebar/chips/toolbar — never a value captured before an await.
  // An expanded browse stays valid at every size. Scrolling back to cards
  // must not discard selections or fetch the intervening pages.
  const browseCurrentScope = useEffectEvent(() => {
    if (returning) return;
    // Another was written since, and may be loaded: it is looked at when drawn.
    leftUnreadRef.current = scopeKeyOf(latestScopeRef.current) !== scopeKey;
    if (leftUnreadRef.current) return;
    if (awaitingFind) {
      // A place just opened with text in the box: its photos are on their way.
      if (!loadedScopeRef.current) setBrowserLoading(true);
      return;
    }
    const isLoaded = scopeKey === loadedScopeRef.current;
    if (isLoaded) {
      shownScopeRef.current = scope;
      // The same photos asked for in other words: "cat", then "find cat".
      const loaded = loadedRowsRef.current;
      const query = scope.query.trim();
      if (loaded && loaded.query !== query) noteLoadedBrowse(scopeKey, query, loaded.rows, loaded.offset);
    }
    // A photo clicked after this scope was written and before it was drawn: the
    // reveal began in it, and has the grid. Looked at again when it is over.
    // Not once the user has zoomed out: a contact sheet has every photo at once.
    const reveal = revealHoldRef.current;
    if (reveal && !dense) reveal.dense = false;
    if (reveal && reveal.dense === dense && reveal.holds()) return;
    if (!isLoaded) {
      // The same search with the photos in it that came since is no other place.
      void loadBrowser({ scope, inPlace: isAnsweredAgain(shownScopeRef.current, scope) });
      return;
    }
    // All there was may be loaded, and a refresh that began before the zoom
    // still bring a first page of more.
    const pageComing = pageRequestRef.current && pageRequestRef.current === browserRequestIdRef.current;
    if (dense && indexedKey !== scopeKey && (browserHasMore || pageComing)) {
      // Zoom itself changes no photos. Keep any earlier invalidations.
      void loadBrowser({ scope, preserveView: true, changedIds: [] });
    }
  });
  useEffect(() => { browseCurrentScope(); }, [scopeKey, awaitingFind, navigation, dense, returning]);
  // Back to where the user was: the first thing the library is asked, as the
  // grid waits for it. The place has the gallery meanwhile, as a reveal does:
  // a refresh that comes by itself reads after it.
  const goBack = useEffectEvent(async (place) => {
    const found = await findPlace(place, loadCollections);
    if (returningRef.current !== place) return;
    if (!found) { endReturn(); return; }
    if (place.collection) selectCollection(place.collection);
    else if (place.smart) openSmartCollection(found);
    else if (place.folder) goTo({ ...folderScope(place.folder), wentBack: true });
    else if (place.status) goTo({ status: place.status });
    else {
      filterByPerson(place.person);
      onPersonOpened?.(found);
    }
  });
  const releaseReturnRef = useRef(null);
  useEffect(() => {
    releaseReturnRef.current?.();
    releaseReturnRef.current = returning ? holdReveal("return") : null;
    if (returning) void goBack(returning);
  }, [returning]);
  // Words find photos that were not in the text index yet. A search is asked
  // again first: the number of a file can let one in that is then found by its
  // look. What it comes to is browsed for being another scope; the same one,
  // or a smart collection's rules, for this.
  const wordsKnown = question == null ? changes.words : unanswered ? null : scope.found.asOf.words;
  const wordsReadRef = useRef(0);
  const readWordsAgain = useEffectEvent(async () => {
    if (wordsKnown == null || wordsKnown === wordsReadRef.current) return;
    wordsReadRef.current = wordsKnown;
    await revealSettled();
    const scope = scopeShown();
    const { search, base } = searchScopeOf(scope);
    // Also when the first read of a place just opened is still out.
    if ((search || base) && readRef.current.words < wordsReadRef.current) {
      void loadBrowser({ scope, preserveView: scopeKeyOf(scope) === loadedScopeRef.current });
    }
  });
  useEffect(() => { void readWordsAgain(); }, [wordsKnown]);

  // Refresh facet options when the catalog/library changes, and whenever the
  // view does: every count is "how many photos picking this would show" given
  // the folder, the search text and the other active filters. The request is tagged so a slow answer for the previous folder
  // cannot land on top of the current one.
  const facetRequestRef = useRef(0);
  // Which view the loaded options belong to: the bar says so (data-facets-ready),
  // so a count is never read for a view whose options are still on their way.
  const [facetsFor, setFacetsFor] = useState(null);
  // Reads only refs, so it is stable and refreshAll (not an effect) can call it too.
  const facetsAskedRef = useRef(null);
  const loadFacetValues = useCallback(() => {
    const request = ++facetRequestRef.current;
    const key = scopeKeyOf(scopeRef.current);
    // Back at the view the loaded ones are of, while another's are still out.
    if (key !== facetsAskedRef.current) setFacetsFor(null);
    facetsAskedRef.current = key;
    void api.getFacetValues(facetScopeOf(scopeRef.current))
      .then((values) => {
        if (request !== facetRequestRef.current) return;
        setFacetValues(values);
        setFacetsFor(key);
      })
      .catch(() => {});
  }, []);
  // Not on a change of the counts while an import runs: they change every few
  // seconds then, and on a large library the options take a third of a second
  // each time (docs/review/2026-12-05-前后台资源争用梳理.md, B6). They are asked
  // when it ends (refreshAll), and whenever the view changes.
  const facetViewRef = useRef(null);
  const importing = useEffectEvent(() => Boolean(importTask?.running));
  useEffect(() => {
    if (!browserReady || awaitingFind) return;
    const sameView = facetViewRef.current === scopeKey;
    facetViewRef.current = scopeKey;
    if (sameView && importing()) return;
    loadFacetValues();
  }, [browserReady, summary?.browse_assets, summary?.image_assets, scopeKey, awaitingFind, loadFacetValues]);

  // Re-read the photo the Inspector shows (which need not be the selected
  // card: a version sibling opened there is shown without being in the grid)
  // without competing with navigation: the result is applied only if that
  // photo is still the one shown, and a loadDetail issued meanwhile is not
  // outranked, since this never bumps the request counter.
  //
  // Here and in loadDetail: a photo whose original is off the system disk
  // comes without it checked (source_pending, db/detail.py), so a click
  // doesn't wait on a network share. What the grid last saw of that original
  // stands in (detailWithSeenSource), and when that is stale it is asked
  // through the shared single-flight source check queue (sourcePresence.js).
  function refreshShownDetail() {
    const assetId = detailRef.current?.asset_id;
    if (!assetId) return;
    void api.getAssetDetailById(assetId)
      .then((payload) => {
        if (!payload) return;
        setDetail((current) => (current?.asset_id === payload.asset_id ? detailWithSeenSource(sourcePresenceRef.current, payload) : current));
        if (detailRef.current?.asset_id === payload.asset_id) {
          void sourceCheckQueueRef.current.askDetail(payload);
        }
      })
      .catch(() => {});
  }

  async function loadDetail(assetId) {
    const requestId = ++detailRequestRef.current;
    if (!assetId) {
      setDetail(null);
      void sourceCheckQueueRef.current.askDetail(null);
      return;
    }
    const isWanted = () => requestId === detailRequestRef.current;
    const startedAt = Date.now();
    let payload;
    try {
      payload = await api.getAssetDetailById(assetId);
    } catch (error) {
      console.warn(`[detail] ${assetId} can't be read:`, error?.message || error);
      // Read again for as long as it is the photo shown. One that isn't in the catalog any more
      // goes from the grid too.
      if (!isUnknownAsset(error)) setTimeout(() => { if (isWanted()) setDetailRetries((count) => count + 1); }, RETRY_READ_MS);
      return;
    }
    if (Date.now() - startedAt > 1000) console.warn(`[detail] ${assetId} took ${Date.now() - startedAt}ms`);
    if (isWanted()) {
      setDetail(detailWithSeenSource(sourcePresenceRef.current, payload));
      void sourceCheckQueueRef.current.askDetail(payload);
    }
  }

  // The cards the grid has on screen (Gallery's onShownChange): where the
  // refresh during an import asks for whole rows.
  const shownIdsRef = useRef([]);
  // File commands, visible cards and the filmstrip can all ask for the same
  // full rows by ID. Never substitute rows from a different folder or view.
  async function completeRows(rows, { allowMissing = false } = {}) {
    const ids = rows.filter((item) => item.indexed).map((item) => item.asset_id);
    if (!ids.length) return rows;
    const request = browserRequestIdRef.current;
    const full = new Map();
    try {
      for (let start = 0; start < ids.length; start += PAGE_SIZE) {
        const batch = ids.slice(start, start + PAGE_SIZE);
        const options = { ids: batch, limit: batch.length, includeDescendants: scope.includeDescendants !== false };
        const found = scope.collectionId
          ? await api.browseCollection(scope.collectionId, options)
          : await api.browseImages(options);
        if (browserRequestIdRef.current !== request) return [];
        for (const item of found) full.set(item.asset_id, item);
      }
      // Background reads can race a deletion. Still show the surviving
      // cards, but never silently shorten a user's export or edit.
      if (allowMissing) return [...full.values()];
      if (ids.some((id) => !full.has(id))) throw new Error(t("relatedAsset.missing"));
      return rows.map((item) => full.get(item.asset_id) ?? item);
    } catch (error) {
      pushToast?.({ title: t("browseFailed"), message: String(error.message), tone: "error" });
      return [];
    }
  }

  // A scroll may change the visible IDs every frame. Keep only its latest
  // window while one request is running, then read any still-missing cards.
  const cardLoad = useRef({ timer: null, running: null });
  useEffect(() => {
    const load = cardLoad.current;
    return () => clearTimeout(load.timer);
  }, []);

  function noteShown(ids) {
    shownIdsRef.current = ids;
    const load = cardLoad.current;
    clearTimeout(load.timer);
    const request = browserRequestIdRef.current;
    if (!ids.length || browserLoading || indexedKey !== scopeKey || load.running === request) return;
    load.timer = setTimeout(async () => {
      if (request !== browserRequestIdRef.current) return;
      const visible = new Set(ids);
      const pending = itemsRef.current.filter((item) => item.indexed && visible.has(item.asset_id));
      if (!pending.length) return;
      load.running = request;
      const rows = await completeRows(pending, { allowMissing: true });
      if (load.running === request) load.running = null;
      if (request !== browserRequestIdRef.current) return;
      if (rows.length) {
        const filled = new Map(rows.map((item) => [item.asset_id, item]));
        seedAnnotations(rows);
        seedTags(rows);
        setItems((current) => sourcePresenceRef.current.overlay(current.map((item) => {
          const row = filled.get(item.asset_id);
          return row && item.indexed ? { ...row, app_rating: item.app_rating, app_flag: item.app_flag } : item;
        })));
      }
      if (shownIdsRef.current !== ids) noteShown(shownIdsRef.current);
    }, 80);
  }

  // A later refresh may supersede one still awaiting its IDs. Until an
  // answer lands, keep every changed ID. null invalidates the whole scope.
  const pendingChangesRef = useRef(new Set());
  // The same for how the photos show, which was read off their thumbnails.
  const pendingShapesRef = useRef(false);

  // A browse goes by the view as it is when the browse starts, not as it was
  // in the render its caller comes from. Many a refresh waits for something
  // first: how a job went, the counts, a check of the disk, a reveal. One
  // that had begun before the user zoomed out to the contact sheet then read
  // a single page of cards, in place of the read of every row the zoom had
  // asked for, and the sheet stayed at its first 180 photos.
  const browseViewRef = useRef(null);
  browseViewRef.current = browseView;
  function loadBrowser(options) {
    return browseViewRef.current(options);
  }

  const asQuery = (s) => ({
    status: s.status, collectionId: s.collectionId, includeDescendants: s.collectionId ? s.includeDescendants !== false : undefined,
    ...searchScopeOf(s), sort: sortOf(s), filters: s.filters,
  });

  // The rows after the first `served` of `target`, to the end of the page the photo picked is on
  // now: a search that answered again may have put it further on than the grid goes. Null where it
  // isn't among them, or can't be told in time.
  async function readOnToPicked(target, browse, { rows, served, isCurrent }) {
    const assetId = selectedAssetIdRef.current;
    const isPicked = (row) => row.asset_id === assetId;
    if (!assetId || relatedSelectionRef.current || target.similarTo || rows.some(isPicked)) return null;
    const find = async () => {
      const { index } = await api.locateImageAsset({ assetId, ...asQuery(target) });
      if (index == null || index < served || index >= served + MAX_PAGES * PAGE_SIZE || !isCurrent()) return null;
      const limit = Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE - served;
      const further = await readGalleryRows((read) => browse({ ...read, offset: served }), {
        limit, pageSize: PAGE_SIZE, expanded: false, dense: false, previous: null, isCurrent,
      });
      return further?.rows.some(isPicked) ? { ...further, hasMore: further.served === limit } : null;
    };
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, READ_ON_MS, null); });
    try {
      return await Promise.race([find(), late]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // `preserveView`: a refresh nobody asked for, which keeps the scroll and the photo picked, or
  // none where that one is gone. `inPlace`: a full one, which keeps them too but begins at the
  // first photo where the one picked is gone.
  async function browseView({ scope: target, append = false, preserveView = false, inPlace = false, changedIds = null, reshaped = false }) {
    if (append && (browserLoadingMore || browserLoading || !browserHasMore)) return;
    const requestId = browserRequestIdRef.current + 1;
    browserRequestIdRef.current = requestId;
    const read = append ? null : wantRead();
    if (append) {
      readRef.current.page = requestId;
      setBrowserLoadingMore(true);
    } else {
      readRef.current.request = requestId;
      setBrowserLoading(true);
      setBrowserLoadingMore(false);
      // Going somewhere else: until this answer lands, the place shown before
      // is no longer surely loaded. Otherwise, going straight back to it while
      // this is out skips the browse ("already showing this"), and this
      // answer, for the place left, lands last and wins. A refresh of the
      // same place keeps the mark, which reveals rely on.
      if (scopeKeyOf(target) !== loadedScopeRef.current) loadedScopeRef.current = null;
      // Opening a view of missing originals, or a full refresh of one: check
      // the disk, in the background (requestMissingSweep below).
      if (!preserveView && scopeShowsMissingOnly(target)) requestMissingSweep();
    }
    try {
      const nextOffset = append ? browserOffset : 0;
      // As far as it reaches, also if that was only just loaded (loadedRowsRef).
      // Where that is the end, the photos that came since have rows of their own: they would push the
      // last ones out, and with them the one selected.
      const reach = Math.max(browserOffset, loadedRowsRef.current?.offset ?? 0);
      const pageLimit = preserveView || inPlace ? Math.max(PAGE_SIZE, browserHasMore ? reach : reach + PAGE_SIZE) : PAGE_SIZE;
      const { search, base } = searchScopeOf(target);
      const activeFilters = target.filters && Object.keys(target.filters).length ? target.filters : undefined;
      const options = { offset: nextOffset, search, sort: sortOf(target) || undefined, filters: activeFilters, packedIndex: true };
      const browse = (read) => target.collectionId
        ? api.browseCollection(target.collectionId, {
          ...options, includeDescendants: target.includeDescendants !== false, ...read,
        })
        : api.browseImages({
          ...options, status: target.status, base, similarTo: target.similarTo || undefined, ...read,
        });
      const key = scopeKeyOf(target);
      const answeredAgain = isAnsweredAgain(shownScopeRef.current, target);
      const refresh = (preserveView || inPlace) && !append && (key === loadedScopeRef.current || answeredAgain);
      const isIndexed = indexedKey === key || (answeredAgain && indexedKey === scopeKeyOf(shownScopeRef.current));
      const expanding = refresh && dense && !isIndexed && browserHasMore;
      const expanded = !append && (dense || (refresh && isIndexed));
      pageRequestRef.current = expanded ? 0 : requestId;
      // Imports add IDs. Targeted writes also invalidate the supplied IDs.
      // When the writer cannot name the rows it changed, reload metadata.
      if (refresh) {
        if (changedIds == null) pendingChangesRef.current = null;
        else if (pendingChangesRef.current) {
          for (const id of changedIds) pendingChangesRef.current.add(id);
        }
        if (reshaped) pendingShapesRef.current = true;
      }
      // The contact sheet reads the whole index for the shapes.
      const changes = dense && pendingShapesRef.current ? null : pendingChangesRef.current;
      const isCurrent = () => browserRequestIdRef.current === requestId;
      // Trace one logical person search, including any follow-up reads for
      // missing rows, without logging the selected people or other filters.
      if (activeFilters?.person_group) console.log("[browse] person filter request", requestId);
      const result = await readGalleryRows(browse, {
        limit: pageLimit, pageSize: PAGE_SIZE, expanded, dense, isCurrent,
        previous: refresh && !expanding ? {
          items: itemsRef.current, shownIds: shownIdsRef.current, changes, reshaped: pendingShapesRef.current,
        } : null,
      });
      if (activeFilters?.person_group) {
        console.log("[browse] person filter result", requestId, isCurrent() && result ? result.served : "superseded");
      }
      if (!isCurrent() || !result) return;
      let { served, complete, rows: payload } = result;
      let more = !expanded && served === (append ? PAGE_SIZE : pageLimit);
      const further = inPlace && more ? await readOnToPicked(target, browse, { rows: payload, served, isCurrent }) : null;
      if (!isCurrent()) return;
      if (further) {
        served += further.served;
        complete = [...complete, ...further.complete];
        payload = [...payload, ...further.rows];
        more = further.hasMore;
      }
      if (expanding && changes) {
        // A write can arrive before or during the first index read. Only
        // unchanged cards can safely replace the fresh rows.
        const known = unchangedGalleryRows(itemsRef.current, changes);
        payload = payload.map((row) => known.get(row.asset_id) ?? row);
      }
      payload = sourcePresenceRef.current.overlay(payload);
      loadedScopeRef.current = key;
      if (read) readRef.current.shown = read;
      setIndexedScope(expanded ? target : null);
      // An append can't start while a browse's rows wait to be drawn (its
      // guard reads browserLoading), and a later browse supersedes it: the
      // rows it joins are the drawn ones.
      const drawnRows = itemsRef.current;
      const rows = append ? null : appendPage([], payload);
      noteLoadedBrowse(key, target.query.trim(),
        append ? () => appendPage(drawnRows, payload) : () => rows, nextOffset + served);
      seedAnnotations(complete);
      seedTags(complete);
      setBrowserOffset(nextOffset + served);
      if (!more) pageRequestRef.current = 0;
      setBrowserHasMore(more);
      if (append) {
        setItems((current) => appendPage(current, payload));
      } else {
        // An appended page cannot satisfy pending changes on earlier pages.
        setItems(rows);
        pendingChangesRef.current = new Set();
        pendingShapesRef.current = false;
        const activeSelectedId = selectedAssetIdRef.current;
        // The pin (relatedSelectionRef) is cleared by the next ordinary gallery
        // selection through setSelectedAssetId above.
        const choose = (inEditor) => chooseSelectionAfterReload({
          payload, activeSelectedId, relatedPinned: relatedSelectionRef.current, preserveView: preserveView || (inPlace && !activeSelectedId), inEditor,
        });
        let nextSelectedId = choose(false);
        showsScope(target, { keepsView: preserveView || (inPlace && (nextSelectedId || null) === (activeSelectedId || null)) });
        if (activeSelectedId && !nextSelectedId && editorOpenRef?.current) {
          // Out of this view, or out of the catalog?
          const inCatalog = await stillInCatalog(activeSelectedId, api.getAssetDetailById);
          if (browserRequestIdRef.current !== requestId || selectedAssetIdRef.current !== activeSelectedId) return;
          nextSelectedId = choose(inCatalog);
        }
        if (nextSelectedId !== activeSelectedId) {
          setSelectedAssetId(nextSelectedId);
          await loadDetail(nextSelectedId || null);
        } else if (!preserveView || detailIsStale(detailRef.current, payload)) {
          // Same photo still selected, so nothing above reloads its detail:
          // after Refresh, a relink or a file coming back, the card changed
          // and the Inspector kept the old path and missing state.
          refreshShownDetail();
        }
      }
      setBrowserReady(true);
    } catch (error) {
      // A silent failure here leaves the gallery showing stale items while
      // every chip/sort control claims a different view — always say so.
      console.error("[browse] FAILED", error?.message || error);
      pushToast?.({ title: t("browseFailed"), message: error?.message || String(error), ttl: 6000, tone: "error" });
    } finally {
      if (read && readRef.current.request === requestId) readRef.current.request = 0;
      if (readRef.current.page === requestId) readRef.current.page = 0;
      if (browserRequestIdRef.current === requestId) {
        if (append) setBrowserLoadingMore(false);
        else setBrowserLoading(false);
      }
      // Not after one that failed: that would fail on and on.
      if (append || readRef.current.shown === read) readWhatWasMissed();
    }
  }

  // Re-browse what the grid shows, keeping scroll and selection: photos came,
  // went or changed. Background callers (jobs, catalog-changed,
  // addToCollection) use this. A reveal in flight has the gallery, and it is
  // read after that.
  async function refreshBrowse(changedIds) {
    changed("photos");
    await readAgain(changedIds);
  }
  async function readAgain(changedIds) {
    if (revealRef.current) wantRead();
    else await loadBrowser({ scope: scopeShown(), preserveView: true, changedIds });
  }

  // A view of missing originals: its photos are the ones the catalog flags
  // missing, and only a sweep of the whole library brings the flags up to
  // date, tens of seconds on a network share. That sweep ran inside the
  // view's first page, and every click waited behind it
  // (docs/review/2026-12-05-前后台资源争用梳理.md, B8). Now the page comes from
  // the flags at once; opening or refreshing the view sweeps in the
  // background (verify-assets, the sidecar's background lane), one sweep at
  // a time, and the view is browsed again when the sweep changed anything:
  // a file put back leaves it, one deleted since comes in. `missingChecking`
  // shows on its bar meanwhile (and the bar's actions wait for it).
  const [missingChecks, setMissingChecks] = useState(0);
  const missingChecking = missingChecks > 0;
  // A check of the disk found originals gone or back: the counts, the
  // filter's options and a view of missing originals follow.
  const missingChanged = async () => {
    bumpCatalogRevision();
    void api.getSummary().then((next) => next && setSummary(next)).catch(() => {});
    loadFacetValues();
    if (scopeShowsMissingOnly(scopeRef.current)) await refreshBrowse();
  };
  const followMissingCheck = async (result) => {
    if ((result?.newly_missing || 0) + (result?.recovered || 0) + (result?.folded || 0) > 0) await missingChanged();
  };
  const sweepMissingRef = useRef(null);
  sweepMissingRef.current = async () => {
    setMissingChecks((count) => count + 1);
    try {
      await followMissingCheck(await Promise.resolve(api.verifyAssets({})).catch(() => null));
    } finally {
      setMissingChecks((count) => count - 1);
    }
  };
  const missingSweepRef = useRef(null);
  if (!missingSweepRef.current) missingSweepRef.current = createRefreshGate({ run: () => sweepMissingRef.current(), intervalMs: 0 });
  const requestMissingSweep = () => {
    if (api.has("verifyAssets")) missingSweepRef.current.request();
  };

  // Of these photos of a view of missing originals, the ones still missing:
  // the Missing view's Remove asks before it confirms. The view shows what
  // the last check found, and a file put back since is still in it, so each
  // original is looked for again now, waiting for a slow share; one that is
  // back leaves the view and is left out. So is one whose RAW is there, a pair
  // being one photo, and the ones there is no telling of (`unsure`, how many),
  // on a drive that isn't connected or that never answered: what an earlier
  // check said of them is no reason to remove them.
  async function stillMissing(assetIds) {
    const ids = [...new Set((assetIds || []).filter(Boolean))];
    if (!ids.length || !api.has("verifyAssets")) return { missing: ids, unsure: 0 };
    setMissingChecks((count) => count + 1);
    try {
      const checked = await api.verifyAssets({ assetIds: ids, patient: true });
      await followMissingCheck(checked);
      const missing = new Set(checked.missing_ids);
      return { missing: ids.filter((id) => missing.has(id)), unsure: checked.unsure_ids.length };
    } finally {
      setMissingChecks((count) => count - 1);
    }
  }

  // The grid asks whether the originals of the cards in view are there
  // (Gallery, as it scrolls). Shares the single-flight queue with Inspector
  // checks so rapid clicking and scrolling never pile up stale requests in
  // the sources lane.
  const checkSources = useCallback((assetIds) => sourceCheckQueueRef.current.askGrid(assetIds), []);

  // Agent write tools (MCP update_assets / manage_collections) mutated the
  // catalog out-of-band — refresh the affected views. Ref pattern so the IPC
  // listener registers once but always sees fresh closures.
  const [lastAgentChange, setLastAgentChange] = useState(null);
  const catalogChangedRef = useRef(null);
  catalogChangedRef.current = (payload) => {
    const scope_ = payload?.scope;
    setCatalogRevision((revision) => revision + 1);
    // Surface agent writes as a toast (jobs excluded — JobDock already shows
    // those). App.jsx watches lastAgentChange.
    if (payload?.reason === "agent" && scope_ !== "jobs") {
      setLastAgentChange({ scope: scope_, ids: payload?.ids || null, at: Date.now() });
    }
    if (scope_ === "jobs") {
      if (payload.jobType === "semantic") window.dispatchEvent(new Event("semantic:changed"));
      if (payload.importFailed) pushToast?.({ title: t("importStartFailed"), tone: "error", ttl: 6000 });
      // Agent started/cancelled a background job — wake the polling loop so
      // JobDock picks it up (it self-stops when no jobs are known active).
      // Seeding with the job id guarantees finish side effects (refresh,
      // annotation invalidation, toast) even if the job ends before the
      // first poll.
      pokeJobs(payload?.jobId ? { jobId: payload.jobId, jobType: payload.jobType } : undefined);
      return;
    }
    if (scope_ === "collections") {
      void loadCollections();
      if (scopeRef.current.collectionId) void refreshBrowse();
      return;
    }
    if (scope_ === "search") {
      // Words find photos that were not in the text index yet: the view if it
      // is narrowed by any (readWordsAgain), and smart collections.
      void loadCollections();
      return;
    }
    if (scope_ === "tags") {
      // An agent edited tags at the library level (manage_tags): groups,
      // names and pins may all differ; a view that selects by tag too.
      invalidateTags();
      invalidateTagGroups();
      loadFacetValues();
      void loadCollections();
      void refreshBrowse();
      return;
    }
    invalidateAnnotations();
    invalidateTags();
    void refreshBrowse(payload?.ids);
    // Smart collection counts are live queries over the assets.
    void loadCollections();
    // Asset writes move the sidebar counts too (delete_assets, crops adding
    // versions); the gallery alone reloading left "All Assets N" stale.
    void api.getSummary().then(setSummary).catch(() => {});
  };
  useEffect(() => api.onCatalogChanged((payload) => {
    if (payload?.scope === "search") changed("words");
    catalogChangedRef.current?.(payload);
  }), []);

  // A watched folder reported photos the catalog holds as they are on disk, so
  // nothing was imported. One a card or the Inspector shows missing was moved
  // out and put back (Put Back from the Trash): browsing stats it again. A
  // Finder tag or AirDrop on a photo shown present changes nothing here.
  const watchedPresentRef = useRef(null);
  watchedPresentRef.current = (assetIds) => {
    if (revealRef.current) return;
    const ids = new Set(assetIds || []);
    const shownMissing = (item) => ids.has(item?.asset_id) && item.exists_on_disk === false;
    if (itemsRef.current.some(shownMissing)) void refreshBrowse();
    else if (shownMissing(detailRef.current)) refreshShownDetail();
  };
  useEffect(() => {
    if (!api.has("onWatchedPresent")) return undefined;
    return api.onWatchedPresent((assetIds) => watchedPresentRef.current?.(assetIds));
  }, []);

  // A reveal loads a destination itself, then installs it as the scope: the
  // loaded key is set first so the browse effect sees "already showing this".
  // `rows`: the rows the grid shows from now on, set in the same batch, and
  // `offset`, how far into the scope they reach; null when they come later.
  // `indexed`: they are every row, as the contact sheet has them.
  function installLoadedScope(next, { keepRows = false, rows = null, offset = 0, indexed = false } = {}) {
    loadedScopeRef.current = scopeKeyOf(next);
    if (rows) showsScope({ ...DEFAULT_SCOPE, ...next });
    if (!keepRows) setIndexedScope(indexed ? next : null);
    noteLoadedBrowse(loadedScopeRef.current, next.query.trim(), () => rows, offset);
    setTypedQuery(next.query);
    replaceScope(next);
  }

  // Related versions are genuine gallery destinations, including later pages.
  // Locate using the same scope/order as browse, then fetch only the missing
  // prefix needed by the virtual layout. Do not scan pages or stat the entire
  // library just to discover the target's position.

  // "Show in All Assets": a photo found by a search, a filter, a folder or
  // another view, shown among its neighbours in the whole library — in the
  // order the toolbar has now, so sorted by capture time, the photos around it
  // are the ones taken around it.
  function revealInAllAssets(assetId) {
    return revealAsset(assetId, { inAllAssets: true });
  }

  async function revealAsset(assetId, { inAllAssets = false } = {}) {
    if (!assetId) return;
    const navigationId = ++relatedNavigationRef.current;
    const startedAt = Date.now();
    const log = (step, extra = "") => console.log(`[reveal] #${navigationId} ${step} +${Date.now() - startedAt}ms ${extra}`);
    log("start", `${assetId}${inAllAssets ? " in all" : ""}`);
    setRelatedAssetId(assetId);
    // Whatever is in the search box is part of the scope the user means, even
    // if its debounce has not landed yet — locate inside it, and stop the
    // debounce from browsing on its own behind this reveal.
    clearTimeout(searchTimerRef.current);
    const requestId = ++browserRequestIdRef.current;
    const startText = typedQueryRef.current;
    let startScope = scopeAsTyped();
    const startMoves = movesRef.current;
    // Superseded by a newer reveal, a newer browse, a scope the user changed,
    // or a search typed since: installing would put back the search this
    // started with over the one now in the box (seen on the Windows runner,
    // a search typed 80 ms after the click and before the page landed). Also
    // once the user is back where the click was: it was a later choice. A
    // scope written before the click and drawn after it is not one changed
    // since: a version clicked just as the search was answered came to nothing
    // (e2e/06 on CI).
    const isCurrent = () => navigationId === relatedNavigationRef.current
      && requestId === browserRequestIdRef.current
      && movesRef.current === startMoves;
    const releaseReveal = holdReveal(navigationId, { holds: isCurrent, dense });
    setBrowserLoading(true);
    setBrowserLoadingMore(false);
    try {
      if (!inAllAssets) {
        startScope = await answered(startScope);
        if (!isCurrent()) { log("superseded after find"); return; }
      }
      // The whole library, in the current order ("added to folder" has no
      // meaning outside a folder).
      const allAssets = { ...DEFAULT_SCOPE, sort: sortOutsideFolder(startScope.sort) };
      let target = inAllAssets ? allAssets : startScope;
      // Centred, so the photos before it are on screen as well as after it.
      const request = { assetId, navigationId, center: inAllAssets };
      // The rows read below must be the last loadedBrowse set's. loadBrowser
      // sets loadedScopeRef, loadedBrowse and the rows as a browse lands, and
      // React draws them later, from a Scheduler task: input comes first. A
      // click in between took the last render's rows (items, filteredItems,
      // browserOffset) for the landed browse's: a version clicked as a search
      // landed was "already loaded", and the search's first page then
      // replaced the rows it was in. The key can't tell (a Refresh, or a
      // search cleared before its answer came, lands with the key already
      // drawn); the number can. Until the last one set is drawn, its rows are
      // in loadedRowsRef.
      const drawn = isLoadedDrawn();
      const queued = drawn ? null : loadedRowsRef.current;
      const loadedItems = drawn ? items : queued.rows();
      const loadedOffset = drawn ? browserOffset : queued.offset;
      const sameLoadedScope = loadedScopeRef.current === scopeKeyOf(target) && loadedItems != null;
      // Going to All Assets, a search still in its debounce only narrows the
      // loaded page locally: the photo is loaded, and the box must clear.
      const shown = () => {
        if (inAllAssets) return loadedItems;
        if (drawn) return filteredItems;
        return startText.trim() === queued.query ? loadedItems : filterItemsByQuery(loadedItems, startText);
      };
      if (sameLoadedScope && shown().some((item) => item.asset_id === assetId)) {
        log("already loaded");
        if (inAllAssets) installLoadedScope(target, { keepRows: true, rows: loadedItems, offset: loadedOffset });
        setRevealAssetRequest(request);
        return;
      }
      let location = await api.locateImageAsset({ assetId, ...asQuery(target) });
      log("located", JSON.stringify(location));
      if (!isCurrent()) { log("superseded after locate"); return; }
      const resetScope = shouldResetScopeForReveal({ locationIndex: location.index, inAllAssets });
      if (resetScope) {
        target = allAssets;
        location = await api.locateImageAsset({ assetId, ...asQuery(target) });
        log("located in all", JSON.stringify(location));
        if (!isCurrent()) { log("superseded after relocate"); return; }
      }
      if (location.index == null) throw new Error(t("relatedAsset.missing"));
      const limit = Math.ceil((location.index + 1) / PAGE_SIZE) * PAGE_SIZE;
      const offset = resetScope || !sameLoadedScope ? 0 : loadedOffset;
      const read = offset === 0 ? wantRead() : null;
      const count = Math.max(0, limit - offset);
      const payload = count === 0 ? [] : target.collectionId
        ? await api.browseCollection(target.collectionId, { limit: count, offset, search: asQuery(target).search, filters: target.filters, sort: sortOf(target) || undefined, includeDescendants: target.includeDescendants !== false })
        : await api.browseImages({ ...asQuery(target), limit: count, offset });
      log("page fetched", `count=${count} offset=${offset} got=${payload.length}`);
      if (!isCurrent()) { log("superseded after page"); return; }
      const nextItems = appendPage(offset === 0 ? [] : loadedItems, payload);
      if (!nextItems.some((item) => item.asset_id === assetId)) throw new Error(t("relatedAsset.missing"));
      // Either way the scope the grid now shows becomes THE scope — including
      // the absorbed search text, so the box and the grid agree.
      installLoadedScope(target, { rows: nextItems, offset: offset + payload.length });
      if (read) readRef.current.shown = read;
      if (resetScope) pushToast?.({ title: t("relatedAsset.showingAll"), ttl: 4000 });
      seedAnnotations(payload);
      seedTags(payload);
      // What was written to the rows before these while they were read is in them.
      setItems((current) => (offset === 0 ? nextItems : appendPage(current, payload)));
      setRevealAssetRequest(request);
      setBrowserOffset(offset + payload.length);
      if (count > 0) setBrowserHasMore(payload.length === count);
      setBrowserReady(true);
      log("done", `items=${nextItems.length}`);
    } catch (error) {
      log("failed", error?.message || String(error));
      const title = t(inAllAssets ? "showInAllAssets.failed" : "relatedAsset.failed");
      if (isCurrent()) pushToast?.({ title, message: error.message, tone: "error", ttl: 6000 });
    } finally {
      releaseReveal();
      if (requestId === browserRequestIdRef.current) setBrowserLoading(false);
      if (!revealRef.current) {
        readWhatWasMissed();
        // What waited for it (revealSettled) begins to read first, and may
        // read all there is to.
        setTimeout(() => { if (!isReadOut()) setNavigation((count) => count + 1); }, 0);
        // A text it took into no scope is still to be asked.
        searchSoon();
      }
    }
  }

  // Agent-driven reveal (MCP show_in_app): reset to the unfiltered library,
  // page through until the requested ids are loaded (bounded scan), then
  // select the first one. In the contact sheet, which shows every photo and
  // loads no further pages, every row is read instead, at once. Returns
  // {found, missing} for the agent's report.
  async function revealAssets(assetIds) {
    const wanted = new Set((assetIds || []).filter(Boolean));
    if (!wanted.size) return { found: [], missing: [] };
    const target = { ...DEFAULT_SCOPE, sort: latestScopeRef.current.sort };
    const whole = dense;
    installLoadedScope(target, { indexed: whole });
    const requestId = browserRequestIdRef.current + 1;
    browserRequestIdRef.current = requestId;
    pageRequestRef.current = whole ? 0 : requestId;
    const read = wantRead();
    const selections = relatedNavigationRef.current;
    const releaseReveal = holdReveal(requestId);
    setBrowserLoading(true);
    setBrowserLoadingMore(false);
    try {
      let collected = [];
      let complete = collected; // those of them that came with everything in them
      const found = [];
      const find = (rows) => {
        for (const { asset_id: id } of rows) if (wanted.delete(id)) found.push(id);
      };
      let offset = 0;
      let lastPageFull = false;
      const browse = (options) => api.browseImages({ status: "all", sort: target.sort || undefined, offset, ...options });
      if (whole) {
        // isCurrent: to its end even when superseded, to tell the agent.
        ({ rows: collected, complete, served: offset } = await readGalleryRows(
          (read) => browse({ packedIndex: true, ...read }),
          { limit: PAGE_SIZE, pageSize: PAGE_SIZE, expanded: true, dense: true, previous: null, isCurrent: () => true },
        ));
        find(collected);
      } else {
        for (let page = 0; page < MAX_PAGES; page += 1) {
          const payload = await browse({ limit: PAGE_SIZE });
          collected.push(...payload);
          offset += payload.length;
          find(payload);
          lastPageFull = payload.length === PAGE_SIZE;
          if (!wanted.size || !lastPageFull) break;
        }
      }
      const primary = found[0] || null;
      if (browserRequestIdRef.current !== requestId) {
        // Superseded by another read of this same place, such as the zoom
        // out to the contact sheet, which wants every row: that one brings the
        // photo, and it is still to be selected. Unless a later reveal has the
        // gallery, or something was selected or another place opened since.
        const mine = revealRef.current === requestId && relatedNavigationRef.current === selections
          && scopeKeyOf(latestScopeRef.current) === scopeKeyOf(target);
        if (primary && mine) setSelectedAssetId(primary);
        return { found, missing: [...wanted] };
      }
      seedAnnotations(complete);
      seedTags(complete);
      readRef.current.shown = read;
      const rows = appendPage([], collected);
      noteLoadedBrowse(scopeKeyOf(target), target.query.trim(), () => rows, offset);
      showsScope(target);
      setItems(rows);
      setBrowserOffset(offset);
      if (!lastPageFull) pageRequestRef.current = 0;
      setBrowserHasMore(lastPageFull);
      setBrowserReady(true);
      if (primary) {
        setSelectedAssetId(primary);
        await loadDetail(primary);
      }
      return { found, missing: [...wanted] };
    } finally {
      releaseReveal();
      setBrowserLoading(false);
      readWhatWasMissed();
    }
  }

  const retryAtRef = useRef(0);
  async function loadMoreBrowser() {
    // Asked for by an effect of what is drawn, which may not know yet that a
    // reveal has the grid, or has brought it other photos. It asks again as that
    // is drawn.
    if (revealRef.current || !isLoadedDrawn()) return;
    // Only on from the photos of this place. It may have none: a reveal has left
    // it to be read, or reading it failed, and then it is tried again. The grid
    // asks at every render, so where that fails too, not at once.
    if (loadedScopeRef.current === scopeKey) await loadBrowser({ scope: scopeRef.current, append: true });
    else if (Date.now() >= retryAtRef.current) {
      await readWhatWasMissed();
      if (!isReadShown() && !isReadOut()) retryAtRef.current = Date.now() + RETRY_READ_MS;
    }
  }

  // The view on screen, for what is about to be done to all of it. Nobody has
  // seen the photos of a search that is on its way or typed and not asked yet,
  // nor the ones that came since the grid was read or its list looked up:
  // while there are such, nothing is done. Without `asked`, at the click: the
  // writes that are on their way may be waited for then. `asked` is the `view`
  // it gave, which no other may have taken the place of meanwhile.
  function settledView(asked = null) {
    const scope = scopeRef.current;
    const view = JSON.stringify([latestOpeningRef.current, { ...scope, found: !!scope.found?.showWeaker }]);
    const { search, base } = searchScopeOf(scope);
    const isAsked = questionKey(scope) != null;
    const known = !isAsked || (isAnswered(scope) && !scope.found.stale && !isOutdated(scope));
    const words = search || base ? (isAsked ? scope.found?.asOf.words : changesRef.current.words) : 0;
    if (!known || (asked != null && (asked !== view || writesRef.current.size)) || isTypedAhead(scope) || revealRef.current || !isReadShown() || readRef.current.words < words
      || scopeKeyOf(scope) !== loadedScopeRef.current) {
      readWhatWasMissed();
      throw new Error(t("stillSearching"));
    }
    return { scope, view, token: [readRef.current.shown, ...["photos", ...Object.keys(GOES_BY)].map((what) => changesRef.current[what])].join(" ") };
  }
  // What was about to be done is not what the grid shows: both are read again.
  function notWhatIsShown() {
    void refreshBrowse();
    return new Error(t("stillSearching"));
  }

  // Every photo of the view on screen, every page of it (the Missing view's
  // actions with nothing selected). `rejected`: the rejected ones of its
  // folder, search and filters, where the condition on the flag becomes that
  // ("Delete Rejected Photos…").
  async function collectView({ rejected = false, view = settledView().view } = {}) {
    await writesIn();
    const { scope, token } = settledView(view);
    const { search, base } = searchScopeOf(scope);
    const sort = sortOf(scope) || undefined;
    const includeDescendants = scope.includeDescendants !== false;
    // The answer, if the view is what it was when it was asked for.
    const meanwhile = async (reading) => {
      const answer = await reading;
      if (settledView(view).token !== token) throw new Error(t("stillSearching"));
      return answer;
    };
    const read = (filters, limit, offset) => meanwhile(scope.collectionId
      ? api.browseCollection(scope.collectionId, { limit, offset, search, filters, sort, includeDescendants })
      : api.browseImages({ status: scope.status, limit, offset, search, filters, base, sort, similarTo: scope.similarTo || undefined }));
    // Whether a photo is one of the first of the view, which the grid has.
    const isWithin = async (assetId, count) => {
      if (scope.similarTo) return (await read(scope.filters, count, 0)).some((row) => row.asset_id === assetId);
      const { index } = await meanwhile(api.locateImageAsset({
        assetId, status: scope.status, collectionId: scope.collectionId, includeDescendants: scope.collectionId ? includeDescendants : undefined, search, base, sort, filters: scope.filters,
      }));
      return index == null || index < count;
    };
    const rows = [];
    for (let offset = 0; ; offset += 500) {
      const page = await read(rejected ? rejectedFilters(scope.filters) : scope.filters, 500, offset);
      for (const row of page || []) rows.push({ asset_id: row.asset_id, image_path: row.image_path, pair_raw_path: row.pair_raw_path });
      if (!page || page.length < 500) break;
    }
    // The ones in the grid are the first of them, all there are once it has
    // been scrolled to its end. Not if it is narrowed to other flags.
    if (!rejected || showsRejected(scope.filters)) {
      const shown = new Map(itemsRef.current.map((item) => [item.asset_id, !rejected || item.app_flag === -1]));
      const count = [...shown.values()].filter(Boolean).length;
      const ids = [...new Set(rows.map((row) => row.asset_id))];
      const reach = reachRef.current;
      if (ids.some((id, index) => (index < count ? !shown.get(id) : shown.has(id)))
        || ids.length < count || (ids.length > count && !reach.hasMore)) throw notWhatIsShown();
      // The first the grid doesn't have is further on, or it was told of none
      // rejected before that one.
      if (rejected && ids.length > count && await isWithin(ids[count], reach.rows)) throw notWhatIsShown();
    }
    return rows;
  }
  const collectRejected = () => collectView({ rejected: true });

  // The photos a list names, in its order: those it says it found when it is
  // asked, and the grid shows; none if they aren't the same once what is on
  // its way has landed.
  async function collectListed() {
    const { view, scope: { found: { list } } } = settledView();
    const listed = pickedAssetIds(list.keywords, list.limit);
    const shown = new Set((await collectView({ view })).map((row) => row.asset_id));
    if (listed.length !== shown.size || listed.some((id) => !shown.has(id))) throw notWhatIsShown();
    return listed;
  }

  // ── scope changes: each one is a write to `scope`; the effect browses ──

  // Going somewhere: a location change is a fresh destination. The refinement
  // (search text + filters) belongs to the place it was made in, so it is
  // dropped — the classic "why is this folder empty?" is a filter carried in
  // from somewhere else. The sort is a preference and stays.
  // When the destination is what the grid already shows (saving a smart
  // collection from the current view, a Discover entry equal to the current
  // scope) the browse effect will not run again, so the grid must not be cleared.
  function goTo(next) {
    const full = { ...DEFAULT_SCOPE, sort: scopeRef.current.sort, ...next };
    if (!full.collectionId) full.sort = sortOutsideFolder(full.sort);
    // Opening a folder: whether its subfolders show is the remembered choice.
    else if (next.includeDescendants === undefined) full.includeDescendants = readIncludeDescendants();
    if (scopeKeyOf(full) !== scopeKeyOf(scopeRef.current)) {
      // Drop the previous gallery right away: the grid must not paint the old
      // result set (and the inspector the old selection) for the frames until
      // the new browse resolves — that flash reads as "wrong photos, then fixed".
      setItems([]);
      setBrowserOffset(0);
      setBrowserHasMore(true);
      setSelectedAssetId(null);
      // The grid no longer shows what was loaded: whatever place this ends on,
      // including the one just left, has to be browsed.
      loadedScopeRef.current = null;
      shownScopeRef.current = null;
      setNavigation((count) => count + 1);
    }
    setTypedQuery(full.query);
    setScopeState(full);
  }

  function selectCollection(collectionId) {
    goTo({ collectionId });
  }

  // A folder on disk: its photos, with or without the folders under it as
  // the subfolder switch was last left (the same choice a collection's is).
  function folderScope(folderPath) {
    const includeDescendants = readIncludeDescendants();
    return { folderPath, includeDescendants, base: folderBase(folderPath, includeDescendants) };
  }
  function openFolder(folderPath) {
    if (folderPath) goTo(folderScope(folderPath));
  }

  // The toolbar's switch inside a folder: with or without the folders under
  // it. The place stays the same, so the refinement stays too.
  function setIncludeDescendants(next) {
    const value = next !== false;
    writePref(SUBFOLDERS_PREF, value);
    if (scopeRef.current.collectionId) updateScope({ includeDescendants: value });
    else if (scopeRef.current.folderPath) updateScope({ includeDescendants: value, base: folderBase(scopeRef.current.folderPath, value) });
  }

  // A smart collection's rules become the base set; the filter bar starts
  // empty and only narrows inside it (workspaceLogic.scopeFromRules).
  function openSmartCollection(collection) {
    const next = scopeFromRules(collection, scopeRef.current.sort);
    if (next) goTo(next);
  }

  // The filter bar shows the collection's own conditions, to be changed and saved.
  function editSmartCollection(collection) {
    const next = editScopeFromRules(collection, scopeRef.current.sort);
    if (next) goTo(next);
  }

  // Status views, folders and smart collections are mutually exclusive places.
  function setStatusFilter(next) {
    goTo({ status: next });
    // The sidebar counts next to the entry the user just clicked.
    void api.getSummary().then(setSummary).catch(() => {});
  }

  // Leaving a folder for a view that is not the gallery (People, Discover,
  // Stickers): the library becomes the place, and the browse effect fetches it
  // behind that view, so the gallery is right the moment the user is back.
  // This used to mark the library as already shown instead of browsing it,
  // while the grid still held the folder — so a status click that then
  // cleared the grid for its destination found nothing left to browse and
  // All Assets opened empty, and coming back any other way showed the
  // folder's photos under the All Assets title.
  function clearCollection() {
    endReturn();
    if (scopeRef.current.collectionId || scopeRef.current.folderPath) goTo({});
  }

  // Opening a person is a new browse destination, not an intersection with a
  // stale text query/date/tag/rating filter from the previous gallery.
  function filterByPerson(groupId) {
    if (!groupId) return;
    goTo({ filters: { person_group: groupId } });
  }

  // "Find similar": the photos that look like this one, as a view of their own.
  function findSimilarTo(assetId) {
    if (!assetId) return;
    goTo({ similarTo: assetId });
  }

  // An image searched by is a temporary view. Keep only a small thumbnail and
  // the ordered result IDs, never the original bytes. The next one keeps the
  // same way back instead of building a stack.
  function showReference({ ids, thumbnail, vision }, personGroup) {
    const searchOrigin = scope.reference && canReturn ? origin : { scope: scopeAsTyped(), personGroup };
    goTo({ base: { visual_ids: ids }, reference: { thumbnail, vision }, searchOrigin });
  }

  // Open the gallery as a fresh destination: collection, status, query and
  // facets are all replaced, never intersected with whatever the previous
  // gallery had (the Discover page's entries would otherwise inherit a stale
  // person/date/map filter and open "empty").
  function browseTo({ status = "all", filters = {}, collectionId = null, query = "" } = {}) {
    goTo({ status, collectionId, query, filters: filters && typeof filters === "object" ? filters : {} });
  }

  // A single detour. The origin is local to this destination, so another
  // sidebar selection or a catalog switch drops it along with the search.
  function searchAllAssets(personGroup) {
    const detour = canReturn ? origin : { scope: { ...scope, searchOrigin: null }, personGroup };
    const { query, ignore, asList } = scopeAsTyped();
    goTo({ query, ignore, asList, searchOrigin: detour });
  }

  function setQuery(text) {
    const now = scopeRef.current;
    setTypedQuery(text);
    if (!text.trim()) {
      clearTimeout(searchTimerRef.current);
      updateScope({ ...NO_SEARCH, searchOrigin: now.reference ? now.searchOrigin : null });
    }
  }

  // A text as a list of names although it doesn't look like one. Names that
  // are a condition in the filter bar move from there into the box.
  function findAsList(text = typedQueryRef.current, patch = {}) {
    clearTimeout(searchTimerRef.current);
    setTypedQuery(text);
    updateScope({ ...searchFor(scopeRef.current, text), asList: true, ...patch });
  }
  function editNames(names) {
    const { name_contains: _names, ...filters } = scopeRef.current.filters;
    findAsList(listText(names), { filters });
  }

  // `next`: the filters, or what makes them of the latest ones, drawn or not, and
  // of the place's `visit`. As they are, too, they are a choice of the user's, who
  // is moving a slider.
  function applyFilters(next) {
    const latest = latestScopeRef.current.filters;
    const filters = typeof next === "function" ? next(latest, latestVisitRef.current) : next;
    if (typeof next === "function" && filters === latest) {
      movesRef.current += 1;
      endReturn();
    } else updateScope({ filters: filters && typeof filters === "object" ? filters : {} });
  }

  // The filter bar's Clear: every condition and the search text, in one scope
  // change (one browse), with a search still debouncing called off.
  function clearRefinement() {
    clearTimeout(searchTimerRef.current);
    const now = scopeRef.current;
    setTypedQuery("");
    updateScope({ filters: {}, ...NO_SEARCH, searchOrigin: now.reference ? now.searchOrigin : null });
  }

  // Status/summary/roots/collections, then the gallery. `scope` is
  // explicit when the caller has just changed it (switchCatalog) — the
  // rendered value would still be the old one. Every browse supersedes the
  // one before it, so there is no "force": a refresh always refetches.
  // `recheckSources`: with preserveView, ask about the originals in view
  // again all the same (the end of Verify Files, which keeps the place).
  // `inPlace`: as Refresh, and the grid stays where it is (browseView).
  async function refreshAll({ preserveView = false, inPlace = false, browse = true, scope: explicitScope = null, recheckSources = false, changedIds = null, reshaped = false } = {}) {
    // A reveal in flight (show_in_app, a related photo) is loading the place
    // it shows. Browsing now would supersede it and leave its selection
    // undone, while the agent was told the photo is shown (an import's
    // finish refresh landing during a show_in_app). Browse after it, in the
    // place it opened, keeping what it selected.
    let afterReveal = false;
    if (browse && !explicitScope && revealRef.current) {
      await revealSettled();
      afterReveal = true;
    }
    const target = explicitScope || scopeShown();
    // A full refresh (the toolbar's Refresh, a relink, an import's end): ask
    // about the originals in view again too (a drive plugged back in, a file
    // put back or deleted).
    if (browse && (!preserveView || recheckSources)) sourcePresenceRef.current.forget();
    // Issue the browse first: it is the answer the user is waiting for, and
    // the sidecar is serial.
    if (browse) changed("photos");
    const browsing = browse ? loadBrowser({ scope: target, preserveView: preserveView || afterReveal, inPlace, changedIds, reshaped }) : Promise.resolve();
    const [nextInfo, nextSummary, nextRoots] = await Promise.all([
      api.getInfo(),
      api.getSummary(),
      api.getCatalogRoots(),
    ]);
    setInfo(nextInfo);
    setSummary(nextSummary);
    setRoots(nextRoots);
    await Promise.all([loadCollections(), browsing]);
    setCatalogRevision((revision) => revision + 1);
    // Refresh facet options too (camera/lens/tag lists, ranges) so the filter
    // bar stays in sync after imports/annotation without a full reload.
    loadFacetValues();
  }

  // Folders the user took out of the library: Add RAW Sources and Run Import,
  // which go over every folder imported from, no longer look for them.
  async function forgetFolders(paths) {
    if (!api.has("forgetRoots")) return;
    await api.forgetRoots(paths);
    setRoots(await api.getCatalogRoots());
  }

  // `switched`: main's answer, when it already made it the current catalog
  // (the sample library does, to import into it). Switching main again would
  // restart the resident sidecar it has just started: seconds on a slow PC.
  async function switchCatalog(nextCatalogPath, { switched = null } = {}) {
    // A question that is open is about this one. (So is one that is asked
    // while main switches.)
    closeQuestion();
    // Nor are the details being read, or to be read again, of the next one.
    detailRequestRef.current += 1;
    switchesRef.current += 1;
    let importJobId;
    try {
      importJobId = (switched || await api.switchCatalog(nextCatalogPath ?? null))?.importJobId;
    } catch (error) {
      // The library stays, unless it was only busy opening another one.
      if (switchesRef.current === 1) setDetailRetries((count) => count + 1);
      throw error;
    } finally {
      switchesRef.current -= 1;
    }
    closeQuestion();
    const opening = ++latestOpeningRef.current;
    // Facet filters reference catalog-local entities (person groups, tags) —
    // carrying them across catalogs yields empty or nonsense views. The sort
    // goes back to the remembered one.
    const fresh = startScope();
    installLoadedScope(fresh, { rows: [] });
    detailRequestRef.current += 1;
    setSelectedAssetId(null);
    setRevealAssetRequest(null);
    setItems([]);
    setDetail(null);
    sourceCheckQueueRef.current.clear();
    setBrowserReady(false);
    setBrowserLoading(false);
    setBrowserOffset(0);
    setBrowserHasMore(true);
    setCollections([]);
    // An import main started with the switch is known from here on, however
    // soon it ends, and polled for once the rows below are in: the refresh its
    // end brings then comes after this one, not beside it.
    resetJobs(importJobId ? { jobId: importJobId, jobType: "import" } : undefined);
    await refreshAll({ scope: fresh });
    pokeJobs();
    // Switched again meanwhile: the later switch says when its catalog is in.
    if (opening === latestOpeningRef.current) setCatalogOpening(opening);
  }

  // File > Open Catalog… and the welcome page's button. A folder that can't be
  // opened leaves the open catalog as it is; without a word it looked as if
  // nothing had been picked.
  async function openCatalog() {
    try {
      const selected = await api.pickCatalog();
      if (selected) await switchCatalog(selected);
    } catch (error) {
      console.warn("[catalog] could not open", error);
      // It did open, and another was opened while its photos were on their way:
      // main gives up what was asked of it (electron/sidecar/transport.js).
      if (/catalog switched/.test(error?.message)) return;
      pushToast?.({ key: "catalog-open", title: t("setup.catalogFailed"), tone: "error", ttl: 8000 });
    }
  }

  // Initial load, once. The browse effect above does the first browse; this
  // fetches everything else.
  useEffect(() => {
    void refreshAll({ browse: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { void loadDetail(selectedAssetId); }, [selectedAssetId, detailRetries]);

  // Menu actions: registered ONCE, dispatched through a ref so the handler
  // always sees fresh closures. The old deps-array registration both leaked
  // listeners (no cleanup) and ran stale closures when status/collection
  // changed without the listed deps changing.
  const menuActionRef = useRef(null);
  menuActionRef.current = async (action) => {
      if (action === "catalog:new") {
        const created = await api.createCatalog();
        if (created) await switchCatalog(created);
      } else if (action === "catalog:open") {
        await openCatalog();
      } else if (action === "catalog:scratch") {
        await switchCatalog(null);
      } else if (action === "import:pick-export") {
        await importPipeline.addImages();
      } else if (action === "import:pick-export-files") {
        await importPipeline.addImages("files");
      } else if (action === "import:pick-export-folders") {
        await importPipeline.addImages("folders");
      } else if (action === "import:pick-source") {
        await importPipeline.addSources();
      } else if (action === "import:start") {
        await importPipeline.runImportPipeline();
      } else if (action === "import:enrich") {
        await importPipeline.runEnrichment();
      } else if (action === "import:previews") {
        await importPipeline.runPreviewGeneration();
      } else if (action === "library:verify") {
        // A job (tasks.js startVerifyTask): its card shows how far it is,
        // browsing goes on meanwhile, and its result is told when it ends
        // (the effect below).
        if (!api.has("startVerify")) return;
        const started = await api.startVerify();
        pokeJobs(started?.jobId ? { jobId: started.jobId, jobType: "verify" } : undefined);
      } else if (action === "view:toggle-theme") {
        // Toggle off whatever is *applied* (handles "system" → explicit flip).
        const applied = document.documentElement.dataset.theme === "light" ? "light" : "dark";
        setTheme(applied === "dark" ? "light" : "dark");
      } else if (action === "view:toggle-sidebar") {
        sidebarSlide.toggle();
      } else if (action === "view:refresh") {
        await refreshAll();
      }
  };
  useEffect(() => {
    if (!api.has("onMenuAction")) return undefined;
    return api.onMenuAction((action) => menuActionRef.current?.(action));
  }, []);

  // What Verify Files found, once its job is over (the badges and the
  // Missing view were refreshed by then, useJobs).
  const showVerifyResult = useEffectEvent((result) => {
    const { missing = 0, checked = 0, recovered = 0, offline = 0, unchecked = 0 } = result || {};
    // Photos on a drive or share that isn't connected were not checked:
    // they are neither missing nor present (#518). Nor are the ones whose
    // share answered but not in time: not checked, and not "not connected"
    // either (docs/review/2026-12-05-前后台资源争用梳理.md, A2).
    const notReached = (offline > 0 ? ` ${t("verifyOfflineMsg", { count: offline })}` : "")
      + (unchecked > 0 ? ` ${t("verifyUncheckedMsg", { count: unchecked })}` : "");
    const checkedMsg = recovered ? t("verifyCheckedRecoveredMsg", { checked, recovered }) : t("verifyCheckedMsg", { checked });
    if (missing > 0) {
      pushToast?.({
        title: t("verifyMissing", { count: missing }),
        message: t("verifyMissingMsg", { checked }) + notReached,
        ttl: 7000,
        tone: "error",
        ...(onShowMissing ? { actions: [{ label: t("verifyView"), primary: true, onClick: () => onShowMissing() }] } : {}),
      });
    } else if (offline > 0 || unchecked > 0) {
      pushToast?.({
        title: offline > 0 ? t("verifyOffline", { count: offline }) : t("verifyUnchecked", { count: unchecked }),
        message: checkedMsg + notReached,
        ttl: 7000,
      });
    } else {
      pushToast?.({ title: t("verifyAllPresent"), message: checkedMsg, ttl: 4000 });
    }
  });
  useEffect(() => {
    if (lastFinishedJob?.jobType === "verify" && lastFinishedJob.status === "succeeded") {
      showVerifyResult(lastFinishedJob.result);
    }
  }, [lastFinishedJob]);

  const activeSmartCollection = scope.smartCollectionId
    ? collections.find((c) => c.collection_id === scope.smartCollectionId) || null
    : null;
  // A deleted folder (including a deleted parent's subtree) or smart
  // collection cannot be a destination, even if it was removed via MCP.
  const origin = scope.searchOrigin;
  const originId = origin?.scope.collectionId || origin?.scope.smartCollectionId;
  const canReturn = origin && (!originId || collections.some((c) => c.collection_id === originId));

  return {
    theme,
    setTheme,
    sidebarWidth,
    setSidebarWidth,
    inspectorWidth,
    setInspectorWidth,
    info,
    summary,
    filteredItems,
    detail,
    // Of the photo selected by then: what asks for it may have begun at the one before.
    reloadDetail: () => loadDetail(selectedAssetIdRef.current),
    refreshShownDetail,
    checkSources,
    noteShown,
    completeRows,
    selectedAssetId,
    setSelectedAssetId,
    revealAsset,
    revealInAllAssets,
    revealAssetRequest,
    centerAsset: (assetId) => setRevealAssetRequest({ assetId, center: true }),
    // The scope, exposed field by field for the toolbar/sidebar/filter bar,
    // with setters that each write one field of it.
    status: scope.status,
    similarTo: scope.similarTo,
    // Keep labels in the order of the displayed rows while the next sort loads.
    reference: scope.reference,
    showReference,
    // What the text came to: a search (SearchStrip.jsx) or a list of names
    // (`found.list`, PickListStrip.jsx). As the grid, it stays until the next
    // answer; with `searchPending` there is nothing to be done to it.
    found: question == null || (unanswered && !awaitingFind) ? null : scope.found,
    // Enter: what is typed is not waited for, what is there is asked again.
    searchNow: () => {
      if (isTypedAhead(latestScopeRef.current)) searchTyped();
      else if (!unanswered) changed("again");
    },
    // One person is taken off by name: another may stay.
    dropCondition: ({ kind, label }) => updateScope({
      ignore: [...new Set([...(scopeRef.current.ignore || []), kind === "person" ? `person:${label}` : kind])],
    }),
    // And so is a name off its list: what else the text says stays.
    dropName: (keyword) => {
      const { found, ignore } = scopeRef.current;
      if (found.list.keywords.every((entry) => entry.keyword === keyword)) setQuery("");
      else updateScope({ ignore: [...new Set([...(ignore || []), `name:${keyword}`])] });
    },
    showWeaker: () => updateScope({ found: { ...scopeRef.current.found, showWeaker: true } }),
    findAsList,
    editNames,
    inPlace: isNarrowedScope({ ...scope, query: "", filters: {} }),
    gallerySort: ((indexedScope ?? scope).similarTo || (indexedScope ?? scope).reference) ? "similar" : sortOf(indexedScope ?? scope).replace(RELEVANCE, "similar"),
    findSimilarTo,
    sort: sortOf(scope),
    librarySort: scope.sort,
    searching: isSearch(scope),
    setSort: (sort) => {
      // For this search alone: the library's order is as it was after it.
      if (isSearch(scopeRef.current)) {
        updateScope({ searchSort: sort });
        return;
      }
      updateScope({ sort });
      // A folder-only sort ("added") is that folder's, not the library's.
      if (LIBRARY_SORTS.includes(sort)) writePref(SORT_PREF, sort);
    },
    query: typedQuery,
    mapSearch: searchScopeOf(scope),
    // Never offer to widen a provisional miss. The database may yet return
    // an alias or a match outside the pages in memory. A list is as good as
    // the photos it was looked up in.
    searchPending: unanswered || typedQuery.trim() !== scope.query.trim()
      || (question != null && !!scope.found.list && !scope.found.stale && isOutdated(scope)),
    searchSettled: !projecting && !unanswered && loadedBrowse?.key === scopeKey && !!typedQuery.trim(),
    searchAllAssets: !scope.editingRules && isNarrowedScope({ ...scope, query: "" }) ? searchAllAssets : null,
    returnToSearch: canReturn ? () => {
      goTo(origin.scope);
      return origin;
    } : null,
    setQuery,
    filters: scope.filters,
    setFilters: applyFilters,
    clearRefinement,
    activeCollectionId: scope.collectionId,
    activeFolderPath: scope.folderPath || null,
    // This start went back to that folder, rather than the user opening it.
    wentBack: !!scope.wentBack,
    returning: !!returning,
    // Where the user is, for the next start, in which library: null while
    // another one is on its way in, whose place is not of this one's path.
    scope,
    placeCatalog: catalogOpening === latestOpeningRef.current ? info?.catalogPath || null : null,
    openFolder,
    includeDescendants: scope.includeDescendants !== false,
    setIncludeDescendants,
    // A sidebar action can target a folder while All Assets is open.
    readIncludeDescendants,
    facetScope: facetScopeOf(scope),
    visit,
    // Only photos whose original is missing: the relink / remove bar's views.
    showsMissingOnly: scopeShowsMissingOnly(scope),
    // Such a view's check of the disk is running (requestMissingSweep, or
    // stillMissing before a Remove).
    missingChecking,
    stillMissing,
    activeSmartCollectionId: scope.smartCollectionId,
    // Filter bar: "Save as smart collection" when there is something to save,
    // "Update" when an open smart collection's conditions were changed.
    // Filter bar: what it offers depends on the layer the user is working in.
    hasRefinement: hasRefinement(scope),
    // Less than the whole library on screen, counting what is typed in the
    // search box before its debounce lands.
    narrowed: isNarrowedScope({ ...scope, query: typedQuery }),
    editingSmartCollection: !!scope.editingRules,
    canSaveSmartCollection: !!rulesFromScope(scope),
    smartCollectionDirty: !!activeSmartCollection && rulesDirty(scope, activeSmartCollection.rules),
    facetValues,
    facetsReady: facetsFor === scopeKey,
    browserLoading,
    browserReady,
    catalogOpening,
    browserLoadingMore,
    browserHasMore,
    gridPlace: projecting ? null : gridPlace,
    loadMoreBrowser,
    revealAssets,
    lastAgentChange,
    refreshAll,
    forgetFolders,
    queuedImportNote: importPipeline.queuedImportNote,
    addImages: importPipeline.addImages,
    addImagesFromPaths: importPipeline.addImagesFromPaths,
    addSources: importPipeline.addSources,
    switchCatalog,
    openCatalog,
    runImportPipeline: importPipeline.runImportPipeline,
    runEnrichment: importPipeline.runEnrichment,
    runPreviewGeneration: importPipeline.runPreviewGeneration,
    importTask,
    jobs: activeJobs,
    lastFinishedJob,
    cancelJob,
    pauseJob,
    resumeJob,
    pokeJobs,
    collections,
    catalogRevision,
    bumpCatalogRevision,
    selectCollection,
    clearCollection,
    filterByPerson,
    browseTo,
    setStatusFilter,
    createCollection: collectionsApi.createCollection,
    moveCollection: collectionsApi.moveCollection,
    moveCollections: collectionsApi.moveCollections,
    savingSmartCollection: collectionsApi.savingSmartCollection,
    saveSmartCollection: collectionsApi.saveSmartCollection,
    updateSmartCollectionRules: collectionsApi.updateSmartCollectionRules,
    snapshotSmartCollection: collectionsApi.snapshotSmartCollection,
    openSmartCollection,
    editSmartCollection,
    reorderCollections: collectionsApi.reorderCollections,
    reorderingCollections: collectionsApi.reorderingCollections,
    renameCollection: collectionsApi.renameCollection,
    deleteCollection: collectionsApi.deleteCollection,
    addToCollection: collectionsApi.addToCollection,
    dropIntoCollection: collectionsApi.dropIntoCollection,
    removeFromCollection: collectionsApi.removeFromCollection,
    moveToCollection: collectionsApi.moveToCollection,
    removesFromSubtree: collectionsApi.removesFromSubtree,
    targetFolder: collectionsApi.targetFolder,
    deleteImageAssets: assetMutations.deleteImageAssets,
    deleteImageAssetsFromDisk: assetMutations.deleteImageAssetsFromDisk,
    setAssetRating: assetMutations.setAssetRating,
    setAssetFlag: assetMutations.setAssetFlag,
    setAssetDescription: assetMutations.setAssetDescription,
    applyTagShortcut: assetMutations.applyTagShortcut,
    addTagsToAssets: assetMutations.addTagsToAssets,
    removeTagsFromAssets: assetMutations.removeTagsFromAssets,
    locationsChanged: assetMutations.locationsChanged,
    collectRejected,
    collectView,
    collectListed,
  };
}
