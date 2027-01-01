import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCOPE,
  activeFilterCount,
  appendPage,
  browseScopeKey,
  chooseSelectionAfterReload,
  detailIsStale,
  editScopeFromRules,
  facetScopeOf,
  filterItemsByQuery,
  filtersWith,
  foundFor,
  questionKey,
  questionOf,
  searchFor,
  sortOf,
  hasRefinement,
  refinementCount,
  rejectedFilters,
  showsRejected,
  scopeSelectsByFlag,
  stillInCatalog,
  scopeSelectsByLocation,
  scopeSelectsByTag,
  isNarrowedScope,
  liveRefreshWindow,
  readGalleryRows,
  mergeLiveRows,
  unseenIds,
  rulesDirty,
  rulesFromScope,
  scopeFromRules,
  searchScopeOf,
  isAnsweredAgain,
  isSameChoice,
  scopeKeyOf,
  scopeSelectsByRating,
  scopeShowsMissingOnly,
  shouldResetScopeForReveal,
  sortOutsideFolder,
} from "./workspaceLogic";

const item = (asset_id, extra = {}) => ({ asset_id, stem: asset_id, ...extra });

describe("browseScopeKey", () => {
  it("normalizes absent collection/search/filters so equivalent scopes key the same", () => {
    const a = browseScopeKey({ status: "all", sort: "name-asc" });
    const b = browseScopeKey({ status: "all", collectionId: null, search: "", sort: "name-asc", filters: {} });
    expect(a).toBe(b);
    expect(browseScopeKey({ status: "all", sort: "name-asc", search: "x" })).not.toBe(a);
  });
});

describe("filterItemsByQuery", () => {
  const items = [
    item("a", { image_path: "/photos/IMG_0001.jpg" }),
    item("b", { annotation: { caption: "A golden sunset over the bay", tags: [], detected_text: null } }),
    item("c", { annotation: { caption: "", tags: ["街拍", "夜景"], detected_text: null } }),
    item("d", { annotation: { caption: "", tags: [], detected_text: "EXIT 24" } }),
    item("e", { image_metadata: { lens_model: "RF 24-70mm F2.8" } }),
  ];

  it("matches local text and AI text independently on the same photo", () => {
    const photo = item("sign", { local_text: "杭州东站", annotation: { detected_text: "PLATFORM 27" } });
    expect(filterItemsByQuery([photo], "杭州 platform")).toEqual([photo]);
    expect(filterItemsByQuery([photo], "杭州 airport")).toEqual([]);
  });

  it("returns the same array for an empty query", () => {
    expect(filterItemsByQuery(items, "")).toBe(items);
    expect(filterItemsByQuery(items, "   ")).toBe(items);
  });

  it("matches everything the sidecar search matches: caption, tags, OCR text, lens", () => {
    // These four were the regression: the sidecar returned them, the client hid them.
    expect(filterItemsByQuery(items, "sunset").map((i) => i.asset_id)).toEqual(["b"]);
    expect(filterItemsByQuery(items, "夜景").map((i) => i.asset_id)).toEqual(["c"]);
    expect(filterItemsByQuery(items, "exit").map((i) => i.asset_id)).toEqual(["d"]);
    expect(filterItemsByQuery(items, "24-70").map((i) => i.asset_id)).toEqual(["e"]);
  });

  it("matches every term across fields, with literal punctuation and quoted phrases", () => {
    const a = item("a", { image_path: "/京都/DSC_0012.jpg", description: "Blue Moon 100%", tags: ["夜景"] });
    const b = item("b", { image_path: "/京都/DSC00012.jpg", description: "blue full moon 1000" });
    const rows = [a, b];
    expect(filterItemsByQuery(rows, "夜景  京都")).toEqual([a]);
    expect(filterItemsByQuery(rows, "京都　夜景")).toEqual([a]);
    expect(filterItemsByQuery(rows, "京都\ufeff夜景")).toEqual([a]);
    expect(filterItemsByQuery(rows, "moon blue")).toEqual(rows);
    expect(filterItemsByQuery(rows, '京都 "blue moon"')).toEqual([a]);
    expect(filterItemsByQuery(rows, "“blue moon” 京都")).toEqual([a]);
    expect(filterItemsByQuery(rows, "DSC_0012 100%")).toEqual([a]);
    expect(filterItemsByQuery(rows, '""')).toEqual([]);
    // A sign between words says nothing. Quoted, a path or a picture, it has to be there.
    expect(filterItemsByQuery(rows, "moon & blue | 京都")).toEqual(rows);
    for (const text of ['moon "&"', "moon 🌙", "moon /---/"]) expect(filterItemsByQuery(rows, text), text).toEqual([]);
    const song = item("song", { asset_type: "audio", image_metadata: { title: "Daylight", artist: "Jane" } });
    expect(filterItemsByQuery([a, song], "jane day")).toEqual([song]);
  });

  it("is case-insensitive on filename/path and tolerates missing fields", () => {
    expect(filterItemsByQuery(items, "img_0001").map((i) => i.asset_id)).toEqual(["a"]);
    expect(filterItemsByQuery([item("z")], "anything")).toEqual([]);
  });
});

