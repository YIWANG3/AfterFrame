// The decisions useWorkspace makes that don't need React: how a browse scope
// is keyed, what the local search projection matches, which selection
// survives a reload, when a reveal has to widen its scope. Pure so they can be
// unit-tested — the hook itself (1100 lines of state, refs and request
// races) is only covered by E2E, and two of the bugs in the 2026-09-16 review
// lived in exactly this logic.

import { matchesTerms, searchTerms } from "../../shared/searchTerms.mjs";

export const browseScopeKey = ({ status, collectionId, includeDescendants, search, sort, filters, base, similarTo }) => JSON.stringify({
  status, collectionId: collectionId || null, search: search || "", sort, filters: filters || {}, base: base || null,
  similarTo: similarTo || null,
  // Only a folder has subfolders to include or not.
  includeDescendants: collectionId ? includeDescendants !== false : null,
});

// The gallery's browse destination, as one value. Everything that decides
// what the grid shows lives here — never in separate pieces of state that an
// async caller could read half-updated.
//
// Two layers (docs/next-features-plan.md §D, sidecar db/browse.py):
//   WHERE the user is    status | collectionId | base (a smart collection's
//                        rules, or a folder on disk's: folderBase) — picks
//                        the base set.
//   the refinement       query + filters — what the filter bar and the search
//                        box hold. It only ever narrows INSIDE the base set,
//                        and changing location clears it.
// `similarTo`: the view "photos like this one" (that asset first, then the
// look-alike index's nearest); it replaces the sort with that order.
// `includeDescendants`: inside a folder, whether the folders under it show
// too (a remembered choice, hooks/useWorkspace.js); meaningless elsewhere.
// `smartCollectionId` names the smart collection (sidebar highlight, title).
// `editingRules`: the filter bar is showing that collection's OWN conditions
// for editing, instead of a refinement on top of them; `base` is then only
// the nested part of its rules, which the bar cannot show.
// `found`: what the text in `query` came to (find.py): the conditions read out
// of it, the words left to look up, and the photos it put first. It belongs to
// one question (questionOf); until the scope's own is answered, the grid waits
// for it. `ignore`: the conditions the user took off the text, by kind, a
// person as "person:Mimi".
// `searchSort`: another order for a search's photos than the best first.
// `asList`: the user called the text a list of names, whatever it looks like.
export const DEFAULT_SCOPE = Object.freeze({
  status: "all", collectionId: null, includeDescendants: true, smartCollectionId: null, base: null, editingRules: false, similarTo: null,
  folderPath: null,
  query: "", filters: {}, sort: "imported-desc",
  found: null, ignore: [], searchSort: null, asList: false,
});

// The scope's change when the box is emptied.
export const NO_SEARCH = Object.freeze({ query: "", found: null, ignore: [], searchSort: null, asList: false });

// The scope's change when the box says something else. What was taken off a text
// stays off, and what was called a list is one, while it is written on or cut
// back; another one is read anew.
export function searchFor(scope, text) {
  const [next, before] = [text.trim(), scope.query.trim()];
  if (!next) return NO_SEARCH;
  return { query: text, ...(before && (next.startsWith(before) || before.startsWith(next)) ? {} : { ignore: [], asList: false }) };
}

// A folder on disk as a place (docs/collections-and-folders-design.md §5):
// its photos, as the base set every browse, count and facet already takes
// (`in_folder`, db/facets.py). `folderPath` in the scope names it (sidebar
// highlight, title); this is what is asked.
export const folderBase = (path, includeDescendants = true) => ({
  status: "all", search: "", filters: { in_folder: path, in_folder_descendants: includeDescendants !== false },
});

