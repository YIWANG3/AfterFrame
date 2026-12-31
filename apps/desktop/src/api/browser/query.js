// Browse semantics over the in-memory catalog: the sidecar's sort orders,
// search clause, facet filters and smart-collection rules (db/browse.py,
// db/facets.py), as predicates over asset records.

import { parseRatio, SIZE_KEYS } from "../../utils/sizeFilters";
import { aspectSides } from "../../../shared/aspectRatios.mjs";
import { matchesTerms, searchTerms } from "../../../shared/searchTerms.mjs";
import { isNameOf, stemOf } from "../../../shared/fileNames.mjs";
import { filterExtensions } from "../../../shared/formats.mjs";
import { assets, fileExt, folderAssetIds, normalizeTag } from "./state";
import { aliasesOf, groups as tagGroups, tagEntry } from "./tags";

// The toolbar's sort orders. `assets` is in import order, oldest first.
export function sortAssets(list, sort) {
  const sorted = [...list];
  if (sort === "name-asc") sorted.sort((a, b) => a.stem.localeCompare(b.stem));
  else if (sort === "name-desc") sorted.sort((a, b) => b.stem.localeCompare(a.stem));
  else if (sort === "rating-desc") sorted.sort((a, b) => b.app_rating - a.app_rating);
  else if (sort === "captured-asc" || sort === "captured-desc") {
    // db/browse.py orders NULL before ISO times. Only the time changes
    // direction: ties stay in ascending stem and asset id order.
    const direction = sort === "captured-asc" ? 1 : -1;
    const time = (photo) => photo.image_metadata?.capture_time ?? "";
    const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
    sorted.sort((a, b) => direction * compare(time(a), time(b))
      || compare(a.stem, b.stem) || compare(a.asset_id, b.asset_id));
  } else if (!sort || sort.endsWith("-desc")) sorted.reverse(); // imported desc
  return sorted;
}

// A smart collection's rules as a predicate (sidecar _base_clause): its status,
// search and filters, AND its nested base. The gallery's search and filters
// then refine inside whatever this lets through.
export function matchesRules(asset, rules, depth = 0) {
  if (!rules || depth >= 4) return true;
  if (rules.status === "rated" && !(asset.app_rating > 0)) return false;
  if (rules.status === "matched") return false;
  if (rules.search && !matchesSearch(asset, rules.search)) return false;
  if (!matchesFacetFilters(asset, rules.filters || {})) return false;
  return matchesRules(asset, rules.base, depth + 1);
}

// Sidecar _search_clause fields, minus paths: stem, camera/lens, annotation
// caption/detected_text/tags.
export function matchesSearch(asset, search) {
  if (typeof search === "object") {  // what find came to: a list's names
    return !search.none && matchesSearch(asset, search.words) && search.filters.every((filters) => matchesFacetFilters(asset, filters));
  }
  const meta = asset.image_metadata || {};
  const ann = asset.annotation;
  const tags = (asset.tags || []).flatMap((tag) => [tag, ...aliasesOf(tag)]);
  const terms = searchTerms(search);
  const files = terms.filter((term) => stemOf(term) !== null);
  return files.every((name) => isNameOf(name, asset.stem)) && matchesTerms(
    [asset.stem, meta.camera_model, meta.lens_model, asset.userDescription, ann?.caption, ann?.detected_text, ...tags],
    terms.filter((term) => !files.includes(term)));
}

// Mirrors the sidecar's facet filter semantics (db/browse.py _facet_clauses),
// AND-combined. Faces/annotations/person groups don't exist on the web
// catalog, so "with" matches nothing and "without" matches everything.
// A facet value is a scalar or a list; several values within one facet are OR
// (sidecar db/facets.py).
export const facetValues = (raw) => (raw == null || raw === "" ? [] : Array.isArray(raw) ? raw : [raw]).filter((v) => v != null && v !== "");

