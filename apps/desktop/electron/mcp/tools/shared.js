// What several tool files share: the compact asset record search results
// return, the facet-condition schema and parser search_assets and smart
// collection rules have in common, the thumbnail URL, the end of an output's name, and
// why an output has no recipe.

const { randomInt } = require("node:crypto");
const { needsSearchMode } = require("../../../shared/searchTerms.mjs");

function thumbnailUrl(port, assetId) {
  return `http://127.0.0.1:${port}/assets/${assetId}`;
}

let lastStamp = 0;

// Ends the name of a file a tool makes: IMG_1_edit_17_97_95_72_33_48_87_63_30.jpg.
//   - The time first, in ms, so that what one tool made of a photo sorts by name in the
//     order it was made: the name breaks a tie in the library's sorts, and a photo's
//     versions share a capture time.
//   - Never the same one twice: two calls in one millisecond had one name by the clock
//     alone, and the second wrote over the first. The random end is for another process.
//   - Digits, never letters: an edit is matched to a RAW by its name without the "edit" and
//     the numbers after it (the sidecar's metadata.py, stem_key), and letters would stay.
//   - In twos: the search box looks for a client's file number anywhere in a name, from three
//     digits on (pickList.js), and the time's first ones are in every name.
function nameSuffix() {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  const digits = `${lastStamp}${String(randomInt(1e5)).padStart(5, "0")}`;
  return digits.match(/\d{2}/g).join("_");
}

// For a result row: why the file has no recipe (shared/editRecipe.mjs NOT_STORED), so that
// the edit can't be read back and changed. The file is in the library all the same.
const recipeErrorOf = (recipe) => (recipe?.stored === false ? { recipe_error: recipe.reason } : null);

function compactAsset(row, port) {
  const meta = row.image_metadata || {};
  return {
    asset_id: row.asset_id,
    asset_type: row.asset_type || "image",
    stem: row.stem,
    image_path: row.image_path,
    rating: row.app_rating || 0,
    flag: row.app_flag === 1 ? "pick" : row.app_flag === -1 ? "reject" : undefined,
    capture_time: meta.capture_time || null,
    camera: meta.camera_model || null,
    lens: meta.lens_model || null,
    iso: meta.iso ?? null,
    aperture: meta.aperture ?? null,
    focal_length: meta.focal_length ?? null,
    width: meta.width ?? null,
    height: meta.height ?? null,
    // How it shows (width/height are the pixels as stored, which a camera's
    // upright shot keeps landscape). Absent until its thumbnail was read.
    shape: row.display_shape || undefined,
    ...(row.asset_type === "audio" ? { title: meta.title, artist: meta.artist } : {}),
    duration: ["video", "audio"].includes(row.asset_type) ? meta.duration ?? null : undefined,
    match_status: row.match_status,
    // The description as shown: the user's if written, else the AI's caption.
    caption: row.description ?? row.annotation?.caption ?? null,
    caption_source: row.description_source || undefined,
    // Hand-added and AI tags alike (asset_tags).
    tags: row.tags?.length ? row.tags : row.annotation?.tags?.length ? row.annotation.tags : undefined,
    has_raw: !!(row.raw_asset_id || row.pair_raw_asset_id),
    // The RAW shot with this JPG, shown as one photo with it (a merged RAW+JPG pair).
    raw_pair_path: row.pair_raw_path || undefined,
    has_face: row.has_face ? true : undefined,
    // Only surfaced when something is wrong — keeps the common case compact.
    missing_original: row.exists_on_disk === false ? true : undefined,
    source_changed: row.source_changed === true ? true : undefined,
    resource_set_id: row.resource_set_id || null,
    version_kind: row.version_kind || null,
    thumbnail_url: row.preview_path ? thumbnailUrl(port, row.asset_id) : null,
  };
}

// Browse rows carry the catalog's stored presence: the sidecar no longer
// stats each row (a network round trip each on a NAS). An agent reads a page
// once, so ask about this page's originals before answering, as the grid asks
// about the cards in view. "unknown" (no answer in time) keeps the row as is.
async function withLiveSources(commands, rows) {
  if (!rows?.length || typeof commands.checkSources !== "function") return rows;
  const states = await commands.checkSources({ assetIds: rows.map((row) => row.asset_id) }).catch(() => null);
  if (!states) return rows;
  return rows.map((row) => {
    const state = states[row.asset_id];
    if (!state || state.image_path !== row.image_path) return row;
    if (state.state === "present") return { ...row, exists_on_disk: true, source_changed: !!state.source_changed };
    if (state.state === "missing" || state.state === "offline") return { ...row, exists_on_disk: false, source_changed: false };
    return row;
  });
}

// A view of missing originals is answered from the catalog's stored flags:
// the sidecar's browse no longer stats the whole library first, which held up
// every click in the app behind it (docs/review/2026-12-05-前后台资源争用梳理.md,
// B8). An agent reads a page once, so when its search asks for missing (or
// present) originals, sweep the library first (verify-assets, in the
// background lane), as the tools' descriptions say. A sweep that fails leaves
// the stored flags to answer.
const setsFacet = (filters, name) => !!filters && typeof filters === "object" && (
  oneOrMany(filters[name]).length > 0 || (Array.isArray(filters.any_of) && filters.any_of.some((group) => setsFacet(group, name)))
);
function asksForMissing({ status, filters, base } = {}) {
  if (status === "missing" || setsFacet(filters, "missing")) return true;
  return !!base && typeof base === "object" && asksForMissing(base);
}
async function sweepIfAskingForMissing(commands, view) {
  if (!asksForMissing(view) || typeof commands.verifyAssets !== "function") return;
  await commands.verifyAssets({}).catch(() => null);
}