describe("the grid's refresh while an import runs", () => {
  const ids = (list) => list.map((entry) => entry.asset_id);
  const grid = Array.from({ length: 1000 }, (_, index) => item(`p${index}`));
  const options = { margin: 90, fallback: 180 };
  const idOnly = (asset_id) => ({ asset_id, id_only: true });

  const read = { limit: 1000, pageSize: 180, expanded: true, dense: true, isCurrent: () => true };
  it("reads one whole index, then only new or changed rows from the next ordered IDs", async () => {
    const calls = [];
    const previous = { items: grid, shownIds: [], changes: new Set(["p4"]) };
    const browse = async (options) => {
      calls.push(options);
      if (options.fullWindow) return ["new", "p4", "p3"].map(idOnly);
      return (options.ids ?? ids(grid)).map((id) => item(id, { indexed: true }));
    };
    const initial = await readGalleryRows(browse, read);
    expect(initial.served).toBe(1000);
    expect(initial.complete).toEqual([]);
    const refresh = await readGalleryRows(browse, { ...read, previous });
    expect(calls).toEqual([
      { limit: -1, galleryIndex: true, fullWindow: null },
      { limit: -1, galleryIndex: false, fullWindow: { start: 0, count: 0 } },
      { limit: 2, offset: 0, galleryIndex: true, ids: ["new", "p4"] },
    ]);
    expect(ids(refresh.rows)).toEqual(["new", "p4", "p3"]);
    expect(refresh.rows[1]).not.toBe(grid[4]);
    expect(refresh.rows[2]).toBe(grid[3]);
    expect(refresh.complete).toEqual([]);
  });

  it("never reseeds the tag cache with reused rows or trusts them across a bulk change", async () => {
    const previous = { items: grid, shownIds: ["p0"], changes: new Set() };
    const card = item("p0", { tags: ["fresh"] });
    const updated = item("p900", { indexed: true, preview_path: "new.jpg" });
    const browse = async ({ galleryIndex }) => [card, galleryIndex ? updated : idOnly("p900")];
    const options = { ...read, dense: false, previous };
    const first = await readGalleryRows(browse, options);
    expect(first.complete).toEqual([card]);
    expect(first.rows[1]).toBe(grid[900]);
    previous.changes = null;
    const second = await readGalleryRows(browse, options);
    expect(second.complete).toEqual([card]);
    expect(second.rows[1]).toBe(updated);
  });

  it("takes how photos show from the index, and keeps the rest of the cards off screen", async () => {
    const calls = [];
    const items = [item("a", { tags: ["x"], display_shape: null }), item("b", { display_shape: "landscape" }), ...grid.slice(2)];
    const previous = { items, shownIds: ids(grid.slice(600, 660)), changes: new Set(["p5"]), reshaped: true };
    const card = item("p600", { tags: ["fresh"], display_shape: "portrait" });
    const index = (id, display_shape) => item(id, { indexed: true, display_shape });
    const browse = async (options) => {
      calls.push(options);
      if (options.ids) return options.ids.map((id) => item(id, { filled: true }));
      return [index("new", "square"), index("a", "portrait"), index("b", "landscape"), index("p5", null), index("p6", null), card];
    };
    const result = await readGalleryRows(browse, { ...read, expanded: false, dense: false, previous });
    expect(calls).toEqual([
      { limit: 1000, galleryIndex: true, fullWindow: { start: 510, count: 240 } },
      { ids: ["new", "p5"], limit: 2, offset: 0, galleryIndex: false },
    ]);
    expect(ids(result.rows)).toEqual(["new", "a", "b", "p5", "p6", "p600"]);
    expect(result.rows[1]).toEqual({ ...items[0], display_shape: "portrait" });
    expect(result.rows[2]).toBe(items[1]); // as it was: the same object
    expect(result.rows[3].filled).toBe(true);
    expect(result.rows[4]).toBe(items[6]);
    expect(result.rows[5]).toBe(card);
    expect(ids(result.complete)).toEqual(["p600", "new", "p5"]);
  });

  it("asks for one page whole, whatever changed", async () => {
    const calls = [];
    const previous = { items: grid.slice(0, 180), shownIds: ["p0"], changes: new Set(), reshaped: true };
    const browse = async (options) => { calls.push(options); return grid.slice(0, 180); };
    await readGalleryRows(browse, { ...read, limit: 180, expanded: false, dense: false, previous });
    expect(calls).toEqual([{ limit: 180, galleryIndex: false, fullWindow: null }]);
  });

  it("stops filling IDs as soon as another browse supersedes the view", async () => {
    const previous = { items: grid, shownIds: [], changes: new Set() };
    let calls = 0;
    const browse = async ({ ids }) => {
      calls++;
      return ids ? ids.map((id) => item(id)) : ["new", "later"].map(idOnly);
    };
    const result = await readGalleryRows(browse, { ...read, pageSize: 1, previous, isCurrent: () => calls < 2 });
    expect(result).toBeNull();
    expect(calls).toBe(2);
  });

  it("asks for whole rows around the cards on screen only", () => {
    const shown = ids(grid.slice(600, 660));
    expect(liveRefreshWindow(grid, shown, 1000, options)).toEqual({ start: 510, count: 240 });
    // Near the end of what is loaded: no further than that.
    expect(liveRefreshWindow(grid, ids(grid.slice(960, 1000)), 1000, options)).toEqual({ start: 870, count: 130 });
    // Cards it doesn't know (a typed search narrowing them) count for nothing.
    expect(liveRefreshWindow(grid, ["elsewhere", ...shown], 1000, options)).toEqual({ start: 510, count: 240 });
  });

  it("asks for everything whole when the grid is no deeper than one page, or the window is all of it", () => {
    expect(liveRefreshWindow(grid.slice(0, 180), ids(grid.slice(0, 40)), 180, options)).toBe(null);
    expect(liveRefreshWindow(grid.slice(0, 200), ids(grid.slice(30, 120)), 200, options)).toBe(null);
    // At the top of a deeper grid: down to a little past what is on screen.
    expect(liveRefreshWindow(grid, ids(grid.slice(0, 40)), 1000, options)).toEqual({ start: 0, count: 130 });
  });

  it("asks for the top when nothing on screen is known", () => {
    expect(liveRefreshWindow(grid, [], 1000, options)).toEqual({ start: 0, count: 180 });
    expect(liveRefreshWindow(grid, undefined, 150, options)).toBe(null);
  });

  it("keeps the rows it has, takes the whole ones and fills in the ones it hasn't got, in the answer's order", () => {
    const known = new Map([["a", item("a", { old: true })], ["c", item("c", { old: true })]]);
    // "new" came in above c; "b" is whole (on screen); "gone" left the view
    // before it could be asked for.
    const page = [idOnly("a"), item("b", { fresh: true }), idOnly("new"), idOnly("c"), idOnly("gone")];
    expect(unseenIds(page, known)).toEqual(["new", "gone"]);
    const filled = new Map([["new", item("new", { fresh: true })]]);
    const merged = mergeLiveRows(page, known, filled);
    expect(ids(merged)).toEqual(["a", "b", "new", "c"]);
    expect(merged[0]).toBe(known.get("a")); // a card off screen keeps its object
    expect(merged[1]).toBe(page[1]);
    expect(merged[2]).toBe(filled.get("new"));
  });
});

