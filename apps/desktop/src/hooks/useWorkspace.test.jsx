// The grid's reads against the view on screen: the whole hook over a stand-in
// for the sidecar, with an answer held while the user zooms out to the contact
// sheet, which needs every photo at once and asks for no further pages.
import { act, useEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import api from "../api";
import useFilterDraft from "../components/filters/useFilterDraft";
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
      getPreviewSettings: nothing, onCatalogChanged: none, onMenuAction: none, onAgentRender: none,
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
const onPersonOpened = vi.fn();
function Host({ dense = false, startPlace = null }) {
  workspace = useWorkspace({ dense, pushToast, startPlace, onPersonOpened });
  return null;
}
const show = (props) => act(async () => root.render(<Host {...props} />));
const cards = () => workspace.filteredItems.length;
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

// What React's scheduler goes by, taken as it does: before the tests' clock.
const { setImmediate: immediate, performance: clock } = globalThis;
const nextTask = () => new Promise((resolve) => { immediate(resolve); });
// What answers do as they come, with nothing drawn.
const turns = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };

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
  return { asked, answer: () => release(), release: () => act(async () => { release(); await vi.advanceTimersByTimeAsync(0); }) };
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

it.each([["before", false], ["in", true]])("shows the whole sheet with a version clicked %s it while its place is on its way", async (_, dense) => {
  await show({ dense });
  const place = hold("browseImages");
  act(() => workspace.browseTo({ status: "rated" }));
  await settle();
  expect(place.asked).toHaveBeenCalledTimes(1);
  const locating = hold("locateImageAsset");
  act(() => { void workspace.revealAsset("photo-390"); });
  await settle();
  await show({ dense: true });
  await place.release();
  await settle();
  // Zoomed out since: the sheet has every photo at once, whatever the click waits for.
  if (!dense) expect(cards()).toBe(400);
  await locating.release();
  await settle();
  expect(cards()).toBe(400);
  expect(workspace).toMatchObject({ status: "rated", selectedAssetId: "photo-390", browserLoading: false });
});

it("shows the whole sheet of a place just opened, with a version clicked before it was drawn", async () => {
  library = 1000;
  await show({ dense: true });
  act(() => {
    workspace.browseTo({ status: "rated" });
    void workspace.revealAsset("photo-601"); // the 400th
  });
  await settle();
  expect(workspace).toMatchObject({ status: "rated", selectedAssetId: "photo-601", revealAssetRequest: { assetId: "photo-601" }, browserLoading: false });
  expect(cards()).toBe(1000);
});

it("reads a sheet once when a refresh waited for a version clicked as it opened", async () => {
  hold("browseImages");
  hold("browseImages");
  act(() => workspace.browseTo({ status: "rated" }));
  await show({ dense: true });
  vi.spyOn(api, "locateImageAsset").mockImplementation(async () => ({ index: 10 }));
  const page = hold("browseImages");
  act(() => {
    void workspace.revealAsset("photo-390");
    void workspace.refreshAll({ preserveView: true });
  });
  await settle();
  expect(page.asked).toHaveBeenCalledTimes(1);
  reads.length = 0;
  const sheet = hold("browseImages"); // out while the version's page is drawn
  await page.release();
  await settle();
  expect(sheet.asked).toHaveBeenCalledTimes(1);
  expect(reads.map(({ limit }) => limit)).toEqual([-1]);
  // Once: the next zoom out reads it, as any does.
  await show({ dense: false });
  await show({ dense: true });
  expect(reads.map(({ limit }) => limit)).toEqual([-1, -1]);
  await sheet.release();
  expect(cards()).toBe(400);
  expect(workspace).toMatchObject({ status: "rated", selectedAssetId: "photo-390" });
});

it("shows a version clicked in a sheet on its way when the zoom in comes meanwhile", async () => {
  await show({ dense: true });
  hold("browseImages");
  act(() => workspace.browseTo({ status: "rated" }));
  const locating = hold("locateImageAsset");
  act(() => { void workspace.revealAsset("photo-390"); });
  await settle();
  await show({ dense: false });
  await locating.release();
  await settle();
  expect(workspace).toMatchObject({ status: "rated", revealAssetRequest: { assetId: "photo-390" }, browserLoading: false });
});

it("reads the cards of a place when the zoom in comes while its sheet is on its way, which then fails", async () => {
  await show({ dense: true });
  const sheet = vi.fn();
  let fail;
  vi.spyOn(api, "browseImages").mockImplementationOnce(() => { sheet(); return new Promise((_, reject) => { fail = reject; }); });
  act(() => workspace.browseTo({ status: "rated" }));
  await settle();
  expect(sheet).toHaveBeenCalledTimes(1);
  await show({ dense: false });
  await act(async () => fail(new Error("busy")));
  await settle();
  expect(cards()).toBe(180);
});

it("reads the whole sheet on the next zoom out when the read of the one before fails", async () => {
  let fail;
  vi.spyOn(api, "browseImages").mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  await show({ dense: true });
  await show({ dense: false });
  await show({ dense: true });
  await act(async () => fail(new Error("busy")));
  await settle();
  expect(cards()).toBe(400);
});

it("reads the whole sheet at once on a zoom in and out again, whatever a version clicked in it waits for", async () => {
  const sheet = hold("browseImages");
  await show({ dense: true });
  expect(sheet.asked).toHaveBeenCalledTimes(1);
  const locating = hold("locateImageAsset");
  act(() => { void workspace.revealAsset("photo-1"); });
  await settle();
  expect(locating.asked).toHaveBeenCalledTimes(1);
  await show({ dense: false });
  await show({ dense: true });
  expect(cards()).toBe(400);
  await locating.release();
  await sheet.release();
  await settle();
  expect(cards()).toBe(400);
  expect(workspace).toMatchObject({ selectedAssetId: "photo-1", browserLoading: false });
});

it("reads the sheet once when a search is asked and cleared before it was drawn", async () => {
  const sheet = hold("browseImages");
  await show({ dense: true });
  act(() => workspace.setQuery("sea"));
  await settle(100);
  await act(async () => {
    vi.advanceTimersByTime(150);
    workspace.setQuery("");
  });
  await settle();
  expect(sheet.asked).toHaveBeenCalledTimes(1);
  expect(reads.map(({ limit }) => limit)).toEqual([180, -1]);
  await sheet.release();
  expect(cards()).toBe(400);
});

