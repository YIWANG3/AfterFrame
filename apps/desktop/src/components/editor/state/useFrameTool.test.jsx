// What the Frame tool draws templates on: the photo as it is seen. When the thumbnails
// are made, and what a template's text is coloured by.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../api", () => {
  const profile = {}, templates = [];
  return { default: {
    getAssetDetailById: async () => null,
    getWatermarkProfile: async () => profile,
    listFrameTemplates: async () => templates,
  } };
});
vi.mock("../render/brandLogos", () => ({
  loadLogoRegistry: async () => ({ base: { byId: new Map(), match: {} }, registry: { byId: new Map(), match: {} }, svgs: {} }),
  labelledExif: (exif) => exif,
  prepareLogoNeed: async () => null,
  setBrandLogo: async () => {},
  subscribeBrandLogos: () => () => {},
}));
vi.mock("../render/mockupRender", () => ({ prepareMockup: async (template) => template }));
vi.mock("../mockups", async (original) => ({ ...(await original()), mockupMatchFor: () => "own" }));
vi.mock("../render/inMemoryCopy", () => ({ inMemoryCopy: async (canvas) => canvas }));
vi.mock("../../../utils/nextTask", () => ({ nextTask: async () => {} }));
// What is drawn, and of which photo.
const drawn = vi.hoisted(() => ({ thumbs: [], bases: [] }));
vi.mock("../render/frameRender", async (original) => ({
  ...(await original()),
  collectLogoNeeds: () => [],
  renderFrame: ({ photo }) => {
    drawn.thumbs.push(photo);
    return { width: 4, height: 5, toDataURL: () => `thumb ${drawn.thumbs.length}` };
  },
  drawFrameBase: (ctx, template, photo) => drawn.bases.push({ photo, width: photo.width, on: ctx.canvas }),
  buildFrameLayers: () => [],
}));

import { FRAME_TEMPLATES } from "../frameTemplates";
import { recorder } from "../render/testing/recordingContext";
import { useFrameResources } from "./useFrameResources";
import { useFrameTool } from "./useFrameTool";

const CROP = { x: 0.1, y: 0.2, width: 0.5, height: 0.6 };
const SIZE = { width: 1100, height: 880 }; // of it, of 2200×1467
const item = { asset_id: "a" };
const template = (id) => FRAME_TEMPLATES.find((t) => t.id === id);

// Just enough of a document for a component that draws nothing, with canvases that
// log what they are told.
let r;
function stubDocument() {
  r = recorder();
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: r.document.createElement };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let tool; // what the hook returned last
let props;
let plains; // every layoutPlain() canvas, with what it was asked for
let waiting; // resolves whenGraded()s
function Host(hookProps) {
  const resources = useFrameResources({ active: hookProps.active, item: hookProps.item });
  tool = useFrameTool({ ...hookProps, resources });
  return null;
}
const show = ({ plain, ...patch } = {}) => {
  props = { ...props, ...patch, plain: { ...props.plain, ...plain } };
  return act(async () => root.render(<Host {...props} />));
};
const later = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  drawn.thumbs.length = 0;
  drawn.bases.length = 0;
  plains = [];
  waiting = [];
  root = createRoot(stubDocument());
  props = {
    active: true, item, transformedPreview: r.picture("base", 2200, 1467), normalizedCrop: CROP, freeAngle: 7,
    plain: {
      ready: true, layoutKey: "as it is",
      layoutPlain: (...asked) => {
        const canvas = r.picture(`plain ${plains.length}`, SIZE.width, SIZE.height);
        plains.push({ canvas, asked });
        return canvas;
      },
    },
    whenGraded: () => new Promise((resolve) => { waiting.push(resolve); }),
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the thumbnails", () => {
  it("are of the photo as it is seen, smaller, scaled down smoothly: one copy for them all", async () => {
    await show();
    await later(300);
    expect(tool.thumbs.size).toBe(FRAME_TEMPLATES.length);
    expect(plains.map(({ asked }) => asked)).toEqual([[props.transformedPreview, CROP, 7]]);
    const small = drawn.thumbs[0];
    expect([small.width, small.height]).toEqual([260, 208]);
    expect(new Set(drawn.thumbs).size).toBe(1);
    const name = r.nameOf(small);
    const told = r.log.filter(([on]) => on === `${name}.ctx`).map(([, ...what]) => what);
    expect(told).toEqual([["imageSmoothingQuality", "high"], ["drawImage", "plain 0", 0, 0, 260, 208]]);
    expect(plains[0].canvas.width).toBe(0); // let go of
  });

  it("are not made before the photo is under the LUT chosen", async () => {
    await show({ plain: { ready: false } });
    await later(1000);
    expect([plains.length, tool.thumbs.size]).toEqual([0, 0]);
    await show({ plain: { ready: true, layoutKey: "under the LUT" } });
    await later(300);
    expect([plains.length, tool.thumbs.size]).toEqual([1, FRAME_TEMPLATES.length]);
  });

  it("are given up for another LUT's as soon as that is chosen, and stay until those are there", async () => {
    await show();
    await later(300);
    const before = tool.thumbs;
    await show({ plain: { layoutKey: "another crop" } });
    await later(150);
    await show({ plain: { ready: false } });
    await later(1000);
    expect(plains.length).toBe(1);
    expect(tool.thumbs).toBe(before);
    await show({ plain: { ready: true, layoutKey: "another LUT" } });
    await later(300);
    expect(plains.length).toBe(2);
    expect(tool.thumbs).not.toBe(before);
  });

  it("are made again for another look of the photo, once it has been still, and for nothing else", async () => {
    await show();
    await later(300);
    await show({ normalizedCrop: { ...CROP } });
    await show({ active: false });
    await show({ active: true });
    await later(1000);
    expect(plains.length).toBe(1);
    for (const layoutKey of ["a step", "another", "the last"]) {
      await show({ plain: { layoutKey } });
      await later(100);
    }
    expect(plains.length).toBe(1);
    await later(200);
    expect(plains.length).toBe(2);
  });
});