// `search` is text, or what a search of it came to: { words, ids, filters, alike }.
export function searchScopeOf(scope) {
  const search = isAnswered(scope) ? foundSearch(scope.found) : scope.query.trim() || undefined;
  // A nested base carries its own status. While editing its parent the
  // parent's status must still hold, including after changing the query.
  if (scope.editingRules && scope.base && scope.status !== "all") {
    return { search, base: { status: scope.status, base: scope.base } };
  }
  return { search, base: scope.collectionId ? undefined : scope.base || undefined };
}

// ── the search box's question ─────────────────────────────────────────────
// Text in the box is asked of the search (find.py) in the place on screen. A
// smart collection's own is words, as they are saved: there only a list is
// looked for, and not in the text it came with.
const isAsked = (scope) => !!scope.query.trim() && !(scope.editingRules && scope.query.trim() === scope.savedText);

export const findPlaceOf = (scope) => {
  const { search: _search, ...place } = facetScopeOf({ ...scope, query: "", found: null });
  return JSON.parse(JSON.stringify({ ...place, similarTo: scope.similarTo || undefined }));
};
// The scope's question, or null.
export const questionOf = (scope) => (isAsked(scope) ? {
  text: scope.query.trim(), place: findPlaceOf(scope), ignore: scope.ignore || [], asList: !!scope.asList, asWritten: !!scope.editingRules,
} : null);
export const questionKey = (scope) => (isAsked(scope) ? JSON.stringify(questionOf(scope)) : null);

// What the scope holds is the answer to what it asks, and to nothing else: an
// answer from another place, or for a text since changed, is none.
export const isAnswered = (scope) => !!scope.found && scope.found.key === questionKey(scope);

// The answer as the scope holds it. Without one (`answer` null: it failed) the
// text is looked up as words. `asOf`: which changes of the library it knows of.
// `stale`: it was asked again since, and that failed. `none`: it is after
// nothing there is.
export const foundFor = (scope, answer, asOf = null) => ({
  key: questionKey(scope), asOf, failed: !answer, stale: false,
  words: scope.query.trim(), filters: [], conditions: [], ids: [], alike: [], weaker: [], none: false, pictures: "unused", list: null, names: 0,
  ...answer, showWeaker: false,
});

// What narrows the view for it: words alone are a text like any other. `alike`
// are found for what they show; the rest of `ids`, which is an order, only for
// as long as they have the words.
function foundSearch({ words, filters, ids, alike, weaker, none, showWeaker }) {
  if (none) return { words, filters, ids: [], alike: [], none };
  const more = showWeaker ? weaker : [];
  const ranked = [...ids, ...more];
  return filters.length || ranked.length ? { words, filters, ids: ranked, alike: [...alike, ...more] } : words;
}

// The order the grid is in: a search puts the best first, unless told otherwise.
// A list has none, nor does one that only looks words up (the web's: `plain`).
export const RELEVANCE = "relevance";
export const isSearch = (scope) => !!scope.found && isAsked(scope) && !scope.editingRules && !scope.found.list && !scope.found.plain;
export const sortOf = (scope) => (isSearch(scope) ? scope.searchSort || RELEVANCE : scope.sort);

export const scopeKeyOf = (scope) => browseScopeKey({
  status: scope.status,
  collectionId: scope.collectionId,
  includeDescendants: scope.includeDescendants,
  ...searchScopeOf(scope),
  sort: sortOf(scope),
  filters: scope.filters,
  similarTo: scope.similarTo,
});

// Whether two scopes are one choice of the user's: they may differ in the answer
// to the text, which comes by itself. Two may be browsed alike (scopeKeyOf) and
// be two choices: smart collections with the same rules, or a text called a list.
export const isSameChoice = (one, other) => Object.keys({ ...one, ...other }).every((key) => key === "found"
  || one[key] === other[key] || JSON.stringify(one[key]) === JSON.stringify(other[key]));

// Whether `now` is what the grid shows (`shown`) with another answer to its text: the
// library changed, and the same was asked again by itself. Not its first answer, which the
// user waits for, nor the weaker matches, which they ask for.
export const isAnsweredAgain = (shown, now) => !!shown && isSameChoice(shown, now) && isAnswered(shown) && isAnswered(now)
  && shown.found.showWeaker === now.found.showWeaker && scopeKeyOf(shown) !== scopeKeyOf(now);