// The filter keys each facet owns (sidecar db/facets.py FACETS): a facet named
// in `exclude` is tested on its own and then flipped, and counting a facet's
// options leaves its own keys out.
export const FACET_OWN_KEYS = {
  ...SIZE_KEYS,
  camera: ["camera"], lens: ["lens"], iso: ["iso_min", "iso_max"], aperture: ["aperture_min", "aperture_max"],
  focal: ["focal_min", "focal_max"], shutter: ["shutter_min", "shutter_max"],
  capture_time: ["date_from", "date_to", "date_within_days"], rating: ["rating_min", "rating_max"], flag: ["flag"],
  orientation: ["orientation"], asset_type: ["asset_type"], tag: ["tag", "tag_match"], tag_group: ["tag_group"], extension: ["extension"],
  people: ["people"], annotated: ["annotated"], has_raw: ["has_raw"], missing: ["missing"], person_group: ["person_group"], location_source: ["location_source"],
  country: ["country"], city: ["city"], color: ["color", "color_tolerance", "color_share_min"], caption_contains: ["caption_contains"],
  ocr_contains: ["ocr_contains"], path_contains: ["path_contains"], name_contains: ["name_contains"], geo: ["geo"], in_collection: ["in_collection"],
};
const FILTER_MODIFIERS = new Set(["tag_match", "color_tolerance", "color_share_min", "exclude"]);
const holdsCondition = (filters) => Object.entries(filters).some(([key, value]) => key !== "any_of" && !FILTER_MODIFIERS.has(key) && facetValues(value).length > 0);

// `exclude` flips the facets it names (a photo without the value is not a
// match, so it passes); `any_of` groups need one of them to hold, on top of
// the rest. Empty groups are ignored, as the sidecar does.
export function matchesFacetFilters(asset, filters) {
  const { exclude, any_of: groups, ...rest } = filters;
  for (const name of facetValues(exclude)) {
    const own = Object.fromEntries((FACET_OWN_KEYS[name] || []).filter((key) => key in rest).map((key) => [key, rest[key]]));
    for (const key of Object.keys(own)) delete rest[key];
    if (holdsCondition(own) && matchesFacetConditions(asset, own)) return false;
  }
  const alternatives = (Array.isArray(groups) ? groups : []).filter((group) => group && holdsCondition(group));
  if (alternatives.length && !alternatives.some((group) => matchesFacetFilters(asset, group))) return false;
  return matchesFacetConditions(asset, rest);
}

const hasBound = (value) => value != null && value !== "";

function inRange(value, low, high) {
  return (!hasBound(low) || (value != null && value >= low))
    && (!hasBound(high) || (value != null && value <= high));
}

