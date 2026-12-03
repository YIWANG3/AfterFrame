// The thumbnail queue, with the panel's cells played by the test: a cell asks
// once when it comes into view (its observer doesn't fire again while it stays
// there) and gives its place up when it leaves or has its thumbnail
// (LutPanel.test.jsx).

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLutTool } from "./useLutTool";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../src/api", () => ({ default: { has: () => false } }));
vi.mock("../../../src/components/confirm", () => ({ confirm: async () => true }));

// Grading is done when the test says so: every request waits in `jobs`.
const pool = vi.hoisted(() => ({ jobs: [], gradeCanvas: null }));
vi.mock("./lut/lutPool", () => ({
  gradePixels: (id, pixels) => new Promise((resolve) => {
    pool.jobs.push({ id, base: pixels[0], resolve: () => resolve(pixels) });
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
function Host(props) {
  tool = useLutTool({
    open: true, active: true, previewSource: null, lut: null, editorStateRef: { current: { lut: null } },
    apply: () => {}, record: () => {}, ...props,
  });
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

describe("the save's grade", () => {
  it("goes on if the editor closes, over every worker", async () => {
    const editorStateRef = { current: { lut: { id: "a", name: "A", strength: 0.5 } } };
    await show({ editorStateRef });
    const canvas = photo(1);
    tool.grader()(canvas);
    expect(pool.gradeCanvas).toHaveBeenCalledWith(canvas, "a", 0.5, { parallel: 3, save: true });
  });
});