// {lat, lng, km} → the bounds-mode bbox the sidecar's geo filter understands.
function nearToBounds(near) {
  const lat = Number(near.lat);
  const lng = Number(near.lng);
  const km = Number(near.km) || 5;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error("near requires numeric lat and lng.");
  const dLat = km / 111;
  const dLng = km / (111 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  return {
    mode: "bounds",
    west: Math.max(-180, lng - dLng),
    east: Math.min(180, lng + dLng),
    south: Math.max(-90, lat - dLat),
    north: Math.min(90, lat + dLat),
  };
}

// Several values within one facet are OR ("FC9113 or FC9184": either drone);
// different facets are AND. A single string still works.
const ONE_OR_MANY = { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] };

// The facet conditions shared by search_assets and smart collection rules,
// under the names agents already know from search_assets. (geo is search-only:
// a map area is not something a smart collection saves.)
const FACET_ARG_KEYS = [
  "width_min", "width_max", "height_min", "height_max", "aspect_ratio", "file_size_min", "file_size_max",
  "camera", "lens", "iso_min", "iso_max", "aperture_min", "aperture_max",
  "focal_min", "focal_max", "date_from", "date_to", "date_within_days", "rating_min", "rating_max", "flag", "orientation", "tag", "tag_match", "tag_group",
  "asset_type", "extension", "shutter_min", "shutter_max", "people", "pets", "annotated", "has_raw", "missing",
  "location_source", "country", "city", "color", "color_tolerance", "color_share_min", "caption_contains", "ocr_contains", "path_contains", "name_contains",
];
// The conditions an agent may flip with `exclude`, by the names it sends them
// under → the sidecar's facet names (db/facets.py).
const EXCLUDABLE_ARGS = {
  dimensions: "dimensions", aspect_ratio: "aspect_ratio", file_size: "file_size",
  camera: "camera", lens: "lens", tag: "tag", tag_group: "tag_group", extension: "extension", orientation: "orientation", flag: "flag",
  asset_type: "asset_type", location_source: "location_source", country: "country", city: "city",
  color: "color", person_id: "person_group", collection_id: "in_collection",
  caption_contains: "caption_contains", ocr_contains: "ocr_contains", path_contains: "path_contains", name_contains: "name_contains",
};
const oneOrMany = (value) => (Array.isArray(value) ? value : value == null || value === "" ? [] : [value]);

function facetFiltersFrom(source, { groups = true } = {}) {
  const filters = {};
  for (const key of FACET_ARG_KEYS) {
    if (source[key] !== undefined && source[key] !== null && source[key] !== "") filters[key] = source[key];
  }
  if (source.person_id) filters.person_group = String(source.person_id);
  // "The five-star photos of this collection": membership as a condition.
  // Collections nest; include_descendants counts the ones under it too.
  if (source.collection_id) {
    filters.in_collection = String(source.collection_id);
    if (source.include_descendants === true) filters.in_collection_descendants = true;
  }
  const excluded = oneOrMany(source.exclude).map((name) => {
    if (!EXCLUDABLE_ARGS[name]) throw new Error(`exclude: '${name}' is not a condition that can be excluded (one of ${Object.keys(EXCLUDABLE_ARGS).join(", ")}).`);
    return EXCLUDABLE_ARGS[name];
  });
  if (excluded.length) filters.exclude = excluded;
  if (source.any_of !== undefined && source.any_of !== null) {
    if (!groups) throw new Error("any_of groups do not nest.");
    if (!Array.isArray(source.any_of)) throw new Error("any_of must be a list of condition groups.");
    filters.any_of = source.any_of.map((group) => facetFiltersFrom(group || {}, { groups: false }));
  }
  return filters;
}

// manage_collections `rules` → what the sidecar stores for a smart collection.
function smartRulesFrom(rules) {
  if (!rules || typeof rules !== "object") throw new Error("rules is required for a smart collection.");
  const search = rules.query ? String(rules.query).trim() : "";
  return { status: rules.status || "all", search, ...(needsSearchMode(search) && { search_mode: "terms" }), filters: facetFiltersFrom(rules) };
}

// The schema of the conditions above that search_assets and smart collection
// rules share. any_of groups take the same names (without any_of).
const EXCLUDE_ARG = {
  type: "array",
  items: { type: "string", enum: Object.keys(EXCLUDABLE_ARGS) },
  description: "Conditions to turn into their opposite: exclude ['camera'] with camera 'X' means NOT shot on X; " +
    "Use dimensions for the combined width and height bounds, file_size for byte bounds and aspect_ratio for ratios. " +
    "['tag'] means none of the tags; ['tag_group'] means no tag of the group; ['collection_id'] means not in that collection. A photo without the value counts as not matching it.",
};
const ANY_OF_ARG = {
  type: "array",
  items: { type: "object" },
  description: "Groups of conditions, at least one of which must hold (OR), on top of the other conditions (AND). " +
    "Each group is an object with the same condition names (camera, tag, rating_min, collection_id, exclude, ...) AND-combined; groups do not nest. " +
    "E.g. (5 stars from Canon) or anything tagged 'night': any_of [{camera: 'Canon EOS R5', rating_min: 5}, {tag: 'night'}].",
};

module.exports = { thumbnailUrl, nameSuffix, recipeErrorOf, compactAsset, withLiveSources, asksForMissing, sweepIfAskingForMissing, nearToBounds, facetFiltersFrom, smartRulesFrom, ONE_OR_MANY, EXCLUDE_ARG, ANY_OF_ARG };