describe("appendPage", () => {
  const ids = (list) => list.map((entry) => entry.asset_id);

  it("drops rows already shown when the view grew between two pages", () => {
    // Page 1 ended at c; two photos landed before it, so page 2 starts at b.
    const shown = [item("a"), item("b"), item("c")];
    const next = appendPage(shown, [item("b"), item("c"), item("d"), item("e")]);
    expect(ids(next)).toEqual(["a", "b", "c", "d", "e"]);
    expect(next[1]).toBe(shown[1]); // the card on screen keeps its object
  });

  it("returns the same array when the page adds nothing new", () => {
    const shown = [item("a"), item("b")];
    expect(appendPage(shown, [item("a"), item("b")])).toBe(shown);
  });

  it("drops a repeat inside one page", () => {
    expect(ids(appendPage([], [item("a"), item("b"), item("a")]))).toEqual(["a", "b"]);
  });
});

describe("chooseSelectionAfterReload", () => {
  const payload = [item("p1"), item("p2")];

  it("keeps a selection that is still on the page", () => {
    expect(chooseSelectionAfterReload({ payload, activeSelectedId: "p2", relatedPinned: false, preserveView: false })).toBe("p2");
  });

  it("keeps an inspector-pinned version even when it left the page", () => {
    expect(chooseSelectionAfterReload({ payload, activeSelectedId: "v9", relatedPinned: true, preserveView: false })).toBe("v9");
  });

  it("falls back to the first tile for a user-driven reload, but never for a background refresh", () => {
    expect(chooseSelectionAfterReload({ payload, activeSelectedId: "gone", relatedPinned: false, preserveView: false })).toBe("p1");
    expect(chooseSelectionAfterReload({ payload, activeSelectedId: "gone", relatedPinned: false, preserveView: true })).toBe(null);
  });

  it("keeps a photo that is being edited through a refresh, and nothing through a move elsewhere", () => {
    const edited = { payload, activeSelectedId: "turned", relatedPinned: false, inEditor: true };
    expect(chooseSelectionAfterReload({ ...edited, preserveView: true })).toBe("turned");
    expect(chooseSelectionAfterReload({ ...edited, payload: [], preserveView: true })).toBe("turned");
    expect(chooseSelectionAfterReload({ ...edited, preserveView: false })).toBe("p1");
    expect(chooseSelectionAfterReload({ ...edited, activeSelectedId: null, preserveView: true })).toBe(null);
  });

  it("yields null for an empty page and ignores a stale pin with no selection", () => {
    expect(chooseSelectionAfterReload({ payload: [], activeSelectedId: null, relatedPinned: true, preserveView: false })).toBe(null);
  });
});

describe("stillInCatalog", () => {
  it("is not so only when the catalog says it has no such photo", async () => {
    expect(await stillInCatalog("p1", async (assetId) => ({ asset_id: assetId }))).toBe(true);
    expect(await stillInCatalog("p1", async () => null)).toBe(false); // the web's answer
    const failing = (message) => async () => { throw new Error(message); };
    expect(await stillInCatalog("p1", failing("Error invoking remote method: unknown export asset: p1"))).toBe(false);
    expect(await stillInCatalog("p1", failing("sidecar timed out"))).toBe(true);
  });
});

describe("detailIsStale", () => {
  const detail = { asset_id: "p1", image_path: "/A/p1.jpg", exists_on_disk: true, app_rating: 4, image_metadata: { width: 10 } };
  const row = (extra = {}) => item("p1", { image_path: "/A/p1.jpg", exists_on_disk: true, app_rating: 4, image_metadata: { width: 10 }, ...extra });

  it("is fresh while the row says what the Inspector says", () => {
    expect(detailIsStale(detail, [row()])).toBe(false);
    expect(detailIsStale({ ...detail, app_rating: null }, [row({ app_rating: undefined })])).toBe(false);
  });

  it("is stale once the file went missing, came back, moved or changed", () => {
    expect(detailIsStale(detail, [row({ exists_on_disk: false })])).toBe(true);
    expect(detailIsStale({ ...detail, exists_on_disk: false }, [row()])).toBe(true);
    expect(detailIsStale(detail, [row({ image_path: "/B/p1.jpg" })])).toBe(true);
    expect(detailIsStale(detail, [row({ app_rating: 2 })])).toBe(true);
    expect(detailIsStale(detail, [row({ image_metadata: { width: 20 } })])).toBe(true);
  });

  it("has nothing to compare for a photo shown from outside the grid, or none", () => {
    expect(detailIsStale(detail, [item("p2")])).toBe(false);
    expect(detailIsStale(null, [row()])).toBe(false);
  });
});

describe("scopeSelectsByFlag / scopeSelectsByTag", () => {
  const scope = (extra) => ({ ...DEFAULT_SCOPE, ...extra });

  it("finds the condition in the bar, an any-of group or a smart collection's rules", () => {
    expect(scopeSelectsByFlag(scope({ filters: { flag: "reject" } }))).toBe(true);
    expect(scopeSelectsByFlag(scope({ filters: { any_of: [{ flag: ["pick", "none"] }] } }))).toBe(true);
    expect(scopeSelectsByFlag(scope({ base: { status: "all", filters: {}, base: { status: "all", filters: { flag: "pick" } } } }))).toBe(true);
    expect(scopeSelectsByTag(scope({ filters: { tag: ["trip"] } }))).toBe(true);
    for (const filters of [{ location_source: ["none"] }, { city: ["Kyoto"] }, { geo: { mode: "place", placeId: "wd:Q34600" } }]) {
      expect(scopeSelectsByLocation(scope({ filters }))).toBe(true);
    }
  });

  it("ignores views that don't pick by it", () => {
    expect(scopeSelectsByFlag(DEFAULT_SCOPE)).toBe(false);
    expect(scopeSelectsByFlag(scope({ filters: { flag: [] , tag: "trip" } }))).toBe(false);
    expect(scopeSelectsByTag(scope({ filters: { flag: "pick" } }))).toBe(false);
    expect(scopeSelectsByLocation(scope({ filters: { tag: "trip" } }))).toBe(false);
  });
});

