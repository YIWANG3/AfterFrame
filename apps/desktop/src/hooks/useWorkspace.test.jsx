// The grid's reads against the view on screen: the whole hook over a stand-in
// for the sidecar, with an answer held while the user zooms out to the contact
// sheet, which needs every photo at once and asks for no further pages.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import api from "../api";
import useWorkspace from "./useWorkspace";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../api", () => {
  const nothing = async () => null;
  const none = () => () => {};
  return {
    default: {
      capabilities: {}, has: () => false, can: () => true,
      getInfo: async () => ({ catalogPath: "/library.afcatalog" }),
      getCatalogRoots: async () => [], listCollections: async () => [],
      getFacetValues: async () => ({}), getAssetDetailById: nothing,
      getActiveJobs: async () => [], getImportStatus: async (jobId) => ({ jobId, status: "succeeded" }),
      getVerifyStatus: async () => ({ status: "succeeded" }),
      getPreviewSettings: nothing, onCatalogChanged: none, onMenuAction: none,
      pickCatalog: nothing, switchCatalog: async () => ({ importJobId: null }),
      getSummary: nothing, browseImages: nothing, locateImageAsset: async () => ({ index: 399 }),
    },
  };
});

let root;
let workspace;
let library; // how many photos the catalog holds
const reads = [];
const pushToast = vi.fn();
let catalogChanged; // main's word that the catalog changed
function Host({ dense = false }) {
  workspace = useWorkspace({ dense, pushToast });
  return null;
}
const show = (props) => act(async () => root.render(<Host {...props} />));
const cards = () => workspace.filteredItems.length;
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

// The next answer of `method`, once `release` is called: as it was when asked.
function hold(method) {
  const answer = api[method].getMockImplementation?.() ?? api[method];
  let release;
  const asked = vi.fn();
  vi.spyOn(api, method).mockImplementationOnce(async (...args) => {
    asked();
    const result = await answer(...args);
    await new Promise((resolve) => { release = resolve; });
    return result;
  });
  return { asked, release: () => act(async () => { release(); await vi.advanceTimersByTimeAsync(0); }) };
}

