import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import api from "../api";
import { readPref, writePref } from "../utils/prefs";
import { asPlace, findPlace, keepPlace, placeOf, readStart } from "./lastPlace";
import { DEFAULT_SCOPE, folderBase } from "./workspaceLogic";

const LIBRARY = "/Photos/main.afcatalog";
let start;
let lacking;

beforeEach(() => {
  const stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key),
  });
  start = { catalogPath: LIBRARY, hasFiles: false };
  lacking = [];
  vi.stubGlobal("window", { mediaWorkspace: { getStart: () => start, catalogStats: () => ({}), capabilities: {} } });
  vi.spyOn(api, "can").mockImplementation((cap) => !lacking.includes(cap));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("where the user is", () => {
  const at = (scope = {}, more = {}) => placeOf({ viewMode: "assets", managerTab: "collections", scope: { ...DEFAULT_SCOPE, ...scope }, personGroup: null, ...more });

  it("is a page, whatever the gallery behind it shows", () => {
    expect(at({ status: "rated" }, { viewMode: "discover" })).toEqual({ view: "discover" });
    expect(at({}, { viewMode: "folders", managerTab: "smart" })).toEqual({ view: "folders", tab: "smart" });
  });

  it("is a place of the gallery, without what narrows it", () => {
    const narrowed = { query: "sea", filters: { rating_min: 4 } };
    expect(at({ ...narrowed, collectionId: "c1" })).toEqual({ collection: "c1" });
    expect(at({ ...narrowed, folderPath: "/Photos/2026" })).toEqual({ folder: "/Photos/2026" });
    expect(at({ ...narrowed, smartCollectionId: "s1" })).toEqual({ smart: "s1" });
    expect(at({ ...narrowed, status: "rated" })).toEqual({ status: "rated" });
    expect(at({ filters: { person_group: "p1" } }, { personGroup: "p1" })).toEqual({ person: "p1" });
    expect(at(narrowed)).toBeNull();
  });

  it("is not the person picked in the filter bar, nor one left out", () => {
    const filters = { person_group: "p1" };
    expect(at({ filters, status: "rated" })).toEqual({ status: "rated" });
    expect(at({ filters: { ...filters, exclude: ["person_group"] } }, { personGroup: "p1" })).toBeNull();
    expect(at({ filters: { person_group: "p2" } }, { personGroup: "p1" })).toBeNull();
  });

  it("is not told of a view that nothing opens again", () => {
    expect(at({ similarTo: "a1" })).toBeUndefined();
    expect(at({ reference: {} })).toBeUndefined();
  });
});

describe("what is kept", () => {
  it("is read as it was kept, for its own library", () => {
    for (const place of [{ view: "tags" }, { view: "folders", tab: "folders" }, { collection: "c1" }, { smart: "s1" }, { folder: "D:\\Photos" }, { person: "p1" }, { status: "recent" }]) {
      keepPlace(LIBRARY, place);
      expect(readStart()).toEqual({ catalogPath: LIBRARY, place });
      start = { ...start, catalogPath: "/Photos/other.afcatalog" };
      expect(readStart().place).toBeNull();
      start = { ...start, catalogPath: LIBRARY };
    }
  });

  it("is nothing for All Assets", () => {
    keepPlace(LIBRARY, { collection: "c1" });
    keepPlace(LIBRARY, null);
    expect(readPref(`place:${LIBRARY}`, "none")).toBe("none");
    expect(readStart().place).toBeNull();
  });

  it("is checked", () => {
    for (const wrong of [null, 3, "tags", [], {}, { view: "" }, { collection: 4 }, { album: "c1" }]) expect(asPlace(wrong)).toBeUndefined();
    expect(asPlace({ view: "folders", tab: "gone" })).toEqual({ view: "folders", tab: "collections" });
  });

  it("does not open where the app was started with files", () => {
    keepPlace(LIBRARY, { view: "tags" });
    start = { ...start, hasFiles: true };
    expect(readStart().place).toBeNull();
  });

  it("does not open a page this system or version has not", () => {
    for (const [view, cap] of [["people", "people"], ["stickers", "stickerExtract"]]) {
      keepPlace(LIBRARY, { view });
      lacking = [];
      expect(readStart().place, view).toEqual({ view });
      lacking = [cap];
      expect(readStart().place, view).toBeNull();
    }
    writePref(`place:${LIBRARY}`, { view: "gone" });
    expect(readStart().place).toBeNull();
  });

  it("is nothing in the browser, where there is one library and no start to speak of", () => {
    vi.stubGlobal("window", { mediaWorkspace: {} });
    keepPlace(LIBRARY, { view: "tags" });
    expect(readPref(`place:${LIBRARY}`, "none")).toBe("none");
    expect(readStart()).toEqual({ catalogPath: null, place: null });
  });
});

describe("whether it is there still", () => {
  const collections = [{ collection_id: "c1", kind: "manual" }, { collection_id: "s1", kind: "smart", rules: {} }, { collection_id: "s2", kind: "smart", rules: null }];
  const find = (place) => findPlace(place, async () => collections);

  it("finds a collection of its kind", async () => {
    expect(await find({ collection: "c1" })).toBe(collections[0]);
    expect(await find({ smart: "s1" })).toBe(collections[1]);
    expect(await find({ collection: "gone" })).toBeNull();
    expect(await find({ smart: "c1" })).toBeNull();
    expect(await find({ collection: "s1" })).toBeNull();
    // Its last condition went with the tag it was about.
    expect(await find({ smart: "s2" })).toBeNull();
  });

  it("finds a person", async () => {
    vi.spyOn(api, "listPeopleGroups").mockResolvedValue([{ group_id: "p1", name: "Lin Xi" }]);
    expect(await find({ person: "p1" })).toEqual({ group_id: "p1", name: "Lin Xi" });
    expect(await find({ person: "gone" })).toBeNull();
  });

  it("finds a folder, or a view of the library, that has photos", async () => {
    const browse = vi.spyOn(api, "browseImages").mockResolvedValue([{ asset_id: "a1" }]);
    const folder = { folder: "/Photos/2026" };
    expect(await find(folder)).toBe(folder);
    expect(browse).toHaveBeenLastCalledWith({ limit: 1, status: "all", base: folderBase("/Photos/2026") });
    expect(await find({ status: "rated" })).toEqual({ status: "rated" });
    expect(browse).toHaveBeenLastCalledWith({ limit: 1, status: "rated" });
    browse.mockResolvedValue([]);
    expect(await find(folder)).toBeNull();
    expect(await find({ status: "recent" })).toEqual({ status: "recent" });
  });

  it("says nothing of a library that can't be asked: All Assets then", async () => {
    vi.spyOn(api, "browseImages").mockRejectedValue(new Error("no such table"));
    expect(await find({ folder: "/Photos/2026" })).toBeNull();
  });
});