it("reads the whole sheet when a search asked as it was drawn is cleared before that is drawn", async () => {
  // The clock React goes by: drawing the sheet takes long, and so do its
  // effects, and React lets the user in after each.
  const start = clock.now();
  let took = 0;
  vi.spyOn(clock, "now").mockImplementation(() => start + took);
  let isDrawn = false;
  function Slow() {
    took += 10;
    isDrawn = true;
    useEffect(() => { took += 10; });
    return null;
  }
  act(() => workspace.setQuery("sea"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  root.render(<><Host dense /><Slow /></>);
  while (!isDrawn) await nextTask();
  vi.advanceTimersByTime(250); // the search is asked
  await nextTask(); // the sheet's effects run
  flushSync(() => workspace.setQuery(""));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await settle();
  expect(reads.map(({ limit }) => limit)).toEqual([180, -1]);
  expect(cards()).toBe(400);
});

it.each([["as it was drawn", true], ["drawn before", false]])("stays in a smart collection opened after a version was clicked in one with the same rules, %s", async (_, early) => {
  const open = (id) => workspace.openSmartCollection({ collection_id: id, rules: { status: "rated", filters: {} } });
  if (!early) act(() => open("a"));
  await settle();
  vi.spyOn(api, "locateImageAsset").mockImplementation(async ({ base }) => ({ index: base ? null : 399 }));
  const locating = hold("locateImageAsset");
  await act(async () => {
    if (early) open("a");
    await turns();
    void workspace.revealAsset("photo-1");
  });
  await settle();
  expect(locating.asked).toHaveBeenCalledTimes(1);
  act(() => open("b"));
  await locating.release();
  await settle();
  expect(workspace).toMatchObject({ activeSmartCollectionId: "b", revealAssetRequest: null, browserLoading: false });
  expect(cards()).toBe(180);
});

it.each([["as it was drawn", true], ["drawn before", false]])("stays in a search by an image made after a version was clicked in one that found the same, %s", async (_, early) => {
  const search = (thumbnail) => workspace.showReference({ ids: ["photo-3", "photo-2"], thumbnail, vision: "v" }, null);
  if (!early) act(() => search("a"));
  await settle();
  vi.spyOn(api, "locateImageAsset").mockImplementation(async ({ base }) => ({ index: base ? null : 399 }));
  const locating = hold("locateImageAsset");
  await act(async () => {
    if (early) search("a");
    await turns();
    void workspace.revealAsset("photo-1");
  });
  await settle();
  expect(locating.asked).toHaveBeenCalledTimes(1);
  act(() => search("b"));
  await locating.release();
  await settle();
  expect(workspace).toMatchObject({ reference: { thumbnail: "b" }, revealAssetRequest: null, browserLoading: false });
});

it("reads a view whose first read failed when the grid asks for more, from its first photo", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(api, "browseImages").mockImplementationOnce(async () => { throw new Error("gone for a moment"); });
  act(() => workspace.setFilters({ camera: "X" }));
  await settle();
  expect(workspace).toMatchObject({ browserLoading: false, browserHasMore: true });
  reads.length = 0;
  await act(() => workspace.loadMoreBrowser());
  await settle();
  expect(reads).toEqual([expect.objectContaining({ offset: 0 })]);
  expect(cards()).toBe(180);
  await act(() => workspace.loadMoreBrowser());
  expect(cards()).toBe(360);
});

it("filters by what is made of the latest filters, also of those not drawn yet", async () => {
  act(() => {
    workspace.setFilters({ camera: "X" });
    workspace.setFilters((latest) => ({ ...latest, iso_min: 800 }));
  });
  expect(workspace.filters).toEqual({ camera: "X", iso_min: 800 });
  await settle();
});

it("tells who filters whether the gallery has been taken somewhere since, be it to the same place", async () => {
  const visit = () => {
    let seen;
    act(() => workspace.setFilters((latest, at) => { seen = at; return latest; }));
    expect(seen).toBeTypeOf("number");
    expect(workspace.visit).toBe(seen);
    return seen;
  };
  const first = visit();
  act(() => workspace.setFilters({ camera: "X" }));
  act(() => workspace.setFilters({}));
  await settle();
  expect(visit()).toBe(first);
  await reveal("photo-390");
  const second = visit();
  expect(second).not.toBe(first);
  act(() => workspace.openSmartCollection({ collection_id: "a", rules: { status: "rated", filters: {} } }));
  await settle();
  expect(visit()).not.toBe(second);
});

it("has what a slider is moved to in the place it was moved at, drawn or not", async () => {
  let slider;
  const moveTo = (least) => slider.hold(() => ({ iso_min: least }));
  const collection = (id) => ({ collection_id: id, rules: { status: "rated", filters: { camera: id } } });
  function WithSlider() {
    workspace = useWorkspace({ dense: false, pushToast });
    slider = useFilterDraft({ filters: workspace.filters, visit: workspace.visit, onChange: workspace.setFilters, keys: ["iso_min"] });
    return null;
  }
  await act(async () => root.render(<WithSlider />));
  await settle();
  act(() => workspace.setFilters({ iso_min: 400 }));
  await settle();
  act(() => moveTo(500));
  act(() => {
    workspace.openSmartCollection(collection("a"));
    moveTo(550);
  });
  expect(workspace.filters).toEqual({ iso_min: 550 });
  act(() => moveTo(600));
  act(() => {
    workspace.openSmartCollection(collection("b"));
    slider.settle();
  });
  expect(workspace.filters).toEqual({});
  await settle();
});

it("shows a photo in All Assets though the map says the same area again meanwhile", async () => {
  const filters = { geo: { mode: "bounds", west: 1 } };
  act(() => workspace.setFilters(filters));
  await settle();
  const locating = hold("locateImageAsset");
  act(() => { void workspace.revealInAllAssets("photo-1"); });
  await settle();
  expect(locating.asked).toHaveBeenCalledTimes(1);
  act(() => workspace.setFilters((latest) => ({ ...latest, geo: { ...filters.geo } })));
  await locating.release();
  await settle();
  expect(workspace.filters).toEqual({});
  expect(workspace.revealAssetRequest).not.toBeNull();
});

it("has the options of a view it went back to once they are in, not while another's are out", async () => {
  let answers = 0;
  vi.spyOn(api, "getFacetValues").mockImplementation(async () => ({ answer: answers += 1 }));
  const shown = () => [workspace.facetsReady, workspace.facetValues];
  act(() => workspace.setFilters({ rating_min: 1 }));
  await settle();
  expect(shown()).toEqual([true, { answer: 1 }]);
  const other = hold("getFacetValues");
  act(() => workspace.setFilters({ iso_min: 500 }));
  await settle();
  const own = hold("getFacetValues");
  act(() => workspace.setFilters({ rating_min: 1 }));
  await settle();
  expect(shown()).toEqual([false, { answer: 1 }]);
  await other.release();
  expect(shown()).toEqual([false, { answer: 1 }]);
  await own.release();
  expect(shown()).toEqual([true, { answer: 3 }]);

  // Asked again for the same view, the ones there are stay.
  const again = hold("getFacetValues");
  act(() => { void workspace.refreshAll({ preserveView: true }); });
  await settle();
  expect(again.asked).toHaveBeenCalledTimes(1);
  expect(shown()).toEqual([true, { answer: 3 }]);
  await again.release();
  expect(shown()).toEqual([true, { answer: 4 }]);
});

it("stays with the filters when one has begun to move since a photo was to be shown in All Assets", async () => {
  act(() => workspace.setFilters({ camera: "X" }));
  await settle();
  vi.spyOn(api, "locateImageAsset").mockImplementation(async () => ({ index: 399 }));
  const locating = hold("locateImageAsset");
  act(() => { void workspace.revealInAllAssets("photo-1"); });
  await settle();
  expect(locating.asked).toHaveBeenCalledTimes(1);
  act(() => workspace.setFilters((latest) => latest));
  await locating.release();
  await settle();
  expect(workspace).toMatchObject({ filters: { camera: "X" }, revealAssetRequest: null, browserLoading: false });
});

it("does not read a view that cannot be read over and over, and does as it can again", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Near its end the grid asks at every render that nothing is out.
  const draw = async () => {
    if (workspace.browserHasMore && !workspace.browserLoading && !workspace.browserLoadingMore) await act(() => workspace.loadMoreBrowser());
    await settle();
  };
  const read = api.browseImages.getMockImplementation();
  const failing = vi.fn(async () => { throw new Error("gone"); });
  api.browseImages.mockImplementation(failing);
  act(() => workspace.setFilters({ camera: "X" }));
  await settle();
  for (let count = 0; count < 20; count += 1) await draw();
  expect(failing).toHaveBeenCalledTimes(2);
  api.browseImages.mockImplementation(read);
  reads.length = 0;
  await settle(5000);
  await draw();
  expect(reads).toEqual([expect.objectContaining({ offset: 0 })]);
  expect(cards()).toBe(180);
});

it("browses a place again when it was left and come back to at once, whatever was out", async () => {
  hold("browseImages");
  act(() => { void workspace.refreshAll({ preserveView: true }); });
  await settle();
  const again = hold("browseImages");
  act(() => {
    workspace.browseTo({ status: "rated" });
    workspace.browseTo({});
  });
  await settle();
  expect(cards()).toBe(0);
  expect(again.asked).toHaveBeenCalledTimes(1);
  await again.release();
  expect(cards()).toBe(180);
});

it("shows a version clicked in the sheet before the one clicked first was drawn, and the whole sheet", async () => {
  library = 1000;
  await show({ dense: true });
  vi.spyOn(api, "locateImageAsset").mockImplementation(async ({ assetId }) => ({ index: library - Number(assetId.slice("photo-".length)) }));
  await act(async () => {
    workspace.browseTo({ status: "rated" });
    await workspace.revealAsset("photo-601");
    void workspace.revealAsset("photo-1");
  });
  await settle();
  expect(workspace).toMatchObject({ selectedAssetId: "photo-1", revealAssetRequest: { assetId: "photo-1" }, browserLoading: false });
  expect(cards()).toBe(1000);
});

