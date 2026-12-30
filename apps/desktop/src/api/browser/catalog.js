// The catalog itself: info and summary, the sample library, browsing and
// locating, facet options, and the writes to one photo (rating, flag,
// description, delete).

import { isNameOf, narrow, nameMeaning, stemOf } from "../../../shared/fileNames.mjs";
import { familyOf, formatLabel } from "../../../shared/formats.mjs";
import { loadSampleLibrary } from "./samples";
import { assets, collections, folderAssetIds, newAssetId, showDescription } from "./state";
import { aggregateTags, facetUniverse, groupedTagOptions, matchesFacetFilters, matchesRules, matchesSearch, sortAssets } from "./query";
import { ensureTagRows } from "./tags";

let sampleLoad = null;

const BETWEEN = "\\s,，、;；|｜";
const PIECE = new RegExp(`"([^"]+)"|“([^”]+)”|[^${BETWEEN}"“”]+`, "gu");

// A file the library has is one name, spaces and all: it gets the quotation
// marks it was written without.
function withMarks(text) {
  const spaced = [...new Set(assets.map(({ stem }) => stem.normalize("NFC")).filter((stem) => /\s/.test(stem)))].sort((a, b) => b.length - a.length);
  if (!spaced.length) return text;
  const stems = spaced.map((stem) => stem.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|");
  return text.normalize("NFC").replace(new RegExp(`"[^"]+"|“[^”]+”|(?<![^${BETWEEN}])(?:${stems})\\.\\w+(?![^${BETWEEN}])`, "giu"),
    (name) => (/^["“]/.test(name) || stemOf(name) === null ? name : `"${name}"`));
}

// ＤＳＣ０１４４２ is DSC01442, as an input method for Chinese may write it. But
// a file that is there as it is written is that one.
const narrowed = (text) => text.replace(PIECE, (piece, straight, curly) => (
  straight || curly || (stemOf(piece) !== null && assets.some(({ stem }) => isNameOf(piece, stem))) ? piece : narrow(piece)));

// The names in a list. Numbers of three digits or more, or files' names, and
// nothing else make one ("2024 2025" is two years).
function readList(text) {
  const pieces = [...text.matchAll(PIECE)].map(([piece, straight, curly]) => (straight ?? curly ?? (stemOf(piece) === null ? piece.normalize("NFKC") : piece)).trim()).filter(Boolean);
  const names = pieces.filter((piece) => stemOf(piece) !== null || (/\d/.test(piece) && piece.length > 2));
  const keywords = [...new Map(names.map((name) => [nameMeaning(name), name])).values()].slice(0, 500);
  const isName = (piece) => stemOf(piece) !== null || /^[\w-]*\d{3}[\w-]*$/.test(piece);
  return { keywords, isList: keywords.length > 1 && pieces.every(isName) && !keywords.every((piece) => /^(?:19|20)\d\d$/.test(piece)) };
}

// `ids`: only those photos of the view (the grid's refresh during an import
// asks so for the ones it hasn't got). `fullWindow` is not needed here: every
// row comes whole, which the grid takes as it is.
const onlyIds = (list, ids) => (Array.isArray(ids) ? list.filter((a) => ids.includes(a.asset_id)) : list);

async function browseImages({ status = "all", limit = 180, offset = 0, search, sort, filters, base, ids } = {}) {
  let list = onlyIds(assets, ids);
  // A smart collection's rules are the base set and carry their own status.
  if (base) list = list.filter((a) => matchesRules(a, base));
  else if (status === "rated") list = list.filter((a) => a.app_rating > 0);
  // No RAW pairs, and a photo kept in the browser is never missing.
  else if (status === "matched" || status === "missing") list = [];
  if (search) list = list.filter((a) => matchesSearch(a, search));
  if (filters) list = list.filter((a) => matchesFacetFilters(a, filters));
  return sortAssets(list, sort).slice(offset, offset + limit);
}

// `includeDescendants`: the folders under it too, each photo once.
async function browseCollection(collectionId, { limit = 180, offset = 0, search, filters, sort, includeDescendants = false, ids } = {}) {
  const row = collections.find((c) => c.collection_id === collectionId);
  if (!row) return [];
  const byId = new Map(assets.map((a) => [a.asset_id, a]));
  let list = onlyIds(folderAssetIds(collectionId, includeDescendants).map((id) => byId.get(id)).filter(Boolean), ids);
  if (search) list = list.filter((a) => matchesSearch(a, search));
  if (filters) list = list.filter((a) => matchesFacetFilters(a, filters));
  // asset_ids is in the order photos were added; the sidecar's default is
  // most recently added first.
  if (!sort || sort === "added-desc") list = [...list].reverse();
  else if (sort !== "added-asc") list = sortAssets(list, sort);
  return list.slice(offset, offset + limit);
}

// The renderer passes the selection, a list (an id alone still works).
const idSet = (assetIds) => new Set(Array.isArray(assetIds) ? assetIds : [assetIds]);

export const catalogMethods = {
  // ── workspace / catalog ──
  getInfo: async () => ({
    rootDir: "/",
    catalogPath: assets.length ? "/web.afcatalog" : null,
    scratchCatalogPath: null,
    sidecarSrc: null,
    isSampleCatalog: false,
  }),
  openSampleCatalog: () => {
    if (sampleLoad) return sampleLoad;
    sampleLoad = (async () => {
      for (const { name, url, thumb: thumbUrl, metadata, rating = 0, tags = [] } of await loadSampleLibrary()) {
        if (assets.some(asset => asset.source === "sample" && asset.file_name === name)) continue;
        const original = new URL(url, document.baseURI).href + `#/${name}`;
        const thumb = new URL(thumbUrl, document.baseURI).href + `#/${name}`;
        assets.push({
          asset_id: newAssetId(), source: "sample", asset_type: "image",
          file_name: name, stem: name.replace(/\.[^.]+$/, ""),
          exists_on_disk: true, app_rating: rating, annotation: null, tags: [...tags], aiTags: [], description: null, description_source: null, userDescription: null, has_face: false,
          imported_at: new Date().toISOString(), image_metadata: metadata,
          image_path: original, preview_path: thumb, image_preview_path: thumb,
          image_preview_hd_path: original, preview_hd_path: original, _objectUrls: [],
        });
      }
      ensureTagRows();
      return { path: "/web.afcatalog" };
    })().finally(() => { sampleLoad = null; });
    return sampleLoad;
  },
  switchCatalog: async () => {},
  getSummary: async () => ({
    image_assets: assets.length,
    browse_assets: assets.length,
    raw_assets: 0,
    rated_count: assets.filter((a) => a.app_rating > 0).length,
    confirmed_matches: 0,
    recently_added_count: assets.length,
    updated_at: null,
  }),
  getCatalogRoots: async () => [],
  registerRoots: async () => {},
  getWatchedDirs: async () => [],
  detectEditors: async () => [],

  // ── facets: aggregate over the in-memory catalog, mirroring the sidecar's
  // get_facet_values keys (db/browse.py) ──
  getFacetValues: async (view = {}) => {
    const metasFor = (facet) => facetUniverse(facet, view).map((a) => a.image_metadata || {});
    const counts = (values) => {
      const m = new Map();
      for (const v of values) { if (v) m.set(v, (m.get(v) || 0) + 1); }
      return [...m.entries()]
        .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
        .map(([value, count]) => ({ value, count }));
    };
    const minMax = (facet, key) => {
      const vals = metasFor(facet).map((m) => m[key]).filter((v) => v != null && Number.isFinite(Number(v)));
      return vals.length ? { min: Math.min(...vals), max: Math.max(...vals) } : { min: null, max: null };
    };
    const times = metasFor("capture_time").map((m) => m.capture_time).filter(Boolean).sort();
    const sourceOf = (m) => (m.gps_latitude != null && m.gps_longitude != null ? "exif" : "none");
    return {
      location_sources: ["exif", "none"]
        .map((value) => ({ value, count: metasFor("location_source").filter((m) => sourceOf(m) === value).length }))
        .filter((row) => row.count > 0),
      cameras: counts(metasFor("camera").map((m) => m.camera_model)),
      lenses: counts(metasFor("lens").map((m) => m.lens_model)),
      ...groupedTagOptions(facetUniverse("tag", view), { picked: [].concat(view.filters?.tag || []) }),
      extensions: counts(facetUniverse("extension", view).map((a) => familyOf(a.file_name)))
        .map((row) => ({ ...row, label: formatLabel(row.value) })),
      iso: minMax("iso", "iso"),
      aperture: minMax("aperture", "aperture"),
      focal: minMax("focal", "focal_length"),
      shutter: minMax("shutter", "shutter_speed"),
      capture_time: times.length ? { min: times[0], max: times[times.length - 1] } : { min: null, max: null },
    };
  },
  listCameraMakes: async () => {
    const makes = new Map();
    for (const asset of facetUniverse("camera", {})) {
      const meta = asset.image_metadata || {};
      const make = String(meta.camera_make || "").trim();
      if (!make) continue;
      const entry = makes.get(make) || { make, count: 0, models: new Map() };
      entry.count += 1;
      if (meta.camera_model) entry.models.set(meta.camera_model, (entry.models.get(meta.camera_model) || 0) + 1);
      makes.set(make, entry);
    }
    return [...makes.values()]
      .sort((a, b) => b.count - a.count || a.make.localeCompare(b.make))
      .map(({ make, count, models }) => ({ make, count, models: [...models.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m) }));
  },
  searchFacet: async ({ field, q = "", limit = 50, group, ...view } = {}) => {
    const needle = String(q).toLowerCase();
    const universe = facetUniverse(field, view);
    const pick = (get) => {
      const m = new Map();
      for (const a of universe) {
        const v = get(a);
        if (v && String(v).toLowerCase().includes(needle)) m.set(v, (m.get(v) || 0) + 1);
      }
      return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)
        .map(([value, count]) => ({ value, count }));
    };
    if (field === "camera") return pick((a) => a.image_metadata?.camera_model);
    if (field === "lens") return pick((a) => a.image_metadata?.lens_model);
    if (field === "extension") return pick((a) => familyOf(a.file_name));
    if (field === "tag") return aggregateTags(limit, needle, universe, group || null);
    return [];
  },

  // ── browse ──
  locateImageAsset: async ({ assetId, collectionId, ...scope } = {}) => {
    const rows = collectionId
      ? await browseCollection(collectionId, { ...scope, limit: Number.MAX_SAFE_INTEGER })
      : await browseImages({ ...scope, limit: Number.MAX_SAFE_INTEGER });
    const index = rows.findIndex((row) => row.asset_id === assetId);
    return { index: index < 0 ? null : index };
  },
  browseImages,
  // The search box. There is no reading a sentence here: a text is looked up as
  // words, unless it is a list and nothing else, or called one. Each name is
  // looked up as the sidecar does (50 is its FIND_MATCH_LIMIT).
  find: async ({ text = "", place = {}, asList = false, ignore = [] } = {}) => {
    const words = withMarks(narrowed(withMarks(text)));
    const { keywords: written, isList } = readList(words);
    // Taken off the list by the user; what is left is one still.
    const keywords = written.filter((name) => !ignore.includes(`name:${name}`));
    const answer = { words, filters: [], conditions: [], ids: [], alike: [], weaker: [], none: false, pictures: "unused", list: null };
    if (!keywords.length || !(isList || asList)) return { ...answer, plain: true, names: keywords.length };
    const photos = await (place.collectionId
      ? browseCollection(place.collectionId, { ...place, limit: Infinity }) : browseImages({ ...place, limit: Infinity }));
    const limit = 50;
    const found = keywords.map((keyword) => {
      const hits = photos.filter((photo) => matchesFacetFilters(photo, { name_contains: keyword }));
      return { keyword, count: hits.length, matches: hits.slice(0, limit).map(({ asset_id, file_name, stem }) => ({ asset_id, file_name: file_name || stem })) };
    });
    // Too broad for a pick is left out, and with nothing but that there is no
    // photo. One that isn't there yet stays in: it may be imported.
    const names = found.filter(({ count }) => count <= limit).map(({ keyword }) => keyword);
    return { ...answer, words: "", filters: names.length ? [{ name_contains: names }] : [], none: !names.length, list: { limit, keywords: found, aside: [] }, names: 0 };
  },
  // The web catalog has no gazetteer; the Discover page falls back to
  // month groups when both lists are empty.
  discoverCollections: async () => ({ places: [], memories: [] }),
  // Location points for the map drawer, scoped like the gallery. Same row
  // shape as the sidecar's browse-map-points; all web points are EXIF-exact.
  browseMapPoints: async ({ status = "all", collectionId, includeDescendants, search, filters, base } = {}) => {
    let list = assets;
    if (base && !collectionId) list = list.filter((a) => matchesRules(a, base));
    if (collectionId) {
      const member = new Set(folderAssetIds(collectionId, includeDescendants));
      list = list.filter((a) => member.has(a.asset_id));
    } else if (!base && status === "rated") list = list.filter((a) => a.app_rating > 0);
    else if (!base && (status === "matched" || status === "missing")) list = [];
    // A folder is narrowed by search and facets like any other scope.
    if (search) list = list.filter((a) => matchesSearch(a, search));
    if (filters) {
      const nonGeo = { ...filters };
      delete nonGeo.geo;
      list = list.filter((a) => matchesFacetFilters(a, nonGeo));
    }
    return list
      .filter((a) => a.image_metadata?.gps_latitude != null && a.image_metadata?.gps_longitude != null)
      .map((a) => ({
        asset_id: a.asset_id,
        latitude: a.image_metadata.gps_latitude,
        longitude: a.image_metadata.gps_longitude,
        source: "exif",
        accuracy_m: null,
        precision_level: "exact",
        place_id: null,
        app_rating: a.app_rating,
        capture_time: a.image_metadata.capture_time || null,
        preview_path: a.preview_path,
      }));
  },
  browseCollection,
  getAssetDetailById: async (assetId) => {
    return assets.find((a) => a.asset_id === assetId) || null;
  },
  ensureHdPreviews: async () => {},

  // ── writes to one photo ──
  setAssetRating: async (assetIds, rating) => {
    const ids = idSet(assetIds);
    for (const a of assets) if (ids.has(a.asset_id)) a.app_rating = rating;
    return { ok: true };
  },
  setAssetDescription: async (assetIds, text) => {
    const ids = idSet(assetIds);
    let updated = 0;
    for (const a of assets) {
      if (!ids.has(a.asset_id)) continue;
      a.userDescription = text === null ? null : String(text || "").trim();
      showDescription(a);
      updated += 1;
    }
    return { ok: true, description: text === null ? null : String(text || "").trim() || null, reset: text === null, updated };
  },
  setAssetFlag: async (assetIds, flag) => {
    const value = { pick: 1, reject: -1, none: 0 }[flag];
    if (value === undefined) throw new Error(`unknown flag: ${flag}`);
    const ids = idSet(assetIds);
    let updated = 0;
    for (const a of assets) if (ids.has(a.asset_id)) { a.app_flag = value; updated += 1; }
    return { ok: true, flag, updated };
  },
  deleteImageAssets: async ({ assetIds, only }) => {
    const there = assets.filter((asset) => assetIds.includes(asset.asset_id));
    const removed = there.filter((asset) => only !== "rejected" || asset.app_flag === -1);
    const ids = idSet(removed.map((asset) => asset.asset_id));
    const kept = there.map((asset) => asset.asset_id).filter((id) => !ids.has(id));
    for (let i = assets.length - 1; i >= 0; i--) {
      if (ids.has(assets[i].asset_id)) {
        for (const u of assets[i]._objectUrls || []) URL.revokeObjectURL(u);
        assets.splice(i, 1);
      }
    }
    // Keep collections consistent with the deleted assets.
    for (const row of collections) {
      row.asset_ids = row.asset_ids.filter((id) => !ids.has(id));
    }
    return { removed: removed.map(({ asset_id }) => ({ asset_id })), kept };
  },
  copyText: (text) => navigator.clipboard?.writeText?.(String(text ?? "")),
};
