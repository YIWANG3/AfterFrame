// What is done to all of a view, over a library that keeps changing while it
// is asked: whatever comes in between, nothing is done to a photo the grid
// doesn't show, and in the end the grid shows what there is. The whole hook
// over a small library that answers late, out of order and sometimes not.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import api from "../api";
import { ConfirmHost, confirm } from "../components/confirm";
import { pickedAssetIds } from "../utils/pickList";
import useWorkspace from "./useWorkspace";

// (The dialog itself needs a page.)
vi.mock("../components/ConfirmDialog", () => ({ default: () => null }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../api", () => {
  const nothing = async () => null;
  return {
    default: {
      capabilities: {}, has: (name) => name === "find", can: () => true, getInfo: async () => ({ catalogPath: "/library.afcatalog" }),
      getCatalogRoots: async () => [], getFacetValues: async () => ({}), getAssetDetailById: nothing, getActiveJobs: async () => [],
      getPreviewSettings: nothing, onMenuAction: () => () => {}, getSummary: nothing, listCollections: nothing, onCatalogChanged: nothing,
      browseImages: nothing, find: nothing, locateImageAsset: nothing, setAssetRating: nothing, setAssetFlag: nothing, setAssetDescription: nothing, deleteImageAssets: nothing, createCollection: nothing,
      browseCollection: nothing, collectionRemoveItems: nothing, collectionMoveItems: nothing,
    },
  };
});

const LIMIT = 90; // photos of one name in a list
const PAGE = 180;
let root;
let workspace;
let library; // [{ asset_id, stem, app_rating, app_flag }]
let catalogChanged;
let waiting; // answers on their way: [{ method, land, fail }]
let held; // whether they are
let made; // smart collections saved
const pushToast = vi.fn();

const named = (name, photo) => photo.stem.includes(name);
const passes = (filters) => (photo) => Object.entries(filters || {}).every(([key, value]) => ({
  rating_min: () => photo.app_rating >= value, caption_contains: () => (photo.caption || "").includes(value), flag: () => photo.app_flag === { reject: -1, pick: 1 }[value], name_contains: () => value.some((name) => named(name, photo)),
}[key]()));
const view = ({ search, filters, base, similarTo }) => {
  const found = typeof search === "object" ? search : { words: search || "", filters: [] };
  if (found.none) return [];
  return (base ? view(base) : similarTo ? [...library] : [...library].reverse())
    .filter((photo) => (!found.words || photo.stem.includes(found.words)) && [filters, ...found.filters].every((some) => passes(some)(photo)));
};
// As the sidecar has it (find.py): numbers are a list, "四星" a condition.
const answerTo = ({ text, place, ignore }) => {
  const names = (text.match(/\d+/g) || []).filter((name) => !ignore.includes(`name:${name}`));
  const rated = text.includes("四星") && !ignore.includes("rating");
  const filters = rated ? [{ rating_min: 4 }] : [];
  const conditions = rated ? [{ kind: "rating", label: "4★" }] : [];
  const answer = { filters, conditions, ids: [], alike: [], weaker: [], none: false, pictures: "unused", list: null, names: 0, partial: false };
  if (!names.length) return { ...answer, words: text.replace("四星", "").trim() };
  const photos = view(place).filter((photo) => filters.every((some) => passes(some)(photo)));
  const keywords = names.map((keyword) => {
    const hits = photos.filter((photo) => named(keyword, photo));
    return { keyword, count: hits.length, matches: hits.slice(0, LIMIT) };
  });
  const listed = keywords.filter(({ count }) => count <= LIMIT).map(({ keyword }) => keyword);
  return { ...answer, words: "", filters: [...filters, ...(listed.length ? [{ name_contains: listed }] : [])], none: !listed.length, list: { limit: LIMIT, aside: [], keywords } };
};

let refused = 0; // how many of the writes that come next are
function answers(method, compute) {
  vi.spyOn(api, method).mockImplementation(async (...args) => {
    const fails = refused > 0 && method.startsWith("set");
    refused -= fails;
    const answer = fails ? null : structuredClone(await compute(...args));
    if (!held && fails) throw new Error("busy");
    if (!held) return answer;
    return new Promise((resolve, reject) => {
      const fail = () => reject(new Error("busy"));
      waiting.push({ method, args, land: () => (fails ? fail() : resolve(answer)), fail });
    });
  });
}