// The sorts that mean something anywhere. "Most recently added" only means
// something inside a folder.
export const LIBRARY_SORTS = ["imported-desc", "imported-asc", "captured-desc", "captured-asc", "rating-desc", "name-asc", "name-desc"];
export const COLLECTION_SORTS = ["added-desc", "added-asc"];
export const sortOutsideFolder = (sort) => (COLLECTION_SORTS.includes(sort) ? DEFAULT_SCOPE.sort : sort);

// Keys that only tune another key (sidecar db/facets.py FACET_MODIFIER_KEYS):
// never a condition by themselves, so never counted as one.
const FILTER_MODIFIER_KEYS = new Set(["tag_match", "color_tolerance", "color_share_min", "in_collection_descendants", "exclude"]);
// How many conditions a filter dict holds; a set of "any of" groups is one.
export const activeFilterCount = (filters) => Object.entries(filters || {})
  .filter(([key, value]) => !FILTER_MODIFIER_KEYS.has(key) && !isEmptyValue(value)).length;

// How many ways the user is narrowing the place they are in: each condition,
// and the search text as one more. The toolbar's Filters button shows it, and
// the filter bar's Clear clears all of it.
export const refinementCount = (scope) => activeFilterCount(scope.filters) + (scope.query.trim() ? 1 : 0);
// Is the user narrowing the place they are in? Drives "the filter bar cannot be
// hidden while it is filtering" and which actions the bar offers.
export const hasRefinement = (scope) => refinementCount(scope) > 0;

// Is the grid showing less than the whole library — another view, a folder, a
// smart collection, a search or a filter? Then a photo found here can be shown
// among its neighbours in All Assets.
export const isNarrowedScope = (scope) => scope.status !== DEFAULT_SCOPE.status
  || !!scope.collectionId || !!scope.smartCollectionId || !!scope.base || !!scope.similarTo || hasRefinement(scope);

// The view facet counts are taken inside (db/browse.py _facet_scope): what
// the grid is showing, minus the sort, which does not change any count.
export const facetScopeOf = (scope) => ({
  collectionId: scope.collectionId || undefined,
  includeDescendants: scope.collectionId ? scope.includeDescendants !== false : undefined,
  status: scope.collectionId || scope.base ? undefined : scope.status,
  ...searchScopeOf(scope),
  filters: scope.filters && Object.keys(scope.filters).length ? scope.filters : undefined,
});

// ── smart collections ─────────────────────────────────────────────────────
// The map viewport is where the user happens to be looking, not a condition.
// A facet value may be a list (several values within one facet are OR); an
// empty list is no condition. tag_match only tunes `tag` and means nothing alone.
export const isEmptyValue = (value) => value == null || value === "" || (Array.isArray(value) && value.length === 0);
const listOf = (value) => (value == null ? [] : Array.isArray(value) ? value : [value]);
// "Any of" groups are filter dicts themselves; a group with no condition left
// is dropped, as the sidecar drops it.
const savableFilters = (filters) => {
  const kept = Object.fromEntries(Object.entries(filters || {}).filter(([key, value]) => key !== "geo" && key !== "any_of" && !isEmptyValue(value)));
  if (!Array.isArray(kept.tag)) delete kept.tag_match;
  if (kept.in_collection === undefined) delete kept.in_collection_descendants;
  const groups = listOf(filters?.any_of).map(savableFilters).filter((group) => activeFilterCount(group) > 0);
  if (groups.length) kept.any_of = groups;
  return kept;
};