describe("scopeShowsMissingOnly", () => {
  const scope = (extra) => ({ ...DEFAULT_SCOPE, ...extra });

  it("is the missing facet asking for missing photos, wherever the view keeps it", () => {
    expect(scopeShowsMissingOnly(scope({ filters: { missing: true } }))).toBe(true);
    expect(scopeShowsMissingOnly(scope({ filters: { missing: "true", rating_min: 4 } }))).toBe(true);
    expect(scopeShowsMissingOnly(scope({ collectionId: "trip", filters: { missing: true } }))).toBe(true);
    // "Not on disk", flipped.
    expect(scopeShowsMissingOnly(scope({ filters: { missing: false, exclude: ["missing"] } }))).toBe(true);
    // A smart collection of missing photos, and one refined inside it.
    expect(scopeShowsMissingOnly(scope({ base: { status: "all", filters: { missing: true } } }))).toBe(true);
    expect(scopeShowsMissingOnly(scope({ base: { status: "all", filters: {}, base: { status: "all", filters: { missing: true } } } }))).toBe(true);
    // The old place of its own, which agents still have.
    expect(scopeShowsMissingOnly(scope({ status: "missing" }))).toBe(true);
  });

  it("is not a view that can hold photos that are there", () => {
    expect(scopeShowsMissingOnly(DEFAULT_SCOPE)).toBe(false);
    expect(scopeShowsMissingOnly(scope({ filters: { missing: false } }))).toBe(false);
    expect(scopeShowsMissingOnly(scope({ filters: { missing: true, exclude: ["missing"] } }))).toBe(false);
    expect(scopeShowsMissingOnly(scope({ filters: { missing: ["true", "false"] } }))).toBe(false);
    // Another group brings in photos that are on disk.
    expect(scopeShowsMissingOnly(scope({ filters: { any_of: [{ missing: true }, { rating_min: 4 }] } }))).toBe(false);
    // The status means nothing inside a collection.
    expect(scopeShowsMissingOnly(scope({ status: "missing", collectionId: "trip" }))).toBe(false);
  });
});

describe("rejectedFilters", () => {
  it("keeps the view's conditions and asks for the rejects", () => {
    expect(rejectedFilters({ camera: "X", flag: "pick" })).toEqual({ camera: "X", flag: "reject" });
    expect(rejectedFilters(undefined)).toEqual({ flag: "reject" });
  });

  it("stops excluding the flag, and only the flag", () => {
    expect(rejectedFilters({ flag: "reject", exclude: ["flag"] })).toEqual({ flag: "reject" });
    expect(rejectedFilters({ tag: "x", exclude: ["flag", "tag"] })).toEqual({ tag: "x", flag: "reject", exclude: ["tag"] });
    for (const filters of [undefined, {}, { camera: "X" }, { flag: "reject" }, { flag: ["pick", "reject"], exclude: ["tag"] }]) expect(showsRejected(filters)).toBe(true);
    for (const filters of [{ flag: "pick" }, { flag: "reject", exclude: ["flag"] }]) expect(showsRejected(filters)).toBe(false);
  });
});

describe("filtersWith: a tag or colour clicked outside the filter bar", () => {
  it("becomes that facet's one value; the other conditions stay", () => {
    expect(filtersWith({ camera: "X", tag: ["night", "neon"] }, "tag", "dusk")).toEqual({ camera: "X", tag: "dusk" });
    expect(filtersWith(undefined, "color", "#336699")).toEqual({ color: "#336699" });
  });

  it("is included even where the bar excluded the facet, and a tag drops any / all", () => {
    expect(filtersWith({ tag: "neon", exclude: ["tag"] }, "tag", "night")).toEqual({ tag: "night" });
    expect(filtersWith({ tag: ["a", "b"], tag_match: "all", camera: "X", exclude: ["camera", "tag"] }, "tag", "night"))
      .toEqual({ tag: "night", camera: "X", exclude: ["camera"] });
    // A colour keeps its tolerance: that tunes how close, not which colour.
    expect(filtersWith({ color: "#000000", color_tolerance: "loose", exclude: "color" }, "color", "#ffffff"))
      .toEqual({ color: "#ffffff", color_tolerance: "loose" });
  });
});

describe("scopeSelectsByRating", () => {
  const scope = (extra) => ({ ...DEFAULT_SCOPE, ...extra });

  it("finds a rating condition wherever the view keeps it", () => {
    expect(scopeSelectsByRating(scope({ status: "rated" }))).toBe(true);
    expect(scopeSelectsByRating(scope({ filters: { rating_min: 4 } }))).toBe(true);
    expect(scopeSelectsByRating(scope({ filters: { rating_max: 0 } }))).toBe(true);
    expect(scopeSelectsByRating(scope({ filters: { any_of: [{ camera: "X" }, { rating_min: 5 }] } }))).toBe(true);
    expect(scopeSelectsByRating(scope({ base: { status: "all", filters: { rating_min: 4 } } }))).toBe(true);
    expect(scopeSelectsByRating(scope({ base: { status: "all", filters: { camera: "X" }, base: { status: "rated", filters: {} } } }))).toBe(true);
  });

  it("ignores views that do not pick by rating", () => {
    expect(scopeSelectsByRating(DEFAULT_SCOPE)).toBe(false);
    expect(scopeSelectsByRating(scope({ sort: "rating-desc", filters: { camera: "X", rating_min: null } }))).toBe(false);
    expect(scopeSelectsByRating(scope({ base: { status: "all", filters: { date_within_days: 30 } } }))).toBe(false);
    // A folder has no status of its own; a leftover "rated" is not a condition there.
    expect(scopeSelectsByRating(scope({ collectionId: "c1", status: "rated" }))).toBe(false);
  });
});