function matchesFacetConditions(asset, filters) {
  const meta = asset.image_metadata || {};
  const cameras = facetValues(filters.camera);
  if (cameras.length && !cameras.includes(meta.camera_model)) return false;
  const lenses = facetValues(filters.lens);
  if (lenses.length && !lenses.includes(meta.lens_model)) return false;
  for (const [key, field] of [["iso", "iso"], ["aperture", "aperture"], ["focal", "focal_length"], ["shutter", "shutter_speed"]]) {
    const lo = filters[`${key}_min`];
    const hi = filters[`${key}_max`];
    if (lo != null && !(meta[field] != null && meta[field] >= lo)) return false;
    if (hi != null && !(meta[field] != null && meta[field] <= hi)) return false;
  }
  const day = meta.capture_time ? String(meta.capture_time).slice(0, 10) : null;
  if (filters.date_from && !(day && day >= String(filters.date_from).slice(0, 10))) return false;
  if (filters.date_to && !(day && day <= String(filters.date_to).slice(0, 10))) return false;
  if (Number(filters.date_within_days) > 0) {
    const since = new Date(Date.now() - Number(filters.date_within_days) * 86_400_000).toISOString().slice(0, 10);
    if (!(day && day >= since)) return false;
  }
  if (filters.rating_min != null && !(asset.app_rating >= filters.rating_min)) return false;
  // Unrated is 0 stars: rating_max 0 means "not rated yet".
  if (filters.rating_max != null && !((asset.app_rating || 0) <= filters.rating_max)) return false;
  const flags = facetValues(filters.flag);
  if (flags.length) {
    const flag = asset.app_flag === 1 ? "pick" : asset.app_flag === -1 ? "reject" : "none";
    if (!flags.includes(flag)) return false;
  }
  const size = meta.file_size ?? asset.file_size;
  if (!inRange(size, filters.file_size_min, filters.file_size_max)) return false;
  const ratios = facetValues(filters.aspect_ratio);
  if (ratios.length || SIZE_KEYS.dimensions.some((key) => hasBound(filters[key]))) {
    // createImageBitmap already applies EXIF in the browser.
    const { width, height } = meta;
    if (!(width > 0 && height > 0)) return false;
    if (!inRange(width, filters.width_min, filters.width_max) || !inRange(height, filters.height_min, filters.height_max)) return false;
    if (ratios.length && !ratios.some((ratio) => {
      const sides = aspectSides(parseRatio(ratio));
      return !!sides && Math.abs(width * sides.h - height * sides.w) * 100 <= height * sides.w;
    })) return false;
  }
  const orientations = facetValues(filters.orientation);
  if (orientations.length) {
    const shape = meta.height > meta.width ? "portrait" : meta.width > meta.height ? "landscape" : meta.width ? "square" : null;
    if (!orientations.includes(shape)) return false;
  }
  // A family ("jpeg") stands for all its extensions; "jpg" for that one.
  const extensions = facetValues(filters.extension).flatMap(filterExtensions);
  if (extensions.length && !extensions.includes(fileExt(asset.file_name))) return false;
  const wanted = facetValues(filters.tag).map(normalizeTag);
  if (wanted.length) {
    const has = new Set((asset.tags || []).map(normalizeTag));
    let hit;
    if (filters.tag_match === "all") hit = wanted.every((t) => has.has(t));
    else if (filters.tag_match === "by_group") {
      // Tags of one group are alternatives; groups stack; an ungrouped tag
      // is a condition of its own (sidecar _tag_buckets).
      const bucketOf = (t) => tagEntry(t)?.group_id || `tag:${t}`;
      const buckets = new Map();
      for (const t of wanted) { const key = bucketOf(t); if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(t); }
      hit = [...buckets.values()].every((bucket) => bucket.some((t) => has.has(t)));
    } else hit = wanted.some((t) => has.has(t));
    if (!hit) return false;
  }
  const wantedGroups = facetValues(filters.tag_group).map(String);
  if (wantedGroups.length && !(asset.tags || []).some((t) => wantedGroups.includes(tagEntry(t)?.group_id))) return false;
  if (filters.people === "with_faces") return false;
  // No pet recognition in the browser either: no photo has a cat or dog.
  if (filters.pets && filters.pets !== "none") return false;
  if (filters.annotated === "with" && !asset.annotation) return false;
  if (filters.annotated === "without" && asset.annotation) return false;
  // No RAW files in the browser: "with RAW" matches nothing, "without" everything.
  const rawWanted = facetValues(filters.has_raw).map((v) => String(v).toLowerCase());
  if (rawWanted.length && !rawWanted.some((v) => ["false", "0", "no", "without"].includes(v))) return false;
  // Nor files on a disk to go missing: "missing" matches nothing, "on disk" everything.
  const missingWanted = facetValues(filters.missing).map((v) => String(v).toLowerCase());
  if (missingWanted.length && !missingWanted.some((v) => ["false", "0", "no", "without"].includes(v))) return false;
  if (filters.person_group && !asset.person_groups?.includes(filters.person_group)) return false;
  // Web locations only ever come from EXIF.
  const sources = facetValues(filters.location_source);
  if (sources.length) {
    const source = meta.gps_latitude != null && meta.gps_longitude != null ? "exif" : "none";
    if (!sources.includes(source)) return false;
  }
  if (facetValues(filters.color).length) return false; // no colours in the browser
  // No gazetteer in the browser, so no photo has a country or a city: the
  // chips never show (no options), and a rule naming one matches nothing.
  if (facetValues(filters.country).length || facetValues(filters.city).length) return false;
  const contains = (text, needle) => String(text || "").toLowerCase().includes(String(needle).trim().toLowerCase());
  // The description as shown: the user's, else the AI's caption.
  if (String(filters.caption_contains || "").trim() && !contains(asset.description, filters.caption_contains)) return false;
  if (String(filters.ocr_contains || "").trim() && !contains(asset.annotation?.detected_text, filters.ocr_contains)) return false;
  if (String(filters.path_contains || "").trim() && !contains(asset.image_path || asset.file_name, filters.path_contains)) return false;
  // A list of picks: any of the names is of this file.
  const names = facetValues(filters.name_contains).map((v) => String(v).trim()).filter(Boolean);
  if (names.length && !names.some((name) => isNameOf(name, asset.stem))) return false;
  const folders = facetValues(filters.in_collection);
  const withDescendants = filters.in_collection_descendants === true;
  if (folders.length && !folders.some((id) => folderAssetIds(id, withDescendants).includes(asset.asset_id))) return false;
  if (filters.geo && !matchesGeo(meta, filters.geo)) return false;
  return true;
}

