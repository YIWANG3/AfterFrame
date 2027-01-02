// The place the user was last at, for the next start to open on: a page
// (Discover, Tags …), a view of the library (Recently Added, Rated), a
// collection, a folder on disk or a person. Kept per library, its path in the
// key. What narrowed it (filters, search), the photo, the editor and how far
// the grid was scrolled are not (docs/settings-scope.md, Remembered choices).
// All Assets is where a start without a record lands, so it is kept as none.
//
// A place is one of { view, tab? } | { status } | { collection } | { smart } |
// { folder } | { person }.

import api from "../api";
import manifests from "../../features/manifests.mjs";
import { clearPref, readPref, writePref } from "../utils/prefs";
import { folderBase, scopeFromRules } from "./workspaceLogic";

const PLACE_PREF = "place:";
const MANAGER_TABS = ["collections", "smart", "folders"];
const GALLERY_PLACES = ["status", "collection", "smart", "folder", "person"];

const isName = (value) => typeof value === "string" && value !== "";

// A stored place as it can be used, or undefined.
export function asPlace(value) {
  if (!value || typeof value !== "object") return undefined;
  if (value.view === "folders") return { view: "folders", tab: MANAGER_TABS.includes(value.tab) ? value.tab : MANAGER_TABS[0] };
  for (const kind of ["view", ...GALLERY_PLACES]) if (isName(value[kind])) return { [kind]: value[kind] };
  return undefined;
}

// Whether this version, on this system, has such a page.
function isOffered({ view }) {
  if (!view || ["discover", "tags", "folders"].includes(view)) return true;
  if (view === "people") return api.can("people");
  if (view === "stats") return api.has("catalogStats");
  const feature = manifests.find(({ contributes }) => contributes?.sidebarView?.id === view);
  return !!feature && api.can(feature.capability);
}

// What main says as the page loads: the library that is open, and the place to
// open it at. None where the app was started with files, which are imported
// into All Assets, nor in the web build, which keeps no place.
export function readStart() {
  const start = api.has("getStart") ? api.getStart() : null;
  const catalogPath = start?.catalogPath || null;
  const place = catalogPath && !start.hasFiles ? readPref(PLACE_PREF + catalogPath, null, asPlace) : null;
  return { catalogPath, place: place && isOffered(place) ? place : null };
}

// Where the user is. Null: All Assets. Undefined: in a view nothing opens
// again (photos similar to one, or to a picture searched by); the place they
// came from stays the last one. `personGroup`: the person opened, as against
// one picked in the filter bar, which is a filter like any other.
export function placeOf({ viewMode, managerTab, scope, personGroup }) {
  if (viewMode === "folders") return { view: viewMode, tab: managerTab };
  if (viewMode !== "assets") return { view: viewMode };
  if (scope.similarTo || scope.reference) return undefined;
  if (scope.collectionId) return { collection: scope.collectionId };
  if (scope.folderPath) return { folder: scope.folderPath };
  if (scope.smartCollectionId) return { smart: scope.smartCollectionId };
  const { person_group: person, exclude = [] } = scope.filters;
  if (personGroup && person === personGroup && !exclude.includes("person_group")) return { person };
  return scope.status === "all" ? null : { status: scope.status };
}

export function keepPlace(catalogPath, place) {
  if (!api.has("getStart")) return;
  if (place) writePref(PLACE_PREF + catalogPath, place);
  else clearPref(PLACE_PREF + catalogPath);
}

// What is to be opened, if it is there still: the collection, the person, or
// the place itself. Null where it is gone, or can't be told.
export async function findPlace(place, loadCollections) {
  const hasPhotos = async (options) => (await api.browseImages({ limit: 1, ...options }))?.length > 0;
  try {
    if (place.collection || place.smart) {
      const id = place.collection || place.smart;
      const found = (await loadCollections()).find((entry) => entry.collection_id === id);
      // One that lost its last condition, with the tag it was about, opens nothing.
      return (place.smart ? scopeFromRules(found) : found?.kind === "manual") ? found : null;
    }
    if (place.person) {
      return (await api.listPeopleGroups()).find((group) => group.group_id === place.person) || null;
    }
    // The newest photos are a view of any library; the other ones go from the
    // sidebar with their last photo.
    if (place.status === "recent") return place;
    return await hasPhotos(place.folder ? { status: "all", base: folderBase(place.folder) } : { status: place.status }) ? place : null;
  } catch (error) {
    console.warn("[place] can't tell whether it is there:", error?.message || error);
    return null;
  }
}
