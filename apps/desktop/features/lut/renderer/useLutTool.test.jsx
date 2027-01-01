// The LUT tool on React itself, without its panel, and in the editor's history.
// Its thumbnail queue has the panel's cells played by the test: a cell asks
// once when it comes into view (its observer doesn't fire again while it stays
// there) and gives its place up when it leaves or has its thumbnail
// (LutPanel.test.jsx).

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createImageLayer } from "../../../shared/editDocument.mjs";
import { adjustmentsOf, lutOf, setLut } from "../../../src/components/editor/doc/canvasCommands";
import { photoOf, setNodeFields } from "../../../src/components/editor/doc/commands";
import { attachNode, newText } from "../../../src/components/editor/doc/newNodes";
import { UPRIGHT, blankDoc } from "../../../src/components/editor/doc/photoDoc";
import { lutOfPicture } from "../../../src/components/editor/doc/pictureEdits";
import { put } from "../../../src/components/editor/doc/testing/edit";
import { EditedPicture, lookOfPicture } from "../../../src/components/editor/render/editedPicture";
import { createRoiStore } from "../../../src/components/editor/render/roiRaster";
import { useEditDocument } from "../../../src/components/editor/state/useEditDocument";
import { useEditorView } from "../../../src/components/editor/state/useEditorView";
import { cropOfBox } from "../../../src/testing/cropOfBox";
import { readPref } from "../../../src/utils/prefs";
import { useLutTool } from "./useLutTool";

const i18n = vi.hoisted(() => ({ t: (key) => key })); // the same one with every render, as i18next's is
vi.mock("react-i18next", () => ({ useTranslation: () => i18n }));
// `scanned`: a scan has read the folders, and says so once this is settled.
const library = vi.hoisted(() => ({ luts: null, used: [], scanned: null }));
vi.mock("../../../src/api", () => ({
  default: {
    has: (name) => name === "noteLutUsed" || (["listLuts", "importLuts"].includes(name) && !!library.luts),
    noteLutUsed: async (id) => { library.used.push(id); return { recent: [id] }; },
    listLuts: async () => {
      const { luts } = library;
      await library.scanned;
      return { luts };
    },
    // A file of that name, copied into the library; one that is there is said to be.
    importLuts: async ([id]) => {
      if (library.luts.some((lut) => lut.id === id)) return { imported: [], duplicates: [id], failed: [] };
      library.luts = [...library.luts, { id, name: id, group: "Mine", source: "library", root: "", recent: -1, revision: "1" }];
      return { imported: [id], duplicates: [], failed: [] };
    },
    trashLut: async (id) => { library.luts = library.luts.filter((lut) => lut.id !== id); return {}; },
  },
}));
vi.mock("../../../src/components/confirm", () => ({ confirm: async () => true }));

// Grading is done when the test says so: every request waits in `jobs`.
const pool = vi.hoisted(() => ({ jobs: [], gradeCanvas: null, replaced: new Set() }));
vi.mock("./lut/lutPool", () => ({
  gradePixels: (id, pixels, strength, { revision }) => new Promise((resolve, reject) => {
    pool.jobs.push({ id, revision, base: pixels[0], resolve: () => resolve(pixels), reject });
  }),
  onLutReplaced: (listener) => {
    pool.replaced.add(listener);
    return () => pool.replaced.delete(listener);
  },
  gradeCanvas: (...args) => pool.gradeCanvas(...args),
  hashOfGrade: (id, revision) => `the hash of ${id}@${revision}`,
  thumbnailConcurrency: () => 2,
  fullSizeParallelism: () => 3,
  releaseLutWorkers: () => {},
  forgetLut: () => {},
  isLutFault: () => false,
  LutError: class LutError extends Error {},
  lutPoolInfo: () => ({}),
}));

// The thumbnails' picture read back as a worker would: here, the canvas itself.
vi.mock("../../../src/components/editor/render/inMemoryCopy", () => ({ inMemoryCopy: async (canvas) => canvas }));