beforeEach(async () => {
  vi.useFakeTimers();
  const events = { addEventListener() {}, removeEventListener() {} };
  const heard = new EventTarget();
  const documentElement = { dataset: {}, style: { setProperty() {} } };
  const document = { ...events, nodeType: 9, hidden: false, documentElement };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", {
    addEventListener: (type, listener) => heard.addEventListener(type, listener), removeEventListener: (type, listener) => heard.removeEventListener(type, listener),
    document, dispatchEvent: vi.fn((event) => heard.dispatchEvent(event)), HTMLIFrameElement: class {}, matchMedia: () => ({ ...events, matches: true }),
    setTimeout: (...args) => setTimeout(...args),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  library = 400;
  reads.length = 0;
  pushToast.mockClear();
  vi.spyOn(api, "getSummary").mockImplementation(async () => ({ browse_assets: library }));
  vi.spyOn(api, "onCatalogChanged").mockImplementation((listener) => { catalogChanged = listener; return () => {}; });
  vi.spyOn(api, "browseImages").mockImplementation(async ({ offset = 0, limit, ids }) => {
    reads.push({ offset, limit, ids });
    const all = Array.from({ length: library }, (_, index) => ({ asset_id: `photo-${library - index}` }));
    if (ids) return all.filter((row) => ids.includes(row.asset_id));
    return limit < 0 ? all : all.slice(offset, offset + limit);
  });
  root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
  await show();
  await settle();
  expect(cards()).toBe(180);
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

for (const [jobType, status] of [["import", "getImportStatus"], ["verify", "getVerifyStatus"]]) {
  it(`shows the whole sheet when the zoom out comes while the window asks how a job (${jobType}) went`, async () => {
    const answer = hold(status);
    act(() => workspace.pokeJobs({ jobId: "job", jobType }));
    await settle(300);
    expect(answer.asked).toHaveBeenCalledTimes(1);
    await show({ dense: true });
    await answer.release();
    expect(workspace.lastFinishedJob.jobId).toBe("job");
    expect(cards()).toBe(400);
  });
}

it("shows the whole sheet when the zoom out comes while an import's refresh asks for the counts", async () => {
  vi.spyOn(api, "getActiveJobs").mockResolvedValue([{ jobId: "job", jobType: "import", running: true }]);
  act(() => workspace.pokeJobs({ jobId: "job", jobType: "import" }));
  await settle(300);
  library = 405;
  const answer = hold("getSummary");
  await settle(4000);
  expect(answer.asked).toHaveBeenCalledTimes(1);
  await show({ dense: true });
  const before = reads.length;
  await answer.release();
  expect(reads.length).toBeGreaterThan(before);
  expect(cards()).toBe(405);
});

it("shows the whole sheet when the zoom out comes while a refresh waits for a photo to be revealed", async () => {
  const answer = hold("locateImageAsset");
  act(() => {
    void workspace.revealAsset("photo-1");
    void workspace.refreshAll({ preserveView: true });
  });
  await settle();
  expect(answer.asked).toHaveBeenCalledTimes(1);
  await show({ dense: true });
  const before = reads.length;
  await answer.release();
  expect(reads.length).toBeGreaterThan(before);
  expect(cards()).toBe(400);
});

it("shows the whole sheet when the zoom out comes while a refresh of a library of one page brings more", async () => {
  library = 100;
  await act(() => workspace.refreshAll());
  expect(cards()).toBe(100);
  library = 400;
  const answer = hold("browseImages");
  let refreshed;
  act(() => { refreshed = workspace.refreshAll({ preserveView: true }); });
  await settle();
  expect(answer.asked).toHaveBeenCalledTimes(1);
  await show({ dense: true });
  await answer.release();
  await act(() => refreshed);
  expect(cards()).toBe(400);
});

// An agent shows photos (MCP show_in_app).
const reveal = async (...ids) => {
  let result;
  await act(async () => { result = await workspace.revealAssets(ids); });
  return result;
};

it("keeps every photo in the open sheet when an agent shows one, however far down", async () => {
  library = 3000;
  await show({ dense: true });
  expect(cards()).toBe(3000);
  expect(await reveal("photo-1", "gone")).toEqual({ found: ["photo-1"], missing: ["gone"] });
  expect(cards()).toBe(3000);
  expect(workspace.selectedAssetId).toBe("photo-1");
});

it("shows an agent's photo in the whole library from a sheet of another place still on its way", async () => {
  await show({ dense: true });
  const place = hold("browseImages");
  act(() => workspace.browseTo({ status: "rated" }));
  await settle();
  expect(place.asked).toHaveBeenCalledTimes(1);
  const answer = hold("browseImages");
  let result;
  act(() => { void workspace.revealAssets(["photo-300"]).then((value) => { result = value; }); });
  await settle();
  expect(answer.asked).toHaveBeenCalledTimes(1);
  await answer.release();
  await place.release();
  expect(result).toEqual({ found: ["photo-300"], missing: [] });
  expect(workspace.status).toBe("all");
  expect(cards()).toBe(400);
  expect(workspace.selectedAssetId).toBe("photo-300");
});

for (const [size, loaded] of [["more than a page", 400], ["one page, and has grown", 100]]) {
  it(`shows the whole sheet on an agent's photo when the zoom out comes meanwhile (a library of ${size})`, async () => {
    library = loaded;
    await act(() => workspace.refreshAll());
    library = 400;
    const answer = hold("browseImages");
    let result;
    act(() => { void workspace.revealAssets(["photo-390"]).then((value) => { result = value; }); });
    await settle();
    expect(answer.asked).toHaveBeenCalledTimes(1);
    await show({ dense: true });
    await answer.release();
    expect(result).toEqual({ found: ["photo-390"], missing: [] });
    expect(cards()).toBe(400);
    expect(workspace.selectedAssetId).toBe("photo-390");
  });
}

it("leaves the photo the user picked while an agent's photo was on its way, in the sheet opened meanwhile", async () => {
  const answer = hold("browseImages");
  act(() => { void workspace.revealAssets(["photo-390"]); });
  await settle();
  await show({ dense: true });
  act(() => workspace.setSelectedAssetId("photo-380"));
  await answer.release();
  expect(cards()).toBe(400);
  expect(workspace.selectedAssetId).toBe("photo-380");
});

// File > Open Catalog… and the welcome page's button.
describe("opening a catalog the user picks", () => {
  const open = (picked) => {
    vi.spyOn(api, "pickCatalog").mockResolvedValueOnce(picked);
    return act(async () => { await workspace.openCatalog(); await vi.advanceTimersByTimeAsync(0); });
  };

  it("does nothing when the picker is cancelled", async () => {
    const switched = vi.spyOn(api, "switchCatalog");
    await open(null);
    expect(switched).not.toHaveBeenCalled();
    expect(pushToast).not.toHaveBeenCalled();
    expect(cards()).toBe(180);
  });

  it("says when it is refused, and keeps the photos of the open one", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(api, "switchCatalog").mockRejectedValueOnce(new Error("Catalog unavailable"));
    await open("/Photos");
    expect(pushToast.mock.calls).toEqual([[expect.objectContaining({ title: "setup.catalogFailed", tone: "error" })]]);
    expect(cards()).toBe(180);
  });

  it("says nothing of one that another is opened over: main gives up its answers", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let giveUp;
    vi.spyOn(api, "getInfo").mockImplementationOnce(() => new Promise((_answer, reject) => { giveUp = reject; }));
    vi.spyOn(api, "pickCatalog").mockResolvedValueOnce("/a.afcatalog");
    let first;
    await act(async () => { first = workspace.openCatalog(); await vi.advanceTimersByTimeAsync(0); });
    vi.spyOn(api, "switchCatalog").mockImplementationOnce(async () => {
      giveUp(new Error("Error invoking remote method 'workspace:info': Error: catalog switched or reset while command was in flight: summary"));
      await first;
      return { importJobId: null };
    });
    await open("/b.afcatalog");
    expect(pushToast).not.toHaveBeenCalled();
    expect(cards()).toBe(180);
  });
});