// What waited for it goes by the place it opened, which is not drawn yet.
it.each([
  ["the library was read again", () => workspace.refreshAll({ preserveView: true })],
  ["words of photos were indexed", () => catalogChanged({ scope: "search", reason: "indexed" })],
])("keeps a version past the first page of the library, shown from a folder while %s", async (_, change) => {
  act(() => workspace.openFolder("/photos"));
  await settle();
  vi.spyOn(api, "locateImageAsset").mockImplementation(async ({ base }) => ({ index: base ? null : 399 }));
  const page = hold("browseImages");
  act(() => { void workspace.revealAsset("photo-1"); });
  await settle();
  expect(page.asked).toHaveBeenCalledTimes(1);
  const browse = vi.spyOn(api, "browseImages");
  browse.mockClear();
  await act(async () => { void change(); });
  await settle();
  await page.release();
  await settle();
  expect(browse.mock.calls.filter(([options]) => options.base)).toEqual([]);
  expect(workspace).toMatchObject({ activeFolderPath: null, selectedAssetId: "photo-1", revealAssetRequest: { assetId: "photo-1" } });
  expect(cards()).toBe(400);
});

// An agent shows photos (MCP show_in_app).
const reveal = async (...ids) => {
  let result;
  await act(async () => { result = await workspace.revealAssets(ids); });
  return result;
};

it("is at another place with an agent's photos, and not before they are in the grid", async () => {
  const place = workspace.gridPlace;
  const first = hold("browseImages");
  act(() => { void workspace.revealAssets(["photo-390"]); });
  await settle();
  expect(workspace.gridPlace).toBe(place);
  await first.release();
  expect(workspace.selectedAssetId).toBe("photo-390");
  expect(workspace.gridPlace.id).not.toBe(place.id);
});

it("keeps an agent's photo past the first page when a refresh was waiting for it", async () => {
  await act(async () => {
    const shown = workspace.revealAssets(["photo-1"]);
    void workspace.refreshAll({ preserveView: true });
    await shown;
  });
  await settle();
  expect(workspace.selectedAssetId).toBe("photo-1");
  expect(cards()).toBe(400);
});

it("keeps an agent's photo past the first page when it is asked for as another place was drawn", async () => {
  // Drawing it takes 10 ms, enough for its effects to get a task of their own.
  const start = clock.now();
  vi.spyOn(clock, "now").mockImplementation(() => start + (workspace.status === "rated" ? 10 : 0));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  workspace.setStatusFilter("rated");
  while (workspace.status !== "rated") await nextTask();
  expect(reads).toHaveLength(1); // "rated" isn't read yet
  await workspace.revealAssets(["photo-100"]);
  for (let task = 0; task < 10; task += 1) await nextTask();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  expect(workspace).toMatchObject({ status: "all", selectedAssetId: "photo-100", browserLoading: false });
  expect(cards()).toBe(360);
});

it.each([
  ["a version clicked", () => workspace.revealAsset("photo-1")],
  ["a photo an agent shows", () => workspace.revealAssets(["photo-1"])],
])("shows %s as the grid asks for its next page", async (_, reveal) => {
  act(() => {
    void reveal();
    void workspace.loadMoreBrowser(); // as drawn before
  });
  await settle();
  expect(workspace).toMatchObject({ selectedAssetId: "photo-1", browserLoading: false, browserLoadingMore: false });
  expect(cards()).toBe(400);
});

it.each([
  ["another view", () => workspace.setStatusFilter("rated"), 180],
  ["further down", () => { void workspace.loadMoreBrowser(); }, 360],
])("reads on from the photos an agent's photo came with, not from %s, drawn before", async (_, before, drawn) => {
  act(before);
  await settle();
  expect(cards()).toBe(drawn);
  await act(async () => {
    void workspace.revealAssets(["photo-390"]);
    await turns();
    void workspace.loadMoreBrowser(); // as drawn before
  });
  await settle();
  await act(() => workspace.loadMoreBrowser());
  expect(workspace).toMatchObject({ status: "all", selectedAssetId: "photo-390", browserLoadingMore: false });
  expect(workspace.filteredItems.map((item) => item.asset_id)).toEqual(Array.from({ length: 360 }, (_, index) => `photo-${400 - index}`));
});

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

const open = (picked) => {
  vi.spyOn(api, "pickCatalog").mockResolvedValueOnce(picked);
  return act(async () => { await workspace.openCatalog(); await vi.advanceTimersByTimeAsync(0); });
};

