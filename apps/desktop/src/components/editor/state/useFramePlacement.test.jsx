// The colours of what goes into the frame: judged by the photo as it is seen, waited
// for while its LUT is being graded.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../api", () => ({ default: { has: () => false } }));
vi.mock("../textState", async (original) => ({
  ...(await original()),
  measureTextWidthDOM: (text, { fontPx }) => String(text).length * fontPx * 0.5,
}));
const logos = vi.hoisted(() => ({ prepared: [] }));
vi.mock("../render/personalLogos", async (original) => ({
  ...(await original()),
  preparePersonalLogo: async (logo, color) => {
    logos.prepared.push(color);
    return { src: `data:${logo.id}`, naturalWidth: 300, naturalHeight: 100 };
  },
}));

import { createDefaultLayer } from "../textState";
import { useFramePlacement } from "./useFramePlacement";

const BASE = { width: 3000, height: 2000 };
const CROP = { x: 0.5, y: 0, width: 0.5, height: 1 }; // 1500×2000 of it
const PAD = { top: 0.1, right: 0.1, bottom: 0.2, left: 0.1 }; // 150 px, 300 under it
const DARK = { top: "#101010", bottom: "#202020" };
const LIGHT = { top: "#f0f0f0", bottom: "#e0e0e0" };
const LOGO = { id: "mine", name: "Mine", width: 300, height: 100, tintable: true };

// Just enough of a document for a component that draws nothing. A canvas has the grey
// of what was drawn on it last; every sample is in `samples`.
let samples;
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = {
    ...on,
    nodeType: 9,
    createElement: () => {
      const canvas = { width: 0, height: 0 };
      let from = null;
      const ctx = {
        drawImage: (source, ...at) => {
          from = source;
          samples.push({ source, at });
        },
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(from.grey) }),
      };
      canvas.getContext = () => ctx;
      return canvas;
    },
  };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let hook; // what it returned last
let props;
let grey; // of the photo as it is seen
let colors; // of it, when they are not its grey; null without a photo
let cuts; // every layoutPlain() canvas, with what it was asked for
let waiting; // resolves whenGraded()s
let layers; // the editor's, as committed
function Host(hookProps) {
  hook = useFramePlacement(hookProps);
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  return act(async () => root.render(<Host {...props} />));
};
const graded = () => act(async () => waiting.splice(0).forEach((go) => go()));
const flush = () => act(async () => {});