describe("a template whose text lies on the photo, sharp or blurred", () => {
  it.each(["blur-card", "palette-card", "overlay-exif"])("is coloured by the photo under its LUT, waited for last: %s", async (id) => {
    await show({ active: false });
    let made;
    const done = tool.generatePresetLayers(template(id)).then((res) => { made = res; });
    await later(300);
    expect([waiting.length, plains.length, made]).toEqual([1, 0, undefined]);
    await act(async () => waiting.splice(0).forEach((go) => go()));
    await act(() => done);
    expect(made.layers).toEqual([]);
    expect(plains.map(({ asked }) => asked)).toEqual([[props.transformedPreview, CROP, 7]]);
    expect(drawn.bases.map(({ photo, width }) => [photo, width])).toEqual([[plains[0].canvas, SIZE.width]]);
    expect(plains[0].canvas.width).toBe(0); // let go of
  });

  it("is laid out on the crop's size, whatever the cut's", async () => {
    await show({ active: false });
    const { width, height } = SIZE;
    const done = tool.generatePresetLayers(template("blur-card"));
    await later(300);
    await act(async () => waiting.splice(0).forEach((go) => go()));
    const { pad } = await done;
    const tpl = template("blur-card").canvas.pad;
    const [{ on }] = drawn.bases;
    const short = Math.min(width, height);
    expect(on.width).toBe(Math.round(width + (pad.left + pad.right) * short));
    expect(on.height).toBe(Math.round(height + (pad.top + pad.bottom) * short));
    expect(pad.bottom / pad.top).toBeCloseTo(tpl.bottom / tpl.top, 9);
  });
});

it("any other template waits for nothing and looks at no photo", async () => {
  await show({ active: false });
  for (const id of ["bar-id", "camera-screen", "margin-logo"]) {
    const done = tool.generatePresetLayers(template(id));
    await later(300);
    expect((await done).pad.bottom, id).toBeGreaterThan(0);
  }
  expect([waiting, plains]).toEqual([[], []]);
});

it("a template of the user's is laid out on the crop, in the margins its ratio gives it", async () => {
  await show({ active: false });
  const corner = { h: { edge: "right", d: 0.05 }, v: { edge: "bottom", d: 0.05 } };
  const done = tool.generatePresetLayers({
    id: "user:square", kind: "layers", canvas: { pad: { bottom: 0.125 }, aspect: "1:1" },
    layers: [{ type: "sticker", stickerPath: "data:mark", naturalWidth: 100, naturalHeight: 50, heightS: 0.1, pin: corner }],
  });
  await later(300);
  const { pad, layers: [mark] } = await done;
  expect(pad).toEqual({ top: 0, right: 0, bottom: 0.125, left: 0 });
  // 1100 × 990 px with its margin, 1100 × 1100 as laid out, the photo 55 px down it; the
  // mark 176 × 88 px, 44 px from the corner. In px of the crop, which is 880.2 px high:
  const { width, height } = props.transformedPreview;
  expect(mark.scale * width).toBeCloseTo(176, 6);
  expect((mark.x - CROP.x) * width).toBeCloseTo(1100 - 44 - 88, 6);
  expect((mark.y - CROP.y) * height).toBeCloseTo(1100 - 44 - 44 - 55, 0);
  expect([waiting, plains]).toEqual([[], []]);
});