// Map viewport filter (sidecar _geo_filter_clause semantics). Web locations
// only come from EXIF, so exclude-exif or place mode can never match.
function matchesGeo(meta, geo) {
  if (!geo || typeof geo !== "object") return true;
  if (geo.mode === "place") return false;
  if (geo.mode !== "bounds") return true;
  if (geo.include_exif === false) return false;
  const lat = meta.gps_latitude;
  const lon = meta.gps_longitude;
  if (lat == null || lon == null) return false;
  const west = Number(geo.west); const east = Number(geo.east);
  const south = Number(geo.south); const north = Number(geo.north);
  if (![west, east, south, north].every(Number.isFinite)) return true;
  if (!(lat >= south && lat <= north)) return false;
  // Antimeridian-crossing viewport: split the longitude test.
  return west <= east ? lon >= west && lon <= east : lon >= west || lon <= east;
}

// The photos one facet's options are counted over (sidecar _facet_scope): the
// folder or status, the search text and every OTHER active filter. A facet's
// own keys (FACET_OWN_KEYS) are dropped so its dropdown can still be used to
// switch value.
export function facetUniverse(facet, { collectionId, includeDescendants, status = "all", search, filters, base } = {}) {
  let list = assets;
  if (base && !collectionId) list = list.filter((a) => matchesRules(a, base));
  if (collectionId) {
    const member = new Set(folderAssetIds(collectionId, includeDescendants));
    list = list.filter((a) => member.has(a.asset_id));
  } else if (!base && status === "rated") list = list.filter((a) => a.app_rating > 0);
  else if (!base && status === "matched") list = [];
  if (search) list = list.filter((a) => matchesSearch(a, search));
  const others = { ...(filters || {}) };
  for (const key of FACET_OWN_KEYS[facet] || []) delete others[key];
  return Object.keys(others).length ? list.filter((a) => matchesFacetFilters(a, others)) : list;
}

// The tags in a universe with counts, pinned first, then most used; `group`
// narrows to one group id ("ungrouped" for none); a tag's aliases match too.
export function aggregateTags(limit = 50, needle = "", universe = assets, group = null) {
  const q = needle.toLowerCase();
  const m = new Map();
  for (const a of universe) {
    for (const t of a.tags || []) {
      const entry = tagEntry(t);
      if (group === "ungrouped" ? entry?.group_id : group && entry?.group_id !== group) continue;
      if (!q || t.toLowerCase().includes(q) || aliasesOf(t).some((alias) => alias.includes(q))) m.set(t, (m.get(t) || 0) + 1);
    }
  }
  return [...m.entries()]
    .map(([value, count]) => ({ value, count, group_id: tagEntry(value)?.group_id || null, pinned: !!tagEntry(value)?.pinned }))
    .sort((x, y) => (y.pinned - x.pinned) || (y.count - x.count) || x.value.localeCompare(y.value))
    .slice(0, limit);
}

// The filter bar's tag options (sidecar get_facet_values): each group's most
// used, plus the group list with how many photos carry any tag of each.
export function groupedTagOptions(universe, { perGroup = 12, picked = [] } = {}) {
  const all = aggregateTags(Number.MAX_SAFE_INTEGER, "", universe);
  const tags = [];
  const shown = new Map();
  for (const option of all) {
    const key = option.group_id || null;
    shown.set(key, (shown.get(key) || 0) + 1);
    if (shown.get(key) <= perGroup || option.pinned || picked.includes(option.value)) tags.push(option);
  }
  const ordered = [...tagGroups.map((g) => g.group_id), null];
  tags.sort((a, b) => ordered.indexOf(a.group_id || null) - ordered.indexOf(b.group_id || null));
  const tag_groups = tagGroups.map((g) => ({
    ...g,
    tag_count: all.filter((o) => o.group_id === g.group_id).length,
    asset_count: universe.filter((a) => (a.tags || []).some((t) => tagEntry(t)?.group_id === g.group_id)).length,
    shown_count: shown.get(g.group_id) || 0,
  }));
  return { tags, tag_groups, ungrouped_tag_count: shown.get(null) || 0 };
}