const Host = () => { workspace = useWorkspace({ pushToast }); return <ConfirmHost />; };
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const land = async (index = 0, how = "land") => { const [one] = waiting.splice(index, 1); await act(async () => one[how]()); await settle(); return one.method; };
const landAll = async () => { for (let turn = 0; waiting.length; turn += 1) { expect(turn).toBeLessThan(60); await land(); } };
const type = async (text) => { act(() => workspace.setQuery(text)); await settle(250); };
const grid = () => workspace.filteredItems.map((item) => item.asset_id).sort();
const reject = async (promise) => { let error; await act(async () => { await promise.catch((caught) => { error = caught; }); }); return error?.message; };
const photo = (stem, app_rating = 0, app_flag = 0) => ({ asset_id: stem, stem, app_rating, app_flag });
const tell = (payload) => act(async () => { catalogChanged(payload); });
const INDEXED = { scope: "search", reason: "indexed" };
const remove = (id) => workspace.deleteImageAssets([{ asset_id: id }]);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  const events = { addEventListener() {}, removeEventListener() {} };
  const document = { ...events, nodeType: 9, hidden: false, documentElement: { dataset: {}, style: { setProperty() {} } } };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...events, document, dispatchEvent() {}, HTMLIFrameElement: class {}, matchMedia: () => ({ ...events, matches: true }), setTimeout: (...args) => setTimeout(...args) });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  [waiting, held, made, refused] = [[], false, [], 0];
  library = [];
  vi.spyOn(api, "getSummary").mockImplementation(async () => ({ browse_assets: library.length }));
  vi.spyOn(api, "listCollections").mockImplementation(async () => made);
  vi.spyOn(api, "onCatalogChanged").mockImplementation((listener) => { catalogChanged = listener; return () => {}; });
  answers("browseImages", (options) => view(options).slice(options.offset || 0, (options.offset || 0) + options.limit));
  answers("find", answerTo);
  answers("locateImageAsset", ({ assetId, ...scope }) => { const index = view(scope).findIndex((row) => row.asset_id === assetId); return { index: index < 0 ? null : index }; });
  const write = (change) => (ids, value) => { library = library.map((one) => (ids.includes(one.asset_id) ? { ...one, ...change(value) } : one)); };
  answers("setAssetRating", write((app_rating) => ({ app_rating })));
  answers("setAssetFlag", write((flag) => ({ app_flag: { reject: -1, pick: 1, none: 0 }[flag] })));
  answers("deleteImageAssets", ({ assetIds }) => { library = library.filter((one) => !assetIds.includes(one.asset_id)); return { removed: assetIds, kept: [] }; });
  vi.spyOn(api, "createCollection").mockImplementation(async (name, kind, rules) => { made.push({ collection_id: `made${made.length}`, name, kind, rules: structuredClone(rules) }); return made.at(-1); });
  root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
});
afterEach(() => { act(() => root.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const start = async (...photos) => { library = photos; await act(async () => root.render(<Host />)); await settle(); };

describe("a list over a library that changes", () => {
  it("collects no photo that came since, until the grid has it", async () => {
    await start(photo("A1723", 0, -1), photo("B1746", 0, -1));
    await type("1723 1746");
    expect((await workspace.collectRejected()).map((row) => row.asset_id).sort()).toEqual(["A1723", "B1746"]);
    held = true;
    library.push(photo("C1723", 0, -1));
    await tell(INDEXED);
    expect(waiting.map(({ method }) => method)).toEqual(["find"]);
    expect(await reject(workspace.collectRejected())).toBe("stillSearching");
    expect(workspace.searchPending).toBe(true);
    await land();
    expect(grid()).toEqual(["A1723", "B1746"]);
    expect(await reject(workspace.collectRejected())).toBe("stillSearching");
    await landAll();
    held = false;
    expect(grid()).toEqual(["A1723", "B1746", "C1723"]);
    expect(await workspace.collectRejected()).toHaveLength(3);
    expect(await workspace.collectListed()).toHaveLength(3);
  });

  it("collects the rejected ones of a view that is narrowed to the picked", async () => {
    await start(photo("IMG_1", 0, -1), photo("IMG_2", 0, 1), photo("IMG_3"));
    act(() => workspace.setFilters({ flag: "pick" }));
    await settle();
    expect(grid()).toEqual(["IMG_2"]);
    expect((await workspace.collectRejected()).map((row) => row.asset_id)).toEqual(["IMG_1"]);
  });

  it("adds no photo that was rated out of it, nor one taken out of the library", async () => {
    await start(photo("IMG_1723", 4), photo("IMG_1746", 4), photo("IMG_1754", 4));
    await type("四星 1723 1746 1754");
    expect(await workspace.collectListed()).toEqual(["IMG_1723", "IMG_1746", "IMG_1754"]);
    await act(() => workspace.setAssetRating(["IMG_1746"], 3));
    await settle();
    expect([grid(), await workspace.collectListed()]).toEqual([["IMG_1723", "IMG_1754"], ["IMG_1723", "IMG_1754"]]);
    expect(workspace.found.list.keywords.map(({ count }) => count)).toEqual([1, 0, 1]);
    await act(() => remove("IMG_1754"));
    await settle();
    expect(await workspace.collectListed()).toEqual(["IMG_1723"]);
  });

  it("says that an answer is of before, asks no more by itself, and saves none of it", async () => {
    await start(photo("IMG_1723"));
    await type("1723 1746");
    const { found } = workspace;
    held = true;
    library.push(photo("IMG_1746"));
    await tell(INDEXED);
    await land(0, "fail");
    await settle(5000);
    expect(waiting).toEqual([]);
    expect(workspace).toMatchObject({ searchPending: false, found: { stale: true, failed: false, list: found.list, asOf: found.asOf } });
    expect(await reject(workspace.collectListed())).toBe("stillSearching");
    let saving;
    act(() => { saving = workspace.saveSmartCollection("picks"); saving.catch(() => {}); });
    await settle();
    await land(0, "fail");
    expect(await reject(saving)).toBe("searchNotRead");
    expect(made).toEqual([]);
    held = false;
    act(() => workspace.searchNow());
    await settle();
    expect(workspace.found.stale).toBe(false);
    expect(grid()).toEqual(["IMG_1723", "IMG_1746"]);
    await act(() => workspace.saveSmartCollection("picks"));
    expect(made).toMatchObject([{ rules: { filters: { name_contains: ["1723", "1746"] } } }]);
    expect([workspace.activeSmartCollectionId, grid()]).toEqual(["made0", ["IMG_1723", "IMG_1746"]]);
  });

  it("keeps the rest of the text when one name is taken off", async () => {
    await start(photo("IMG_1723", 4), photo("DSC_1723", 3), photo("IMG_1746", 3));
    await type("四星 1723 1746");
    act(() => workspace.dropName("1746"));
    await settle();
    expect(workspace).toMatchObject({ query: "四星 1723 1746", found: { conditions: [{ kind: "rating" }], list: { keywords: [{ keyword: "1723", count: 1 }] } } });
    expect(grid()).toEqual(["IMG_1723"]);
    act(() => workspace.dropName("1723"));
    await settle();
    expect(workspace).toMatchObject({ query: "", found: null });
  });

  it("shows nothing for names that are all of too many, and has nothing to save", async () => {
    await start(...Array.from({ length: LIMIT + 1 }, (_, number) => photo(`IMG_1234_${String(number).padStart(2, "0")}`)));
    await type("1234 9988");
    expect(grid()).toEqual([]);
    await type("1234 1234");
    expect([grid(), workspace.canSaveSmartCollection, await workspace.collectListed()]).toEqual([[], false, []]);
  });

  it.each(["fail", "partial"])("asks once more for a text come back to, whose answer was lacking (%s)", async (how) => {
    await start(photo("cat"), photo("dog"));
    if (how === "partial") api.find.mockImplementationOnce(async (question) => ({ ...answerTo(question), partial: true }));
    else api.find.mockImplementationOnce(async () => { throw new Error("busy"); });
    await type("cat");
    await settle(3000);
    expect(api.find).toHaveBeenCalledTimes(1);
    held = true;
    await type("dog");
    await type("cat");
    held = false;
    await landAll();
    await settle(3000);
    expect(api.find.mock.calls.map(([{ text }]) => text)).toEqual(["cat", "dog", "cat"]);
    expect(workspace.found).toMatchObject({ failed: false, partial: false });
  });

  it("reads the photos after a reveal that changed while it had the gallery", async () => {
    await start(photo("IMG_1", 0, -1), photo("IMG_2", 0, -1));
    held = true;
    act(() => { void workspace.revealInAllAssets("IMG_1"); });
    act(() => { void workspace.revealAssets(["IMG_1"]); });
    await settle();
    library.push(photo("IMG_3", 0, -1));
    await tell({ scope: "assets", reason: "agent", ids: ["IMG_3"] });
    expect(await reject(workspace.collectRejected())).toBe("stillSearching");
    await landAll();
    held = false;
    expect([grid(), (await workspace.collectRejected()).length]).toEqual([["IMG_1", "IMG_2", "IMG_3"], 3]);
  });
});

describe("what is written while something is asked", () => {
  const rejected = async () => (await workspace.collectRejected()).map((row) => row.asset_id).sort();

  it("collects no photo that is kept after all", async () => {
    await start(photo("A1723", 0, -1), photo("B1746", 0, -1));
    held = true;
    let collecting;
    act(() => { collecting = workspace.collectRejected(); collecting.catch(() => {}); });
    await settle();
    expect(waiting.map(({ method }) => method)).toEqual(["browseImages"]);
    act(() => { void workspace.setAssetFlag(["A1723"], "none"); });
    await settle();
    await landAll();
    expect(await reject(collecting)).toBe("stillSearching");
    // The write is on its way: it is waited for.
    act(() => { void workspace.setAssetFlag(["B1746"], "none"); collecting = workspace.collectRejected(); });
    await settle();
    expect(waiting.map(({ method }) => method)).toEqual(["setAssetFlag"]);
    await land();
    await landAll();
    expect(await collecting).toEqual([]);
  });

  it.each([1, PAGE - 1, PAGE, PAGE + 1, 501])("collects none the grid was not told of (%i photos)", async (count) => {
    await start(...Array.from({ length: count }, (_, number) => photo(`IMG_${number}`, 0, -1)));
    library.push(photo("NEW", 0, -1));
    expect(await reject(workspace.collectRejected())).toBe("stillSearching");
    await settle();
    expect(workspace.filteredItems[0].asset_id).toBe("NEW");
    // One further down than it has been scrolled is not looked for there.
    library.unshift(photo("OLD", 0, -1));
    if (count >= PAGE) expect((await rejected()).length).toBe(count + 2);
    // A photo that isn't rejected any more, which nobody said either.
    library = library.map((one) => (one.asset_id === "NEW" ? { ...one, app_flag: 0 } : one));
    expect(await reject(workspace.collectRejected())).toBe("stillSearching");
    await settle();
    expect(await rejected()).not.toContain("NEW");
  });

  it("collects a photo that is there twice", async () => {
    await start(photo("IMG_1", 0, -1), photo("IMG_2", 0, -1), photo("IMG_2", 0, -1), photo("IMG_3"));
    expect((await rejected())).toEqual(["IMG_1", "IMG_2", "IMG_2"]);
  });

  it("looks once more at a list if stars were given before it was read as one of four", async () => {
    await start(photo("A1723", 4), photo("B1746", 4));
    held = true;
    await type("四星 1723 1746");
    act(() => { void workspace.setAssetRating(["A1723"], 3); });
    await settle();
    await landAll();
    held = false;
    expect([grid(), workspace.found.list.keywords.map(({ count }) => count), workspace.searchPending]).toEqual([["B1746"], [0, 1], false]);
    expect(await workspace.collectListed()).toEqual(["B1746"]);
  });

  it("does so where the one photo makes a name too broad", async () => {
    await start(...Array.from({ length: LIMIT }, (_, number) => photo(`A${number}_1723`, 4, -1)), photo("B1746", 4, -1), photo("new1723", 3, -1));
    held = true;
    await type("四星 1723 1746");
    act(() => { void workspace.setAssetRating(["new1723"], 4); });
    await settle();
    await landAll();
    held = false;
    expect([grid(), workspace.found.list.keywords.map(({ count }) => count), await rejected()]).toEqual([["B1746"], [LIMIT + 1, 1], ["B1746"]]);
    await act(() => workspace.saveSmartCollection("four stars"));
    expect(made[0].rules.filters).toEqual({ rating_min: 4, name_contains: ["1746"] });
  });

  it("saves what a list is now, not what it was when it was asked", async () => {
    await start(photo("A1723"), photo("B1746"));
    await type("1723 1746");
    held = true;
    act(() => workspace.searchNow());
    let saving;
    act(() => { saving = workspace.saveSmartCollection("Y"); saving.catch(() => {}); });
    await settle();
    library.push(...Array.from({ length: LIMIT }, (_, number) => photo(`X${number}_1723`)));
    await tell({ scope: "assets", reason: "agent" });
    await landAll();
    held = false;
    await act(() => saving);
    expect(made[0].rules.filters).toEqual({ name_contains: ["1746"] });
    expect(grid()).toEqual(["B1746"]);
  });

  it("saves nothing of an answer that is stale and was not had again", async () => {
    await start(photo("A1723"), photo("B1746"));
    api.find.mockImplementationOnce(async (question) => ({ ...answerTo(question), partial: true }));
    await type("1723 1746");
    held = true;
    await type("dog");
    await type("1723 1746");
    await land();
    held = false;
    api.find.mockImplementation(async () => { throw new Error("busy"); });
    waiting.forEach(({ fail }) => fail());
    await settle(3000);
    const asked = api.find.mock.calls.length;
    expect(await reject(workspace.saveSmartCollection("Q"))).toBe("searchNotRead");
    expect([api.find.mock.calls.length, made]).toEqual([asked + 1, []]);
  });

  it("says that there is nothing to save, once the answer is there", async () => {
    await start(...Array.from({ length: LIMIT + 1 }, (_, number) => photo(`IMG_${number}_1234_9988`)));
    held = true;
    await type("1234 9988");
    expect(workspace.canSaveSmartCollection).toBe(true);
    let saving;
    act(() => { saving = workspace.saveSmartCollection("Test"); saving.catch(() => {}); });
    await settle();
    await landAll();
    expect(await reject(saving)).toBe("smartCollectionNothing");
    expect(made).toEqual([]);
  });

  const many = Array.from({ length: PAGE + 22 }, (_, number) => photo(`IMG_${String(number).padStart(3, "0")}`));
  const page = async () => { act(() => { void workspace.loadMoreBrowser(); }); };
  const jump = async () => { act(() => { void workspace.revealAsset("IMG_001"); }); await settle(); await land(); };
  it.each([["the page", 0, page], ["the page", 1, page], ["a jump", 0, jump], ["a jump", 1, jump]])("brings back no photo that was removed while %s was on its way (%i)", async (_name, first, begin) => {
    await start(...many);
    for (const id of ["IMG_100", "IMG_001"]) {
      held = true;
      await begin();
      await settle();
      expect(waiting.map(({ method }) => method)).toEqual(["browseImages"]);
      act(() => { void remove(id); });
      await settle();
      await land(first);
      await landAll();
      held = false;
      while (workspace.browserHasMore) await act(() => workspace.loadMoreBrowser());
      expect(grid()).toEqual(library.map((one) => one.asset_id).sort());
      act(() => workspace.setStatusFilter("rated"));
      await settle();
      act(() => workspace.setStatusFilter("all"));
      await settle();
    }
  });

  // What is read after a photo is gone has the ones behind it a place further
  // up: with those before it still there, one would be missing.
  it.each([["a page", async () => { await page(); await settle(); await land(1); }, 0],
    ["the second page of a photo that is shown", async () => { await land(); await land(1); }, 1]])("misses no photo for one that was removed before %s was read", async (_name, read, shown) => {
    await start(...many);
    held = true;
    if (shown) act(() => { void workspace.revealAssets(["IMG_001"]); });
    act(() => { void remove("IMG_100"); });
    await settle();
    await read();
    expect(waiting.map(({ method }) => method)).toEqual(["deleteImageAssets"]);
    await landAll();
    held = false;
    while (workspace.browserHasMore) await act(() => workspace.loadMoreBrowser());
    expect(grid()).toEqual(library.map((one) => one.asset_id).sort());
  });

  it.each([["taken out", () => workspace.removeFromCollection("c", ["IMG_100"])], ["moved", () => workspace.moveToCollection("c", "d", ["IMG_100"])]])("misses no photo of a collection for one that was %s before a page was read", async (_name, take) => {
    made = ["c", "d"].map((id) => ({ collection_id: id, name: id, kind: "manual" }));
    let members = many;
    answers("browseCollection", (_id, { offset, limit }) => [...members].reverse().slice(offset, offset + limit));
    const out = () => { members = members.filter((one) => one.asset_id !== "IMG_100"); };
    answers("collectionRemoveItems", out);
    answers("collectionMoveItems", out);
    await start(...many);
    await act(() => workspace.selectCollection("c"));
    await settle();
    expect(grid()).toHaveLength(PAGE);
    held = true;
    act(() => { void take(); });
    await page();
    await settle();
    await land(1);
    await landAll();
    held = false;
    while (workspace.browserHasMore) await act(() => workspace.loadMoreBrowser());
    expect(grid()).toEqual(members.map((one) => one.asset_id).sort());
  });

  const landNext = (method) => land(waiting.findIndex((one) => one.method === method));
  it.each(["collectListed", "collectView", "collectRejected"])("does nothing to another view that was opened while it waited (%s)", async (what) => {
    await start(photo("A1723", 0, -1), photo("B1746", 0, -1), photo("C1788", 0, -1), photo("D1799", 0, -1));
    await type("1723 1746");
    held = true;
    act(() => { void workspace.setAssetRating(["A1723"], 5); });
    let collecting;
    act(() => { collecting = workspace[what](); collecting.catch(() => {}); });
    await type("1788 1799");
    await landNext("find");
    act(() => { void workspace.setAssetRating(["B1746"], 1); });
    await landAll();
    held = false;
    expect(grid()).toEqual(["C1788", "D1799"]);
    expect(await reject(collecting)).toBe("stillSearching");
    // Nor to one that is only typed yet, when a write is waited for.
    held = true;
    act(() => { void workspace.setAssetRating(["C1788"], 5); workspace.setQuery("1723 1788"); });
    act(() => { collecting = workspace[what](); collecting.catch(() => {}); });
    await settle(250);
    await landAll();
    held = false;
    expect(grid()).toEqual(["A1723", "C1788"]);
    expect(await reject(collecting)).toBe("stillSearching");
    expect(await workspace[what]()).toHaveLength(2);
  });

  it.each([PAGE - 1, PAGE, PAGE + 1, 508])("collects none the grid was not told of, with none in it that is rejected (%i photos)", async (count) => {
    await start(...Array.from({ length: count }, (_, number) => photo(`IMG_${number}`)));
    library.push(photo("NEW", 0, -1));
    expect(await reject(workspace.collectRejected())).toBe("stillSearching");
    await settle();
    expect(await rejected()).toEqual(["NEW"]);
    // One the grid has not been scrolled to is no news.
    library.unshift(photo("LAST", 0, -1));
    if (count >= PAGE) expect(await rejected()).toEqual(["LAST", "NEW"]);
    library.splice(library.length - 50, 0, photo("WITHIN", 0, -1));
    expect(await reject(workspace.collectRejected())).toBe("stillSearching");
    await settle();
    expect(await rejected()).toEqual(["LAST", "NEW", "WITHIN"]);
  });

  const later = Array.from({ length: PAGE + 25 }, (_, number) => photo(`f${number}`, 4, -1));
  it.each([["its flag", "app_flag", 0, () => workspace.setAssetFlag(["f100"], "none")], ["its stars", "app_rating", 2, () => workspace.setAssetRating(["f100"], 2)]])("keeps what was said of a photo while another was looked for: %s", async (_name, field, value, write) => {
    const shown = () => workspace.filteredItems.find((item) => item.asset_id === "f100")[field];
    for (const order of [[0, 0, 0], [1, 0, 0]]) {
      await start(...later);
      held = true;
      act(() => { void workspace.revealAsset("f0"); });
      act(() => { void write(); });
      await settle();
      for (const index of order) await land(Math.min(index, waiting.length - 1));
      await landAll();
      held = false;
      expect([workspace.filteredItems.length, shown()]).toEqual([later.length, value]);
      act(() => root.unmount());
      root = createRoot({ addEventListener() {}, removeEventListener() {}, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
    }
  });

  it("shows what the library has once two writes to a photo have failed", async () => {
    await start(photo("IMG_1", 0, -1), photo("IMG_2", 0, -1));
    held = true;
    refused = 2;
    act(() => { void workspace.setAssetFlag(["IMG_1"], "none"); });
    act(() => { void workspace.setAssetFlag(["IMG_1"], "pick"); });
    await landAll();
    held = false;
    expect(workspace.filteredItems.map((item) => item.app_flag)).toEqual([-1, -1]);
    expect(await rejected()).toEqual(["IMG_1", "IMG_2"]);
  });

  // The write is one's own; what another did meanwhile had been read already.
  it.each([["its flag", () => workspace.setAssetFlag(["IMG_1"], "pick")], ["its stars", () => workspace.setAssetRating(["IMG_1"], 1)]])("shows what another did to a photo when a write of %s fails after it", async (_name, write) => {
    await start(photo("IMG_1", 4));
    held = true;
    library = [photo("IMG_1", 5, -1)];
    await tell({ scope: "assets", reason: "agent", ids: ["IMG_1"] });
    refused = 1;
    act(() => { void write(); });
    await settle();
    expect(waiting.map(({ method }) => method).slice(0, 1)).toEqual(["browseImages"]);
    await landAll();
    held = false;
    await settle(3200);
    expect(workspace.filteredItems.map(({ app_rating, app_flag }) => [app_rating, app_flag])).toEqual([[5, -1]]);
  });

  it("adds the photos a list named when it was asked, and none that came to it while it waited", async () => {
    await start(photo("A1723", 4), photo("B1746", 4));
    await type("1723 1746");
    held = true;
    act(() => { void workspace.setAssetRating(["A1723"], 5); });
    let collecting;
    act(() => { collecting = workspace.collectListed(); collecting.catch(() => {}); });
    library.push(photo("C1746"));
    await tell({ scope: "assets", reason: "agent", ids: ["C1746"] });
    act(() => { void workspace.setAssetRating(["B1746"], 3); });
    await settle(300);
    for (const method of ["setAssetRating", "browseImages", "find"]) { await landNext(method); await settle(300); }
    await landAll();
    held = false;
    expect(await reject(collecting)).toBe("stillSearching");
    await settle();
    expect((await workspace.collectListed()).sort()).toEqual(["A1723", "B1746", "C1746"]);
  });

  it("goes on with a list whose photos are the same once a write is in", async () => {
    await start(photo("A1723", 4), photo("B1746", 4));
    await type("1723 1746");
    held = true;
    act(() => { void workspace.setAssetRating(["A1723"], 5); });
    let collecting;
    act(() => { collecting = workspace.collectListed(); });
    await settle();
    await landAll();
    held = false;
    expect((await collecting).sort()).toEqual(["A1723", "B1746"]);
  });

  it.each([["to a photo that is there", "1723, 1746", "A1723", ["A1723", "B1746"]], ["to one that is gone", "1723 9999", "gone", ["A1723", "C9999"]]])("goes on with a text just typed after a jump %s", async (_name, text, to, photos) => {
    await start(photo("A1723"), photo("B1746"), photo("C9999"));
    await type("1723 1746");
    act(() => workspace.setQuery(text));
    await settle(20);
    await act(() => workspace.revealAsset(to));
    await settle(300);
    expect(workspace).toMatchObject({ query: text, searchPending: false });
    expect(grid()).toEqual(photos);
    expect((await workspace.collectListed()).sort()).toEqual(photos);
  });

  it("saves an answer that is of now at last", async () => {
    await start(photo("A1723"), photo("B1746"));
    let changes = 3;
    api.find.mockImplementation(async (question) => {
      const answer = answerTo(question);
      if (changes) { changes -= 1; catalogChanged(INDEXED); }
      return answer;
    });
    // Typed and not asked yet: it asks by itself, and the fourth answer is good.
    act(() => workspace.setQuery("1723 1746"));
    await act(() => workspace.saveSmartCollection("Y"));
    expect(made).toHaveLength(1);
  });

  it("collects none that came to the end of a view which was read whole while it waited", async () => {
    await start(...Array.from({ length: PAGE + 5 }, (_, number) => photo(`IMG_${number}`)));
    held = true;
    act(() => { void workspace.setAssetRating(["IMG_9"], 4); void workspace.loadMoreBrowser(); });
    let collecting;
    act(() => { collecting = workspace.collectView(); collecting.catch(() => {}); });
    await settle();
    await landNext("browseImages");
    expect(workspace.browserHasMore).toBe(false);
    library.unshift(photo("NEW"));
    await landAll();
    held = false;
    expect(await reject(collecting)).toBe("stillSearching");
    await settle();
    expect(await workspace.collectView()).toHaveLength(PAGE + 6);
  });

  it("looks for the rejected ones among the photos that look alike, too", async () => {
    await start(...Array.from({ length: PAGE + 20 }, (_, number) => photo(`IMG_${number}`)));
    act(() => workspace.findSimilarTo("IMG_0"));
    await settle();
    library.splice(PAGE + 10, 0, photo("LAST", 0, -1));
    expect(await rejected()).toEqual(["LAST"]);
    library.splice(5, 0, photo("NEW", 0, -1));
    expect(await reject(workspace.collectRejected())).toBe("stillSearching");
    await settle();
    expect(await rejected()).toEqual(["LAST", "NEW"]);
  });

  it("knows a collection of what is said of photos for one that a new description changes", async () => {
    await start(photo("A"));
    act(() => workspace.openSmartCollection({ collection_id: "c", kind: "smart", rules: { filters: { caption_contains: "sea" } } }));
    await settle();
    const before = api.browseImages.mock.calls.length;
    await act(() => workspace.setAssetDescription(["A"], "the hills"));
    await settle();
    expect(api.browseImages.mock.calls.length).toBeGreaterThan(before);
  });

  it("puts a question away with the library it was about", async () => {
    await start(photo("A"));
    let opened;
    const opening = new Promise((resolve) => { opened = resolve; });
    api.switchCatalog = vi.fn(() => opening);
    const said = [];
    const ask = () => act(async () => { void confirm({}).then((answer) => said.push(answer)); });
    await ask();
    expect(said).toEqual([]);
    let switching;
    act(() => { switching = workspace.switchCatalog("/other.afcatalog"); });
    await settle();
    expect(said).toEqual([false]);
    // One that is asked while it opens is about the other one too.
    await ask();
    opened(null);
    await act(() => switching);
    expect(said).toEqual([false, false]);
    await ask();
    expect(said).toHaveLength(2);
    delete api.switchCatalog;
  });

  it("says a photo is missing only if it was looked for", async () => {
    vi.spyOn(api, "has").mockImplementation((name) => ["find", "verifyAssets"].includes(name));
    api.verifyAssets = vi.fn(async () => ({ checked: 4, missing: 1, present: 1, offline: 1, unchecked: 1, missing_ids: ["B"], unsure_ids: ["C", "D"] }));
    await start(...["A", "B", "C", "D"].map((stem) => photo(stem)));
    expect(await workspace.stillMissing(["A", "B", "C", "D"])).toEqual({ missing: ["B"], unsure: 2 });
    expect(api.verifyAssets).toHaveBeenLastCalledWith({ assetIds: ["A", "B", "C", "D"], patient: true });
    delete api.verifyAssets;
  });

  it("goes on to the next page after a photo was shown while one was on its way", async () => {
    await start(...many);
    held = true;
    await page();
    act(() => { void workspace.revealAssets(["IMG_150"]); });
    await landAll();
    expect(workspace).toMatchObject({ browserLoading: false, browserLoadingMore: false, browserHasMore: true });
    held = false;
    await act(() => workspace.loadMoreBrowser());
    expect(grid()).toHaveLength(many.length);
  });
});

// Whatever comes when: each seed is one run of forty things a user, an agent
// or an import may do, with every answer landing (or failing) in any order.
const done = []; // whether there was anything to collect
const kept = []; // the smart collections made of a list
afterAll(() => { expect(done.filter(Boolean).length).toBeGreaterThan(200); expect(kept.length).toBeGreaterThan(20); });
it.each(Array.from({ length: 300 }, (_, seed) => seed))("does nothing to a photo the grid doesn't show (%i)", async (seed) => {
  let state = seed + 1;
  const roll = (sides) => { // mulberry32
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * sides);
  };
  const one = (list) => list[roll(list.length)];
  const NUMBERS = ["1723", "1746", "1754"];
  let count = 0;
  const fresh = () => photo(`${one(["IMG", "DSC", "cat"])}${count += 1}_${one(NUMBERS)}`, one([0, 4]), one([0, -1, -1, 1]));
  // Some have more than a page, or just about one.
  await start(...Array.from({ length: [5, 5, 250, 5, PAGE - 1 + roll(4)][seed % 5] }, fresh));
  held = true;
  const log = [];
  const wrong = [];
  // Read, compared with the grid the moment the answer is there: they are in
  // it, for what they are, or further down than it has been scrolled.
  const collect = async (what) => {
    const { filters, found } = workspace;
    const named = what === "collectListed" ? pickedAssetIds(found.list.keywords, found.list.limit) : null;
    const promise = workspace[what]();
    promise.then((rows) => {
      const ids = rows.map((row) => row.asset_id ?? row);
      const shown = new Map(workspace.filteredItems.map((item) => [item.asset_id, item]));
      const at = new Map(library.map((row, index) => [row.asset_id, index]));
      const end = workspace.browserHasMore ? Math.min(...[...shown.keys()].map((id) => at.get(id) ?? Infinity)) : -1;
      const isWrong = (id) => (shown.has(id) ? what === "collectRejected" && shown.get(id).app_flag !== -1 : at.get(id) > end);
      if (what !== "collectRejected" || filters.flag !== "pick") wrong.push(...ids.filter(isWrong).map((id) => `${what} ${id}`));
      if (named && ids.join() !== named.join()) wrong.push(`not what the list was: ${named}, ${ids}`);
      done.push(ids.length > 0);
    }, () => {});
    await settle();
  };
  const counts = (place, filters) => (name) => view(place).filter((row) => passes({ ...filters, name_contains: [name] })(row)).length;
  let untold = []; // changes the window hears of later
  let dropped = [];
  // What was dropped from a text that a jump was made from: it is dropped
  // still if that text comes back before another one was looked up.
  const left = {};
  const save = async () => {
    const [text, base] = [workspace.query.trim(), made.find((row) => row.collection_id === workspace.activeSmartCollectionId)?.rules];
    const [place, offs, before] = [{ filters: workspace.filters, base }, [dropped, [...dropped, ...(left[text] || [])]], made.length];
    if (!text || workspace.savingSmartCollection) return;
    api.createCollection.mockImplementationOnce(async (name, kind, rules) => {
      // Of a list, all that names no more than a pick now, and nothing else.
      const names = (text.match(/\d+/g) || []);
      const of = counts(place, rules.filters.rating_min ? { rating_min: 4 } : {});
      if (names.length && !untold.length) {
        const expected = offs.map((off) => names.filter((number) => !off.includes(number) && of(number) <= LIMIT).join());
        if (!expected.includes((rules.filters.name_contains || []).join())) wrong.push(`saved ${rules.filters.name_contains} for ${expected[0]}`);
        kept.push(1);
      }
      made.push({ collection_id: `made${made.length}`, name, kind, rules: structuredClone(rules) });
      return made.at(-1);
    });
    await act(async () => { workspace.saveSmartCollection("x").then(() => { if (made.length === before) wrong.push("said to be saved"); }, () => {}).finally(() => api.createCollection.mockReset()); });
  };
  const things = {
    type: () => { const text = one(["1723 1746", "四星 1723 1746", "1723 1754", "cat", "四星 cat", "IMG", ""]); if (text !== workspace.query) dropped = []; return type(text); },
    filter: async () => { act(() => workspace.setFilters(one([{}, { rating_min: 4 }, { flag: "pick" }, { flag: "reject" }]))); await settle(); },
    refuse: async () => { refused = roll(3); },
    typeAndGo: async () => { const text = one(["1723 1746", "cat", "IMG"]); if (text !== workspace.query) { left[workspace.query] = [...(left[workspace.query] || []), ...dropped]; dropped = []; } act(() => workspace.setQuery(text)); await settle(20); await things.reveal(); },
    rate: () => act(async () => { void workspace.setAssetRating([one(library).asset_id], one([0, 4])); }),
    flag: () => act(async () => { void workspace.setAssetFlag([one(library).asset_id], one(["reject", "none"])); }),
    remove: () => (library.length > 2 ? act(async () => { void remove(one(library).asset_id); }) : settle()),
    came: async () => { const next = fresh(); library.push(next); await tell({ scope: "assets", reason: "agent", ids: [next.asset_id] }); },
    changedByAgent: async () => {
      const { asset_id: id } = one(library);
      library = library.map((row) => (row.asset_id === id ? { ...row, ...one([{ app_flag: 0 }, { app_flag: -1 }, { app_rating: 4 }, { app_rating: 0 }]) } : row));
      untold.push({ scope: "assets", reason: "agent", ids: [id] });
    },
    toldOfLater: async () => { const [next, ...rest] = untold; untold = rest; if (next) await tell(next); },
    imported: async () => { library.push(fresh()); await act(async () => { void workspace.refreshAll({ preserveView: true }); }); await tell(INDEXED); },
    indexed: () => tell(INDEXED),
    library: async () => { act(() => workspace.setStatusFilter("all")); await settle(); },
    reveal: () => act(async () => { void workspace.revealAsset(one(library).asset_id); }),
    show: () => act(async () => { void workspace.revealAssets([one(library).asset_id]); }),
    enter: async () => { act(() => workspace.searchNow()); await settle(); },
    // (While it is pending, the strip's buttons are disabled.)
    dropName: () => act(async () => { if (workspace.searchPending) return; const name = workspace.found?.list?.keywords[0]?.keyword; if (name) { dropped = [...dropped, name]; workspace.dropName(name); } }),
    dropRating: () => act(async () => { if (workspace.searchPending) return; const [condition] = workspace.found?.conditions || []; if (condition) workspace.dropCondition(condition); }),
    save,
    rejected: () => collect("collectRejected"),
    listed: () => (workspace.found?.list ? collect("collectListed") : settle()),
    view: () => collect("collectView"),
    wait: () => settle(one([0, 100, 1600])),
    more: () => act(async () => { void workspace.loadMoreBrowser(); }),
    quiet: () => landAll(),
  };
  const often = ["rejected", "listed", "view", "quiet", "quiet", "quiet", "quiet", "type", "type", "rate", "flag", "save", "toldOfLater", ...(seed % 5 === 2 ? ["more", "more", "remove", "remove", "reveal"] : [])];
  for (let step = 0; step < 40; step += 1) {
    const what = one([...Object.keys(things), ...often]);
    log.push(what);
    await things[what]();
    for (let landing = roll(4); landing && waiting.length; landing -= 1) {
      const index = roll(waiting.length);
      const how = waiting[index].method === "find" && roll(5) === 0 ? "fail" : "land";
      log.push(`${how} ${await land(index, how)}`);
    }
  }
  held = false;
  refused = 0;
  await landAll();
  while (untold.length) await things.toldOfLater();
  await settle(3000);
  await landAll();
  if (workspace.found?.failed || workspace.found?.stale) { act(() => workspace.searchNow()); await settle(); }
  expect(wrong, log.join(", ")).toEqual([]);
  // And when it is quiet, everything agrees: the grid, the list, what is saved.
  const text = workspace.query.trim();
  const { found } = workspace;
  const base = made.find((row) => row.collection_id === workspace.activeSmartCollectionId)?.rules;
  const place = { filters: workspace.filters, base };
  const search = text ? answerTo({ text, place, ignore: JSON.parse(found.key).ignore }) : "";
  const ids = (options) => view({ ...options, search }).map((row) => row.asset_id).sort();
  while (workspace.browserHasMore) await act(() => workspace.loadMoreBrowser());
  expect(grid(), log.join(", ")).toEqual(ids(place));
  const marks = (rows) => rows.map((row) => [row.asset_id, row.app_rating, row.app_flag].join(" ")).sort();
  expect(marks(workspace.filteredItems), log.join(", ")).toEqual(marks(view({ ...place, search })));
  expect(workspace.searchPending).toBe(false);
  if (found?.list) expect(found.list.keywords.map((row) => row.count)).toEqual(search.list.keywords.map((row) => row.count));
  // At once, or at the second try.
  const collected = async (what) => {
    await reject(workspace[what]());
    await settle();
    while (workspace.browserHasMore) await act(() => workspace.loadMoreBrowser());
    return (await workspace[what]()).map((row) => row.asset_id ?? row).sort();
  };
  expect(await collected("collectView"), log.join(", ")).toEqual(ids(place));
  if (found?.list) expect(await collected("collectListed")).toEqual(ids(place));
  expect(await collected("collectRejected")).toEqual(ids({ ...place, filters: { ...place.filters, flag: "reject" } }));
});