describe("shouldResetScopeForReveal", () => {
  const items = [item("x", { annotation: { caption: "seagull", tags: [] } })];

  it("resets when the asset isn't in the current scope at all", () => {
    expect(shouldResetScopeForReveal({ locationIndex: null, query: "", items, filteredItems: items, assetId: "x" })).toBe(true);
  });

  it("keeps a server-located alias hit even when the local projection hides it", () => {
    const filtered = filterItemsByQuery(items, "nightwalk");
    expect(filtered).toEqual([]);
    expect(shouldResetScopeForReveal({ locationIndex: 0, query: "nightwalk", items, filteredItems: filtered, assetId: "x" })).toBe(false);
    expect(shouldResetScopeForReveal({ locationIndex: null, inAllAssets: true })).toBe(false);
  });

  it("does not reset when the asset is located and visible", () => {
    expect(shouldResetScopeForReveal({ locationIndex: 3, query: "sea", items, filteredItems: items, assetId: "x" })).toBe(false);
    expect(shouldResetScopeForReveal({ locationIndex: 3, query: "", items, filteredItems: items, assetId: "x" })).toBe(false);
  });
});

describe("isNarrowedScope", () => {
  it("is false only for All Assets with nothing typed or filtered, whatever the sort", () => {
    expect(isNarrowedScope(DEFAULT_SCOPE)).toBe(false);
    expect(isNarrowedScope({ ...DEFAULT_SCOPE, sort: "captured-desc" })).toBe(false);
    expect(isNarrowedScope({ ...DEFAULT_SCOPE, query: "  " })).toBe(false);
    expect(isNarrowedScope({ ...DEFAULT_SCOPE, filters: { tag_match: "all" } })).toBe(false);
  });
  it("is true for another view, a folder, a smart collection, a search or a filter", () => {
    for (const patch of [
      { status: "rated" },
      { collectionId: "c1" },
      { smartCollectionId: "s1", base: { status: "all", filters: { tag: "x" } } },
      { smartCollectionId: "s1", editingRules: true, filters: { tag: "x" } },
      { query: "DSC_0042" },
      { filters: { person_group: "p1" } },
    ]) {
      expect(isNarrowedScope({ ...DEFAULT_SCOPE, ...patch }), JSON.stringify(patch)).toBe(true);
    }
  });
});

describe("scopeKeyOf", () => {
  it("keys the default scope like an explicit all/no-collection/empty browse", () => {
    expect(scopeKeyOf(DEFAULT_SCOPE)).toBe(browseScopeKey({ status: "all", collectionId: null, search: undefined, sort: "imported-desc", filters: {} }));
  });
  it("ignores query whitespace, so typing a space is not a new destination", () => {
    expect(scopeKeyOf({ ...DEFAULT_SCOPE, query: "  " })).toBe(scopeKeyOf(DEFAULT_SCOPE));
    expect(scopeKeyOf({ ...DEFAULT_SCOPE, query: "sunset" })).not.toBe(scopeKeyOf(DEFAULT_SCOPE));
  });
  it("changes on every field that changes what the grid shows", () => {
    const base = scopeKeyOf(DEFAULT_SCOPE);
    for (const patch of [{ status: "rated" }, { collectionId: "c1" }, { sort: "name-asc" }, { filters: { tag: "x" } }]) {
      expect(scopeKeyOf({ ...DEFAULT_SCOPE, ...patch }), JSON.stringify(patch)).not.toBe(base);
    }
  });
});

describe("isSameChoice", () => {
  const scope = { ...DEFAULT_SCOPE, query: "D850 1723", smartCollectionId: "a" };
  it("is so whatever the text was found to say", () => {
    expect(isSameChoice(scope, { ...scope, ignore: [], filters: {}, found: { ids: ["x"] } })).toBe(true);
  });
  it.each([{ smartCollectionId: "b" }, { asList: true }, { ignore: ["camera"] }, { reference: { thumbnail: "t" } }, { filters: { camera: "X" } }, { query: "" }])("is not with %o", (patch) => {
    expect(isSameChoice(scope, { ...scope, ...patch })).toBe(false);
    expect(isSameChoice({ ...scope, ...patch }, scope)).toBe(false);
  });
});

describe("isAnsweredAgain", () => {
  const asked = { ...DEFAULT_SCOPE, query: "dusk" };
  const answered = (ids, patch) => ({ ...asked, ...patch, found: foundFor({ ...asked, ...patch }, { ids }) });
  it("is the same search with other photos in it", () => {
    expect(isAnsweredAgain(answered(["a"]), answered(["b", "a"]))).toBe(true);
  });
  it("is not the same answer, nor its first, nor one to nothing on screen", () => {
    expect(isAnsweredAgain(answered(["a"]), answered(["a"]))).toBe(false);
    expect(isAnsweredAgain(asked, answered(["a"]))).toBe(false);
    expect(isAnsweredAgain(null, answered(["a"]))).toBe(false);
  });
  it.each([{ query: "noon" }, { filters: { camera: "X" } }, { status: "rated" }, { searchSort: "captured-asc" }, { ignore: ["date"] }])("is not one with %o", (patch) => {
    expect(isAnsweredAgain(answered(["a"]), answered(["b"], patch))).toBe(false);
  });
  it("is not the weaker matches, which were asked for", () => {
    const now = answered(["a"]);
    expect(isAnsweredAgain(now, { ...now, found: { ...now.found, showWeaker: true } })).toBe(false);
  });
});

