// The thumbnail queue, with the panel's cells played by the test: a cell asks
// once when it comes into view (its observer doesn't fire again while it stays
// there) and gives its place up when it leaves or has its thumbnail
// (LutPanel.test.jsx).

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoiStore } from "../../../src/components/editor/render/roiRaster";
import { useLutTool } from "./useLutTool";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
const library = vi.hoisted(() => ({ luts: null }));
vi.mock("../../../src/api", () => ({
  default: { has: (name) => name === "listLuts" && !!library.luts, listLuts: async () => ({ luts: library.luts }) },
}));
vi.mock("../../../src/components/confirm", () => ({ confirm: async () => true }));

// Grading is done when the test says so: every request waits in `jobs`.
const pool = vi.hoisted(() => ({ jobs: [], gradeCanvas: null }));
vi.mock("./lut/lutPool", () => ({
  gradePixels: (id, pixels) => new Promise((resolve, reject) => {
    pool.jobs.push({ id, base: pixels[0], resolve: () => resolve(pixels), reject });
  }),
  gradeCanvas: (...args) => pool.gradeCanvas(...args),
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

let root;
let tool; // what the hook returned last
const renders = []; // whether the grade was the one asked for, in each render
function Host(props) {
  tool = useLutTool({
    open: true, active: true, previewSource: null, lut: null, editorStateRef: { current: { lut: null } },
    apply: () => {}, record: () => {}, ...props,
  });
  renders.push(tool.gradeCurrent);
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

beforeEach(() => {
  const container = stubDocument();
  library.luts = null;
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
    expect(["a", "b", "c", "d"].map(tool.thumbFor)).toEqual(Array(4).fill("photo 2"));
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
    expect(tool.thumbFor("a")).toBe("photo 2");
    expect(underWay()).toEqual([]);
  });

  it("draws the ones asked for while the picture was on its way (a RAW's render)", async () => {
    await show({ previewSource: photo(1), baseReady: false });
    await ask("a", "b", "c");
    expect(underWay()).toEqual([]);
    await show({ previewSource: photo(2), baseReady: true });
    await finishAll();
    expect(["a", "b", "c"].map(tool.thumbFor)).toEqual(Array(3).fill("photo 2"));
  });

  it("draws nothing for the cells out of view, nor for the ones that had theirs until they ask", async () => {
    await show({ previewSource: photo(1) });
    await ask("a", "b", "c", "d");
    await leave("d"); // scrolled away
    await finishAll();
    expect(["a", "b", "c", "d"].map(tool.thumbFor)).toEqual([...Array(3).fill("photo 1"), undefined]);
    await leave("a", "b", "c"); // what a cell does once it has its thumbnail
    await show({ previewSource: photo(2) });
    expect(underWay()).toEqual([]);
    expect(["a", "b", "c"].map(tool.thumbFor)).toEqual(Array(3).fill(undefined));
    await ask("a");
    await finishAll();
    expect(tool.thumbFor("a")).toBe("photo 2");
  });

  it("draws one that another of its cells still wants (Favorites and its pack)", async () => {
    await show({ previewSource: photo(1), baseReady: false });
    await ask("a", "a");
    await leave("a");
    await show({ previewSource: photo(2), baseReady: true });
    await finishAll();
    expect(tool.thumbFor("a")).toBe("photo 2");
  });

  it("stops with the tool: what was queued isn't drawn behind another one", async () => {
    await show({ previewSource: photo(1) });
    await ask("a", "b", "c");
    await show({ previewSource: photo(1), active: false });
    await finishAll();
    expect(["a", "b", "c"].map(tool.thumbFor)).toEqual(Array(3).fill(undefined));
  });
});

describe("LUT thumbnails and the crop", () => {
  const picture = { mark: 1, width: 600, height: 400 };
  const crop = (width) => ({ x: 0, y: 0, width, height: 1 });
  const turned = { discreteRotationDeg: 90 };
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
    await show({ previewSource: picture, active: false, normalizedCrop: crop(0.5) });
    await show({ previewSource: picture, normalizedCrop: crop(0.5) });
    expect(await askedAt("a")).toBeCloseTo(0.75, 2);
    expect(tool.thumbFor("a")).toBe("photo 1");
  });

  it("another crop shows once it has been still for 200 ms, and only then is anything made again", async () => {
    await show({ previewSource: picture, normalizedCrop: crop(0.5) });
    await askedAt("a");
    for (const width of [0.52, 0.55, 0.6]) {
      await show({ previewSource: picture, normalizedCrop: crop(width) });
      await wait(150);
      expect(tool.thumbAspect).toBeCloseTo(0.75, 2);
      expect(tool.thumbFor("a")).toBe("photo 1");
    }
    await wait(50);
    expect(tool.thumbAspect).toBeCloseTo(0.9, 2);
    expect(tool.thumbFor("a")).toBe(undefined);
  });

  it("a rounding error, or a crop that comes back, is no change", async () => {
    await show({ previewSource: picture, normalizedCrop: crop(0.5) });
    await askedAt("a");
    await show({ previewSource: picture, normalizedCrop: crop(0.5 + 1e-9) });
    await wait(1000);
    await show({ previewSource: picture, normalizedCrop: crop(0.6) });
    await wait(100);
    await show({ previewSource: picture, normalizedCrop: crop(0.5) });
    await wait(1000);
    expect(tool.thumbFor("a")).toBe("photo 1");
  });

  it("a turn, a mirror or another picture shows at once, with the crop it comes with", async () => {
    await show({ previewSource: picture, normalizedCrop: crop(0.5) });
    await askedAt("a");
    await show({ previewSource: picture, ...turned, normalizedCrop: { x: 0, y: 0, width: 1, height: 0.5 } });
    expect(tool.thumbAspect).toBeCloseTo(4 / 3, 2);
    expect(tool.thumbFor("a")).toBe(undefined);
    await show({ previewSource: picture, ...turned, flipX: true, normalizedCrop: { x: 0, y: 0, width: 0.75, height: 0.5 } });
    expect(tool.thumbAspect).toBeCloseTo(1, 2);
    const next = { mark: 2, width: 600, height: 400 };
    await show({ previewSource: next, ...turned, flipX: true, normalizedCrop: null });
    expect(await askedAt("a")).toBeCloseTo(2 / 3, 2);
    expect(tool.thumbFor("a")).toBe("photo 2");
  });

  it("a crop still moving when the tool is left is not made behind another one", async () => {
    await show({ previewSource: picture, normalizedCrop: crop(0.5) });
    await show({ previewSource: picture, normalizedCrop: crop(0.6) });
    await show({ previewSource: picture, normalizedCrop: crop(0.6), active: false });
    await wait(1000);
    expect(tool.thumbAspect).toBe(1);
    await show({ previewSource: picture, normalizedCrop: crop(0.6) });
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
  const listed = (...luts) => act(async () => {
    library.luts = luts.map(([id, bytes]) => ({ id, name: id, group: "Pack", source: "user", root: "", recent: -1, bytes }));
    await tool.refresh();
  });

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
    expect(tool.gradedRoi).toMatchObject({ id: "a", key: "crop 1|a:undefined" });
    expect([tool.gradedRoi.canvas.width, tool.gradedRoi.canvas.height]).toEqual([2000, 1000]);
    expect(tool.gradedRoi.canvas).not.toBe(canvas); // a copy of it: the other is released
    expect(canvas.width).toBe(0);
    expect(roi.store.get("crop 1|a:undefined")).toBe(tool.gradedRoi.canvas);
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
    await use("a", {}, held);
    await finish("preview");
    expect(tool.gradedRoi.canvas).toBe(canvas);
  });

  it.each([
    ["the view", (k) => [{}, { viewTransform: { scale: 1, x: k, y: 0 } }]],
    ["the crop", (k) => [{}, { normalizedCrop: { x: 0.1 + k / 1000, y: 0.1, width: 0.4, height: 0.4 } }]],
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
    const firstGraded = store.get("crop 1|a:undefined");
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
    expect(gradings[0].options).toEqual({ parallel: 1 });
    await finish("roi");
    roi = raster("large", 4.2);
    await use("a");
    await wait(0);
    expect(gradings[0].options).toEqual({ parallel: 3 });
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
    // Back at the first, its copy is still there.
    await use("a");
    await finish("preview");
    expect(tool.gradedRoi.id).toBe("a");
    await wait(1000);
    expect(underWay()).toEqual([]);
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
    expect(tool.gradedRoi.key).toBe("crop 2|a:undefined");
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

  it("is of the file the preview was graded by: not by another put in its place", async () => {
    await listed(["x", 1000]);
    await use("x");
    await landed();
    await finish("roi");
    expect(tool.gradedRoi.key).toBe("crop 1|x:1000");
    // Replaced on disk: the preview keeps the old grade, and so does its raster.
    await listed(["x", 1001]);
    expect(tool.gradedRoi.key).toBe("crop 1|x:1000");
    // A raster of another crop would be graded by the new file.
    roi = raster("crop 2");
    await use("x");
    await wait(1000);
    expect(underWay()).toEqual([]);
    expect(tool.gradedRoi).toBe(null);
    // Chosen again, both are by the new one.
    await use(null);
    await use("x");
    await landed();
    await finish("roi");
    expect(tool.gradedRoi.key).toBe("crop 2|x:1001");
  });

  it("is dropped when the file is replaced while it is made", async () => {
    await listed(["x", 1000]);
    await use("x");
    await landed();
    await listed(["x", 1001]);
    const { canvas } = gradings[0];
    await finish("roi");
    expect(canvas.width).toBe(0);
    expect(roi.store.bytes).toBe(0);
    await wait(1000);
    expect(underWay()).toEqual([]);
  });
});

describe("the save's grade", () => {
  it("goes on if the editor closes, over every worker", async () => {
    await show();
    const canvas = photo(1);
    tool.grader({ id: "a", name: "A", strength: 0.5 })(canvas);
    expect(pool.gradeCanvas).toHaveBeenCalledWith(canvas, "a", 0.5, { parallel: 3, save: true });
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
    expect([tool.gradeCurrent, tool.shown, tool.gradedId, tool.gradedBytes]).toEqual([true, true, "a", null]);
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

  it("is told by the size of the file it was made from", async () => {
    library.luts = [{ id: "a", name: "a", group: "Pack", source: "user", root: "", recent: -1, bytes: 1000 }];
    await use(null);
    await act(async () => { await tool.refresh(); });
    await use("a");
    expect(tool.gradedBytes).toBe(null);
    await done("a");
    expect(tool.gradedBytes).toBe(1000);
  });
});