// The search box's text, over a stand-in for the search (find.py).
describe("searching", () => {
  let questions; // [{ text, place, ignore, answer, fail }]
  let browses;
  const EMPTY = { filters: [], conditions: [], ids: [], alike: [], weaker: [], pictures: "used" };
  const asked = () => questions.map(({ text }) => text);
  const type = async (text, wait = 250) => { act(() => workspace.setQuery(text)); await settle(wait); };
  const answer = async (index, patch) => { await act(async () => questions.at(index).answer({ words: questions.at(index).text, ...EMPTY, ...patch })); await settle(); };

  beforeEach(async () => {
    questions = [];
    browses = [];
    vi.spyOn(api, "has").mockImplementation((name) => name === "find");
    api.find = vi.fn((question) => new Promise((resolve, reject) => { questions.push({ ...question, answer: resolve, fail: reject }); }));
    api.browseImages.mockImplementation(async (options) => {
      browses.push(options);
      return [{ asset_id: "b", stem: "sea" }, { asset_id: "a", stem: "sky" }];
    });
    await act(() => workspace.refreshAll());
    browses.length = 0;
  });
  afterEach(() => { for (const name of ["find", "createCollection", "collectionAddItems"]) delete api[name]; });

  it("draws the grid once for a question, when it is answered, the best first", async () => {
    await type("sea 2025");
    expect(questions[0]).toMatchObject({ text: "sea 2025", place: { status: "all" }, ignore: [], box: true });
    expect(browses).toEqual([]);
    expect(workspace).toMatchObject({ searchPending: true, found: null });
    expect(cards()).toBe(2); // what was there stays
    await answer(0, { words: "sea", ids: ["b"], filters: [{ date_from: "2025-01-01" }], conditions: [{ kind: "date", label: "2025" }] });
    expect(browses).toHaveLength(1);
    expect(browses[0]).toMatchObject({ search: { words: "sea", ids: ["b"], filters: [{ date_from: "2025-01-01" }] }, sort: "relevance" });
    expect(workspace).toMatchObject({ searchPending: false, searchSettled: true, sort: "relevance", librarySort: "imported-desc", gallerySort: "similar" });
    expect(workspace.found.conditions).toEqual([{ kind: "date", label: "2025" }]);
  });

  it("asks at once on Enter, and never for a text that was typed over", async () => {
    await type("s", 100);
    await type("sea", 0);
    act(() => workspace.searchNow());
    await settle();
    expect(asked()).toEqual(["sea"]);
    await type("sea at night");
    await answer(0, { ids: ["old"] });
    expect(browses).toEqual([]);
    await answer(1, { ids: ["new"] });
    expect(browses.map(({ search }) => search.ids)).toEqual([["new"]]);
  });

  it("asks again in another place and without a condition taken off, and keeps an order picked for it", async () => {
    await type("sea 2025");
    await answer(0, { words: "sea", ids: ["b"], conditions: [{ kind: "date", label: "2025" }] });
    act(() => workspace.setSort("captured-asc"));
    await settle();
    expect(questions).toHaveLength(1);
    expect(browses.at(-1).sort).toBe("captured-asc");
    act(() => workspace.dropCondition({ kind: "date", label: "2025" }));
    await settle();
    expect(questions[1]).toMatchObject({ text: "sea 2025", ignore: ["date"] });
    await answer(1, { ids: ["c"] });
    act(() => workspace.setFilters({ camera: "X" }));
    await settle();
    expect(questions[2]).toMatchObject({ ignore: ["date"], place: { filters: { camera: "X" } } });
    await answer(2, { ids: ["d"] });
    expect(browses.at(-1)).toMatchObject({ sort: "captured-asc", filters: { camera: "X" }, search: { ids: ["d"] } });
    act(() => workspace.setQuery(""));
    await settle();
    expect(workspace).toMatchObject({ found: null, sort: "imported-desc", searching: false });
    expect(browses.at(-1)).toMatchObject({ search: undefined, sort: "imported-desc" });
  });

  it("asks again when new photos were compared, and lands only what is different", async () => {
    const compared = async () => { act(() => { window.dispatchEvent(new Event("semantic:changed")); }); await settle(); };
    await type("sea");
    await answer(0, { ids: ["a"], alike: ["a"], weaker: ["c"] });
    act(() => workspace.showWeaker());
    await settle();
    const before = browses.length;
    await compared();
    await answer(1, { ids: ["a"], alike: ["a"], weaker: ["c"] });
    expect(browses).toHaveLength(before);
    await compared();
    await answer(2, { ids: ["a", "b"], alike: ["a", "b"], weaker: ["c"] });
    expect(browses.at(-1).search.ids).toEqual(["a", "b", "c"]);
    // The same photos in the same order, one of them for its words alone now.
    await compared();
    await answer(3, { ids: ["a", "b"], alike: ["a"], weaker: ["c"] });
    expect(browses.at(-1).search).toMatchObject({ ids: ["a", "b", "c"], alike: ["a", "c"] });
    expect(browses).toHaveLength(before + 2);
    // Failed, it leaves what is there; and words alone have nothing to do with it.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await compared();
    await act(async () => questions[4].fail(new Error("busy")));
    await settle();
    expect(browses).toHaveLength(before + 2);
    await type("DSC_1");
    await answer(5, { pictures: "unused" });
    await compared();
    expect(questions).toHaveLength(6);
  });

  it("trusts the photos of a question put in other words", async () => {
    await type("sea");
    await answer(0, { ids: ["b", "a"] });
    expect(browses).toHaveLength(1);
    await type("find sea");
    await answer(1, { words: "sea", ids: ["b", "a"] });
    // Nothing to browse again; and "find" is no word a card has to have.
    expect(browses).toHaveLength(1);
    expect(cards()).toBe(2);
    expect(workspace).toMatchObject({ searchPending: false, searchSettled: true });
  });

  it("takes one of two people off", async () => {
    await type("Ann and Mimi");
    await answer(0, { words: "", conditions: [{ kind: "person", label: "Ann" }, { kind: "person", label: "Mimi" }] });
    act(() => workspace.dropCondition({ kind: "person", label: "Mimi" }));
    await settle();
    expect(questions[1]).toMatchObject({ text: "Ann and Mimi", ignore: ["person:Mimi"] });
  });

  it("makes a folder of a smart collection from the whole library, however many photos wait for the text index", async () => {
    api.createCollection = async () => ({ collection_id: "f" });
    api.collectionAddItems = vi.fn(async () => ({}));
    const rules = { version: 1, search: "sea" };
    await act(() => workspace.snapshotSmartCollection({ rules }, "Sea"));
    expect(browses[0]).toMatchObject({ base: rules, complete: true });
    expect(api.collectionAddItems).toHaveBeenCalledWith("f", ["b", "a"]);
  });

  it("reads the counts again once the text index is complete, and the photos if words narrow them", async () => {
    const collections = vi.spyOn(api, "listCollections");
    await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
    await settle();
    expect(collections).toHaveBeenCalledTimes(1);
    expect(browses).toEqual([]);
    await type("sea");
    await answer(0, { words: "sea", ids: ["b"], alike: [] });
    browses.length = 0;
    // The question itself again: which photos are found by their look can
    // depend on a word (the number of a file) that was not in yet.
    await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
    await settle();
    expect(asked()).toEqual(["sea", "sea"]);
    expect(browses).toEqual([]);
    await answer(1, { words: "sea", ids: ["b", "a"], alike: ["a"] });
    expect(browses).toHaveLength(1);
    expect(browses[0].search).toMatchObject({ words: "sea", ids: ["b", "a"], alike: ["a"] });
    // The same answer: the photos that have the words are read again all the same.
    await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
    await settle();
    await answer(2, { words: "sea", ids: ["b", "a"], alike: ["a"] });
    expect(browses).toHaveLength(2);
    expect(browses[1].search).toEqual(browses[0].search);
  });

  it("keeps no search it could not read: not as a new collection, nor over an old one", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    api.createCollection = vi.fn(async () => ({ collection_id: "s" }));
    api.updateCollection = vi.fn(async () => ({}));
    const listed = vi.spyOn(api, "listCollections").mockResolvedValue([{ collection_id: "s", kind: "smart", rules: { status: "all", search: "sea" } }]);
    const saves = [() => workspace.saveSmartCollection("Sea"), () => workspace.updateSmartCollectionRules("s")];
    const fail = async (index) => { await act(async () => questions.at(index).fail(new Error("unavailable"))); await settle(); };
    // The first question failed, and so does the one that saving asks.
    await type("sea 2025");
    await fail(0);
    for (const save of saves) {
      const before = questions.length;
      const refused = expect(save()).rejects.toThrow(/searchNotRead/);
      await settle();
      expect(questions).toHaveLength(before + 1);
      await fail(-1);
      await refused;
    }
    // Still waiting for the first one when saving asks, and fails.
    await type("sea 2024");
    await settle(1500);
    const refused = expect(saves[0]()).rejects.toThrow(/searchNotRead/);
    await settle();
    await fail(-1);
    await refused;
    expect(api.createCollection).not.toHaveBeenCalled();
    expect(api.updateCollection).not.toHaveBeenCalled();
    // Tried again when it can be read.
    let saving;
    act(() => { saving = workspace.saveSmartCollection("Sea"); });
    await settle();
    await answer(-1, { words: "sea", filters: [{ date_from: "2024-01-01" }] });
    await act(() => saving);
    expect(api.createCollection).toHaveBeenCalledWith("Sea", "smart", { status: "all", search: "sea", filters: { date_from: "2024-01-01" } });
    listed.mockRestore();
    delete api.updateCollection;
  });

  it("saves a slow search as what it is read as, not as its text", async () => {
    const saved = vi.fn(async () => ({ collection_id: "s" }));
    api.createCollection = saved;
    vi.spyOn(api, "listCollections").mockResolvedValue([{ collection_id: "s", kind: "smart", rules: { status: "all", search: "sea" } }]);
    await type("sea 2025");
    await settle(1500);
    expect(browses[0].search).toBe("sea 2025");
    let saving;
    act(() => { saving = workspace.saveSmartCollection("Sea"); });
    await settle();
    expect(saved).not.toHaveBeenCalled();
    await answer(1, { words: "sea", filters: [{ date_from: "2025-01-01" }] });
    await act(() => saving);
    expect(saved).toHaveBeenCalledWith("Sea", "smart", { status: "all", search: "sea", filters: { date_from: "2025-01-01" } });
    delete api.createCollection;
  });

  // Typed or pasted and saved at once, inside or right after the pause that
  // the box waits for.
  it.each([0, 249, 251])("saves what was typed last, %i ms later", async (wait) => {
    api.createCollection = vi.fn(async () => ({ collection_id: "s" }));
    vi.spyOn(api, "listCollections").mockResolvedValue([{ collection_id: "s", kind: "smart", rules: { status: "all", search: "x" } }]);
    await type("cat");
    await answer(0, { ids: ["a"] });
    await type("2025年 四星 猫", wait);
    let saving;
    act(() => { saving = workspace.saveSmartCollection("X"); });
    await settle();
    expect(new Set(asked())).toEqual(new Set(["cat", "2025年 四星 猫"]));
    for (let index = 1; index < questions.length; index += 1) await answer(index, { words: "猫", filters: [{ rating_min: 4 }] });
    await act(() => saving);
    expect(api.createCollection.mock.calls).toEqual([["X", "smart", { status: "all", search: "猫", filters: { rating_min: 4 } }]]);
  });

  it.each([0, 249, 251])("saves the list that was pasted last, %i ms later", async (wait) => {
    api.createCollection = vi.fn(async () => ({ collection_id: "s" }));
    api.findByKeywords = vi.fn(async ({ keywords }) => ({ limit: 9, keywords: keywords.map((keyword) => ({ keyword, count: 1, matches: [] })) }));
    vi.spyOn(api, "listCollections").mockResolvedValue([{ collection_id: "s", kind: "smart", rules: { status: "all", search: "x" } }]);
    await type("cat");
    await answer(0, { ids: ["a"] });
    await type("1723 1746", wait);
    await act(() => workspace.saveSmartCollection("X"));
    expect(api.createCollection.mock.calls).toEqual([["X", "smart", { status: "all", search: "", filters: { name_contains: ["1723", "1746"] } }]]);
    delete api.findByKeywords;
  });

  describe("with a list still being looked up", () => {
    const smart = { collection_id: "s", kind: "smart", rules: { status: "all", search: "sea", filters: {} } };
    const listed = { limit: 9, keywords: [{ keyword: "1723", count: 1, matches: [] }, { keyword: "1746", count: 0, matches: [] }] };
    const pick = { status: "all", search: "", filters: { name_contains: "1723" } };
    let lookups; // [{ keywords, answer, fail }]
    beforeEach(async () => {
      lookups = [];
      api.findByKeywords = vi.fn((asked) => new Promise((resolve, reject) => { lookups.push({ ...asked, answer: resolve, fail: reject }); }));
      api.createCollection = vi.fn(async () => smart);
      api.updateCollection = vi.fn(async () => ({}));
      vi.spyOn(api, "listCollections").mockResolvedValue([smart]);
      act(() => workspace.editSmartCollection(smart));
      await settle();
    });
    afterEach(() => { for (const name of ["findByKeywords", "updateCollection"]) delete api[name]; });
    const answerAll = async (found = listed) => {
      for (let index = 0; index < lookups.length && index < 20; index += 1) {
        await act(async () => lookups[index].answer(found));
        await settle();
      }
    };

    it.each([
      ["over an old one", () => workspace.updateSmartCollectionRules("s"), () => api.updateCollection.mock.calls, [["s", { rules: pick }]]],
      ["as a new one", () => workspace.saveSmartCollection("X"), () => api.createCollection.mock.calls, [["X", "smart", pick]]],
    ])("saves what was in the box at the click, not what is typed after it: %s", async (_how, save, written, expected) => {
      await type("1723 1746", 0);
      let saving;
      act(() => { saving = save(); });
      await type("dog");
      await answerAll();
      await act(() => saving);
      expect(written()).toEqual(expected);
      expect(lookups).toHaveLength(1);
    });

    it("saves once for two clicks, and asks no more than it has to", async () => {
      await type("1723 1746", 0);
      let saving;
      act(() => { saving = Promise.all([workspace.updateSmartCollectionRules("s"), workspace.updateSmartCollectionRules("s"), workspace.collectView()]); });
      expect(workspace.savingSmartCollection).toBe(true);
      await type("dog");
      await answerAll();
      await act(() => saving);
      expect(api.updateCollection.mock.calls).toEqual([["s", { rules: pick }]]);
      expect(lookups).toHaveLength(2);
      expect(workspace.savingSmartCollection).toBe(false);
    });

    it("keeps nothing, and acts on nothing, when the list could not be looked up", async () => {
      await type("cat");
      await type("1723 1746");
      browses.length = 0;
      const fail = async (index) => { await act(async () => lookups.at(index).fail(new Error("busy"))); await settle(); };
      await fail(0);
      // What was typed is there, and so are the photos: nothing else is shown for the list.
      expect([workspace.query, browses.length, workspace.list]).toEqual(["1723 1746", 0, null]);
      for (const act of [() => workspace.updateSmartCollectionRules("s"), () => workspace.saveSmartCollection("X"), () => workspace.collectView()]) {
        const refused = expect(act()).rejects.toThrow(/listNotRead/);
        await settle();
        await fail(-1);
        await refused;
      }
      expect([api.updateCollection.mock.calls, api.createCollection.mock.calls, browses]).toEqual([[], [], []]);
      act(() => workspace.searchNow());
      await act(async () => lookups.at(-1).answer({ limit: 9, keywords: listed.keywords.map((entry) => ({ ...entry, count: 0 })) }));
      await settle();
      // Looked up, and there is none of them: that is an answer.
      expect(browses.at(-1).filters).toEqual({ name_contains: ["1723", "1746"] });
      await act(() => workspace.updateSmartCollectionRules("s"));
      expect(api.updateCollection).toHaveBeenCalledWith("s", { rules: { ...pick, filters: { name_contains: ["1723", "1746"] } } });
    });

    it("takes the numbers for one photo's name where there is a photo called that", async () => {
      await type("IMG 1234 5678.jpg");
      await answerAll({ limit: 9, keywords: [{ keyword: "1234", count: 2, matches: [{ asset_id: "a", file_name: "IMG 1234 5678.JPG" }] }, { keyword: "5678", count: 1, matches: [] }] });
      expect(workspace.list).toBe(null);
      expect(browses.at(-1).search).toBe("IMG 1234 5678.jpg");
      // Called a list by the user, it is one.
      act(() => workspace.findAsList());
      await act(async () => lookups.at(-1).answer({ limit: 9, keywords: [{ keyword: "1234", count: 1, matches: [{ asset_id: "a", file_name: "IMG 1234 5678.jpg" }] }] }));
      expect(workspace.list.keywords).toHaveLength(1);
    });
  });

  it("does not act on photos nobody has seen when what was typed last could not be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await type("sea");
    await answer(0, { ids: ["a"] });
    await type("四星 sky", 0);
    const refused = expect(workspace.collectView()).rejects.toThrow(/searchNotRead/);
    await settle();
    const fail = () => act(async () => { for (const question of questions.slice(1)) question.fail(new Error("busy")); });
    await fail();
    await refused;
    // The grid makes do with the words: those photos are on screen.
    await settle(250);
    await fail();
    await settle();
    await expect(workspace.collectView()).resolves.toHaveLength(2);
  });

  it.each([0, 249, 251])("saves the text of a smart collection as it was typed last, %i ms later", async (wait) => {
    api.updateCollection = vi.fn(async () => ({}));
    const collection = { collection_id: "s", kind: "smart", rules: { status: "all", search: "sea", filters: {} } };
    vi.spyOn(api, "listCollections").mockResolvedValue([collection]);
    act(() => workspace.editSmartCollection(collection));
    await settle();
    await type("cat");
    await type("cats 2025年", wait);
    await act(() => workspace.updateSmartCollectionRules("s"));
    // Words, as they are written: nothing is read out of them here.
    expect(api.updateCollection).toHaveBeenCalledWith("s", { rules: { status: "all", search: "cats 2025年", filters: {} } });
    expect(questions).toEqual([]);
    delete api.updateCollection;
  });

  it("asks again for what changed before there was an answer, once", async () => {
    await type("7153 cat");
    await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
    await settle(600);
    expect(questions).toHaveLength(1); // the grid waits for the answer
    expect(browses).toEqual([]);
    await answer(0, { partial: true });
    expect(questions).toHaveLength(2);
    // Still not all of it: nobody asks on and on. The next change is told of.
    await answer(1, { partial: true });
    await settle(5000);
    expect(questions).toHaveLength(2);
    browses.length = 0;
    await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
    await settle();
    await answer(2, { partial: false });
    // Complete, with no other photos: those that have the words are read again.
    expect(workspace.found.partial).toBe(false);
    expect(browses).toHaveLength(1);
    await act(() => { window.dispatchEvent(new Event("semantic:changed")); });
    await settle();
    await answer(3, { partial: false, ids: ["a"], alike: ["a"] });
    expect(browses.at(-1).search.ids).toEqual(["a"]);
    // And so for a model that came while it was asked.
    await type("dog");
    act(() => { window.dispatchEvent(new Event("semantic:changed")); });
    await answer(4, { pictures: "missing" });
    await answer(5, { ids: ["b"], alike: ["b"] });
    expect(browses.at(-1).search.ids).toEqual(["b"]);
    expect(questions).toHaveLength(6);
  });

  it("keeps the last answer when an earlier one comes after it", async () => {
    await type("sea");
    await answer(0, { ids: ["a"], alike: ["a"] });
    await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
    await act(() => { window.dispatchEvent(new Event("semantic:changed")); });
    await settle();
    expect(questions).toHaveLength(3);
    await answer(2, { ids: ["a", "b", "c"], alike: ["a", "b", "c"] });
    await answer(1, { ids: ["a", "b"], alike: ["a", "b"] });
    expect(workspace.found.ids).toEqual(["a", "b", "c"]);
    expect(browses.at(-1).search.ids).toEqual(["a", "b", "c"]);
  });

  it("lands no answer of a search that was left and put again since", async () => {
    await type("cat");
    await answer(0, { ids: ["original"] });
    await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
    await settle();
    await type("dog");
    await answer(2, { ids: ["dog"] });
    await type("cat");
    await answer(3, { ids: ["latest"] });
    await answer(1, { ids: ["old"] });
    expect(workspace.found.ids).toEqual(["latest"]);
    expect(browses.at(-1).search.ids).toEqual(["latest"]);
  });

  it("leaves open what was opened while it was asked again", async () => {
    await type("sea");
    await answer(0, { ids: ["a"], alike: ["a"], weaker: ["c"] });
    await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
    await settle();
    act(() => workspace.showWeaker());
    await answer(1, { ids: ["a"], alike: [], weaker: ["c"] });
    expect(workspace.found.showWeaker).toBe(true);
    expect(browses.at(-1).search).toMatchObject({ ids: ["a", "c"], alike: ["c"] });
    // Another question starts anew.
    await type("sky");
    await answer(2, { ids: ["a"], weaker: ["c"] });
    expect(workspace.found.showWeaker).toBe(false);
  });

  it("shows the weaker ones too when asked", async () => {
    await type("sea");
    await answer(0, { ids: ["b"], weaker: ["c", "d"] });
    act(() => workspace.showWeaker());
    await settle();
    expect(browses.at(-1).search.ids).toEqual(["b", "c", "d"]);
    expect(questions).toHaveLength(1);
  });

  it("looks the words up alone when the search takes long or fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await type("sea");
    await settle(1500);
    expect(browses).toHaveLength(1);
    expect(browses[0].search).toBe("sea");
    await answer(0, { ids: ["b"] });
    expect(browses.at(-1).search).toMatchObject({ words: "sea", ids: ["b"] });
    await type("sky");
    await act(async () => questions[1].fail(new Error("no")));
    await settle();
    expect(browses.at(-1).search).toBe("sky");
  });

  // A version clicked before the search in the box was answered (e2e/06 on
  // CI): the answer landing meanwhile took the grid from the reveal, and the
  // search stayed with the version selected outside it.
  it("shows a photo outside the search although the search is answered meanwhile", async () => {
    await type("sea");
    api.browseImages.mockImplementation(async (options) => { browses.push(options); return [{ asset_id: "version" }]; });
    vi.spyOn(api, "locateImageAsset").mockImplementation(async ({ search }) => ({ index: search ? null : 0 }));
    act(() => { void workspace.revealAsset("version"); });
    await settle();
    await answer(0, { ids: ["b"] }); // the box's own question
    await answer(1, { ids: ["b"] }); // the reveal's
    expect(browses.map(({ search }) => search)).toEqual([undefined]);
    expect(workspace).toMatchObject({ query: "", found: null, revealAssetRequest: { assetId: "version" } });
  });

  it("keeps a search and its answer when the photo to show is in it", async () => {
    await type("sea");
    vi.spyOn(api, "locateImageAsset").mockImplementation(async () => ({ index: 1 }));
    act(() => { void workspace.revealAsset("a"); });
    await settle();
    await answer(0, { ids: ["b", "a"] });
    await answer(1, { ids: ["b", "a"] });
    expect(browses.map(({ search }) => search.ids)).toEqual([["b", "a"]]);
    expect(workspace).toMatchObject({ query: "sea", found: { ids: ["b", "a"] }, searchPending: false, revealAssetRequest: { assetId: "a" } });
  });

  it("reads every photo of the view by its answer, also when that is still out", async () => {
    await type("sea");
    let rows;
    act(() => { void workspace.collectView().then((value) => { rows = value; }); });
    await settle();
    expect(questions[1].box).toBe(false);
    await answer(1, { filters: [{ rating_min: 4 }] });
    expect(browses[0].search.filters).toEqual([{ rating_min: 4 }]);
    expect(rows).toHaveLength(2);
  });
});