describe("two layers: where the user is, and the refinement inside it", () => {
  const scope = (patch) => ({ ...DEFAULT_SCOPE, ...patch });
  const urban = { version: 1, status: "all", search: "", filters: { tag: "urban" } };
  const collection = { collection_id: "col_s", name: "urban", rules: urban };

  it("opening a smart collection makes its rules the base and leaves the filter bar empty", () => {
    const opened = scopeFromRules(collection, "rating-desc");
    expect(opened).toMatchObject({ smartCollectionId: "col_s", base: urban, filters: {}, query: "", editingRules: false, sort: "rating-desc" });
    expect(hasRefinement(opened)).toBe(false);
    expect(scopeFromRules({ collection_id: "x", rules: null }, "rating-desc")).toBeNull();
  });

  it("the base is part of what the grid shows, so it is part of the browse key", () => {
    expect(scopeKeyOf(scope({ base: urban }))).not.toBe(scopeKeyOf(scope({})));
    expect(scopeKeyOf(scope({ base: urban, smartCollectionId: "a" }))).toBe(scopeKeyOf(scope({ base: urban, smartCollectionId: "b" })));
  });

  it("editing a smart collection's search edits the words it is saved with, at its own level", () => {
    const rules = { status: "rated", search: "IMG_1234 night", filters: {}, base: urban };
    const edit = editScopeFromRules({ collection_id: "nights", rules });
    expect(rulesDirty(edit, rules)).toBe(false);
    expect(rulesFromScope(edit)).toEqual(rules);
    expect(searchScopeOf(edit)).toEqual({ search: rules.search, base: { status: "rated", base: urban } });
    expect(facetScopeOf(edit).base).toEqual(searchScopeOf(edit).base);
    const changed = { ...edit, query: "night" };
    expect(rulesDirty(changed, rules)).toBe(true);
    expect(rulesFromScope(changed)).toEqual({ ...rules, search: "night" });
    expect(rulesFromScope(scope({ query: "DSC_0012", base: rules }))).toEqual({ status: "all", search: "DSC_0012", filters: {}, base: rules });
  });

  it("a plain view saves its status, trimmed search and non-empty filters; the viewport never", () => {
    expect(rulesFromScope(scope({ status: "rated", query: "  neon ", filters: { rating_min: 4, camera: "", tag: null } })))
      .toEqual({ status: "rated", search: "neon", filters: { rating_min: 4 } });
    const geo = { mode: "bounds", west: 0, south: 0, east: 1, north: 1 };
    expect(rulesFromScope(scope({ filters: { geo, tag: "night" } }))).toEqual({ status: "all", search: "", filters: { tag: "night" } });
    expect(rulesFromScope(scope({ filters: { geo } }))).toBeNull();
    expect(rulesFromScope(DEFAULT_SCOPE)).toBeNull();
  });

  it("a refined folder saves as membership plus the refinement; an unrefined one has nothing to save", () => {
    // A folder with folders under it, showing them (the default): the rule
    // follows the subtree. A leaf, or "this folder only", names the folder alone.
    expect(rulesFromScope(scope({ collectionId: "col_f", filters: { rating_min: 5 } }), { hasSubfolders: true }))
      .toEqual({ status: "all", search: "", filters: { rating_min: 5, in_collection: "col_f", in_collection_descendants: true } });
    expect(rulesFromScope(scope({ collectionId: "col_f", filters: { rating_min: 5 } })))
      .toEqual({ status: "all", search: "", filters: { rating_min: 5, in_collection: "col_f" } });
    expect(rulesFromScope(scope({ collectionId: "col_f", includeDescendants: false, filters: { rating_min: 5 } }), { hasSubfolders: true }))
      .toEqual({ status: "all", search: "", filters: { rating_min: 5, in_collection: "col_f" } });
    expect(rulesFromScope(scope({ collectionId: "col_f" }))).toBeNull();
    // The modifier is no condition by itself.
    expect(rulesFromScope(scope({ filters: { in_collection_descendants: true } }))).toBeNull();
  });

  it("whether the subfolders show is part of a folder's scope key, and only a folder's", () => {
    const folder = scope({ collectionId: "col_f" });
    expect(scopeKeyOf(folder)).not.toBe(scopeKeyOf({ ...folder, includeDescendants: false }));
    expect(scopeKeyOf(DEFAULT_SCOPE)).toBe(scopeKeyOf({ ...DEFAULT_SCOPE, includeDescendants: false }));
  });

  it("a refinement inside a smart collection saves NESTED on its rules, never merged into them", () => {
    const refined = { ...scopeFromRules(collection, "imported-desc"), filters: { tag: "night" } };
    // Both layers name `tag`: a merge would keep one of them.
    expect(rulesFromScope(refined)).toEqual({ status: "all", search: "", filters: { tag: "night" }, base: urban });
    expect(rulesFromScope(scopeFromRules(collection, "imported-desc"))).toBeNull();
  });

  it("editing shows the collection's own top layer in the bar and keeps a nested base underneath", () => {
    const nested = { collection_id: "col_n", rules: { status: "all", search: "fog", filters: { rating_min: 5 }, base: urban } };
    const editing = editScopeFromRules(nested, "imported-desc");
    expect(editing).toMatchObject({ editingRules: true, smartCollectionId: "col_n", query: "fog", filters: { rating_min: 5 }, base: urban });
    expect(rulesDirty(editing, nested.rules)).toBe(false);
    expect(rulesDirty({ ...editing, sort: "rating-desc" }, nested.rules)).toBe(false);
    expect(rulesDirty({ ...editing, filters: { rating_min: 4 } }, nested.rules)).toBe(true);
    // Saved from the editor: the edited top layer, the same base.
    expect(rulesFromScope({ ...editing, filters: { rating_min: 4 } })).toEqual({ status: "all", search: "fog", filters: { rating_min: 4 }, base: urban });
    // Viewing is never "dirty": a refinement there is not an edit.
    expect(rulesDirty({ ...scopeFromRules(collection, "imported-desc"), filters: { extension: "png" } }, urban)).toBe(false);
  });

  it("facet counts are taken inside the base, and a folder needs neither a status nor a base", () => {
    expect(facetScopeOf({ ...scopeFromRules(collection, "imported-desc"), filters: { extension: "png" } }))
      .toEqual({ collectionId: undefined, includeDescendants: undefined, status: undefined, search: undefined, filters: { extension: "png" }, base: urban });
    expect(facetScopeOf(scope({ collectionId: "col_f", status: "rated" })))
      .toEqual({ collectionId: "col_f", includeDescendants: true, status: undefined, search: undefined, filters: undefined, base: undefined });
  });

  it("a facet value may be a list: an empty one is no condition, and tick order is not a difference", () => {
    expect(hasRefinement(scope({ filters: { camera: [] } }))).toBe(false);
    expect(hasRefinement(scope({ filters: { tag_match: "all" } }))).toBe(false); // a modifier alone filters nothing
    expect(hasRefinement(scope({ filters: { camera: ["FC9113", "FC9184"] } }))).toBe(true);
    expect(rulesFromScope(scope({ filters: { camera: ["FC9113", "FC9184"], lens: [] } })))
      .toEqual({ status: "all", search: "", filters: { camera: ["FC9113", "FC9184"] } });
    // "All of these" only means something with several tags.
    expect(rulesFromScope(scope({ filters: { tag: "night", tag_match: "all" } })).filters).toEqual({ tag: "night" });
    expect(rulesFromScope(scope({ filters: { tag: ["night", "neon"], tag_match: "all" } })).filters)
      .toEqual({ tag: ["night", "neon"], tag_match: "all" });

    const drones = { collection_id: "col_d", rules: { status: "all", search: "", filters: { camera: ["FC9113", "FC9184"] } } };
    const editing = editScopeFromRules(drones, "imported-desc");
    expect(rulesDirty({ ...editing, filters: { camera: ["FC9184", "FC9113"] } }, drones.rules)).toBe(false);
    expect(rulesDirty({ ...editing, filters: { camera: ["FC9184"] } }, drones.rules)).toBe(true);
  });

  it("the folder-only sort does not leak out of a folder", () => {
    expect(sortOutsideFolder("added-desc")).toBe(DEFAULT_SCOPE.sort);
    expect(sortOutsideFolder("rating-desc")).toBe("rating-desc");
    expect(scopeFromRules(collection, "added-asc").sort).toBe(DEFAULT_SCOPE.sort);
  });
});

