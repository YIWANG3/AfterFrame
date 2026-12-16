import { SIZE_KEYS } from "../../utils/sizeFilters";

// Which facets sit on the filter bar, and in what order: the user's list,
// grouped in "Add filter" by what a filter asks (docs/review/2026-11-28-筛选功能梳理.md §4.2).
//
// Organize: what you did with the photo. Capture: what the camera recorded,
// and the file's shape. Content: what is in the picture. Place: where it was
// taken. Library: the state of the catalog record, for upkeep.
export const FACET_GROUPS = [
  { id: "organize", slots: ["rating", "flag", "tag", "in_collection"] },
  { id: "capture", slots: ["date", "camera", "lens", "asset_type", "extension", "orientation", "dimensions", "aspect_ratio", "file_size", "iso", "aperture", "focal"] },
  { id: "content", slots: ["person_group", "color", "text"] },
  { id: "place", slots: ["country", "city"] },
  { id: "library", slots: ["missing", "has_raw", "annotated", "location_source"] },
];

export const SLOT_ORDER = FACET_GROUPS.flatMap((group) => group.slots);

// On the bar until the user changes it: what culling reaches for, about a
// screen's width. The rest is one tick away under "Add filter".
export const DEFAULT_SHOWN = ["rating", "flag", "tag", "date", "camera", "lens", "extension", "person_group"];

const KNOWN = new Set(SLOT_ORDER);

// A stored list: known facets, each once, in the stored order (utils/prefs.js
// drops what this rejects; a facet that no longer exists is left out).
export function checkShown(value) {
  if (!Array.isArray(value)) return undefined;
  return [...new Set(value.filter((id) => KNOWN.has(id)))];
}

// Before the list, the bar kept the HIDDEN facets, with everything else on.
// Someone who never hid one gets the new default; someone who did keeps what
// they chose to see, in the groups' order. New size chips stay opt-in.
export function shownFromHidden(hidden) {
  if (!Array.isArray(hidden) || hidden.length === 0) return DEFAULT_SHOWN;
  return SLOT_ORDER.filter((id) => !Object.hasOwn(SIZE_KEYS, id) && !hidden.includes(id));
}

// The bar's order: facets narrowing the grid that the user hasn't put on the
// bar come first (a smart collection's rule, File ▸ Verify Files' Missing
// files), where they can't scroll out of sight; then the user's own list.
export function barOrder(shown, activeIds) {
  const extras = SLOT_ORDER.filter((id) => activeIds.includes(id) && !shown.includes(id));
  return [...extras, ...shown];
}

// Ticking adds a facet at the end of the bar; unticking takes it off.
export function toggleShown(shown, id) {
  return shown.includes(id) ? shown.filter((other) => other !== id) : [...shown, id];
}

// `id` dropped before `beforeId` (null: at the end).
export function moveShown(shown, id, beforeId) {
  if (id === beforeId || !shown.includes(id)) return shown;
  const rest = shown.filter((other) => other !== id);
  const at = beforeId == null ? rest.length : rest.indexOf(beforeId);
  if (at < 0) return shown;
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}