// What the current view would save as: where the user is, plus the refinement.
//   a status view      → {status, search, filters}
//   a folder           → the refinement + in_collection (it follows the folder;
//                        showing its subfolders and having some, the rule
//                        follows the subtree: in_collection_descendants)
//   a smart collection → the refinement ON its rules: {…, base: rules}. Nested,
//                        not merged: both layers may hold the same key.
//   editing one        → the bar IS its top layer: {status, search, filters, base?}
// null when there is nothing to save (no refinement, the plain library, or a
// list with nothing in it but names too broad for one).
// A search saves its words and the conditions read out of it. What the photos
// show is not a rule: which of them come closest changes with every import.
export function rulesFromScope(scope, options) {
  const found = scope && isAnswered(scope) ? scope.found : null;
  if (!found) return savedRules(scope, options);
  if (found.none) return null;
  const filters = { ...scope.filters };
  const clashing = [];
  for (const condition of found.filters) {
    // Both have to hold: one of them goes underneath, not over the other.
    if (Object.keys(condition).some((key) => !isEmptyValue(filters[key]) || listOf(filters.exclude).includes(key))) clashing.push(condition);
    else Object.assign(filters, condition);
  }
  const rules = savedRules({ ...scope, query: found.words, filters }, options);
  return rules && clashing.reduce((outer, condition) => ({
    ...outer, status: "all", base: { status: outer.status, search: "", filters: condition, ...(outer.base && { base: outer.base }) },
  }), rules);
}

function savedRules(scope, { hasSubfolders = false } = {}) {
  if (!scope) return null;
  // A folder on disk is not a condition a smart collection keeps (§6 of
  // docs/collections-and-folders-design.md): nothing to save from inside one.
  // Reference rankings are a one-time snapshot, never a saved rule.
  if (scope.folderPath || scope.base?.visual_ids) return null;
  const search = (scope.query || "").trim();
  const filters = savableFilters(scope.filters);
  const refined = !!search || activeFilterCount(filters) > 0;
  if (scope.collectionId) {
    if (!refined) return null;
    const folder = { in_collection: scope.collectionId };
    if (scope.includeDescendants !== false && hasSubfolders) folder.in_collection_descendants = true;
    // When the refinement names folders itself ("not in Published"), the
    // folder goes underneath instead of into the same key, which would
    // overwrite it or, excluded, flip it.
    if (filters.in_collection !== undefined || listOf(filters.exclude).includes("in_collection")) {
      return { status: "all", search, filters, base: { status: "all", search: "", filters: folder } };
    }
    return { status: "all", search, filters: { ...filters, ...folder } };
  }
  if (scope.base && !scope.editingRules) {
    return refined ? { status: "all", search, filters, base: scope.base } : null;
  }
  const rules = { status: scope.status || "all", search, filters };
  if (scope.base) rules.base = scope.base;
  if (rules.status === "all" && !refined && !rules.base) return null;
  return rules;
}

// Does this view pick its photos by rating? Then a rating change can move a
// photo out of it (or into it), and the grid has to be asked again. The
// condition can sit in the status (Rated), the filter bar, an "any of" group,
// or a smart collection's rules and the rules nested under them.
const filtersUseRating = (filters) => !!filters && (
  ["rating_min", "rating_max"].some((key) => !isEmptyValue(filters[key]))
  || listOf(filters.any_of).some(filtersUseRating)
);
const rulesUseRating = (rules) => !!rules && (
  rules.status === "rated" || filtersUseRating(rules.filters) || rulesUseRating(rules.base)
);
export const scopeSelectsByRating = (scope) => !!scope && (
  (!scope.collectionId && scope.status === "rated") || filtersUseRating(scope.filters) || rulesUseRating(scope.base)
  || (scope.found?.filters || []).some(filtersUseRating)
);