describe("smart collections v2: exclude, rating, any-of groups", () => {
  const scope = (extra) => ({ ...DEFAULT_SCOPE, ...extra });

  it("counts conditions, not the keys that only tune them", () => {
    expect(activeFilterCount({ camera: "X", exclude: "camera", tag: ["a", "b"], tag_match: "all" })).toBe(2);
    expect(activeFilterCount({ exclude: "camera", color_tolerance: "loose" })).toBe(0);
    expect(activeFilterCount({ rating_max: 0 })).toBe(1); // unrated is a condition, 0 is not "empty"
    expect(activeFilterCount({ any_of: [{ camera: "X" }, { tag: "night" }] })).toBe(1);
    expect(hasRefinement(scope({ filters: { exclude: "camera" } }))).toBe(false);
  });

  it("the search text is one more way of narrowing, counted beside the conditions", () => {
    expect(refinementCount(scope({ query: "  " }))).toBe(0);
    expect(refinementCount(scope({ query: "dusk" }))).toBe(1);
    expect(refinementCount(scope({ query: "dusk", filters: { camera: "X", tag: ["a", "b"], tag_match: "all" } }))).toBe(3);
    expect(hasRefinement(scope({ query: "dusk" }))).toBe(true);
  });

  it("saves groups without their empty members", () => {
    const rules = rulesFromScope(scope({ filters: { any_of: [{ camera: "X", geo: { mode: "bounds" } }, { tag: [] }, {}] } }));
    expect(rules.filters).toEqual({ any_of: [{ camera: "X" }] });
    expect(rulesFromScope(scope({ filters: { any_of: [{}] } }))).toBeNull();
  });

  it("from a folder, a refinement that names folders keeps the folder underneath", () => {
    // "Five stars in Trip" still merges: nothing collides.
    expect(rulesFromScope(scope({ collectionId: "trip", filters: { rating_min: 5 } })).filters)
      .toEqual({ rating_min: 5, in_collection: "trip" });
    // "In Trip, not in Published": merging would turn it into "not in Trip".
    const notPublished = rulesFromScope(scope({ collectionId: "trip", filters: { in_collection: "pub", exclude: "in_collection" } }), { hasSubfolders: true });
    expect(notPublished).toEqual({
      status: "all", search: "", filters: { in_collection: "pub", exclude: "in_collection" },
      base: { status: "all", search: "", filters: { in_collection: "trip", in_collection_descendants: true } },
    });
  });
});