// File > Open Catalog… and the welcome page's button.
describe("opening a catalog the user picks", () => {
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
  let questions; // [{ text, place, ignore, asList, asWritten, answer, fail }]
  let browses;
  const EMPTY = { filters: [], conditions: [], ids: [], alike: [], weaker: [], pictures: "used", list: null, names: 0 };
  // What a list of names comes to, those with a photo and those without.
  const list = (here, gone = []) => ({
    words: "", pictures: "unused", filters: [{ name_contains: here.length ? here : gone }],
    list: { limit: 9, aside: [], keywords: [...here.map((keyword) => ({ keyword, count: 1, matches: [{ asset_id: keyword }] })), ...gone.map((keyword) => ({ keyword, count: 0, matches: [] }))] },
  });
  const fail = async (index) => { await act(async () => questions.at(index).fail(new Error("busy"))); await settle(); };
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
    expect(questions[0]).toMatchObject({ text: "sea 2025", place: { status: "all" }, ignore: [], asList: false, asWritten: false });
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
    // One is out at a time, and only the last text is asked for after it.
    await type("sea at");
    await type("sea at night");
    expect(asked()).toEqual(["sea"]);
    await answer(0, { ids: ["old"] });
    expect(asked()).toEqual(["sea", "sea at night"]);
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

  it("reads as far as the grid went and keeps the photo picked when the same is answered again, and begins another text at its first page", async () => {
    const library = Array.from({ length: 500 }, (_, i) => ({ asset_id: `p${i}`, stem: `p${i}` }));
    let first = [];
    api.browseImages.mockImplementation(async (options) => {
      browses.push(options);
      return [...first, ...library].slice(options.offset, options.offset + options.limit);
    });
    const ids = library.map(({ asset_id: id }) => id);
    await type("sea");
    await answer(0, { ids });
    await act(() => workspace.loadMoreBrowser());
    expect(cards()).toBe(360);
    act(() => workspace.setSelectedAssetId("p300"));
    const place = workspace.gridPlace;
    first = [{ asset_id: "new", stem: "new" }];
    act(() => { window.dispatchEvent(new Event("semantic:changed")); });
    await settle();
    await answer(1, { ids: ["new", ...ids] });
    expect(browses.at(-1)).toMatchObject({ offset: 0, limit: 360 });
    expect(workspace).toMatchObject({ selectedAssetId: "p300", gridPlace: { id: place.id, answer: place.answer + 1 } });
    expect(workspace.filteredItems[0].asset_id).toBe("new");

    await type("noon");
    await answer(2, { ids });
    expect(browses.at(-1)).toMatchObject({ offset: 0, limit: 180 });
    expect(workspace.selectedAssetId).toBe("new");
    expect(workspace.gridPlace.id).not.toBe(place.id);
  });

  describe("where the photo picked went further on than the grid goes", () => {
    const ids = Array.from({ length: 500 }, (_, i) => `p${i}`);
    let order;
    let place;
    // Searched, with the first page in the grid and p80 picked. Then p80 is the 261st.
    beforeEach(async () => {
      order = ids;
      api.browseImages.mockImplementation(async (options) => {
        browses.push(options);
        return order.slice(options.offset, options.offset + options.limit).map((id) => ({ asset_id: id, stem: id }));
      });
      vi.spyOn(api, "locateImageAsset").mockImplementation(async ({ assetId }) => ({ index: order.includes(assetId) ? order.indexOf(assetId) : null }));
      await type("sea");
      await answer(0, { ids });
      act(() => workspace.setSelectedAssetId("p80"));
      place = workspace.gridPlace;
      const others = ids.filter((id) => id !== "p80");
      order = ["new", ...others.slice(0, 259), "p80", ...others.slice(259)];
    });
    const answerAgain = async () => {
      act(() => { window.dispatchEvent(new Event("semantic:changed")); });
      await settle();
      await answer(1, { ids: order });
    };

    it("reads on to its page, and no further", async () => {
      await answerAgain();
      expect(api.locateImageAsset).toHaveBeenCalledWith(expect.objectContaining({ assetId: "p80", sort: "relevance", search: expect.objectContaining({ ids: order }) }));
      expect(browses.slice(-2)).toMatchObject([{ offset: 0, limit: 180 }, { offset: 180, limit: 180 }]);
      expect(cards()).toBe(360);
      expect(workspace).toMatchObject({ selectedAssetId: "p80", gridPlace: { id: place.id }, browserHasMore: true, browserLoading: false });
      await act(() => workspace.loadMoreBrowser());
      expect(browses.at(-1)).toMatchObject({ offset: 360 });
      expect(cards()).toBe(501);
    });

    it.each([
      ["it is in none of them", () => { order = order.filter((id) => id !== "p80"); }],
      ["it is too far on", () => { api.locateImageAsset.mockResolvedValue({ index: 180 + 12 * 180 }); }],
      ["nobody can tell", () => { api.locateImageAsset.mockRejectedValue(new Error("busy")); }],
    ])("begins at the first one where %s", async (_, change) => {
      change();
      await answerAgain();
      expect(cards()).toBe(180);
      expect(workspace).toMatchObject({ selectedAssetId: "new", browserLoading: false });
      expect(workspace.gridPlace.id).not.toBe(place.id);
    });

    it("begins at the first one where it takes too long to tell", async () => {
      api.locateImageAsset.mockImplementation(() => new Promise(() => {}));
      await answerAgain();
      expect(workspace).toMatchObject({ selectedAssetId: "p80", browserLoading: true });
      await settle(2000);
      expect(workspace).toMatchObject({ selectedAssetId: "new", browserLoading: false });
    });

    it("leaves it at that where another text is searched meanwhile", async () => {
      const located = hold("locateImageAsset");
      await answerAgain();
      order = ["x", "y"];
      await type("noon");
      await answer(2, { ids: order });
      expect(workspace).toMatchObject({ selectedAssetId: "x", browserLoading: false });
      const read = browses.length;
      await located.release();
      expect(browses).toHaveLength(read);
      expect(cards()).toBe(2);
      expect(workspace.selectedAssetId).toBe("x");
    });
  });

  it("begins at the first photo where the same is answered without the one picked", async () => {
    await type("sea");
    await answer(0, { ids: ["b", "a"] });
    act(() => workspace.setSelectedAssetId("a"));
    const place = workspace.gridPlace;
    api.browseImages.mockImplementation(async () => [{ asset_id: "c", stem: "sea" }, { asset_id: "b", stem: "sea" }]);
    act(() => { window.dispatchEvent(new Event("semantic:changed")); });
    await settle();
    await answer(1, { ids: ["c", "b"] });
    expect(workspace.selectedAssetId).toBe("c");
    expect(workspace.gridPlace.id).not.toBe(place.id);
  });

  it("stays in place through a full refresh, and begins at the first photo where the one picked is gone", async () => {
    const details = vi.spyOn(api, "getAssetDetailById").mockImplementation(async (id) => ({ asset_id: id }));
    act(() => workspace.setSelectedAssetId("a"));
    await settle();
    details.mockClear();
    const place = workspace.gridPlace;
    await act(() => workspace.refreshAll({ inPlace: true }));
    expect(workspace).toMatchObject({ selectedAssetId: "a", gridPlace: place });
    expect(details.mock.calls).toEqual([["a"]]); // read again, whatever its row says
    api.browseImages.mockImplementation(async () => [{ asset_id: "c" }, { asset_id: "b" }]);
    await act(() => workspace.refreshAll({ inPlace: true }));
    expect(workspace.selectedAssetId).toBe("c");
    expect(workspace.gridPlace.id).not.toBe(place.id);
  });

  it("is at no place while the box narrows what is loaded", async () => {
    const place = workspace.gridPlace;
    await type("sky", 0);
    expect(cards()).toBe(1);
    expect(workspace.gridPlace).toBeNull();
    await type("", 0);
    expect(cards()).toBe(2);
    expect(workspace.gridPlace).toBe(place);
  });

  it("keeps the last photo of the library picked when others come in ahead of it", async () => {
    const library = Array.from({ length: 200 }, (_, i) => ({ asset_id: `p${i}`, stem: `p${i}` }));
    let first = [];
    api.browseImages.mockImplementation(async (options) => [...first, ...library].slice(options.offset, options.offset + options.limit));
    await act(() => workspace.refreshAll());
    await act(() => workspace.loadMoreBrowser());
    expect(cards()).toBe(200);
    act(() => workspace.setSelectedAssetId("p199"));
    first = [{ asset_id: "new", stem: "new" }];
    await act(() => workspace.refreshAll({ preserveView: true }));
    expect(workspace.selectedAssetId).toBe("p199");
    expect(cards()).toBe(201);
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
    await fail(-2); // the grid's own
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
    vi.spyOn(api, "listCollections").mockResolvedValue([{ collection_id: "s", kind: "smart", rules: { status: "all", search: "x" } }]);
    await type("cat");
    await answer(0, { ids: ["a"] });
    await type("1723 1746", wait);
    let saving;
    act(() => { saving = workspace.saveSmartCollection("X"); });
    await settle();
    for (let index = 1; index < questions.length; index += 1) await answer(index, list(["1723", "1746"]));
    await act(() => saving);
    expect(api.createCollection.mock.calls).toEqual([["X", "smart", { status: "all", search: "", filters: { name_contains: ["1723", "1746"] } }]]);
  });

  describe("in a smart collection whose conditions are edited", () => {
    const smart = { collection_id: "s", kind: "smart", rules: { status: "all", search: "sea", filters: {} } };
    const pick = { status: "all", search: "", filters: { name_contains: ["1723"] } };
    beforeEach(async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      api.createCollection = vi.fn(async () => smart);
      api.updateCollection = vi.fn(async () => ({}));
      vi.spyOn(api, "listCollections").mockResolvedValue([smart]);
      act(() => workspace.editSmartCollection(smart));
      await settle();
    });
    afterEach(() => { delete api.updateCollection; });
    const answerAll = async (patch) => {
      for (let index = 0; index < questions.length && index < 20; index += 1) await answer(index, patch);
    };

    it("asks nothing of the text it was saved with", async () => {
      expect(questions).toEqual([]);
      expect(browses.at(-1).search).toBe("sea");
      await type("sea 1");
      await answer(0, {});
      await type("sea");
      expect(questions).toHaveLength(1);
      expect(workspace).toMatchObject({ found: null, searchPending: false, smartCollectionDirty: false });
    });

    it.each([
      ["over an old one", () => workspace.updateSmartCollectionRules("s"), () => api.updateCollection.mock.calls, [["s", { rules: pick }]]],
      ["as a new one", () => workspace.saveSmartCollection("X"), () => api.createCollection.mock.calls, [["X", "smart", pick]]],
    ])("saves what was in the box at the click, not what is typed after it: %s", async (_how, save, written, expected) => {
      await type("1723 1746", 0);
      let saving;
      act(() => { saving = save(); });
      await type("dog");
      expect(questions[0]).toMatchObject({ text: "1723 1746", asWritten: true });
      await answer(0, list(["1723"], ["1746"]));
      await act(() => saving);
      expect(written()).toEqual(expected);
    });

    it("saves once for two clicks", async () => {
      await type("1723 1746", 0);
      let saving;
      act(() => { saving = Promise.all([workspace.updateSmartCollectionRules("s"), workspace.updateSmartCollectionRules("s")]); });
      expect(workspace.savingSmartCollection).toBe(true);
      await settle();
      await answerAll(list(["1723"], ["1746"]));
      await act(() => saving);
      expect(api.updateCollection.mock.calls).toEqual([["s", { rules: pick }]]);
      expect(workspace.savingSmartCollection).toBe(false);
    });

    it("keeps nothing of a list that could not be looked up, and says so", async () => {
      await type("1723 1746");
      await fail(0);
      expect(workspace).toMatchObject({ query: "1723 1746", searchPending: false, found: { failed: true, list: null } });
      for (const save of [() => workspace.updateSmartCollectionRules("s"), () => workspace.saveSmartCollection("X")]) {
        const refused = expect(save()).rejects.toThrow(/searchNotRead/);
        await settle();
        await fail(-1);
        await refused;
      }
      expect([api.updateCollection.mock.calls, api.createCollection.mock.calls]).toEqual([[], []]);
      act(() => workspace.searchNow());
      await settle();
      await answer(-1, list([], ["1723", "1746"]));
      // Looked up, and there is none of them: that is an answer.
      expect(browses.at(-1).search.filters).toEqual([{ name_contains: ["1723", "1746"] }]);
      await act(() => workspace.updateSmartCollectionRules("s"));
      expect(api.updateCollection).toHaveBeenCalledWith("s", { rules: { ...pick, filters: { name_contains: ["1723", "1746"] } } });
    });

    it("takes the names of its own list into the box, in one step", async () => {
      act(() => workspace.setFilters({ name_contains: ["1723", "2025年猫.jpg"], rating_min: 4 }));
      await settle();
      act(() => workspace.editNames(["1723", "2025年猫.jpg"]));
      expect(workspace).toMatchObject({ query: '1723, "2025年猫.jpg"', filters: { rating_min: 4 } });
      await settle();
      expect(questions).toHaveLength(1);
      expect(questions[0]).toMatchObject({ asList: true, place: { filters: { rating_min: 4 } } });
    });
  });

  it("shows a list of names in the library's order, and is one while it is written on", async () => {
    await type("Canon R5M2 2025");
    await answer(0, { names: 2 });
    expect(workspace).toMatchObject({ searching: true, found: { names: 2 } });
    act(() => workspace.findAsList());
    await settle();
    expect(questions[1]).toMatchObject({ text: "Canon R5M2 2025", asList: true });
    await answer(1, list(["2025"], ["R5M2"]));
    expect(workspace).toMatchObject({ searching: false, sort: "imported-desc", found: { list: { limit: 9 } } });
    expect(browses.at(-1)).toMatchObject({ sort: "imported-desc", search: { words: "", filters: [{ name_contains: ["2025"] }] } });
    await type("Canon R5M2 2025 1723");
    expect(questions[2].asList).toBe(true);
    await answer(2, list(["2025", "1723"]));
    await type("cat");
    expect(questions[3].asList).toBe(false);
  });

  // A list whose filter was taken off, and nobody could look it up then: Enter
  // did nothing, and Delete Rejected asked by itself and took photos that were
  // not in the grid.
  it("tries again on Enter whatever could not be read, and does nothing to photos nobody sees", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    api.browseImages.mockImplementation(async (options) => { browses.push(options); return ["b", "a"].map((id) => ({ asset_id: id, stem: id, app_flag: -1 })); });
    act(() => workspace.setFilters({ rating_min: 4 }));
    await type("1723 1746");
    await answer(0, list(["1723"], ["1746"]));
    await expect(workspace.collectRejected()).resolves.toHaveLength(2);
    act(() => workspace.setFilters({}));
    await settle();
    browses.length = 0;
    expect(workspace.searchPending).toBe(true);
    await expect(workspace.collectRejected()).rejects.toThrow(/stillSearching/);
    await fail(1);
    expect(workspace.found).toMatchObject({ failed: true, list: null });
    expect(browses.at(-1).search).toBe("1723 1746"); // its words, as it says
    act(() => workspace.searchNow());
    await settle();
    expect(questions).toHaveLength(3);
    await answer(2, list(["1723", "1746"]));
    browses.length = 0;
    await workspace.collectRejected();
    expect(browses).toHaveLength(1);
    expect(browses[0]).toMatchObject({ search: { filters: [{ name_contains: ["1723", "1746"] }] }, filters: { flag: "reject" } });
    // Asked once more it gives the same, and Enter while it is out asks nothing.
    act(() => workspace.searchNow());
    await settle();
    act(() => workspace.searchNow());
    await settle();
    expect(questions).toHaveLength(4);
  });

  // cat, dog, and cat again before dog was answered: the first answer is still
  // there, and with it whatever was to come of it.
  describe("back to a text before another was answered", () => {
    it.each([["not answered", false], ["answered", true]])("asks again what was incomplete: the other %s", async (_how, reached) => {
      await type("cat");
      await answer(0, { partial: true });
      await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
      await settle();
      await type("dog"); // the second question about cats is out
      await answer(1, { ids: ["lost"] });
      expect(questions[2].text).toBe("dog");
      if (reached) await answer(2, { ids: ["dog"] });
      await type("cat");
      if (!reached) await answer(2, { ids: ["dog"] });
      await answer(3, { ids: ["a", "b"] });
      expect(asked()).toEqual(["cat", "cat", "dog", "cat"]);
      expect(workspace).toMatchObject({ searchPending: false, found: { ids: ["a", "b"] } });
      expect(browses.at(-1).search.ids).toEqual(["a", "b"]);
    });

    it("lands the answer that took long, whatever was typed meanwhile", async () => {
      await type("四星 cat");
      await settle(1500);
      expect(browses.at(-1).search).toBe("四星 cat");
      expect(workspace).toMatchObject({ searchPending: true, found: null });
      await expect(workspace.collectView()).rejects.toThrow(/stillSearching/);
      await type("dog");
      await type("四星 cat");
      await answer(0, { words: "cat", filters: [{ rating_min: 4 }], ids: ["a"] });
      expect(asked()).toEqual(["四星 cat"]);
      expect(workspace).toMatchObject({ searchPending: false, found: { words: "cat", ids: ["a"] } });
      expect(browses.at(-1).search).toMatchObject({ words: "cat", filters: [{ rating_min: 4 }] });
      await expect(workspace.collectView()).resolves.toHaveLength(2);
    });
  });

  it("lands no answer for a catalog that was left", async () => {
    await type("cat");
    const [first] = questions;
    await open("/other.afcatalog");
    await type("cat");
    await act(async () => first.answer({ words: "cat", ...EMPTY, ids: ["left"] }));
    await settle();
    expect(workspace.found).toBe(null);
    await answer(1, { ids: ["here"] });
    expect(workspace.found.ids).toEqual(["here"]);
  });

  it("does nothing to photos nobody has seen, and to those on screen when the text could not be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await type("sea");
    await answer(0, { ids: ["a"] });
    await type("四星 sky", 0);
    await expect(workspace.collectView()).rejects.toThrow(/stillSearching/);
    await settle(250);
    await fail(1);
    // The grid makes do with the words: those photos are on screen.
    await expect(workspace.collectView()).resolves.toHaveLength(2);
    expect(questions).toHaveLength(2);
  });

  it.each([0, 249, 251])("saves the text of a smart collection as it was typed last, %i ms later", async (wait) => {
    api.updateCollection = vi.fn(async () => ({}));
    const collection = { collection_id: "s", kind: "smart", rules: { status: "all", search: "sea", filters: {} } };
    vi.spyOn(api, "listCollections").mockResolvedValue([collection]);
    act(() => workspace.editSmartCollection(collection));
    await settle();
    await type("cat");
    await answer(0, {});
    await type("cats 2025年", wait);
    let saving;
    act(() => { saving = workspace.updateSmartCollectionRules("s"); });
    await settle();
    // Words, as they are written: nothing is read out of them here but a list.
    for (let index = 1; index < questions.length; index += 1) await answer(index, {});
    await act(() => saving);
    expect(api.updateCollection).toHaveBeenCalledWith("s", { rules: { status: "all", search: "cats 2025年", filters: {} } });
    expect(questions.every(({ asWritten }) => asWritten)).toBe(true);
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

  it("asks once more for all that changed while it was asked", async () => {
    await type("sea");
    await answer(0, { ids: ["a"], alike: ["a"] });
    await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
    await act(async () => catalogChanged({ scope: "search", reason: "indexed" }));
    await act(() => { window.dispatchEvent(new Event("semantic:changed")); });
    await settle();
    expect(questions).toHaveLength(2);
    await answer(1, { ids: ["a", "b"], alike: ["a", "b"] });
    expect(browses.at(-1).search.ids).toEqual(["a", "b"]);
    await answer(2, { ids: ["a", "b", "c"], alike: ["a", "b", "c"] });
    expect(questions).toHaveLength(3);
    expect(browses.at(-1).search.ids).toEqual(["a", "b", "c"]);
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

  // On the Windows machine, where the first question took two seconds: the
  // words looked up meanwhile took the grid from the version clicked, and the
  // click came to nothing.
  it.each([["clicked before", 0], ["clicked shortly before", 1400]])("shows a photo %s the search has taken long", async (_, before) => {
    await type("sea");
    await settle(before);
    vi.spyOn(api, "locateImageAsset").mockImplementation(async () => ({ index: 1 }));
    act(() => { void workspace.revealAsset("a"); });
    await settle(2000);
    expect(browses).toEqual([]); // the grid is the reveal's
    await answer(0, { ids: ["b", "a"] });
    await answer(1, { ids: ["b", "a"] });
    await settle(2000);
    expect(browses.map(({ search }) => search.ids)).toEqual([["b", "a"]]);
    expect(workspace).toMatchObject({ query: "sea", found: { ids: ["b", "a"] }, searchPending: false, browserLoading: false, revealAssetRequest: { assetId: "a" } });
  });

  it.each([["", ["sea", "find sea"]], [", and back", ["find sea", "sea", "find sea"]]])("shows every photo of a search asked in other words%s while its sheet was on its way", async (_, texts) => {
    const photos = Array.from({ length: 200 }, (_, index) => ({ asset_id: `p${index}`, stem: index % 2 ? "sea" : "find sea" }));
    const ids = photos.map((photo) => photo.asset_id);
    api.browseImages.mockImplementation(async ({ search, offset = 0, limit }) => (!search ? [] : limit < 0 ? photos : photos.slice(offset, offset + limit)));
    await type(texts[0]);
    await answer(0, { words: "sea", ids });
    expect(workspace.filteredItems).toHaveLength(180);
    const sheets = [hold("browseImages")];
    await show({ dense: true });
    expect(sheets[0].asked).toHaveBeenCalledTimes(1);
    for (const [index, text] of texts.entries()) {
      if (index) {
        sheets.push(hold("browseImages"));
        await type(text);
        await answer(index, { words: "sea", ids });
      }
    }
    for (const sheet of sheets) await sheet.release();
    await settle();
    expect(workspace.filteredItems).toHaveLength(200);
  });

  it.each([["as it was answered", true], ["once it was drawn", false]])("shows every photo of a search asked in other words, and back, read again for a refresh %s", async (_, early) => {
    api.browseImages.mockImplementation(async ({ search }) => (search ? [{ asset_id: "a", stem: "find sea" }, { asset_id: "b", stem: "sea" }] : []));
    const found = { words: "sea", ids: ["a", "b"] };
    await type("find sea");
    await answer(0, found);
    await type("sea");
    let page;
    const refresh = async () => { page = hold("browseImages"); catalogChanged({ scope: "assets" }); await turns(); };
    if (early) await act(async () => { questions[1].answer({ ...EMPTY, ...found }); await turns(); await refresh(); });
    else { await answer(1, found); await act(refresh); }
    await settle();
    expect(page.asked).toHaveBeenCalledTimes(1);
    await type("find sea");
    // One question is out at a time: the refresh asked "sea" again.
    for (let index = 2; index < questions.length; index += 1) await answer(index, found);
    expect(questions.at(-1).text).toBe("find sea");
    await page.release();
    await settle();
    expect(workspace.filteredItems.map((row) => row.asset_id)).toEqual(found.ids);
  });

  it("shows every photo of a search asked in other words while its photos were on their way", async () => {
    api.browseImages.mockImplementation(async ({ search }) => (search ? [{ asset_id: "a", stem: "find sea" }, { asset_id: "b", stem: "sea" }] : []));
    await type("sea");
    const page = hold("browseImages");
    await answer(0, { ids: ["a", "b"] });
    expect(page.asked).toHaveBeenCalledTimes(1);
    await type("find sea");
    await answer(1, { words: "sea", ids: ["a", "b"] });
    await page.release();
    await settle();
    expect(workspace.query).toBe("find sea");
    expect(workspace.filteredItems.map((item) => item.asset_id)).toEqual(["a", "b"]);
  });

  // The scope had been written, and React had yet to draw it: the click went by
  // the one on screen, and the drawing took the grid from it (e2e/06 on CI).
  // Here nothing is drawn until the act is over, as a click may find it.
  describe("a version clicked before the window has drawn", () => {
    const PLACES = { version: undefined, a: ["b", "a"] }; // outside the search, in it
    beforeEach(() => {
      api.browseImages.mockImplementation(async (options) => {
        browses.push(options);
        return options.search ? [{ asset_id: "b" }, { asset_id: "a" }] : [{ asset_id: "version" }, { asset_id: "other" }];
      });
      vi.spyOn(api, "locateImageAsset").mockImplementation(async ({ assetId, search }) => ({
        index: search ? (assetId === "a" ? 1 : null) : ["version", "other"].indexOf(assetId),
      }));
    });
    const click = async (assetId, before) => {
      await act(async () => {
        await before();
        await turns();
        void workspace.revealAsset(assetId);
      });
      await settle();
    };
    const shown = () => browses.map(({ search }) => search?.ids ?? search);

    it.each(Object.entries(PLACES))("the answer that came: %s", async (assetId, ids) => {
      await type("sea");
      await click(assetId, () => questions[0].answer({ words: "sea", ...EMPTY, ids: ["b", "a"] }));
      expect(questions).toHaveLength(1);
      expect(shown()).toEqual([ids]);
      expect(workspace).toMatchObject({ query: ids ? "sea" : "", revealAssetRequest: { assetId }, browserLoading: false });
      expect(workspace.found?.ids).toEqual(ids);
    });

    it.each(Object.entries(PLACES))("the text that was asked: %s", async (assetId, ids) => {
      act(() => workspace.setQuery("sea"));
      await click(assetId, () => vi.advanceTimersByTimeAsync(250));
      await answer(0, { ids: ["b", "a"] });
      if (questions[1]) await answer(1, { ids: ["b", "a"] });
      expect(shown()).toEqual([ids]);
      expect(workspace).toMatchObject({ query: ids ? "sea" : "", revealAssetRequest: { assetId } });
    });

    it.each(Object.entries(PLACES))("the words alone, as the search takes long: %s", async (assetId, ids) => {
      await type("sea");
      await click(assetId, () => vi.advanceTimersByTimeAsync(1500));
      await answer(1, { ids: ["b", "a"] }); // the click's own
      await answer(0, { ids: ["b", "a"] });
      expect(shown()).toEqual([ids]);
      expect(workspace).toMatchObject({ query: ids ? "sea" : "", revealAssetRequest: { assetId } });
    });

    it("the version before it", async () => {
      await type("sea");
      await answer(0, { ids: ["b", "a"] });
      await click("other", () => workspace.revealAsset("version"));
      expect(workspace).toMatchObject({ query: "", selectedAssetId: "other", revealAssetRequest: { assetId: "other" } });
    });

    it("reads the search when the version can't be shown", async () => {
      vi.spyOn(api, "locateImageAsset").mockRejectedValue(new Error("no"));
      await type("sea");
      await click("version", () => questions[0].answer({ words: "sea", ...EMPTY, ids: ["b", "a"] }));
      expect(shown()).toEqual([["b", "a"]]);
      expect(workspace).toMatchObject({ query: "sea", browserLoading: false, revealAssetRequest: null });
    });

    it.each([
      ["another place", () => workspace.browseTo({ status: "rated" }), { status: "rated", query: "" }],
      ["the same place without the search", () => workspace.setQuery(""), { status: "all", query: "" }],
      ["another search", () => workspace.setQuery("sky"), { status: "all", query: "sky" }],
      ["a filter", () => workspace.setFilters({ camera: "X" }), { status: "all", query: "sea", filters: { camera: "X" } }],
      ["another photo", () => workspace.setSelectedAssetId("b"), { status: "all", query: "sea", selectedAssetId: "b" }],
    ])("comes to nothing once the user has gone to %s", async (_, go, there) => {
      await type("sea");
      const locating = hold("locateImageAsset");
      await click("version", () => questions[0].answer({ words: "sea", ...EMPTY, ids: ["b", "a"] }));
      expect(locating.asked).toHaveBeenCalledTimes(1);
      act(go);
      await locating.release();
      await settle(250);
      for (const [index] of questions.entries()) await answer(index, { ids: ["b", "a"] });
      expect(workspace).toMatchObject({ ...there, revealAssetRequest: null, browserLoading: false });
      // The library itself is still what the grid has: the search never got to it.
      const { status, search, filters } = browses.at(-1) ?? { status: "all" };
      expect({ status, ids: search?.ids, filters }).toEqual({ status: there.status, ids: there.query ? ["b", "a"] : undefined, filters: there.filters });
    });

    it.each([
      ["a list of names", () => workspace.findAsList(), { asList: true }],
      ["one without a condition", () => workspace.dropCondition({ kind: "camera" }), { ignore: ["camera"] }],
    ].flatMap(([name, ...rest]) => [[name, "as it was drawn", ...rest], [name, "drawn before", ...rest]]))("comes to nothing once the user has made the search %s, its answer %s", async (_, when, go, asked) => {
      const early = when === "as it was drawn";
      await type("D850 1723");
      const found = { words: "D850 1723", ...EMPTY, names: 2 };
      if (!early) await answer(0, found);
      const locating = hold("locateImageAsset");
      if (early) await click("version", () => questions[0].answer(found));
      else act(() => { void workspace.revealAsset("version"); });
      await settle();
      expect(locating.asked).toHaveBeenCalledTimes(1);
      act(go);
      await locating.release();
      await settle();
      expect(workspace).toMatchObject({ query: "D850 1723", revealAssetRequest: null });
      expect(questions).toHaveLength(2);
      expect(questions[1]).toMatchObject({ text: "D850 1723", ...asked });
    });

    // The grid asks for the next page as soon as nothing loads.
    it("reads the search from its first photo when the user picks another and the grid asks for more", async () => {
      const photos = Array.from({ length: 200 }, (_, index) => ({ asset_id: `p${index}` }));
      api.browseImages.mockImplementation(async ({ search, offset, limit }) => {
        browses.push({ search: !!search, offset });
        return (search ? [{ asset_id: "b" }, { asset_id: "a" }] : photos).slice(offset, offset + limit);
      });
      await act(() => workspace.refreshAll());
      browses.length = 0;
      await type("sea");
      const locating = hold("locateImageAsset");
      await click("a", () => questions[0].answer({ words: "sea", ...EMPTY, ids: ["b", "a"] }));
      expect(locating.asked).toHaveBeenCalledTimes(1);
      act(() => workspace.setSelectedAssetId("p1"));
      await act(async () => { locating.answer(); await turns(); });
      await act(async () => { void workspace.loadMoreBrowser(); });
      await settle();
      expect(browses).toEqual([{ search: true, offset: 0 }]);
      expect(workspace.filteredItems.map((item) => item.asset_id)).toEqual(["b", "a"]);
    });

    it("comes to nothing once the user has typed another search and the first one again", async () => {
      await type("sea");
      await answer(0, { ids: ["b", "a"] });
      const locating = hold("locateImageAsset");
      act(() => { void workspace.revealAsset("version"); });
      await settle();
      expect(locating.asked).toHaveBeenCalledTimes(1);
      await type("sky", 100);
      await type("sea", 100);
      await locating.release();
      await settle(250);
      expect(workspace).toMatchObject({ query: "sea", revealAssetRequest: null, browserLoading: false });
      expect(workspace.filteredItems.map((item) => item.asset_id)).toEqual(["b", "a"]);
    });

    it("comes to nothing once the user has gone to another search and back", async () => {
      await type("sea");
      const page = hold("browseImages"); // the search's own is still out
      await answer(0, { ids: ["b", "a"] });
      expect(page.asked).toHaveBeenCalledTimes(1);
      const locating = hold("locateImageAsset");
      act(() => { void workspace.revealAsset("version"); });
      await settle();
      expect(locating.asked).toHaveBeenCalledTimes(1);
      await type("sky");
      await type("sea");
      await locating.release();
      await page.release();
      await settle();
      expect(workspace).toMatchObject({ query: "sea", revealAssetRequest: null, browserLoading: false });
      expect(workspace.filteredItems.map((item) => item.asset_id)).toEqual(["b", "a"]);
    });

    it.each([["", false], [", and was read again", true]])("comes to nothing for a user who cleared the box as it came%s", async (_, again) => {
      await type("sea", 100); // typed, and not in the scope the grid is of
      const page = hold("browseImages");
      act(() => { void workspace.revealAsset("a"); });
      await settle();
      await answer(0, { ids: ["b", "a"] });
      expect(page.asked).toHaveBeenCalledTimes(1);
      if (again) await act(async () => catalogChanged({ scope: "assets", ids: ["a"] }));
      const reread = again && hold("browseImages"); // still out as the box is cleared
      await act(async () => {
        await page.release();
        flushSync(() => workspace.setQuery(""));
      });
      await settle();
      if (again) await reread.release();
      expect(workspace).toMatchObject({ query: "", browserLoading: false });
      expect(shown()).toEqual([["b", "a"], ...(again ? [["b", "a"]] : []), undefined]);
      expect(workspace.filteredItems.map((item) => item.asset_id)).toEqual(["version", "other"]);
    });

    // The search was on screen before, too: neither the place nor the grid's key tells.
    it("comes to nothing for a user who cleared the box as it came, back in a search left just before", async () => {
      await type("sea");
      await answer(0, { ids: ["b", "a"] });
      const library = hold("browseImages");
      await type("");
      expect(library.asked).toHaveBeenCalledTimes(1);
      await type("sea", 100);
      const page = hold("browseImages");
      act(() => { void workspace.revealAsset("a"); });
      await settle();
      await answer(1, { ids: ["b", "a"] });
      expect(page.asked).toHaveBeenCalledTimes(1);
      await act(async () => catalogChanged({ scope: "assets", ids: ["a"] }));
      await act(async () => {
        await page.release();
        flushSync(() => workspace.setQuery(""));
      });
      await library.release();
      await settle();
      expect(workspace).toMatchObject({ query: "", browserLoading: false });
      expect(workspace.filteredItems.map((item) => item.asset_id)).toEqual(["version", "other"]);
    });

    it("a photo written to just as the version came", async () => {
      await type("sea");
      await answer(0, { ids: ["b", "a"] });
      browses.length = 0;
      await act(async () => {
        await workspace.revealAsset("version");
        catalogChanged({ scope: "assets", ids: ["version"] });
      });
      await settle();
      expect(shown()).toEqual([undefined, undefined]);
      expect(workspace).toMatchObject({ query: "", revealAssetRequest: { assetId: "version" } });
    });

    // Its photos are read once more: in the place it opened, not the one it left.
    it("a photo written to while the version was on its way", async () => {
      await type("sea");
      await answer(0, { ids: ["b", "a"] });
      browses.length = 0;
      const page = hold("browseImages");
      act(() => { void workspace.revealAsset("version"); });
      await settle();
      expect(page.asked).toHaveBeenCalledTimes(1);
      await act(async () => catalogChanged({ scope: "assets", ids: ["version"] }));
      await page.release();
      await settle();
      expect(shown()).toEqual([undefined, undefined]);
      expect(workspace).toMatchObject({ query: "", revealAssetRequest: { assetId: "version" } });
    });
  });

  it("looks the words up when the photo clicked meanwhile can't be shown, or the text is typed over", async () => {
    vi.spyOn(api, "locateImageAsset").mockRejectedValue(new Error("no"));
    await type("sea");
    act(() => { void workspace.revealAsset("a"); });
    await settle(2000);
    await answer(1, { ids: ["a"] }); // the reveal's own question; the box's is still out
    expect(browses.map(({ search }) => search)).toEqual(["sea"]);
    act(() => { void workspace.revealAsset("a"); });
    await type("sky");
    await settle(2000);
    await answer(2, { ids: ["a"] }); // the second click's, typed over by now
    expect(browses.map(({ search }) => search)).toEqual(["sea", "sky"]);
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

  it("reads every photo of the view by its answer", async () => {
    await type("sea");
    await answer(0, { filters: [{ rating_min: 4 }] });
    browses.length = 0;
    await expect(workspace.collectView()).resolves.toHaveLength(2);
    expect(browses[0].search.filters).toEqual([{ rating_min: 4 }]);
    expect(questions).toHaveLength(1);
  });
});

describe("the selected photo's details", () => {
  let asked;
  beforeEach(() => {
    asked = vi.spyOn(api, "getAssetDetailById").mockImplementation(async (assetId) => ({ asset_id: assetId }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  const select = (assetId) => act(async () => workspace.setSelectedAssetId(assetId));
  const readOf = (assetId) => asked.mock.calls.filter(([id]) => id === assetId).length;

  it("are read again when they couldn't be, for as long as it is selected", async () => {
    await select("photo-7");
    expect(workspace.detail).toEqual({ asset_id: "photo-7" });
    asked.mockRejectedValue(new Error("sidecar timed out"));
    await select("photo-8");
    await settle(5000);
    expect(readOf("photo-8")).toBe(2);
    await select("photo-9");
    asked.mockImplementation(async (assetId) => ({ asset_id: assetId }));
    await settle(5000);
    expect(workspace.detail).toEqual({ asset_id: "photo-9" });
    await settle(60_000);
    expect([readOf("photo-8"), readOf("photo-9")]).toEqual([2, 2]);
  });

  it("are not asked for over and over of a photo the catalog doesn't have", async () => {
    asked.mockRejectedValue(new Error("unknown export asset: photo-8"));
    await select("photo-8");
    await settle(60_000);
    expect(readOf("photo-8")).toBe(1);
  });

  it("are not said to be the view's, which was read", async () => {
    asked.mockRejectedValue(new Error("sidecar timed out"));
    library = 3;
    act(() => workspace.setFilters({ rating: 1 }));
    await settle(1000);
    expect(workspace.selectedAssetId).toBe("photo-3");
    expect(pushToast).not.toHaveBeenCalled();
  });

  it("are those of the photo selected by then, when they are to be read again", async () => {
    await select("photo-7");
    const { reloadDetail } = workspace;
    await select("photo-8");
    await act(async () => { await reloadDetail(); });
    expect(workspace.detail).toEqual({ asset_id: "photo-8" });
  });

  it("are not asked for of the library that is being opened, and again if it can't be", async () => {
    asked.mockRejectedValue(new Error("sidecar timed out"));
    await select("photo-8");
    let fail;
    api.switchCatalog = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve, reject) => { fail = reject; }))
      .mockRejectedValue(new Error("busy opening another"));
    let switching;
    act(() => { switching = workspace.switchCatalog("/other.afcatalog").catch(() => "failed"); });
    await settle(60_000);
    expect(await act(() => workspace.switchCatalog("/third.afcatalog").catch(() => "busy"))).toBe("busy");
    await settle();
    expect(readOf("photo-8")).toBe(1);
    fail(new Error("can't be opened"));
    expect(await act(() => switching)).toBe("failed");
    await settle();
    expect(readOf("photo-8")).toBe(2);
    delete api.switchCatalog;
  });

  it("don't come once nothing is selected any more", async () => {
    const answer = hold("getAssetDetailById");
    await select("photo-7");
    await select(null);
    await answer.release();
    expect(workspace.detail).toBe(null);
  });
});

it("a version picked in the Inspector leaves a view it no longer belongs to, and the selection, when it is flagged", async () => {
  let gone = null;
  vi.spyOn(api, "browseImages").mockImplementation(async () => ["a", "b"].filter((id) => id !== gone).map((id) => ({ asset_id: id, app_flag: 1 })));
  api.setAssetFlag = vi.fn(async () => { gone = "b"; });
  act(() => workspace.setFilters({ flag: ["pick"] }));
  await settle(1000);
  await act(() => workspace.revealAsset("b"));
  await settle();
  expect(workspace.selectedAssetId).toBe("b");
  await act(() => workspace.setAssetFlag(["b"], "reject"));
  await settle(1000);
  expect(workspace.filteredItems.map(({ asset_id: id }) => id)).toEqual(["a"]);
  expect(workspace.selectedAssetId).toBe(null);
});

describe("a start that goes back to where the user was", () => {
  const COLLECTIONS = [
    { collection_id: "trips", kind: "manual", name: "Trips" },
    { collection_id: "best", kind: "smart", name: "Best", rules: { status: "all", search: "", filters: { rating_min: 4 } } },
    { collection_id: "bare", kind: "smart", name: "Its tag was deleted", rules: null },
  ];
  const FOLDER = "/Photos/2026";
  const browsed = [];
  const openedAt = (read) => read.collectionId || read.base?.filters.in_folder || read.base?.filters.rating_min || read.filters?.person_group || read.status;

  // The app closed, and opened again at `place`.
  async function startAt(place) {
    act(() => root.unmount());
    browsed.length = 0;
    onPersonOpened.mockClear();
    root = createRoot({ ...document, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
    await show({ startPlace: place });
  }
  const gridReads = () => browsed.filter((read) => read.limit !== 1).map(openedAt);

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(api, "listCollections").mockImplementation(async () => COLLECTIONS);
    api.listPeopleGroups = vi.fn(async () => [{ group_id: "lin", name: "Lin Xi" }]);
    api.find = vi.fn(async () => null);
    const photos = (kind) => Array.from({ length: 5 }, (_, index) => ({ asset_id: `${kind}-${index}` }));
    vi.spyOn(api, "browseImages").mockImplementation(async (read) => {
      browsed.push(read);
      return photos("library").slice(0, read.limit);
    });
    api.browseCollection = vi.fn(async (collectionId, read) => {
      browsed.push({ ...read, collectionId });
      return photos(collectionId);
    });
  });

  for (const [name, place, at] of [
    ["a collection", { collection: "trips" }, "trips"],
    ["a smart collection", { smart: "best" }, 4],
    ["a folder on disk", { folder: FOLDER }, FOLDER],
    ["a person", { person: "lin" }, "lin"],
    ["a view of the library", { status: "rated" }, "rated"],
  ]) {
    it(`opens ${name}, and reads nothing else for the grid`, async () => {
      await startAt(place);
      await settle();
      expect(gridReads()).toEqual([at]);
      expect(workspace.returning).toBe(false);
      expect(cards()).toBe(5);
      expect(pushToast).not.toHaveBeenCalled();
    });
  }

  it("says who the person is", async () => {
    await startAt({ person: "lin" });
    await settle();
    expect(onPersonOpened).toHaveBeenCalledExactlyOnceWith({ group_id: "lin", name: "Lin Xi" });
  });

  it("opens All Assets, without a word, when it is gone", async () => {
    for (const place of [{ collection: "gone" }, { smart: "gone" }, { smart: "bare" }, { person: "gone" }]) {
      await startAt(place);
      await settle();
      expect(gridReads()).toEqual(["all"]);
      expect(workspace).toMatchObject({ returning: false, status: "all", activeCollectionId: null });
    }
    expect(onPersonOpened).not.toHaveBeenCalled();
    expect(pushToast).not.toHaveBeenCalled();
  });

  it("is held by nothing that comes by itself meanwhile, which reads the place once it is open", async () => {
    const answer = hold("listCollections");
    await startAt({ collection: "trips" });
    await act(async () => { catalogChanged({ scope: "assets" }); void workspace.refreshAll({ preserveView: true }); });
    await settle();
    expect(workspace.returning).toBe(true);
    expect(gridReads()).toEqual([]);
    await answer.release();
    await settle();
    expect(workspace.activeCollectionId).toBe("trips");
    expect(new Set(gridReads())).toEqual(new Set(["trips"]));
  });

  for (const [name, act_, at] of [
    ["All Assets", () => workspace.setStatusFilter("all"), "all"],
    ["another place", () => workspace.setStatusFilter("recent"), "recent"],
    ["a page, which leaves the collection behind", () => workspace.clearCollection(), "all"],
    ["what an agent shows", () => { void workspace.revealAssets(["library-3"]); }, "all"],
    ["a filter's slider, which has yet to change the filters,", () => workspace.setFilters((latest) => latest), "all"],
  ]) {
    it(`gives way to ${name} opened meanwhile`, async () => {
      const answer = hold("listCollections");
      await startAt({ collection: "trips" });
      await act(async () => act_());
      await answer.release();
      await settle();
      expect(workspace.activeCollectionId).toBeNull();
      expect(gridReads()).toEqual([at]);
      expect(cards()).toBe(5);
    });
  }

  it("gives way to a search typed meanwhile", async () => {
    const answer = hold("listCollections");
    await startAt({ collection: "trips" });
    act(() => workspace.setQuery("sea"));
    await answer.release();
    await settle(3000);
    expect(workspace.activeCollectionId).toBeNull();
    expect(workspace.query).toBe("sea");
  });
});