// Just enough of a document for a component that draws nothing, and canvases
// that remember which photo they hold: its number goes into the pixels and
// comes out of the "JPEG".
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = {
    ...on,
    nodeType: 9,
    createElement: () => {
      let mark = null;
      return {
        getContext: () => ({
          setTransform: () => {},
          drawImage: (source) => { mark = source.mark; },
          getImageData: (x, y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4).fill(mark) }),
          putImageData: (image) => { mark = image.data[0]; },
        }),
        toDataURL: () => `photo ${mark}`,
      };
    },
  };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("ImageData", class {
    constructor(data) { this.data = data; }
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

const photo = (mark) => ({ mark, width: 3, height: 2 });
// A picture put on the photo, with this LUT.
const added = (id, lut) => createImageLayer({
  id, source: { kind: "file", path: `/${id}.png` }, natural: { w: 9, h: 6 }, anchor: { u: 0.5, v: 0.5 }, scale: 0.4, adjustments: adjustmentsOf(lut),
});

let root;
let tool; // what the hook returned last
const renders = []; // whether the grade was the one asked for, in each render
const seen = []; // what each render had to show: the LUT's grade of which photo, and how
function Host(props) {
  tool = useLutTool({
    open: true, active: true, previewSource: null, lut: null, editRef: { current: { doc: blankDoc({ s1: { w: 600, h: 400 } }) } },
    apply: () => {}, record: () => {}, ...props,
  });
  renders.push(tool.gradeCurrent);
  seen.push({ id: tool.gradedId, of: tool.gradedPreview?.mark ?? null, shown: tool.shown, grading: tool.grading, turned: tool.gradedTransformed });
  return null;
}
const show = (props) => act(async () => root.render(<Host {...props} />));

const ask = (...ids) => act(async () => ids.forEach((id) => tool.requestThumb(id)));
const leave = (...ids) => act(async () => ids.forEach((id) => tool.cancelThumb(id)));
// Finish the jobs under way, and those started in their place, until none is.
async function finishAll() {
  while (pool.jobs.length) {
    const jobs = pool.jobs.splice(0);
    await act(async () => jobs.forEach((job) => job.resolve()));
  }
}
const underWay = () => pool.jobs.map((job) => `${job.id} of photo ${job.base}`);
// The library read again, of these LUTs: [id, the version of its file].
const listed = (...luts) => act(async () => {
  library.luts = luts.map(([id, revision]) => ({ id, name: id, group: "Pack", source: "user", root: "", recent: -1, revision }));
  await tool.refresh();
});

beforeEach(() => {
  const container = stubDocument();
  library.luts = null;
  library.used = [];
  library.scanned = null;
  pool.jobs = [];
  pool.gradeCanvas = vi.fn(() => new Promise(() => {}));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("LUT thumbnails when the picture changes", () => {
  it("draws the ones queued or under way again, of the new picture", async () => {
    await show({ previewSource: photo(1) });
    await ask("a", "b", "c", "d");
    expect(underWay()).toEqual(["a of photo 1", "b of photo 1"]); // two at a time
    await show({ previewSource: photo(2) });
    await finishAll();
    expect(["a", "b", "c", "d"].map(tool.thumbs.get)).toEqual(Array(4).fill("photo 2"));
  });

  it("starts the new one of a LUT while the old one is still being made", async () => {
    await show({ previewSource: photo(1) });
    await ask("a");
    await show({ previewSource: photo(2) });
    expect(underWay()).toEqual(["a of photo 1", "a of photo 2"]);
    // The old one lands last and is dropped.
    const [old, fresh] = pool.jobs.splice(0);
    await act(async () => fresh.resolve());
    await act(async () => old.resolve());
    expect(tool.thumbs.get("a")).toBe("photo 2");
    expect(underWay()).toEqual([]);
  });

  it("draws the ones asked for while the picture was on its way (a RAW's render)", async () => {
    await show({ previewSource: photo(1), baseReady: false });
    await ask("a", "b", "c");
    expect(underWay()).toEqual([]);
    await show({ previewSource: photo(2), baseReady: true });
    await finishAll();
    expect(["a", "b", "c"].map(tool.thumbs.get)).toEqual(Array(3).fill("photo 2"));
  });

  it("draws nothing for the cells out of view, nor for the ones that had theirs until they ask", async () => {
    await show({ previewSource: photo(1) });
    await ask("a", "b", "c", "d");
    await leave("d"); // scrolled away
    await finishAll();
    expect(["a", "b", "c", "d"].map(tool.thumbs.get)).toEqual([...Array(3).fill("photo 1"), undefined]);
    await leave("a", "b", "c"); // what a cell does once it has its thumbnail
    await show({ previewSource: photo(2) });
    expect(underWay()).toEqual([]);
    expect(["a", "b", "c"].map(tool.thumbs.get)).toEqual(Array(3).fill(undefined));
    await ask("a");
    await finishAll();
    expect(tool.thumbs.get("a")).toBe("photo 2");
  });

  it("draws one that another of its cells still wants (Favorites and its pack)", async () => {
    await show({ previewSource: photo(1), baseReady: false });
    await ask("a", "a");
    await leave("a");
    await show({ previewSource: photo(2), baseReady: true });
    await finishAll();
    expect(tool.thumbs.get("a")).toBe("photo 2");
  });

  it("stops with the tool: what was queued isn't drawn behind another one, what was under way is kept", async () => {
    await show({ previewSource: photo(1) });
    await ask("a", "b", "c");
    await show({ previewSource: photo(1), active: false });
    await finishAll();
    expect(["a", "b", "c"].map(tool.thumbs.get)).toEqual(["photo 1", "photo 1", undefined]);
  });
});

describe("LUT thumbnails of a list that is left and opened again", () => {
  const picture = photo(1);
  const all = ["a", "b", "c"];
  async function made(props) {
    await show({ previewSource: picture, ...props });
    await ask(...all);
    await finishAll();
    await leave(...all);
  }

  it("are there, and none is made again; what was still waiting then is", async () => {
    await made();
    await ask("d", "e", "f");
    await show({ previewSource: picture, active: false });
    await leave("d", "e", "f");
    await finishAll();
    expect(all.map(tool.thumbs.get)).toEqual(Array(3).fill("photo 1"));
    await show({ previewSource: picture });
    await ask(...all, "d", "e", "f");
    expect(underWay()).toEqual(["f of photo 1"]);
    await finishAll();
    expect(tool.thumbs.size).toBe(6);
  });

  it("are of another picture where the photo is another by then", async () => {
    await made();
    for (const props of [{ geometry: { ...UPRIGHT, orient: { q: 0, flop: true } } }, { previewSource: photo(2) }]) {
      await show({ previewSource: picture, active: false, ...props });
      await show({ previewSource: picture, ...props });
      expect(all.map(tool.thumbs.get)).toEqual(Array(3).fill(undefined));
      await ask(...all);
      await finishAll();
      await leave(...all);
      expect(tool.thumbs.size).toBe(3);
    }
  });

  it("are let go of with the photo, and as the editor closes", async () => {
    await made({ opening: "1" });
    await show({ previewSource: picture, active: false, opening: "2" });
    expect(tool.thumbs.size).toBe(0);
    await made({ opening: "2" });
    await show({ previewSource: null, open: false, opening: "2" });
    expect(tool.thumbs.size).toBe(0);
  });

  it("are made for the photo opened next with the list still open, though its picture is the same", async () => {
    await made({ opening: "1" });
    await leave(...all);
    await show({ previewSource: picture, opening: "2" });
    expect(all.map(tool.thumbs.get)).toEqual(Array(3).fill(undefined));
    await ask(...all);
    await finishAll();
    expect(all.map(tool.thumbs.get)).toEqual(Array(3).fill("photo 1"));
  });

  it("one that could not be made is tried again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await show({ previewSource: picture });
    await ask("a");
    for (let i = 0; i < 3; i += 1) await act(async () => pool.jobs.splice(0)[0].reject(new Error("no")));
    expect([tool.thumbs.get("a"), tool.errors]).toEqual([null, { a: "failed" }]);
    await leave("a");
    await show({ previewSource: picture, active: false });
    await show({ previewSource: picture });
    await ask("a");
    await finishAll();
    expect([tool.thumbs.get("a"), tool.errors.a]).toEqual(["photo 1", undefined]);
    vi.restoreAllMocks();
  });

  it("tell only who shows them: the hook, and the editor with it, isn't rendered", async () => {
    await show({ previewSource: picture });
    const told = vi.fn();
    tool.thumbs.subscribe("a", told);
    await ask(...all);
    const { length } = renders;
    await finishAll();
    expect([told.mock.calls.length, renders.length]).toEqual([1, length]);
  });
});

describe("LUT thumbnails and the crop", () => {
  const picture = { mark: 1, width: 600, height: 400 };
  // The photo cropped to its left part, as wide as this, and turned.
  const crop = (width, height = 1, orient = UPRIGHT.orient) => ({ ...UPRIGHT, orient, crop: cropOfBox({ x: 0, y: 0, width, height }) });
  // Each one made says how wide for its height its picture was.
  const askedAt = async (...ids) => {
    await ask(...ids);
    await finishAll();
    return tool.thumbAspect;
  };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const wait = (ms) => act(async () => vi.advanceTimersByTime(ms));

  it("the tool opens on the crop as it is", async () => {
    await show({ previewSource: picture, active: false });
    await show({ previewSource: picture, active: false, geometry: crop(0.5) });
    await show({ previewSource: picture, geometry: crop(0.5) });
    expect(await askedAt("a")).toBeCloseTo(0.75, 2);
    expect(tool.thumbs.get("a")).toBe("photo 1");
  });

  it("another crop shows once it has been still for 200 ms, and only then is anything made again", async () => {
    await show({ previewSource: picture, geometry: crop(0.5) });
    await askedAt("a");
    for (const width of [0.52, 0.55, 0.6]) {
      await show({ previewSource: picture, geometry: crop(width) });
      await wait(150);
      expect(tool.thumbAspect).toBeCloseTo(0.75, 2);
      expect(tool.thumbs.get("a")).toBe("photo 1");
    }
    await wait(50);
    expect(tool.thumbAspect).toBeCloseTo(0.9, 2);
    expect(tool.thumbs.get("a")).toBe(undefined);
  });

  it("a rounding error, or a crop that comes back, is no change", async () => {
    await show({ previewSource: picture, geometry: crop(0.5) });
    await askedAt("a");
    await show({ previewSource: picture, geometry: crop(0.5 + 1e-9) });
    await wait(1000);
    await show({ previewSource: picture, geometry: crop(0.6) });
    await wait(100);
    await show({ previewSource: picture, geometry: crop(0.5) });
    await wait(1000);
    expect(tool.thumbs.get("a")).toBe("photo 1");
  });

  it("a turn, a mirror or another picture shows at once, with the crop it comes with", async () => {
    await show({ previewSource: picture, geometry: crop(0.5) });
    await askedAt("a");
    await show({ previewSource: picture, geometry: crop(1, 0.5, { q: 1, flop: false }) });
    expect(tool.thumbAspect).toBeCloseTo(4 / 3, 2);
    expect(tool.thumbs.get("a")).toBe(undefined);
    await show({ previewSource: picture, geometry: crop(0.75, 0.5, { q: 1, flop: true }) });
    expect(tool.thumbAspect).toBeCloseTo(1, 2);
    const next = { mark: 2, width: 600, height: 400 };
    await show({ previewSource: next, geometry: crop(1, 1, { q: 1, flop: true }) });
    expect(await askedAt("a")).toBeCloseTo(2 / 3, 2);
    expect(tool.thumbs.get("a")).toBe("photo 2");
  });

  it("a crop still moving when the tool is left is not made behind another one", async () => {
    await show({ previewSource: picture, geometry: crop(0.5) });
    await show({ previewSource: picture, geometry: crop(0.6) });
    await show({ previewSource: picture, geometry: crop(0.6), active: false });
    await wait(1000);
    expect(tool.thumbAspect).toBe(1);
    await show({ previewSource: picture, geometry: crop(0.6) });
    expect(tool.thumbAspect).toBeCloseTo(0.9, 2);
  });
});

// The sharp raster over the preview (useRoiRaster), graded by the LUT the preview
// shows: `tool.gradedRoi`. Grading is done when the test says so.
describe("the sharp raster's grade", () => {
  const previewSource = { mark: 1, width: 600, height: 400 };
  const gradings = []; // { of: "preview" | "roi", id, strength, options, done(), fail(error) }, under way
  let roi;
  // A raster of this many megapixels.
  const raster = (key, mp = 2) => {
    const size = { w: 2000, h: mp * 500 };
    return { key, size, canvas: { width: size.w, height: size.h }, store: roi?.store ?? createRoiStore() };
  };
  const use = (id, patch = {}, props = {}) => show({ previewSource, roi, lut: id && { id, name: id, strength: 1, ...patch }, ...props });
  const underWay = () => gradings.map(({ of, id }) => `${of} by ${id}`);
  const finish = (of) => act(async () => {
    const [job] = gradings.splice(gradings.findIndex((g) => g.of === of), 1);
    job.done();
  });
  const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  // The preview's grade has landed, and been there for a while.
  async function landed() {
    await finish("preview");
    await wait(150);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    gradings.length = 0;
    roi = null;
    roi = raster("crop 1");
    pool.gradeCanvas = vi.fn((source, id, strength, options) => new Promise((resolve, reject) => {
      const canvas = { width: source.width, height: source.height, mark: source.mark };
      gradings.push({
        of: source === previewSource ? "preview" : "roi", source, id, strength, options, canvas, done: () => resolve(canvas), fail: reject,
      });
    }));
  });
  afterEach(() => vi.useRealTimers());

  it("comes after the preview's own, once that has been there for 150 ms", async () => {
    await use("a");
    await wait(1000);
    expect(underWay()).toEqual(["preview by a"]);
    await finish("preview");
    expect(tool.shown).toBe(true);
    expect(tool.gradedRoi).toBe(null);
    await wait(149);
    expect(underWay()).toEqual([]);
    await wait(1);
    expect(underWay()).toEqual(["roi by a"]);
    const { source, canvas } = gradings[0];
    expect(source).toBe(roi.canvas);
    await finish("roi");
    expect(tool.gradedRoi).toMatchObject({ id: "a", key: "crop 1|a:null" });
    expect([tool.gradedRoi.canvas.width, tool.gradedRoi.canvas.height]).toEqual([2000, 1000]);
    expect(tool.gradedRoi.canvas).not.toBe(canvas); // a copy of it: the other is released
    expect(canvas.width).toBe(0);
    expect(roi.store.get("crop 1|a:null")).toBe(tool.gradedRoi.canvas);
    await wait(1000);
    expect(underWay()).toEqual([]);
  });

  it("is at full strength, whatever the strength is: the editor mixes it in at that", async () => {
    await use("a", { strength: 0.5 });
    expect(gradings[0]).toMatchObject({ of: "preview", strength: 1 });
    await landed();
    expect(gradings[0]).toMatchObject({ of: "roi", strength: 1 });
  });

  it("waits for the pointer to let go of the view or the crop; one there already is shown all the same", async () => {
    const held = { roiBusy: true };
    await use("a");
    await finish("preview");
    await use("a", {}, held);
    await wait(1000);
    expect(underWay()).toEqual([]);
    await use("a");
    await wait(0);
    expect(underWay()).toEqual(["roi by a"]);
    await finish("roi");
    const { canvas } = tool.gradedRoi;
    await use("b");
    await landed();
    await finish("roi");
    await use("a", {}, held); // the preview's is there from before as well
    expect(tool.gradedRoi.canvas).toBe(canvas);
    expect(underWay()).toEqual([]);
  });

  it.each([
    ["the view", (k) => [{}, { viewTransform: { scale: 1, x: k, y: 0 } }]],
    ["the crop", (k) => [{}, { geometry: { ...UPRIGHT, crop: cropOfBox({ x: 0.1 + k / 1000, y: 0.1, width: 0.4, height: 0.4 }) } }]],
    ...["cy", "w", "h"].map((side) => [`the crop's ${side}`, (k) => [{}, { geometry: { ...UPRIGHT, crop: { cx: 0.5, cy: 0.5, w: 0.4, h: 0.4, [side]: 0.4 + k / 1000 } } }]]),
    ["the angle", (k) => [{}, { geometry: { ...UPRIGHT, angle: k } }]],
    ["the strength", (k) => [{ strength: 1 - k / 100 }]],
  ])("waits until %s has been still for 150 ms", async (_, moved) => {
    await use("a");
    await finish("preview");
    for (let k = 1; k <= 5; k += 1) {
      await wait(100);
      await use("a", ...moved(k));
      expect(underWay()).toEqual([]);
    }
    await wait(149);
    expect(underWay()).toEqual([]);
    await wait(1);
    expect(underWay()).toEqual(["roi by a"]);
  });

  it("what is seen and what is being graded are kept, however full the store is, and let go of after", async () => {
    const store = createRoiStore({ maxBytes: 20e6 }); // a raster is 8 MB, and so is its copy
    const put = (key) => store.put(key, { width: 2000, height: 1000 });
    const isKept = (canvas) => canvas.width > 0;
    const at = (key) => { roi = { ...raster(key), store, canvas: put(key) }; };
    at("crop 1");
    const first = roi.canvas;
    await use("a");
    await landed();
    expect(gradings[0].source).toBe(first);
    at("crop 2"); // before the first's grade is done
    await use("a");
    put("more 1");
    expect([first, roi.canvas].map(isKept)).toEqual([true, true]);
    await finish("roi");
    const firstGraded = store.get("crop 1|a:null");
    await wait(0);
    expect(gradings[0].source).toBe(roi.canvas);
    await finish("roi");
    expect(isKept(first)).toBe(false);
    for (const key of ["more 2", "more 3"]) put(key);
    expect([roi.canvas, tool.gradedRoi.canvas].map(isKept)).toEqual([true, true]);
    expect(isKept(firstGraded)).toBe(false);
    const { canvas: graded } = tool.gradedRoi;
    await use(null);
    for (const key of ["more 4", "more 5"]) put(key);
    expect([roi.canvas, graded].map(isKept)).toEqual([true, false]);
    const second = roi.canvas;
    at("crop 3");
    await use(null);
    for (const key of ["more 6", "more 7"]) put(key);
    expect([roi.canvas, second].map(isKept)).toEqual([true, false]);
  });

  it("a raster that comes later is graded at once", async () => {
    const late = roi;
    roi = null;
    await use("a");
    await landed();
    expect(tool.gradedRoi).toBe(null);
    roi = late;
    await use("a");
    await wait(0);
    expect(underWay()).toEqual(["roi by a"]);
  });

  it("by one worker up to 4 megapixels, by all of them above", async () => {
    await use("a");
    await landed();
    expect(gradings[0].options).toEqual({ parallel: 1, revision: null });
    await finish("roi");
    roi = raster("large", 4.2);
    await use("a");
    await wait(0);
    expect(gradings[0].options).toEqual({ parallel: 3, revision: null });
  });

  it("follows the preview: the old LUT's until the new one's grade is shown, then none until its own", async () => {
    await use("a");
    await landed();
    await finish("roi");
    await use("b");
    expect(tool.gradedId).toBe("a");
    expect(tool.gradedRoi.id).toBe("a");
    await finish("preview");
    expect(tool.gradedId).toBe("b");
    expect(tool.gradedRoi).toBe(null);
    await wait(150);
    await finish("roi");
    expect(tool.gradedRoi.id).toBe("b");
    // Back at the first, both of its own are still there.
    await use("a");
    expect([tool.gradedId, tool.gradedRoi.id]).toEqual(["a", "a"]);
    await wait(1000);
    expect(underWay()).toEqual([]);
  });

  it("at no strength is not shown, though it is there", async () => {
    await use("a", { strength: 0 });
    await landed();
    expect([tool.shown, tool.gradedId, tool.strength]).toEqual([false, "a", 0]);
    await use("a", { strength: 0.01 });
    expect(tool.shown).toBe(true);
  });

  it("is none of a LUT taken off, and of no LUT", async () => {
    await use("a");
    await landed();
    await finish("roi");
    await use(null);
    expect(tool.shown).toBe(false);
    expect(tool.gradedRoi).toBe(null);
    await wait(1000);
    expect(underWay()).toEqual([]);
  });

  it("the strength, at 0 too, and holding Compare grade nothing again", async () => {
    await use("a");
    await landed();
    await finish("roi");
    const { canvas } = tool.gradedRoi;
    for (const strength of [0.5, 0, 1]) await use("a", { strength });
    await act(async () => tool.setComparing(true));
    expect(tool.shown).toBe(false);
    await act(async () => tool.setComparing(false));
    await wait(1000);
    expect(tool.gradedRoi.canvas).toBe(canvas);
    expect(underWay()).toEqual([]);
  });

  it("LUTs the arrow keys pass are not queued: one is graded at a time, and then the one stopped on", async () => {
    for (const id of ["a", "b", "c"]) {
      await use(id);
      await finish("preview");
      await wait(60);
    }
    expect(underWay()).toEqual([]);
    await wait(90);
    expect(underWay()).toEqual(["roi by c"]);
    for (const id of ["d", "e", "f"]) {
      await use(id);
      await landed();
      expect(underWay()).toEqual(["roi by c"]);
    }
    await finish("roi");
    await wait(0);
    expect(underWay()).toEqual(["roi by f"]);
    expect(tool.gradedRoi).toBe(null);
    await finish("roi");
    expect(tool.gradedRoi.id).toBe("f");
  });

  it("comes once the preview's grade has been seen for 150 ms, though that was made long before", async () => {
    await use("a");
    await finish("preview");
    await use("b");
    await finish("preview");
    await wait(60);
    await use("a");
    expect(tool.gradedId).toBe("a");
    await wait(149);
    expect(underWay()).toEqual([]);
    await wait(1);
    expect(underWay()).toEqual(["roi by a"]);
  });

  it("a LUT on its way out, while the next one's preview is made, is not graded either", async () => {
    await use("a");
    await finish("preview");
    await wait(60);
    await use("b");
    await wait(1000);
    expect(tool.gradedId).toBe("a");
    expect(underWay()).toEqual(["preview by b"]);
  });

  it("another raster has its own, and the first's is there again with it", async () => {
    await use("a");
    await landed();
    await finish("roi");
    const [first, { canvas }] = [roi, tool.gradedRoi];
    roi = raster("crop 2");
    await use("a");
    expect(tool.gradedRoi).toBe(null);
    await wait(0);
    expect(gradings[0].source).toBe(roi.canvas);
    await finish("roi");
    expect(tool.gradedRoi.key).toBe("crop 2|a:null");
    roi = first;
    await use("a");
    expect(tool.gradedRoi.canvas).toBe(canvas);
  });

  it("one whose raster is gone is dropped", async () => {
    await use("a");
    await landed();
    const { canvas } = gradings[0];
    roi.store.clear(); // another photo, or closed
    await finish("roi");
    expect(canvas.width).toBe(0);
    expect(roi.store.bytes).toBe(0);
    expect(tool.gradedRoi).toBe(null);
  });

  it("one that fails is not tried again, the next LUT's is", async () => {
    await use("a");
    await landed();
    await act(async () => gradings.splice(0)[0].fail(new Error("out of memory")));
    await wait(1000);
    expect(underWay()).toEqual([]);
    expect(tool.gradedRoi).toBe(null);
    expect(tool.shown).toBe(true);
    await use("b");
    await landed();
    expect(underWay()).toEqual(["roi by b"]);
  });

  it("is of the version of the file the preview was graded by, and made again after the preview's when that is", async () => {
    await listed(["x", "v1"]);
    await use("x");
    await landed();
    await finish("roi");
    expect(tool.gradedRoi.key).toBe("crop 1|x:v1");
    // Replaced on disk: the old ones stand in until the preview's new grade is there.
    await listed(["x", "v2"]);
    expect(underWay()).toEqual(["preview by x"]);
    expect(gradings[0].options).toMatchObject({ revision: "v2" });
    expect(tool.gradedRoi.key).toBe("crop 1|x:v1");
    await wait(1000);
    expect(underWay()).toEqual(["preview by x"]); // no raster meanwhile
    await landed();
    expect(tool.gradedRoi).toBe(null);
    expect(underWay()).toEqual(["roi by x"]);
    expect(gradings[0].options).toMatchObject({ revision: "v2" });
    await finish("roi");
    expect(tool.gradedRoi.key).toBe("crop 1|x:v2");
  });

  it("is dropped when the file is replaced while it is made", async () => {
    await listed(["x", "v1"]);
    await use("x");
    await landed();
    await listed(["x", "v2"]);
    const { canvas } = gradings[0];
    await finish("roi");
    expect(canvas.width).toBe(0);
    expect(roi.store.bytes).toBe(0);
    await wait(1000);
    expect(underWay()).toEqual(["preview by x"]);
  });
});

describe("the save's grade", () => {
  it("goes on if the editor closes, over every worker", async () => {
    await show();
    const canvas = photo(1);
    tool.grader({ id: "a", name: "A", strength: 0.5 })(canvas);
    expect(pool.gradeCanvas).toHaveBeenCalledWith(canvas, "a", 0.5, { parallel: 3, save: true, revision: null });
  });

  it("is by the version of the file the library had as the save began", async () => {
    await show();
    await listed(["y", "v1"]);
    const grade = tool.grader({ id: "y", name: "Y", strength: 1 });
    await listed(["y", "v2"]);
    grade(photo(1));
    expect(pool.gradeCanvas.mock.lastCall[3]).toMatchObject({ revision: "v1" });
    expect(grade.hash()).toBe("the hash of y@v1");
    tool.grader({ id: "y", name: "Y", strength: 1 })(photo(1));
    expect(pool.gradeCanvas.mock.lastCall[3]).toMatchObject({ revision: "v2" });
  });

  it("is none without a LUT, or with one that shows nothing", async () => {
    await show();
    expect(tool.grader(null)).toBe(null);
    expect(tool.grader({ id: "a", name: "A", strength: 0 })).toBe(null);
  });
});

// Whether the preview is under the LUT that is chosen, and waiting until it is.
describe("the grade that is asked for", () => {
  const previewSource = { mark: 1, width: 600, height: 400 };
  const gradings = []; // { id, done(), fail(error) }, under way
  const use = (id, patch = {}, props = {}) => show({ previewSource, lut: id && { id, name: id, strength: 1, ...patch }, ...props });
  const done = (id) => act(async () => gradings.splice(gradings.findIndex((g) => g.id === id), 1)[0].done());
  const fail = (id) => act(async () => gradings.splice(gradings.findIndex((g) => g.id === id), 1)[0].fail(new Error("broken")));
  // Asks, and says whether the answer has come.
  function asking() {
    const asked = { over: false };
    asked.promise = tool.whenGraded().then(() => { asked.over = true; });
    return asked;
  }
  const settled = async (asked) => {
    await act(async () => {});
    return asked.over;
  };

  beforeEach(() => {
    gradings.length = 0;
    pool.gradeCanvas = vi.fn((source, id) => new Promise((resolve, reject) => {
      gradings.push({ id, done: () => resolve({ width: source.width, height: source.height }), fail: reject });
    }));
  });

  it("is there without a LUT, without a picture, and closed", async () => {
    await use(null);
    expect(tool.gradeCurrent).toBe(true);
    expect(await settled(asking())).toBe(true);
    await use("a", {}, { previewSource: null });
    expect(tool.gradeCurrent).toBe(true);
    await use("a", {}, { open: false });
    expect(tool.gradeCurrent).toBe(true);
    expect(await settled(asking())).toBe(true);
  });

  it("is there once the LUT's grade is shown, and the wait is over then: no render sees it before", async () => {
    await use("a");
    expect(tool.gradeCurrent).toBe(false);
    const asked = asking();
    expect(await settled(asked)).toBe(false);
    await done("a");
    expect([tool.gradeCurrent, tool.shown, tool.gradedId, tool.gradedRevision]).toEqual([true, true, "a", null]);
    expect(await settled(asked)).toBe(true);
    expect(await settled(asking())).toBe(true);
  });

  it("is not there while the LUT before stands in for the one chosen", async () => {
    await use("a");
    await done("a");
    await use("b");
    expect([tool.gradeCurrent, tool.shown, tool.gradedId]).toEqual([false, true, "a"]);
    const asked = asking();
    await use("c"); // chosen meanwhile: that one's is waited for
    expect(await settled(asked)).toBe(false);
    await done("c");
    expect([tool.gradeCurrent, tool.gradedId]).toEqual([true, "c"]);
    expect(await settled(asked)).toBe(true);
  });

  it("is there at no strength, as nothing of it is seen, and not when the strength comes back", async () => {
    await use("a", { strength: 0 });
    expect(tool.gradeCurrent).toBe(true);
    await use("a", { strength: 0.2 });
    expect(tool.gradeCurrent).toBe(false);
    const asked = asking();
    await use("a", { strength: 0 });
    expect(await settled(asked)).toBe(true);
  });

  it("is there with Compare held: the LUT is graded, whether it is seen or not", async () => {
    await use("a");
    await done("a");
    await act(async () => tool.setComparing(true));
    expect([tool.gradeCurrent, tool.shown]).toEqual([true, false]);
  });

  it("is not waited for when it can't be made", async () => {
    await use("a");
    const asked = asking();
    await fail("a");
    expect([tool.gradeCurrent, tool.shown]).toEqual([true, false]);
    expect(await settled(asked)).toBe(true);
    // Another LUT is; and the broken one again, as it may have been mended.
    await use("b");
    expect(tool.gradeCurrent).toBe(false);
    await use(null);
    await use("a");
    expect(tool.gradeCurrent).toBe(false);
    await done("a");
    expect([tool.gradeCurrent, tool.shown]).toEqual([true, true]);
  });

  it("no thumbnail that failed ends the wait for the preview's own", async () => {
    await use("a");
    const asked = asking();
    const { isLutFault } = await import("./lut/lutPool");
    expect(isLutFault()).toBe(false);
    for (let k = 0; k < 3; k += 1) {
      await ask("a");
      await act(async () => pool.jobs.splice(0).forEach((job) => job.reject(new Error("a hiccup"))));
    }
    expect(tool.errors.a).toBe("failed");
    expect(tool.gradeCurrent).toBe(false);
    expect(await settled(asked)).toBe(false);
    await done("a");
    expect(await settled(asked)).toBe(true);
  });

  it("of another picture is another", async () => {
    await use("a");
    await done("a");
    await use("a", {}, { previewSource: { ...previewSource, mark: 2 } });
    expect(tool.gradeCurrent).toBe(false);
    await done("a");
    expect(tool.gradeCurrent).toBe(true);
  });

  it("of another picture is waited for, though it could not be made of the one before", async () => {
    await use("a");
    await fail("a");
    expect(tool.gradeCurrent).toBe(true);
    renders.length = 0;
    await use("a", {}, { previewSource: { ...previewSource, mark: 2 } });
    expect(new Set(renders)).toEqual(new Set([false])); // from the first
    const asked = asking();
    expect(await settled(asked)).toBe(false);
    await done("a");
    expect(await settled(asked)).toBe(true);
  });

  it("ends the wait when the editor closes, or is gone", async () => {
    await use("a");
    const asked = asking();
    await use("a", {}, { open: false });
    expect(await settled(asked)).toBe(true);
    await use("a");
    const another = asking();
    expect(await settled(another)).toBe(false);
    await act(async () => root.unmount());
    expect(await settled(another)).toBe(true);
    expect(await settled(asking())).toBe(true);
    root = createRoot(stubDocument());
  });

  it("is of the file as it is: replaced in place, the old grade stands in until the new one is there", async () => {
    await listed(["r", "v1"]);
    await use("r");
    await done("r");
    expect([tool.gradeCurrent, tool.gradedRevision, tool.versionOf("r")]).toEqual([true, "v1", "v1"]);
    await listed(["r", "v1"]);
    expect(gradings).toEqual([]); // read again, the same: nothing to make
    await listed(["r", "v2"]);
    expect([tool.gradeCurrent, tool.shown, tool.gradedRevision, tool.versionOf("r")]).toEqual([false, true, "v1", "v2"]);
    const asked = asking();
    await done("r");
    expect([tool.gradeCurrent, tool.shown, tool.gradedRevision]).toEqual([true, true, "v2"]);
    expect(await settled(asked)).toBe(true);
  });

  it("of a LUT that is gone stays: there is no other file to grade by", async () => {
    await listed(["g", "v1"]);
    await use("g");
    await done("g");
    await listed();
    expect(gradings).toEqual([]);
    expect([tool.gradeCurrent, tool.shown, tool.versionOf("g")]).toEqual([true, true, "v1"]);
  });

  it("one that could not be made is made of the file put in its place", async () => {
    await listed(["m", "broken"]);
    await use("m");
    await fail("m");
    expect([tool.shown, tool.errors.m]).toEqual([false, "failed"]);
    await listed(["m", "mended"]);
    expect(tool.gradeCurrent).toBe(false);
    await done("m");
    expect([tool.gradeCurrent, tool.shown, tool.errors.m]).toEqual([true, true, undefined]);
  });

  it("one that could not be made, its LUT being gone, is made once that is back as it was, on the photo and on an added picture", async () => {
    await listed(["d", "v1"]);
    await listed(); // its drive is unplugged
    await use("d");
    await fail("d");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const picture = new EditedPicture({ complete: true, naturalWidth: 9, naturalHeight: 6, width: 9, height: 6 }, lookOfPicture(added("p", { id: "d", name: "D", strength: 1 })), async () => true);
    vi.stubGlobal("document", { ...document, createElement: () => ({ getContext: () => ({ drawImage() {}, setTransform() {} }) }) });
    pool.gradeCanvas.mockImplementationOnce(async () => { throw new Error("no such file"); });
    await act(async () => { await picture.ready(); });
    expect([tool.shown, tool.errors.d, picture.isPending]).toEqual([false, "failed", false]);
    await listed(["d", "v1"]);
    expect(picture.isPending).toBe(true);
    await done("d");
    expect([tool.gradeCurrent, tool.shown, tool.errors.d]).toEqual([true, true, undefined]);
  });

  it("the library is read again where a grade read another version of a file than it has, while the editor is open", async () => {
    await listed(["s", "v1"]);
    await use("s");
    await done("s");
    library.luts = [{ ...library.luts[0], revision: "v2" }];
    await act(async () => pool.replaced.forEach((listener) => listener("s")));
    expect(tool.versionOf("s")).toBe("v2");
    expect(gradings.map(({ id }) => id)).toEqual(["s"]);
    await show({ open: false });
    expect(pool.replaced.size).toBe(0);
  });

  it("the library is read again as the window comes back, in any tool, with a LUT on the photo or on a picture added to it", async () => {
    let focus = null;
    window.addEventListener = (name, listener) => { if (name === "focus") focus = listener; };
    window.removeEventListener = (name, listener) => { if (focus === listener) focus = null; };
    await listed(["f", "v1"]);
    const comesBack = async (revision) => {
      library.luts = [{ ...library.luts[0], revision }];
      await act(async () => focus?.());
      return tool.versionOf("f");
    };
    await use(null, {}, { active: false });
    expect(await comesBack("v2")).toBe("v1");
    await use("f", {}, { active: false });
    expect(await comesBack("v2")).toBe("v2");
    const doc = attachNode(blankDoc({ s1: { w: 600, h: 400 } }), added("cat", { id: "f", name: "f", strength: 1 }));
    await use(null, {}, { active: false, editRef: { current: { doc } } });
    expect(await comesBack("v3")).toBe("v3");
    await use(null, {}, { active: false, editRef: { current: { doc } }, open: false });
    expect(focus).toBe(null);
  });
});

describe("LUT thumbnails when a LUT's file is replaced", () => {
  const revisions = () => pool.jobs.map((job) => `${job.id} ${job.revision}`);

  it("only that LUT's is made again, once its cell asks", async () => {
    await show({ previewSource: photo(1) });
    await listed(["a", "v1"], ["b", "v1"]);
    await ask("a", "b");
    await finishAll();
    await leave("a", "b");
    await listed(["a", "v2"], ["b", "v1"]);
    expect([tool.thumbs.get("a"), tool.thumbs.get("b")]).toEqual([undefined, "photo 1"]);
    await ask("a");
    expect(revisions()).toEqual(["a v2"]);
    await finishAll();
    expect(tool.thumbs.get("a")).toBe("photo 1");
  });

  it("one under way is made of the new file, and the old file's is dropped, though its cell asks once", async () => {
    await show({ previewSource: photo(1) });
    await listed(["a", "v1"]);
    await ask("a");
    await listed(["a", "v2"]);
    expect(revisions()).toEqual(["a v1", "a v2"]);
    const [old, fresh] = pool.jobs.splice(0);
    await act(async () => old.resolve());
    expect(tool.thumbs.get("a")).toBe(undefined);
    await act(async () => fresh.resolve());
    expect(tool.thumbs.get("a")).toBe("photo 1");
    expect(underWay()).toEqual([]);
  });
});

// The photo goes from one picture to another and back: a repaint taken, undone, done again.
describe("pictures of the photo that come and go", () => {
  const [p1, p2, p3] = [1, 2, 3].map((mark) => ({ mark, width: 600, height: 400 }));
  const gradings = []; // { of: the picture's mark, id, revision, canvas, done(), fail() }, under way
  const lut = (id, strength = 1) => id && { id, name: id, strength };
  // Shows a picture under a LUT; what its first render had.
  async function first(previewSource, id = "a", props = {}) {
    seen.length = 0;
    await show({ previewSource, lut: lut(id), ...props });
    return seen[0];
  }
  const done = () => act(async () => gradings.splice(0).forEach((job) => job.done()));
  const graded = () => pool.gradeCanvas.mock.calls.map(([{ mark }, id]) => `${id} of ${mark}`);
  const under = (id, { mark }) => ({ id, of: mark, shown: true, grading: false });

  beforeEach(() => {
    gradings.length = 0;
    pool.gradeCanvas = vi.fn(({ mark, width, height }, id, strength, { revision }) => new Promise((resolve, reject) => {
      const canvas = { mark, width, height };
      gradings.push({ of: mark, id, revision, canvas, done: () => resolve(canvas), fail: () => reject(new Error("broken")) });
    }));
  });

  it("each is graded once: from then on it is under the LUT in the first render that shows it", async () => {
    for (const picture of [p1, p2, p3]) {
      await first(picture);
      await done();
    }
    for (const picture of [p2, p1, p2, p3, p1]) expect(await first(picture)).toMatchObject(under("a", picture));
    expect(graded()).toEqual(["a of 1", "a of 2", "a of 3"]);
  });

  it("one that was never shown is graded before it is, and is under the LUT as it comes", async () => {
    await first(p1);
    await done();
    expect(tool.isReady(p2, lut("a"))).toBe(false);
    seen.length = 0;
    const prepared = tool.prepare(p2, lut("a"));
    await done();
    await prepared;
    expect(tool.isReady(p2, lut("a"))).toBe(true);
    expect(seen).toEqual([]); // nothing of it is on screen
    expect(await first(p2)).toMatchObject(under("a", p2));
    expect(graded()).toEqual(["a of 1", "a of 2"]);
  });

  it("nothing is prepared without a LUT, or for one at no strength", async () => {
    await first(p1, null);
    for (const none of [null, lut("a", 0)]) {
      expect(tool.isReady(p2, none)).toBe(true);
      await tool.prepare(p2, none);
    }
    expect(graded()).toEqual([]);
  });

  it("is graded once for a preparation and a render that ask at the same time", async () => {
    await first(p1);
    const both = [tool.prepare(p1, lut("a")), tool.prepare(p1, lut("a"))];
    await done();
    await Promise.all(both);
    expect(tool.isReady(p1, lut("a"))).toBe(true);
    expect(graded()).toEqual(["a of 1"]);
  });

  it("a step without the LUT between them drops nothing", async () => {
    await first(p1);
    await done();
    expect(await first(p3, null)).toMatchObject({ id: null, shown: false, grading: false });
    expect(await first(p1)).toMatchObject(under("a", p1));
    await first(p1, null);
    expect(await first(p1)).toMatchObject(under("a", p1));
    expect(graded()).toEqual(["a of 1"]);
  });

  it("a LUT changed on one of them: each comes back under the one it had, of two", async () => {
    await first(p1, "a");
    await done();
    await first(p2, "a");
    await done();
    expect(await first(p2, "b")).toMatchObject({ id: "a", of: 2, shown: true, grading: true }); // the last one's stands in
    await done();
    expect(await first(p2, "a")).toMatchObject(under("a", p2));
    expect(await first(p1, "a")).toMatchObject(under("a", p1));
    expect(await first(p2, "b")).toMatchObject(under("b", p2));
    expect(graded()).toEqual(["a of 1", "a of 2", "b of 2"]);
    // A third takes the place of the one asked for longest ago.
    await first(p2, "c");
    await done();
    expect(await first(p2, "b")).toMatchObject(under("b", p2));
    expect(await first(p2, "a")).toMatchObject({ id: "b", grading: true });
  });

  it("another picture's grade never stands in for one that is not there", async () => {
    await first(p1, "a");
    await done();
    expect(await first(p2, "a")).toMatchObject({ id: null, of: null, shown: false, grading: true });
    await done();
    await first(p1, "b"); // on its way when the picture goes
    expect(await first(p2, "b")).toMatchObject({ id: null, of: null, shown: false });
    expect(await first(p1, "b")).toMatchObject({ id: null, of: null, shown: false });
  });

  it("one let go of meanwhile is kept for when it comes back", async () => {
    await first(p1);
    await first(p2);
    await done();
    expect(await first(p1)).toMatchObject(under("a", p1));
    expect(graded()).toEqual(["a of 1", "a of 2"]);
  });

  it("a grade passed on the way does not take the place of the one on screen", async () => {
    await first(p1, "a");
    await done();
    await first(p1, "b");
    await first(p1, "c");
    await first(p1, "a");
    await done(); // of b and of c, both late
    expect(await first(p1, "a")).toMatchObject(under("a", p1));
    expect(graded()).toEqual(["a of 1", "b of 1", "c of 1"]);
  });

  it("has the same turned copy as before, so nothing drawn of it is drawn again", async () => {
    await first(p1);
    await done();
    const { gradedTransformed } = tool;
    await first(p2);
    await done();
    expect((await first(p1)).turned).toBe(gradedTransformed);
    const orient = { q: 1, flop: true };
    const sideways = await first(p1, "a", { geometry: { ...UPRIGHT, orient } });
    expect(sideways).toMatchObject(under("a", p1));
    expect(sideways.turned).not.toBe(gradedTransformed);
    expect((await first(p1)).turned).toBe(gradedTransformed);
    expect(tool.gradeOf(p1, lut("a"), orient)).toEqual({ canvas: sideways.turned, id: "a", revision: tool.versionOf("a") });
    expect(tool.gradeOf(p3, lut("a"), orient)).toBe(null);
    expect(tool.gradeOf(p1, null, orient)).toBe(null);
  });

  it("one that can't be graded is not waited for, and is tried again once it is shown", async () => {
    await first(p1);
    await done();
    const prepared = tool.prepare(p2, lut("a"));
    await act(async () => gradings.splice(0)[0].fail());
    await prepared;
    expect(tool.isReady(p2, lut("a"))).toBe(true);
    expect(tool.errors).toEqual({}); // said of the picture on screen only
    expect(await first(p2)).toMatchObject({ shown: false, grading: true });
    await done();
    expect(await first(p2)).toMatchObject(under("a", p2));
  });

  it("is ready by the file as it is: one replaced in place is prepared again", async () => {
    await listed(["f", "v1"]);
    await first(p1, "f");
    await done();
    void tool.prepare(p2, lut("f"));
    await done();
    expect(tool.isReady(p2, lut("f"))).toBe(true);
    await listed(["f", "v2"]);
    await done();
    expect([p1, p2].map((picture) => tool.isReady(picture, lut("f")))).toEqual([true, false]);
    void tool.prepare(p2, lut("f"));
    expect(gradings[0].revision).toBe("v2");
  });

  it("one that is let go of takes its grades with it, and what is still being made", async () => {
    await first(p1);
    await done();
    await first(p2);
    const prepared = tool.prepare(p3, lut("a"));
    tool.forget(p3);
    const late = gradings.find(({ of }) => of === 3).canvas;
    await done();
    await prepared;
    expect(late.width).toBe(0);
    const kept = tool.gradeOf(p1, lut("a"), UPRIGHT.orient).canvas;
    tool.forget(p1);
    expect(kept.width).toBe(0);
    expect(tool.isReady(p1, lut("a"))).toBe(false);
    expect(tool.isReady(p2, lut("a"))).toBe(true);
  });

  it("one graded before the library was read is not bare when it comes back: its grade stands in for the file's own", async () => {
    for (const picture of [p1, p2]) {
      await first(picture, "unread");
      await done();
    }
    await listed(["unread", "v1"]);
    await done();
    expect(tool.isReady(p1, lut("unread"))).toBe(false);
    expect(await first(p1, "unread")).toEqual({ ...under("unread", p1), grading: true, turned: expect.anything() });
    expect(gradings[0]).toMatchObject({ of: 1, revision: "v1" });
    await done();
    expect(await first(p1, "unread")).toMatchObject(under("unread", p1));
  });

  it("one whose LUT was moved to the Trash is not shown under it any more, and says why, as a save would", async () => {
    await listed(["gone", "v1"], ["there", "v1"]);
    for (const id of ["there", "gone"]) {
      await first(p1, id);
      await done();
    }
    await act(async () => { await tool.trash({ id: "gone", name: "Gone" }); });
    await first(p1, null); // as the tool takes it off the photo
    expect(tool.isReady(p1, lut("gone"))).toBe(false);
    expect(await first(p1, "gone")).toMatchObject({ id: null, shown: false, grading: true }); // undone
    await act(async () => gradings.splice(0)[0].fail());
    expect(tool.errors).toEqual({ gone: "failed" });
    expect(await first(p1, "there")).toMatchObject(under("there", p1));
  });

  it("the editor closed drops them all, and grades nothing more", async () => {
    await first(p1);
    await done();
    const prepared = tool.prepare(p2, lut("a"));
    const [{ canvas }] = gradings;
    await first(p1, "a", { open: false });
    await done();
    await prepared;
    expect(canvas.width).toBe(0);
    // Whoever was about to show one has nothing to wait for.
    expect(tool.isReady(p3, lut("a"))).toBe(true);
    void tool.prepare(p3, lut("a"));
    expect(graded()).toEqual(["a of 1", "a of 2"]);
    expect(await first(p1)).toMatchObject({ id: null, shown: false, grading: true });
  });

  it("says it is grading only while the LUT chosen is", async () => {
    await first(p1);
    expect(tool.grading).toBe(true);
    await first(p1, null); // before it is there
    expect(tool.grading).toBe(false);
    await done();
    expect(tool.grading).toBe(false);
  });
});

describe("the list as it is left", () => {
  const inList = () => [tool.query, [...tool.collapsed], tool.scrollTop.current, tool.cursor?.id ?? null];
  const used = async (props) => {
    await listed(["a", "1"], ["b", "1"]);
    await show(props);
    await act(async () => {
      tool.setQuery("a");
      tool.toggleCollapsed("user||Pack");
      tool.select(library.luts[0], "user||Pack");
    });
    tool.scrollTop.current = 640;
  };
  const asLeft = ["a", ["user||Pack"], 640, "a"];

  it("is found again as long as the photo is open, and is new for the next one", async () => {
    await show({ opening: "1" });
    await used({ opening: "1" });
    expect(inList()).toEqual(asLeft);
    await show({ opening: "1", active: false });
    await show({ opening: "1" });
    expect(inList()).toEqual(asLeft);
    await show({ opening: "2" });
    expect(inList()).toEqual(["", [], 0, null]);
  });

  it("is new where the same photo is opened again", async () => {
    await show({ opening: "1" });
    await used({ opening: "1" });
    await show({ opening: "1", open: false });
    await show({ opening: "1" });
    expect(inList()).toEqual(["", [], 0, null]);
  });

  it("has its groups opened and shut one by one and all at once", async () => {
    await show({});
    await listed(["a", "1"]);
    library.luts = [...library.luts, { ...library.luts[0], id: "b", group: "Other" }];
    await act(async () => { await tool.refresh(); });
    const toggled = async (...key) => {
      await act(async () => tool.toggleCollapsed(...key));
      return [...tool.collapsed].map((k) => k.split("|")[2]);
    };
    expect(await toggled("user||Pack")).toEqual(["Pack"]);
    expect(await toggled()).toEqual(["Pack", "Other"]);
    expect(await toggled("user||Pack")).toEqual(["Other"]);
    expect(await toggled()).toEqual(["Pack", "Other"]);
    expect(await toggled()).toEqual([]);
  });
});

describe("the app's own LUTs in the list", () => {
  it("are under their style and found by the names they are shown by, and the user's by those of their files", async () => {
    await show({});
    const own = (slug, name, group) => ({ id: `builtin:${slug}`, name, group, source: "builtin", root: "", recent: -1, revision: "builtin" });
    library.luts = [
      { id: "a", name: "Dusk", group: "cinematic", source: "library", root: "", recent: -1, revision: "1" },
      own("teal-orange", "Teal Orange", "cinematic"), own("silver", "Silver", "cinematic"), own("mono", "Mono", "mono"),
    ];
    await act(async () => { await tool.refresh(); });
    const list = () => tool.groups.map(({ title, luts }) => [title, luts.map(({ id }) => id)]);
    const [teal, silver, mono] = ["builtin:teal-orange", "builtin:silver", "builtin:mono"];
    expect(list()).toEqual([["cinematic", ["a"]], ["builtIn.groups.cinematic", [teal, silver]], ["builtIn.groups.mono", [mono]]]);
    const found = async (query) => {
      await act(async () => tool.setQuery(query));
      return list().flatMap(([, ids]) => ids);
    };
    expect(await found("Teal O")).toEqual([teal]); // what it is saved by
    expect(await found("names.silver")).toEqual([silver]); // what it is called in the app's language
    expect(await found("groups.cinematic")).toEqual([teal, silver]);
    expect(await found("dusk")).toEqual(["a"]);
  });
});

describe("why the LUT that is on can't be applied", () => {
  const on = (id) => show({ previewSource: photo(1), lut: { id, name: id, strength: 1 } });

  it("is what its file was found to be, or that there is none", async () => {
    await show({});
    await listed(["a", "1"], ["bad", "1"]);
    library.luts[1].error = "not_a_cube";
    await act(async () => { await tool.refresh(); });
    const said = [];
    for (const id of ["a", "bad", "gone"]) {
      await on(id);
      said.push(tool.fault);
    }
    await show({ previewSource: photo(1) });
    expect([...said, tool.fault]).toEqual([null, "not_a_cube", "missing", null]);
  });

  it("is why the photo's own grade failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    pool.gradeCanvas = vi.fn(async () => { throw Object.assign(new Error("no"), { code: "unreadable" }); });
    await show({});
    await listed(["a", "1"]);
    await on("a");
    expect(tool.fault).toBe("unreadable");
    vi.restoreAllMocks();
  });
});

// The tool as the editor has it: what it does goes into the edit there is.
describe("the LUT in the editor's history", () => {
  const entry = (id) => ({ id, name: id });
  const [REST, TEXT] = [700, "words"];
  const opened = { w: 600, h: 400 };
  let editor;
  let given; // what the tool gets besides
  function Editor(props) {
    const view = useEditorView();
    editor = { ...view, ...useEditDocument(view) };
    const { editRef, apply, record, browse, endBrowse } = editor;
    tool = useLutTool({
      open: true, opening: "1", active: true, previewSource: null, lut: lut(), editRef,
      apply, record, browse, endBrowse, ...props,
    });
    return null;
  }
  const showEditor = (props = {}) => {
    given = { ...given, ...props };
    return act(async () => root.render(<Editor {...given} />));
  };
  const openPhoto = (path) => act(async () => {
    editor.end();
    editor.seed({ s1: opened, source: { assetId: 1, path } });
  });
  const run = (fn) => act(async () => fn());
  const wait = (ms) => act(async () => vi.advanceTimersByTime(ms));
  const press = (...ids) => run(() => ids.forEach((id) => tool.browseTo(entry(id), "pack")));
  const at = () => [editor.historyIndexRef.current, editor.historyRef.current.length];
  const photo = () => photoOf(editor.editRef.current.doc);
  const lut = () => lutOf(photo().adjustments);
  const on = () => lut()?.id ?? null;

  beforeEach(async () => {
    vi.useFakeTimers();
    const kept = new Map();
    vi.stubGlobal("localStorage", { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) });
    given = {};
    await showEditor();
    await openPhoto("/a.jpg");
    await run(() => put(editor, [{ ...newText({ text: TEXT }, { id: "t" }), anchor: { u: 0.5, v: 0.5 } }]));
  });
  afterEach(() => vi.useRealTimers());

  // Its file is gone: a picture left with it could not be saved, whichever the list was of.
  it.each([["the photo", null], ["a picture", "other"]])("one moved to the Trash from the list of %s is taken off all of the edit, in one step", async (_what, listOf) => {
    await listed(["gone", "1"], ["there", "1"]);
    const [gone, there] = ["gone", "there"].map((id) => ({ id, name: id, strength: 0.5 }));
    await run(() => put(editor, [added("one", gone), { ...added("hidden", gone), visible: false }, added("other", there)]));
    await run(() => editor.record((doc) => setLut(doc, gone)));
    const lutsNow = () => [on(), ...["one", "hidden", "other"].map((id) => lutOfPicture(photo().children.find((node) => node.id === id))?.id ?? null)];
    expect(lutsNow()).toEqual(["gone", "gone", "gone", "there"]);
    if (listOf) await showEditor({ picture: { id: listOf, lut: there, geometry: UPRIGHT, source: null } });
    const [index, steps] = at();
    await run(() => tool.trash(entry("gone")));
    expect([lutsNow(), at()]).toEqual([[null, null, null, "there"], [index + 1, steps + 1]]);
    await run(() => editor.undo());
    expect([lutsNow(), at()]).toEqual([["gone", "gone", "gone", "there"], [index, steps + 1]]);
    await run(() => editor.redo());
    // One nothing has makes no step.
    await listed(["unused", "1"]);
    await run(() => tool.trash(entry("unused")));
    expect(at()).toEqual([index + 1, steps + 1]);
  });

  it("a picture that is back under one moved to the Trash is not drawn with what was made of it before", async () => {
    await listed(["gone", "1"]);
    pool.gradeCanvas = vi.fn(async (canvas) => canvas);
    const picture = { mark: 1, complete: true, naturalWidth: 9, naturalHeight: 6 };
    const back = () => new EditedPicture(picture, lookOfPicture(added("cat", { id: "gone", name: "gone", strength: 1 })), async () => true);
    await back().ready();
    expect(back().isPending).toBe(false);
    await run(() => tool.trash(entry("gone")));
    expect(back().isPending).toBe(true);
  });

  it("the one the arrow keys stop on is a step after 0.7 s, and a recent one", async () => {
    await press("a", "b");
    await wait(REST - 1);
    await press("c");
    await wait(REST - 1);
    expect([on(), ...at(), ...library.used]).toEqual(["c", 1, 2]);
    await wait(1);
    expect([on(), ...at(), ...library.used]).toEqual(["c", 2, 3, "c"]);
    await run(() => editor.undo());
    expect([on(), photo().children.length]).toEqual([null, 1]);
  });

  const faded = (doc) => setNodeFields(doc, "t", { opacity: 0.5 });
  const isFaded = () => photo().children[0].opacity === 0.5;
  it.each([
    ["a command", () => editor.command(faded), isFaded],
    ["a commit", () => editor.record(faded), isFaded],
    ["a crop", () => editor.recordGeometry({ ...photo().geometry, orient: { q: 1, flop: false } }), () => photo().geometry.orient.q === 1],
    ["a gesture", () => {
      for (const opacity of [0.9, 0.5]) editor.applyDoc((doc) => setNodeFields(doc, "t", { opacity }));
    }, isFaded, () => editor.commitCurrent()],
  ])("%s before that is a step after the LUT's own, and an undo takes back that one alone", async (_what, edit, isDone, release = () => {}) => {
    await press("a", "b");
    await wait(300);
    await run(edit);
    await wait(REST); // the arrows' timer, during the gesture
    await run(release);
    expect([on(), ...at(), isDone()]).toEqual(["b", 3, 4, true]);
    expect(library.used).toEqual(["b"]);
    await run(() => editor.undo());
    expect([on(), isDone()]).toEqual(["b", false]);
    await run(() => editor.undo());
    expect([on(), photo().children.length]).toEqual([null, 1]);
  });

  it("an undo before that takes the LUT back and nothing before it, and it is no recent one", async () => {
    await press("a", "b");
    await wait(300);
    await run(() => editor.undo());
    await wait(REST);
    expect([on(), photo().children.length, ...at()]).toEqual([null, 1, 1, 3]);
    expect(library.used).toEqual([]);
    await run(() => editor.redo());
    expect(on()).toBe("b");
  });

  it("the next photo gets nothing of it", async () => {
    await press("a");
    await wait(300);
    await showEditor({ opening: "2" });
    await openPhoto("/b.jpg");
    await wait(2 * REST);
    expect([on(), ...at(), ...library.used]).toEqual([null, 0, 1]);
  });

  it("nor does one that comes with the same render", async () => {
    await press("a");
    await run(() => {
      editor.end();
      editor.seed({ s1: opened, source: { assetId: 2, path: "/b.jpg" } });
      given = { ...given, opening: "2" };
      root.render(<Editor {...given} />);
    });
    await wait(2 * REST);
    expect([on(), ...at(), ...library.used]).toEqual([null, 0, 1]);
  });

  it("the list left, it is a step at once", async () => {
    await press("a");
    await showEditor({ active: false });
    expect([on(), ...at(), ...library.used]).toEqual(["a", 2, 3, "a"]);
    await wait(REST);
    expect(at()).toEqual([2, 3]);
  });

  it("and with flushBrowse, which is nothing where the arrows weren't", async () => {
    await press("a");
    for (let i = 0; i < 2; i += 1) await run(() => tool.flushBrowse());
    expect([...at(), ...library.used]).toEqual([2, 3, "a"]);
  });

  it("one imported is on, and so is the copy there was; one that is on already stays", async () => {
    await listed(["a", "1"]);
    for (const id of ["new", "a"]) {
      await run(() => tool.importPaths([id]));
      expect(on()).toBe(id);
    }
    const steps = at();
    await run(() => tool.importPaths(["a"]));
    expect([on(), ...at()]).toEqual(["a", ...steps]);
  });

  it("one imported while the library was being read is found in it all the same", async () => {
    await listed(["a", "1"]);
    const scan = Promise.withResolvers();
    library.scanned = scan.promise;
    await run(() => { void tool.refresh(); }); // the window is back, as the file dialog closes
    await run(() => { void tool.importPaths(["new"]); });
    library.scanned = null;
    await run(() => scan.resolve());
    expect([on(), tool.library.luts.length]).toEqual(["new", 2]);
  });

  // On Windows a RAW itself takes none (docs/lut-plan.md).
  it("a photo that takes none gets none: by a click, by the arrows, nor from an import that ends with the list left", async () => {
    await listed(["a", "1"]);
    await run(() => put(editor, [added("one", null)]));
    await showEditor({ photoTakesOne: () => false });
    const steps = at();
    await run(() => tool.select(entry("a")));
    await press("a");
    expect([on(), ...at(), ...library.used]).toEqual([null, ...steps]);

    const scan = Promise.withResolvers();
    library.scanned = scan.promise;
    await showEditor({ picture: { id: "one", lut: null, geometry: UPRIGHT, source: null } });
    await run(() => { void tool.importPaths(["new"]); });
    await showEditor({ active: false, picture: null });
    await run(() => scan.resolve());
    expect([on(), ...at(), tool.library.luts.length]).toEqual([null, ...steps, 2]);

    // A picture put on it takes one all the same.
    await showEditor({ active: true, picture: { id: "one", lut: null, geometry: UPRIGHT, source: null } });
    await run(() => tool.select(entry("a")));
    expect([on(), lutOfPicture(photo().children.find(({ id }) => id === "one"))?.id]).toEqual([null, "a"]);
  });
  it("whether the photo takes one is asked of the edit as it is by then", async () => {
    const asked = [];
    await showEditor({ photoTakesOne: (doc) => { asked.push(doc === editor.editRef.current.doc); return true; } });
    await run(() => tool.select(entry("a")));
    await press("b");
    expect([on(), asked]).toEqual(["b", [true, true]]);
  });

  it.each([
    ["the next photo open", { opening: "2" }, () => openPhoto("/b.jpg"), [0, 1]],
    ["the editor closed", { open: false }, () => run(() => editor.end()), [-1, 0]],
  ])("one that is in the library only with %s is put on nothing", async (_when, later, leave, steps) => {
    await listed(["a", "1"]);
    const scan = Promise.withResolvers();
    library.scanned = scan.promise;
    await run(() => { void tool.importPaths(["new"]); });
    await showEditor(later);
    await leave();
    await run(() => scan.resolve());
    expect([on(), ...at(), tool.library.luts.length]).toEqual([null, ...steps, 2]);
  });

  it("a click on another is a step after it", async () => {
    await press("a");
    await run(() => tool.select(entry("b"), "pack"));
    expect([on(), ...at(), ...library.used]).toEqual(["b", 3, 4, "a", "b"]);
    await run(() => editor.undo());
    expect(on()).toBe("a");
  });

  it("the strength dragged is one step after it, of the LUT the arrows were on", async () => {
    const strength = () => lut().strength;
    await press("a");
    for (const value of [0.8, 0.6]) await run(() => tool.setStrength(value));
    expect(library.used).toEqual(["a"]);
    await wait(REST);
    expect([strength(), ...at()]).toEqual([0.6, 2, 3]);
    await run(() => tool.setStrength(0.6, { commit: true }));
    expect(at()).toEqual([3, 4]);
    await run(() => editor.undo());
    expect([on(), strength()]).toEqual(["a", 1]);
  });

  it("one chosen again is taken off, and chosen once more is on: each a step", async () => {
    const seen = [];
    for (let i = 0; i < 3; i += 1) {
      await run(() => tool.select(entry("a"), "pack"));
      seen.push([on(), ...at()]);
    }
    expect(seen).toEqual([["a", 2, 3], [null, 3, 4], ["a", 4, 5]]);
    expect(library.used).toEqual(["a", "a"]);
    await press("b");
    await run(() => tool.select(entry("b"), "pack")); // the arrows' own, before they have stopped
    expect([on(), ...at()]).toEqual([null, 6, 7]);
  });

  it("the next LUT has the strength of the one before it, by a click and by the arrows, with none between them that last set", async () => {
    await run(() => tool.select(entry("a")));
    expect(lut()).toEqual({ id: "a", name: "a", strength: 1 });
    for (const value of [0.8, 0.6]) await run(() => tool.setStrength(value));
    // On its way it is this LUT's alone, and no photo's to come.
    expect(readPref("lut.strength", 1)).toBe(1);
    await run(() => tool.select(entry("b")));
    expect(lut()).toEqual({ id: "b", name: "b", strength: 0.6 });
    await press("c");
    expect(lut()).toEqual({ id: "c", name: "c", strength: 0.6 });
    await run(() => tool.setStrength(0.35, { commit: true }));
    expect(readPref("lut.strength", 1)).toBe(0.35);
    await run(() => tool.select(null));
    await run(() => tool.select(entry("a")));
    expect(lut()).toEqual({ id: "a", name: "a", strength: 0.35 });
    await showEditor({ opening: "2" });
    await openPhoto("/b.jpg");
    await press("b");
    expect(lut()).toEqual({ id: "b", name: "b", strength: 0.35 });
  });

  it("the strength is held to 0 to 1, and is of nothing without a LUT", async () => {
    await run(() => tool.setStrength(0.5, { commit: true }));
    expect([on(), ...at(), readPref("lut.strength", 1)]).toEqual([null, 1, 2, 1]);
    await run(() => tool.select(entry("a")));
    for (const [given, held] of [[1.4, 1], [-0.2, 0]]) {
      await run(() => tool.setStrength(given));
      expect(lut().strength).toBe(held);
      await run(() => tool.setStrength(given, { commit: true }));
      expect([lut().strength, readPref("lut.strength", 1)]).toEqual([held, held]);
    }
  });

  it("the strength let go of where it was is no step", async () => {
    await run(() => tool.select(entry("a")));
    const steps = at();
    for (const value of [0.4, 1]) await run(() => tool.setStrength(value));
    await run(() => tool.setStrength(1, { commit: true }));
    expect(at()).toEqual(steps);
  });

  // It is found by it where the library has another id for the file (openRecipe.js).
  it("the LUT of an edit opened again keeps its file's hash as its strength changes, and another has none", async () => {
    const saved = { id: "gone", name: "Gone", strength: 0.7, hash: "h" };
    await run(() => editor.record((doc, { head }) => setLut(doc, saved, head)));
    await run(() => tool.setStrength(0.4, { commit: true }));
    expect(lut()).toEqual({ ...saved, strength: 0.4 });
    await run(() => tool.select(entry("a")));
    expect(lut()).toEqual({ id: "a", name: "a", strength: 0.4 });
  });

  it("there and back, by the arrows or the strength, is the LUT the step had, its file's hash with it", async () => {
    await run(() => editor.record((doc, { head }) => setLut(doc, { id: "gone", name: "Gone", strength: 0.7, hash: "h" }, head)));
    const [had, steps] = [photo().adjustments, at()];
    await press("a", "gone");
    await wait(REST);
    expect([photo().adjustments, at()]).toEqual([had, steps]);
    for (const value of [0.4, 0.7]) await run(() => tool.setStrength(value));
    expect(photo().adjustments).toBe(had);
  });

  it("a strength from 0 asks for the render a RAW is graded on, once, where it is the camera's JPEG still", async () => {
    const prepareSource = vi.fn(async () => {});
    const asked = [];
    for (const base of ["embedded", "apple", "rendering", null]) {
      await showEditor({ base, prepareSource });
      await run(() => tool.select(null));
      await run(() => tool.select(entry("a")));
      await run(() => tool.setStrength(0.5, { commit: true }));
      await run(() => tool.setStrength(0, { commit: true }));
      expect(prepareSource).not.toHaveBeenCalled();
      for (const value of [0.1, 0.2]) await run(() => tool.setStrength(value));
      asked.push(prepareSource.mock.calls.length);
      prepareSource.mockClear();
    }
    expect(asked).toEqual([1, 0, 0, 0]);
  });

  it("Compare held is let go of with the list, and with the LUT", async () => {
    await run(() => tool.select(entry("a")));
    const compared = async () => {
      await run(() => tool.setComparing(true));
      return tool.comparing;
    };
    expect(await compared()).toBe(true);
    await run(() => tool.stopComparing());
    expect(tool.comparing).toBe(false);
    await compared();
    await showEditor({ active: false });
    expect(tool.comparing).toBe(false);
    await showEditor({ active: true });
    await compared();
    await run(() => editor.undo());
    expect([on(), tool.comparing]).toEqual([null, false]);
    expect(photoOf(editor.edit.doc).children).toHaveLength(1);
  });

  it("what the cells are given stays the same with every step", async () => {
    const cells = () => [tool.select, tool.requestThumb, tool.cancelThumb, tool.toggleCollapsed, tool.thumbs, tool.groups, tool.errors, tool.collapsed];
    await run(() => tool.select(entry("a")));
    const before = cells();
    await run(() => tool.setStrength(0.4));
    await run(() => tool.setStrength(0.4, { commit: true }));
    await run(() => editor.undo());
    expect(cells().map((value, i) => value === before[i])).toEqual(before.map(() => true));
  });
});