// The same question for the flag, tags and the location: setting one in a view
// that selects by it can move photos in or out.
const filtersNaming = (keys) => {
  const names = (filters) => !!filters && (
    keys.some((key) => !isEmptyValue(filters[key])) || listOf(filters.any_of).some(names)
  );
  return names;
};
const rulesNaming = (filtersName) => {
  const names = (rules) => !!rules && (filtersName(rules.filters) || names(rules.base));
  return names;
};
const scopeNaming = (keys) => {
  const filtersName = filtersNaming(keys);
  const rulesName = rulesNaming(filtersName);
  return (scope) => !!scope && (filtersName(scope.filters) || rulesName(scope.base) || (scope.found?.filters || []).some(filtersName));
};
export const scopeSelectsByFlag = scopeNaming(["flag"]);
const hasCaptionFilter = scopeNaming(["caption_contains"]);
const hasTagFilter = scopeNaming(["tag", "tag_group"]);
export const scopeSelectsByLocation = scopeNaming(["location_source", "country", "city", "geo"]);
const rulesSearch = (rules) => !!rules && (!!rules.search || rulesSearch(rules.base));
export const scopeSearchesText = (scope) => !!scope && (!!scope.query?.trim() || rulesSearch(scope.base));
export const scopeSelectsByTag = (scope) => hasTagFilter(scope) || scopeSearchesText(scope);

// What is written to photos, and whether it can move them in or out of a view.
export const GOES_BY = {
  rating: (scope) => sortOf(scope) === "rating-desc" || scopeSelectsByRating(scope),
  flag: scopeSelectsByFlag,
  description: (scope) => scopeSearchesText(scope) || hasCaptionFilter(scope),
  tags: scopeSelectsByTag,
  location: scopeSelectsByLocation,
};

// Whether a view holds only photos whose original is missing on disk, which
// is when the relink / remove bar (MissingFilesBar) may act on all of it: the
// missing facet asking for missing ones (or, excluded, for "not on disk") in
// the bar, in a smart collection's rules or the rules under them, or the old
// "missing" status. An "any of" group does not count: the other groups bring
// in photos that are there.
const YES_WORDS = ["true", "yes", "1", "with"];
const NO_WORDS = ["false", "no", "0", "without"];
const yesNo = (value) => {
  const word = String(value).trim().toLowerCase();
  return YES_WORDS.includes(word) ? true : NO_WORDS.includes(word) ? false : null;
};
const filtersAskMissing = (filters) => {
  if (!filters) return false;
  const wanted = new Set(listOf(filters.missing).map(yesNo).filter((value) => value !== null));
  if (wanted.size !== 1) return false;
  const value = wanted.has(true);
  return listOf(filters.exclude).includes("missing") ? !value : value;
};
const rulesAskMissing = (rules) => !!rules && (
  rules.status === "missing" || filtersAskMissing(rules.filters) || rulesAskMissing(rules.base)
);
export const scopeShowsMissingOnly = (scope) => !!scope && (
  (!scope.collectionId && scope.status === "missing") || filtersAskMissing(scope.filters) || rulesAskMissing(scope.base)
);

// One facet set to one value, in the place the user is: the other conditions
// stay, this facet becomes exactly the value, included (no longer excluded)
// and, for a tag, on its own ("all of these" no longer applies). What a tag
// or colour clicked outside the filter bar does (Inspector, lightbox, Tags
// page, the search box's suggestions).
export function filtersWith(filters, key, value) {
  const next = { ...(filters || {}), [key]: value };
  const excluded = listOf(next.exclude).filter((name) => name !== key);
  if (excluded.length) next.exclude = excluded;
  else delete next.exclude;
  if (key === "tag") delete next.tag_match;
  return next;
}

// The filters that find the rejected photos of a view: the view's own, with
// the flag condition replaced by "rejected".
export const rejectedFilters = (filters) => filtersWith(filters, "flag", "reject");
// Whether the view shows them itself: not while it is narrowed to other flags.
export const showsRejected = (filters) => !filters?.flag
  || (listOf(filters.flag).includes("reject") && !listOf(filters.exclude).includes("flag"));