beforeEach(async () => {
  samples = [];
  cuts = [];
  waiting = [];
  layers = [];
  logos.prepared.length = 0;
  grey = 20;
  colors = undefined;
  root = createRoot(stubDocument());
  props = {
    transformedPreview: BASE, normalizedCrop: CROP, freeAngle: 7,
    plain: {
      layoutPlain: (...asked) => {
        const canvas = { width: 1500, height: 2000, grey, asked };
        cuts.push(canvas);
        return canvas;
      },
      palette: () => (colors === undefined ? (grey < 128 ? DARK : LIGHT) : colors),
    },
    whenGraded: () => new Promise((resolve) => { waiting.push(resolve); }),
    editorStateRef: { current: { canvas: { pad: PAD, bg: { mode: "blur" } } } },
    layersRef: { get current() { return layers; } },
    stickerImageCache: new Map(),
    frameToolRef: { current: null },
    commitLayers: (next) => { layers = next; },
    setSelectedIds: () => {}, setTool: () => {}, pushToast: () => {}, t: (key) => key,
  };
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

// A line of the frame's own, `y` of the photo's height down it (over 1: under it).
const line = (patch = {}) => createDefaultLayer({
  text: "CAMERA", fontSize: 30, fillColor: "#1a1a1a", x: 0.75, y: 1.05, fromPreset: true, ...patch,
});
const canvas = (bg) => ({ pad: PAD, bg });

describe("text that would not read on the background", () => {
  it("waits for the LUT, then takes the layers as they are by then", async () => {
    grey = 235;
    const { adaptFrameColors } = hook;
    const layersNow = vi.fn(() => [line()]);
    let adapted;
    const done = adaptFrameColors(layersNow, canvas({ mode: "blur" })).then((next) => { adapted = next; });
    await flush();
    expect([layersNow.mock.calls.length, cuts.length, adapted]).toEqual([0, 0, undefined]);
    grey = 20; // under the LUT
    await graded();
    await done;
    expect(adapted.map((l) => l.fillColor)).toEqual(["#f4f4f4"]);
  });

  it("stays dark on a light photo, is dark again on a light one, and the user's own stays", async () => {
    grey = 235;
    for (const bg of [{ mode: "blur" }, { mode: "palette" }]) {
      for (const [layer, color] of [[line(), undefined], [line({ fillColor: "#f4f4f4" }), "#1a1a1a"], [line({ fillColor: "#f4f4f4", fromPreset: false }), undefined]]) {
        const done = hook.adaptFrameColors(() => [layer], canvas(bg));
        await graded();
        expect((await done)?.[0].fillColor, `${bg.mode} ${layer.fillColor}`).toBe(color);
      }
    }
  });

  it("on the photo blurred, is judged by the cropped, straightened photo: one cut for all of it, let go of after", async () => {
    const done = hook.adaptFrameColors(() => [line(), line({ y: 1.1, text: "LENS" })], canvas({ mode: "blur" }));
    await graded();
    await done;
    expect(cuts.map(({ asked }) => asked)).toEqual([[BASE, CROP, 7]]);
    expect(samples.map(({ source }) => source)).toEqual([cuts[0], cuts[0]]);
    expect(cuts[0].width).toBe(0);
    for (const { at: [x, y, width, height] } of samples) {
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(1500);
      expect(y + height).toBeLessThanOrEqual(2000);
    }
    // Across its middle, towards its bottom: where the photo is behind the line.
    const [x, y, width, height] = samples[0].at;
    expect(x + width / 2).toBeCloseTo(750, 6);
    expect(y + height / 2).toBeGreaterThan(1700);
  });

  it("on the photo's colours, is judged by them, by height, and cuts nothing", async () => {
    colors = { top: "#f0f0f0", bottom: "#101010" };
    const done = hook.adaptFrameColors(() => [line({ y: -0.04 }), line({ y: 1.1 })], canvas({ mode: "palette" }));
    await graded();
    expect((await done).map((l) => l.fillColor)).toEqual(["#1a1a1a", "#f4f4f4"]);
    expect(cuts).toEqual([]);
  });

  it("on a flat colour or a gradient, waits for nothing and looks at no photo", async () => {
    for (const bg of [{ color: "#000000" }, { mode: "gradient", gradient: { from: "#000000", to: "#111111" } }]) {
      expect((await hook.adaptFrameColors(() => [line()], canvas(bg)))[0].fillColor).toBe("#f4f4f4");
    }
    expect([waiting, cuts]).toEqual([[], []]);
  });

  it("comes to an end when the editor is closed meanwhile", async () => {
    const done = hook.adaptFrameColors(() => [line()], canvas({ mode: "palette" }));
    colors = null;
    await graded();
    await expect(done).resolves.toBeNull();
  });
});

describe("a logo of mine", () => {
  it.each([[20, "#ffffff"], [235, "#141414"]])("on the photo as it is seen, %i: %s", async (seen, color) => {
    props.editorStateRef.current = { canvas: { pad: {}, bg: null } };
    await show();
    const done = hook.placePersonalLogo(LOGO);
    await flush();
    expect(layers).toEqual([]);
    grey = seen; // under the LUT
    await graded();
    await act(() => done);
    expect(logos.prepared).toEqual([color]);
    expect(layers.map((l) => l.logoRef)).toEqual([{ source: "personal", id: "mine", color }]);
    expect(cuts.map(({ asked, width }) => [asked, width])).toEqual([[[BASE, CROP, 7], 0]]);
  });

  it("with colours of its own waits for nothing and looks at no photo", async () => {
    await act(() => hook.placePersonalLogo({ ...LOGO, tintable: false }));
    expect([logos.prepared, layers.length, waiting, cuts]).toEqual([[null], 1, [], []]);
  });
});

it("a logo of the camera's is coloured by the photo under its LUT", async () => {
  const asked = [];
  props.frameToolRef.current = {
    cameraLogo: {},
    brandLogoFor: async (ref) => {
      asked.push(ref.color);
      return { src: `data:${ref.color}`, naturalWidth: 100, naturalHeight: 100 };
    },
    cameraLogoLabel: async () => "Canon",
  };
  grey = 235;
  const done = hook.placeCameraLogo();
  await flush();
  expect([asked, cuts]).toEqual([[], []]);
  grey = 20; // under the LUT
  await graded();
  await act(() => done);
  expect(asked.at(-1)).toBe("#ffffff");
  expect(layers.map((l) => l.logoRef.color)).toEqual(["#ffffff"]);
  expect(cuts.map(({ width }) => width)).toEqual([0]);
});

it.each([[20, "#f4f4f4"], [235, "#1a1a1a"]])("added text does not wait, and is coloured by what is seen, %i: %s", (seen, color) => {
  grey = seen;
  expect(hook.addFrameText({ text: "f/8" })).toBe(true);
  expect(layers.map((l) => l.fillColor)).toEqual([color]);
  expect([waiting.length, cuts.length, cuts[0].width]).toEqual([0, 1, 0]);
});