describe("a search's question and answer", () => {
  const scope = (patch) => ({ ...DEFAULT_SCOPE, query: " sea last year ", ...patch });
  const found = (patch, over) => {
    const asked = scope(over);
    return { ...asked, found: foundFor(asked, { words: "sea", filters: [], conditions: [], ids: [], alike: [], weaker: [], pictures: "used", ...patch }) };
  };

  it("asks the text in the place on screen, with what the user took off it", () => {
    expect(questionOf(scope({ status: "rated", filters: { camera: "X" }, ignore: ["date"] })))
      .toEqual({ text: "sea last year", place: { status: "rated", filters: { camera: "X" } }, ignore: ["date"], asList: false, asWritten: false });
    expect(questionOf(scope({ collectionId: "trip", similarTo: "a" })).place)
      .toEqual({ collectionId: "trip", includeDescendants: true, similarTo: "a" });
    expect(questionOf(scope({ query: " " }))).toBeNull();
    // A smart collection's own text is words, as it is saved; another may be a list.
    expect(questionOf(scope({ editingRules: true, savedText: "sea last year" }))).toBeNull();
    expect(questionOf(scope({ editingRules: true, savedText: "sea" }))).toMatchObject({ asWritten: true });
    // The order is no part of it, the filters are.
    expect(questionKey(scope({ sort: "name-asc", searchSort: "name-asc" }))).toBe(questionKey(scope()));
    expect(questionKey(scope({ filters: { camera: "X" } }))).not.toBe(questionKey(scope()));
  });

  it("narrows every view by its answer, and only by its own", () => {
    const answered = found({ filters: [{ date_from: "2025-01-01" }], ids: ["b", "a"], alike: ["a"], weaker: ["c"] });
    const search = { words: "sea", filters: [{ date_from: "2025-01-01" }], ids: ["b", "a"], alike: ["a"] };
    expect(searchScopeOf(answered).search).toEqual(search);
    expect(facetScopeOf(answered).search).toEqual(search);
    expect(searchScopeOf({ ...answered, found: { ...answered.found, showWeaker: true } }).search).toEqual({ ...search, ids: ["b", "a", "c"], alike: ["a", "c"] });
    // Another text, not yet answered: its words.
    expect(searchScopeOf({ ...answered, query: "sun" }).search).toBe("sun");
    // Nor is it the same text's in another place.
    expect(searchScopeOf({ ...answered, filters: { camera: "X" } }).search).toBe("sea last year");
    // Words and nothing else are a text like any other.
    expect(searchScopeOf(found({ words: "sea" })).search).toBe("sea");
    expect(searchScopeOf({ ...scope(), found: foundFor(scope(), undefined) }).search).toBe("sea last year");
  });

  it("puts the best first unless another order is picked, for as long as there is a search", () => {
    const answered = found({ ids: ["a"] });
    expect(sortOf(answered)).toBe("relevance");
    expect(sortOf({ ...answered, searchSort: "captured-asc" })).toBe("captured-asc");
    expect(sortOf({ ...answered, query: "" })).toBe(DEFAULT_SCOPE.sort);
    expect(sortOf(scope())).toBe(DEFAULT_SCOPE.sort);
    // A list of names has no best, nor has what is only looked up as words.
    for (const patch of [{ list: { limit: 9, keywords: [] } }, { plain: true }]) expect(sortOf(found(patch))).toBe(DEFAULT_SCOPE.sort);
    expect(sortOf(found({}, { editingRules: true }))).toBe(DEFAULT_SCOPE.sort);
    expect(scopeKeyOf(answered)).not.toBe(scopeKeyOf({ ...answered, searchSort: "name-asc" }));
  });

  it("forgets what was taken off once the box says something else", () => {
    const searched = scope({ query: "sea 2025", ignore: ["date"], searchSort: "name-asc" });
    expect({ ...searched, ...searchFor(searched, "sea 2025 at night") }).toMatchObject({ query: "sea 2025 at night", ignore: ["date"], searchSort: "name-asc" });
    expect(searchFor(searched, "sea").ignore).toBeUndefined();
    expect({ ...searched, ...searchFor(searched, "sky 2025") }).toMatchObject({ ignore: [], searchSort: "name-asc" });
    expect({ ...searched, ...searchFor(searched, " ") }).toMatchObject({ query: "", ignore: [], searchSort: null, found: null });
    const listed = scope({ query: "R5M2 2025", asList: true });
    expect([searchFor(listed, "R5M2 2025 1723").asList, searchFor(listed, "cat").asList, searchFor(listed, "").asList]).toEqual([undefined, false, false]);
  });

  it("saves the words and the conditions, never the pictures", () => {
    const rules = rulesFromScope(found({ filters: [{ date_from: "2025-01-01" }, { rating_min: 4 }], ids: ["a"] }, { filters: { camera: "X" } }));
    expect(rules).toEqual({ status: "all", search: "sea", filters: { camera: "X", date_from: "2025-01-01", rating_min: 4 } });
    // Nothing but conditions.
    expect(rulesFromScope(found({ words: "", filters: [{ rating_min: 4 }] }))).toEqual({ status: "all", search: "", filters: { rating_min: 4 } });
  });

  it("keeps a condition that is in the filter bar too underneath it: both hold", () => {
    expect(rulesFromScope(found({ filters: [{ rating_min: 4 }] }, { status: "recent", filters: { rating_min: 2 } }))).toEqual({
      status: "all", search: "sea", filters: { rating_min: 2 },
      base: { status: "recent", search: "", filters: { rating_min: 4 } },
    });
    const base = { status: "all", search: "", filters: { tag: "x" } };
    expect(rulesFromScope(found({ filters: [{ camera: "Y" }] }, { base, filters: { camera: "X", exclude: "camera" } })).base)
      .toEqual({ status: "all", search: "", filters: { camera: "Y" }, base });
  });

  it("loses a photo whose rating no longer meets what the text asked", () => {
    expect(scopeSelectsByRating(found({ filters: [{ rating_min: 4 }] }))).toBe(true);
    expect(scopeSelectsByRating(found({}))).toBe(false);
    expect(scopeSelectsByFlag(found({ filters: [{ flag: "pick" }] }))).toBe(true);
  });

  it("saves a list as its names, under what the collection has of the same kind", () => {
    const list = { words: "", filters: [{ name_contains: ["1723"] }], list: { limit: 9, keywords: [] } };
    expect(rulesFromScope(found(list))).toEqual({ status: "all", search: "", filters: { name_contains: ["1723"] } });
    // Names too broad for a list, and no other: no photo, and no rule.
    const none = found({ ...list, filters: [{ rating_min: 4 }], none: true });
    expect(searchScopeOf(none).search).toMatchObject({ none: true, filters: [{ rating_min: 4 }] });
    expect(rulesFromScope(none)).toBe(null);
    expect(rulesFromScope(found(list, { editingRules: true, savedText: "x", filters: { name_contains: ["17"] } })))
      .toEqual({ status: "all", search: "", filters: { name_contains: ["17"] }, base: { status: "all", search: "", filters: { name_contains: ["1723"] } } });
  });

  it("looks through the photos on screen for a page of pasted text as for a word", () => {
    const pasted = `${"a ".repeat(150_000)}IMG_1234.jpg`;
    expect(filterItemsByQuery([{ stem: "b" }], pasted)).toEqual([]);
    expect(scopeKeyOf(scope({ query: pasted }))).toContain("IMG_1234.jpg");
  });
});

it("reference rankings stay in memory, narrow facets and are never saved as a smart collection", () => {
  const base = { visual_ids: ["photo-b", "photo-a"] };
  const scope = { ...DEFAULT_SCOPE, base, query: "station" };
  expect(facetScopeOf(scope).base).toBe(base);
  expect(rulesFromScope(scope)).toBeNull();
  expect(browseScopeKey(scope)).not.toBe(browseScopeKey({ ...scope, base: { visual_ids: ["photo-a", "photo-b"] } }));
});

it("unpacks complete gallery indexes only while the view is current", async () => {
  const options = { expanded: true, dense: true, isCurrent: () => true };
  const text = JSON.stringify({
    fields: ["asset_id", "exists_on_disk", "height", "width", "meta_capture_time", "added_at", "preview_path", "source_local"],
    rows: [["山", 0, 30, 50, null, "today", null, false], ["b", 1, null, null, "2024", "now", "/t", true]],
  });
  const page = await readGalleryRows(async () => text, options);
  expect(page.served).toBe(2);
  expect(page.complete).toEqual([]);
  expect(page.rows[0]).toEqual({
    asset_id: "山", exists_on_disk: false, added_at: "today", preview_path: null, source_local: false,
    image_metadata: { width: 50, height: 30, capture_time: null }, indexed: true,
  });
  expect(page.rows[1].exists_on_disk).toBe(true);
  expect((await readGalleryRows(async () => '{"fields":[],"rows":[]}', options)).rows).toEqual([]);
  expect(await readGalleryRows(async () => "stale", { ...options, isCurrent: () => false })).toBeNull();
});