// Opening a smart collection: its rules become the base set, and the filter
// bar starts EMPTY — picking a format in there narrows the collection, it does
// not rewrite it. The sort is the user's, not the collection's.
export function scopeFromRules(collection, currentSort) {
  if (!collection?.rules) return null;
  return {
    ...DEFAULT_SCOPE,
    smartCollectionId: collection.collection_id,
    base: collection.rules,
    sort: sortOutsideFolder(currentSort || DEFAULT_SCOPE.sort),
  };
}

// Editing a smart collection's conditions: the bar shows its top layer. A
// nested base stays applied underneath; the bar has no way to show it.
export function editScopeFromRules(collection, currentSort) {
  const rules = collection?.rules;
  if (!rules) return null;
  return {
    ...DEFAULT_SCOPE,
    status: rules.status || "all",
    smartCollectionId: collection.collection_id,
    base: rules.base || null,
    editingRules: true,
    query: rules.search || "",
    savedText: (rules.search || "").trim(),
    filters: { ...(rules.filters || {}) },
    sort: sortOutsideFolder(currentSort || DEFAULT_SCOPE.sort),
  };
}

// Key order and the order options were ticked in are not differences.
const stable = (value) => JSON.stringify(value, (_key, v) => {
  if (Array.isArray(v)) return [...v].sort((a, b) => String(a).localeCompare(String(b)));
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v;
});
const comparable = (rules) => (rules ? {
  status: rules.status || "all", search: rules.search || "", filters: savableFilters(rules.filters), base: rules.base ? comparable(rules.base) : null,
} : null);

// While editing: do the bar's conditions differ from what is saved?
export function rulesDirty(scope, rules) {
  if (!rules || !scope?.editingRules) return false;
  return stable(comparable(rulesFromScope(scope))) !== stable(comparable(rules));
}

// The local projection only runs until the server answers. Compact rows
// can lack fields and aliases, so never narrow the settled result again.
export function searchableFields(item) {
  return [
    item.stem,
    item.primary_stem,
    item.image_path,
    item.raw_path,
    item.version_kind,
    item.image_metadata?.camera_model,
    item.raw_metadata?.camera_model,
    item.image_metadata?.lens_model,
    item.raw_metadata?.lens_model,
    item.description,
    item.ai_caption,
    ...(item.asset_type === "audio" ? [item.image_metadata?.title, item.image_metadata?.artist] : []),
    item.annotation?.caption,
    item.annotation?.detected_text,
    item.local_text,
    ...(item.tags || item.annotation?.tags || []),
  ];
}

// Same array back when there is nothing to filter, so memo consumers don't
// re-render for an identity change.
export function filterItemsByQuery(items, query) {
  const terms = searchTerms(query);
  if (!terms.length) return items;
  return items.filter((item) => matchesTerms(searchableFields(item), terms));
}

// Pages are fetched by offset, so a view that gains photos between two pages
// (an import landing, an annotation adding matches) hands back rows that are
// already on screen. The grid keys cards by asset_id: a repeated id makes
// React remount one copy on every scroll, and its thumbnail blinks as it
// reloads. Keep the copy already shown; the server offset still advances by
// the full page.
export function appendPage(items, page) {
  const seen = new Set(items.map((item) => item.asset_id));
  const added = [];
  for (const item of page) {
    if (seen.has(item.asset_id)) continue;
    seen.add(item.asset_id);
    added.push(item);
  }
  return added.length ? [...items, ...added] : items;
}

// The grid's refresh asks for every photo's place down to `depth`, where it is
// scrolled, but whole rows only from `start`, for `count` rows: the cards on
// screen (`shownIds`, found in `items`) and `margin` rows either side, which
// covers photos coming in above them between two refreshes. Building and
// sending every row was most of a refresh's cost far down the grid, and a
// click waited behind it (docs/review/2026-12-05-前后台资源争用梳理.md, B10).
// Nothing on screen that the grid has: the first `fallback` rows. null: the
// whole answer is asked for as it always was, when it is no more than
// `fallback` rows (one page) or the window is all of it.
export function liveRefreshWindow(items, shownIds, depth, { margin, fallback }) {
  if (depth <= fallback) return null;
  const index = new Map(items.map((item, position) => [item.asset_id, position]));
  let first = Infinity;
  let last = -1;
  for (const id of shownIds || []) {
    const position = index.get(id);
    if (position === undefined) continue;
    first = Math.min(first, position);
    last = Math.max(last, position);
  }
  const start = last < 0 ? 0 : Math.max(0, first - margin);
  const end = Math.min(depth, last < 0 ? fallback : last + 1 + margin);
  if (start === 0 && end >= depth) return null;
  return { start, count: end - start };
}

export function unchangedGalleryRows(items, changes) {
  const known = new Map();
  for (const item of items) {
    if (!changes.has(item.asset_id)) known.set(item.asset_id, item);
  }
  return known;
}

// The desktop sidecar's packed index has the same fields as its regular
// --gallery-index output. Materialize it only in the renderer, after checking
// that the user has not already switched views. Web and paged reads use arrays.
function unpackIndex(text) {
  const { fields, rows } = JSON.parse(text);
  if (!rows.length) return [];
  const width = fields.indexOf("width");
  const height = fields.indexOf("height");
  const capture = fields.indexOf("meta_capture_time");
  const plain = fields.map((_, i) => i).filter((i) => i !== width && i !== height && i !== capture);
  return rows.map((values) => {
    const item = {};
    for (const i of plain) item[fields[i]] = values[i];
    item.exists_on_disk = !!item.exists_on_disk;
    item.image_metadata = { width: values[width], height: values[height], capture_time: values[capture] };
    item.indexed = true;
    return item;
  });
}

// The first zoom reads the index. A refresh keeps its order complete at
// either size, but only cards on screen need full rows. With a known set
// of changes, ask for IDs everywhere else, then fill new and changed rows.
// A bulk operation without IDs must refresh offscreen metadata too. Except
// one that only read how the photos show (previous.reshaped): the index has
// that, so the cards off screen take it from there and keep the rest.
export async function readGalleryRows(browse, { limit, pageSize, expanded, dense, previous, isCurrent }) {
  const reuse = previous?.changes != null;
  let fullWindow = null;
  if (previous && (expanded || reuse)) {
    if (!dense) {
      fullWindow = liveRefreshWindow(previous.items, previous.shownIds, limit, { margin: 90, fallback: pageSize })
        ?? (expanded ? { start: 0, count: limit } : null);
    } else if (reuse) {
      fullWindow = { start: 0, count: 0 };
    }
  }
  const reshaping = Boolean(reuse && previous.reshaped && fullWindow);
  const result = await browse({ limit: expanded ? -1 : limit, galleryIndex: reuse ? reshaping : expanded, fullWindow });
  if (!isCurrent()) return null;
  let page = typeof result === "string" ? unpackIndex(result) : result;
  const complete = page.filter((row) => !row.indexed && !row.id_only);
  const served = page.length; // Advance even when a photo disappears between reads.
  if (!reuse || !fullWindow) return { rows: page, served, complete };

  const known = unchangedGalleryRows(previous.items, previous.changes);
  if (reshaping) page = takeShapes(page, known);
  const unseen = unseenIds(page, known);
  const filled = new Map();
  // Bound batches because the one-shot fallback sends IDs on a command line.
  for (let at = 0; at < unseen.length; at += pageSize) {
    const ids = unseen.slice(at, at + pageSize);
    const rows = await browse({ ids, limit: ids.length, offset: 0, galleryIndex: expanded });
    if (!isCurrent()) return null;
    for (const row of rows) {
      filled.set(row.asset_id, row);
      if (!row.indexed) complete.push(row);
    }
  }
  return { rows: mergeLiveRows(page, known, filled), served, complete };
}

// The index's shapes put on the rows the grid has (`known`), and its rows left
// as IDs, as if they had been asked for alone.
function takeShapes(page, known) {
  return page.map((row) => {
    if (!row.indexed) return row;
    const item = known.get(row.asset_id);
    const shape = row.display_shape || null;
    if (item && (item.display_shape || null) !== shape) known.set(row.asset_id, { ...item, display_shape: shape });
    return { asset_id: row.asset_id, id_only: true };
  });
}

// The photos the sidecar sent by ID and the grid can't reuse.
export function unseenIds(page, known) {
  return page.filter((row) => row?.id_only && !known.has(row.asset_id)).map((row) => row.asset_id);
}

// A live refresh's answer made whole, in its order: a row it sent whole as it
// came; one sent by id alone as the grid already had it (`known`), or as
// asked for after (`filled`). One that is in neither had left the view by
// then, or couldn't be asked for: left out, until the next refresh.
export function mergeLiveRows(page, known, filled = new Map()) {
  const rows = [];
  for (const row of page) {
    if (!row?.id_only) {
      rows.push(row);
      continue;
    }
    const whole = filled.get(row.asset_id) || known.get(row.asset_id);
    if (whole) rows.push(whole);
  }
  return rows;
}

// After a fresh (non-append) browse page lands, which asset should be selected?
//   relatedPinned  — a version picked from the inspector stays selected even
//                    when it's outside this filtered page; the next ordinary
//                    gallery click clears the pin.
//   still on page  — keep it.
//   preserveView   — a background refresh never steals the selection by
//                    jumping to the first tile; it only clears when the asset
//                    truly disappeared.
//   inEditor       — nor then, for a photo still in the catalog that is being
//                    edited: an overwrite can take it out of the view (its
//                    shape, in a filter by shape), and the editor closes with
//                    the selection.
//   otherwise      — the page's first asset (or null for an empty page).
export function chooseSelectionAfterReload({ payload, activeSelectedId, relatedPinned, preserveView, inEditor = false }) {
  if (relatedPinned && activeSelectedId) return activeSelectedId;
  const stillValid = !!activeSelectedId && payload.some((item) => item.asset_id === activeSelectedId);
  if (stillValid) return activeSelectedId;
  if (preserveView) return inEditor && activeSelectedId ? activeSelectedId : null;
  return payload[0]?.asset_id || null;
}

// Whether the catalog still has a photo. Only its own word for one it doesn't
// have counts: a sidecar that is busy says nothing about the photo.
export async function stillInCatalog(assetId, getAssetDetailById) {
  try {
    return Boolean(await getAssetDetailById(assetId));
  } catch (err) {
    return !isUnknownAsset(err);
  }
}

export const isUnknownAsset = (error) => /unknown export asset/i.test(String(error?.message));

// After a reload that kept the selection: is the Inspector's copy of the
// photo out of date? The browse row is read fresh each time, and its file
// state is a live stat, so a photo moved away, put back or relinked shows up
// there first — with the same asset id, which is all the selection compares.
// A photo the Inspector shows from outside the grid (a version sibling) has
// no row to compare against.
export function detailIsStale(detail, payload) {
  if (!detail?.asset_id) return false;
  const row = payload.find((item) => item.asset_id === detail.asset_id);
  if (!row) return false;
  return row.image_path !== detail.image_path
    || row.exists_on_disk !== detail.exists_on_disk
    || (row.app_rating ?? null) !== (detail.app_rating ?? null)
    || (row.app_flag ?? null) !== (detail.app_flag ?? null)
    || JSON.stringify(row.image_metadata ?? {}) !== JSON.stringify(detail.image_metadata ?? {});
}

// A provisional local miss (aliases, compact rows) cannot override a
// successful server locate. Installing its page also settles the typed query.
export function shouldResetScopeForReveal({ locationIndex, inAllAssets = false }) {
  return !inAllAssets && locationIndex == null;
}
