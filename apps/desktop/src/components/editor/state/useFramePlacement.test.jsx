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
const logos = vi.hoisted(() => ({ prepared: [], meanwhile: null }));
vi.mock("../render/personalLogos", async (original) => ({
  ...(await original()),
  preparePersonalLogo: async (logo, color) => {
    logos.prepared.push(color);
    logos.meanwhile?.();
    return { src: `data:${logo.id}`, naturalWidth: 300, naturalHeight: 100 };
  },
}));

import { changeLayers } from "../layerEdits";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { createTurns } from "./useTurns";
import { useFramePlacement } from "./useFramePlacement";

const BASE = { width: 3000, height: 2000 };
const CROP = { x: 0.5, y: 0, width: 0.5, height: 1 }; // 1500×2000 of it
const PAD = { top: 0.1, right: 0.1, bottom: 0.2, left: 0.1 }; // 150 px, 300 under it
const DARK = { top: "#101010", bottom: "#202020" };
const LIGHT = { top: "#f0f0f0", bottom: "#e0e0e0" };
const LOGO = { id: "mine", name: "Mine", width: 300, height: 100, tintable: true };

// Just enough of a document for a component that draws nothing. A canvas has the grey
// of what was drawn on it last, darker by what of it was past the edges of that; every
// sample is in `samples`.
let samples;
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = {
    ...on,
    nodeType: 9,
    createElement: () => {
      const canvas = { width: 0, height: 0 };
      let drawn = 0;
      const ctx = {
        drawImage: (source, ...at) => {
          const [x, y, width, height] = at;
          const inside = (from, length, size) => (Math.min(from + length, size) - Math.max(from, 0)) / length;
          drawn = source.grey * inside(x, width, source.width) * inside(y, height, source.height);
          samples.push({ source, at });
        },
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(drawn) }),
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
  logos.meanwhile = null;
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
    commitLayers: (change) => { layers = change(layers); },
    setSelectedIds: () => {}, setTool: () => {}, pushToast: () => {}, t: (key) => key,
    inTurn: (task) => task(() => false),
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

// The layers as adaptFrameColors changes them, null when it changes none.
async function adapt(layersNow, forCanvas) {
  let taken;
  const changes = await hook.adaptFrameColors(() => (taken = layersNow()), forCanvas);
  return changes && changeLayers(taken, changes);
}

describe("text that would not read on the background", () => {
  it("waits for the LUT, then takes the layers as they are by then", async () => {
    grey = 235;
    const layersNow = vi.fn(() => [line()]);
    let adapted;
    const done = adapt(layersNow, canvas({ mode: "blur" })).then((next) => { adapted = next; });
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
        const done = adapt(() => [layer], canvas(bg));
        await graded();
        expect((await done)?.[0].fillColor, `${bg.mode} ${layer.fillColor}`).toBe(color);
      }
    }
  });

  it("on the photo blurred, is judged by the cropped, straightened photo: one cut for all of it, let go of after", async () => {
    const done = adapt(() => [line(), line({ y: 1.1, text: "LENS" })], canvas({ mode: "blur" }));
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

  // At the left end of a bar: what is behind it, three times as wide, reaches past the
  // photo's side.
  it.each([[0.66, "#1a1a1a"], [0.58, undefined]])("near the side of the photo blurred, is judged by what there is of the photo, %f: %s", async (light, color) => {
    grey = light * 255;
    await show({ normalizedCrop: null });
    const atTheSide = line({ text: "CANON EOS R6 MARK II 24-105mm", x: 0.153, fillColor: "#f4f4f4" });
    const done = adapt(() => [atTheSide], { pad: { bottom: 0.16 }, bg: { mode: "blur" } });
    await graded();
    expect((await done)?.[0].fillColor).toBe(color);
    expect(samples.map(({ at: [x] }) => x)).toEqual([0]);
  });

  // 1800 × 2450 px with the user's margins; as laid out 3200 px high, the photo blurred
  // over all of it.
  it("is judged where it is on the canvas as laid out, when a ratio makes it longer", async () => {
    colors = { top: "#000000", bottom: "#ffffff" };
    const tall = { aspect: "9:16", pad: PAD };
    const halfGrey = line({ fillColor: "#7a7a7a" });
    const adapted = async (bg) => {
      const done = adapt(() => [halfGrey], { ...tall, bg });
      await graded();
      return (await done)?.[0].fillColor;
    };
    expect(await adapted({ mode: "palette" })).toBe("#6e6e6e"); // 82 % down it, not 92 %
    await adapted({ mode: "blur" });
    const [, y, , height] = samples[0].at;
    expect(y + height / 2).toBeCloseTo(1640.6, 0);
  });

  it("on the photo's colours, is judged by them, by height, and cuts nothing", async () => {
    colors = { top: "#f0f0f0", bottom: "#101010" };
    const done = adapt(() => [line({ y: -0.04 }), line({ y: 1.1 })], canvas({ mode: "palette" }));
    await graded();
    expect((await done).map((l) => l.fillColor)).toEqual(["#1a1a1a", "#f4f4f4"]);
    expect(cuts).toEqual([]);
  });

  it("on a flat colour or a gradient, waits for nothing and looks at no photo", async () => {
    for (const bg of [{ color: "#000000" }, { mode: "gradient", gradient: { from: "#000000", to: "#111111" } }]) {
      expect((await adapt(() => [line()], canvas(bg)))[0].fillColor).toBe("#f4f4f4");
    }
    expect([waiting, cuts]).toEqual([[], []]);
  });

  it("comes to an end when the editor is closed meanwhile", async () => {
    const done = adapt(() => [line()], canvas({ mode: "palette" }));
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

  it("goes clear of what was put in the bar while it waited", async () => {
    grey = 235;
    const done = hook.placePersonalLogo(LOGO);
    await flush();
    await act(() => hook.placePersonalLogo({ ...LOGO, id: "other", tintable: false }));
    await graded();
    await act(() => done);
    expect(layers.map((l) => l.logoRef.id)).toEqual(["other", "mine"]);
    expect(layers[1].x).toBeLessThan(layers[0].x - 0.05);
  });

  it("with colours of its own waits for nothing and looks at no photo", async () => {
    await act(() => hook.placePersonalLogo({ ...LOGO, tintable: false }));
    expect([logos.prepared, layers.length, waiting, cuts]).toEqual([[null], 1, [], []]);
  });
});

// The Frame tool's camera logo, and the colours it was asked for in.
function cameraLogo() {
  const asked = [];
  props.frameToolRef.current = {
    cameraLogo: {},
    brandLogoFor: async (ref) => {
      asked.push(ref.color);
      logos.meanwhile?.();
      return { src: `data:${ref.color}`, naturalWidth: 100, naturalHeight: 100 };
    },
    cameraLogoLabel: async () => "Canon",
    setCameraLogo: vi.fn(async () => {
      await null;
      asked.push("chosen");
    }),
  };
  return asked;
}

it("a logo chosen for the camera is looked for once it is chosen", async () => {
  const asked = cameraLogo();
  props.editorStateRef.current = { canvas: { pad: PAD, bg: { color: "#000000" } } };
  await show();
  await act(() => hook.chooseCameraLogo(LOGO, "brand"));
  expect(asked).toEqual(["chosen", "#141414", "#ffffff"]);
});

it("a logo of the camera's is coloured by the photo under its LUT", async () => {
  const asked = cameraLogo();
  grey = 235;
  const done = hook.placeCameraLogo();
  await flush();
  expect([asked, layers, cuts]).toEqual([["#141414"], [], []]); // asked for its shape
  grey = 20; // under the LUT
  await graded();
  await act(() => done);
  expect(asked.at(-1)).toBe("#ffffff");
  expect(layers.map((l) => l.logoRef.color)).toEqual(["#ffffff"]);
  expect(cuts.map(({ width }) => width)).toEqual([0]);
});

describe("what is done to the layers while a logo is waited for", () => {
  const BLACK = { color: "#000000" };
  const logo = (patch = {}) => createStickerLayer(
    { stickerPath: "data:old", naturalWidth: 400, naturalHeight: 100 },
    { id: "logo", x: 0.75, y: 1.05, scale: 0.1, fromPreset: true, logoRef: { color: "#141414" }, ...patch },
  );
  const pasted = createDefaultLayer({ id: "pasted", text: "Pasted" });
  const edit = (id, fields) => layers.map((layer) => (layer.id === id ? { ...layer, ...fields } : layer));
  const without = (id) => layers.filter((layer) => layer.id !== id);
  beforeEach(async () => {
    cameraLogo();
    props.editorStateRef.current = { canvas: { pad: PAD, bg: BLACK } };
    await show();
    layers = [line({ id: "camera" }), line({ id: "lens" }), logo()];
  });

  it("stays when they are recoloured: only the colours are changed, of those there are", async () => {
    logos.meanwhile = () => {
      layers = edit("camera", { text: "Edited", y: 1.1 });
      layers = edit("logo", { scale: 0.2 });
      layers = [...without("lens"), pasted];
    };
    const changes = await hook.adaptFrameColors(() => layers, canvas(BLACK));
    const [camera, recoloured, ...rest] = changeLayers(layers, changes);
    expect(camera).toEqual({ ...layers[0], text: "Edited", y: 1.1, fillColor: "#f4f4f4" });
    expect(recoloured).toEqual({ ...layers[1], logoRef: { color: "#ffffff" }, stickerPath: "data:#ffffff", naturalWidth: 100, naturalHeight: 100 });
    expect(rest).toEqual([pasted]);
  });

  it("stays when the camera's logo is another: it is put where that one is now", async () => {
    logos.meanwhile = () => {
      layers = edit("camera", { text: "Edited" });
      layers = [...edit("logo", { x: 0.74, y: 1.12 }), pasted];
    };
    await act(() => hook.chooseCameraLogo(LOGO, "brand"));
    expect(layers.map((l) => l.text ?? l.stickerPath)).toEqual(["Edited", "CAMERA", "data:#141414", "Pasted"]);
    expect(layers[2]).toMatchObject({ x: 0.74, y: 1.12, naturalWidth: 100, sourceLabel: "Canon" });
    expect(layers[3]).toBe(pasted);
  });

  it("stays when that one is deleted", async () => {
    logos.meanwhile = () => { layers = without("logo"); };
    await act(() => hook.chooseCameraLogo(LOGO, "brand"));
    expect(layers.map(({ id }) => id)).toEqual(["camera", "lens"]);
  });

  it("stays when the camera has no logo now, whose place it leaves", async () => {
    props.frameToolRef.current.brandLogoFor = async () => {
      layers = [...layers, pasted];
      return null;
    };
    let selected = new Set(["camera", "logo"]);
    await show({ setSelectedIds: (next) => { selected = next(selected); } });
    await act(() => hook.chooseCameraLogo(null, "brand"));
    expect(layers.map(({ id }) => id)).toEqual(["camera", "lens", "pasted"]);
    expect([...selected]).toEqual(["camera"]);
  });

  it("a logo keeps its end of the bar as the margins are by then", async () => {
    const swapped = async () => {
      layers = [logo({ x: 0.675 })]; // of the crop's 1500 px, 525 from the left
      await act(() => hook.chooseCameraLogo(LOGO, "brand"));
      return layers[0].x;
    };
    expect(await swapped()).toBeLessThan(0.67); // at the left of 1800: its left end stays
    logos.meanwhile = () => { props.editorStateRef.current = { canvas: { pad: { ...PAD, left: 0.6 }, bg: BLACK } }; };
    expect(await swapped()).toBeCloseTo(0.675, 9); // in the middle of 2550: its middle does
  });
});

it.each([[20, "#f4f4f4"], [235, "#1a1a1a"]])("added text does not wait, and is coloured by what is seen, %i: %s", async (seen, color) => {
  grey = seen;
  expect(await hook.addFrameText({ text: "f/8" })).toBe(true);
  expect(layers.map((l) => l.fillColor)).toEqual([color]);
  expect([waiting.length, cuts.length, cuts[0].width]).toEqual([0, 1, 0]);
});

// What is put in a bar goes by the bar, what is put on the photo by the photo; only
// there is there something to wait for, or to cut.
describe.each([
  ["a logo of mine", () => hook.placePersonalLogo(LOGO), () => layers[0].logoRef.color, ["#141414", "#ffffff"]],
  ["a logo of the camera's", () => hook.placeCameraLogo(), () => layers[0].logoRef.color, ["#141414", "#ffffff"]],
  ["text", () => hook.addFrameText({ text: "f/8" }), () => layers[0].fillColor, ["#1a1a1a", "#f4f4f4"]],
])("%s", (what, place, color, [dark, light]) => {
  const on = async (bg, seen, pad) => {
    grey = seen;
    props.editorStateRef.current = { canvas: { pad, bg: { color: bg } } };
    cameraLogo();
    await show();
    const placing = place();
    await flush();
    const waited = waiting.length;
    await graded();
    await act(() => placing);
    return { color: color(), waited, cuts: cuts.length };
  };
  it("is dark in a white bar under a dark photo", async () => {
    expect(await on("#ffffff", 20, PAD)).toEqual({ color: dark, waited: 0, cuts: 0 });
  });
  it("is light in a black bar under a light photo", async () => {
    expect(await on("#000000", 235, PAD)).toEqual({ color: light, waited: 0, cuts: 0 });
  });
  it("is light on a dark photo without margins", async () => {
    expect(await on("#ffffff", 20, {})).toEqual({ color: light, waited: what === "text" ? 0 : 1, cuts: 1 });
  });
  it("is dark on a light photo without margins", async () => {
    expect(await on("#000000", 235, {})).toEqual({ color: dark, waited: what === "text" ? 0 : 1, cuts: 1 });
  });
});

describe("what is placed while a change of the frame waits", () => {
  let turns;
  let land; // the change before it
  const template = () => {
    const wait = new Promise((resolve) => { land = resolve; });
    return turns.take(async (dropped) => {
      await wait;
      if (!dropped()) layers = [line({ text: "TEMPLATE" })]; // in place of what is part of the frame
    });
  };
  const kinds = () => layers.map((l) => l.text ?? l.logoRef.source ?? "camera");
  const places = [
    ["a logo of mine", () => hook.placePersonalLogo(LOGO), ["personal"]],
    ["a logo of the camera's", () => hook.placeCameraLogo(), ["camera"]],
    ["text", () => hook.addFrameText({ text: "f/8" }), ["f/8"]],
    ["a logo chosen for the camera", () => hook.chooseCameraLogo(LOGO, "brand"), ["camera"]],
  ];
  beforeEach(async () => {
    turns = createTurns();
    cameraLogo();
    await show({ inTurn: turns.take });
  });

  it.each(places)("comes after it: %s", async (what, place, placed) => {
    const before = template();
    const placing = place();
    await graded();
    await flush();
    expect(kinds()).toEqual([]);
    land();
    await flush();
    await graded(); // what it waits for itself
    await act(() => Promise.all([before, placing]));
    expect(kinds()).toEqual(["TEMPLATE", ...placed]);
  });

  it.each(places)("is not placed any more after a Clear: %s", async (what, place) => {
    const before = template();
    const placing = place();
    turns.drop();
    land();
    await graded();
    await act(() => Promise.all([before, placing]));
    expect(kinds()).toEqual([]);
    expect(cuts).toEqual([]);
  });

  it.each(places.filter(([what]) => what !== "text"))("nor when it was waiting itself: %s", async (what, place) => {
    const placing = place();
    await flush();
    expect(waiting).toHaveLength(1);
    turns.drop();
    await graded();
    await act(() => placing);
    expect(kinds()).toEqual([]);
    expect(cuts).toEqual([]);
  });

  it.each(places.filter(([what]) => what !== "text"))("nor when its image was still being made: %s", async (what, place) => {
    props.editorStateRef.current = { canvas: { pad: PAD, bg: { color: "#ffffff" } } };
    await show();
    logos.meanwhile = turns.drop;
    await act(() => place());
    expect(kinds()).toEqual([]);
  });

  it("and the camera's logos there are stay as they were", async () => {
    layers = [createStickerLayer({ stickerPath: "data:old", naturalWidth: 100, naturalHeight: 100 }, { x: 0.75, y: 1.05, scale: 0.1, logoRef: { color: "#141414" } })];
    const before = layers;
    logos.meanwhile = turns.drop;
    await act(() => hook.chooseCameraLogo(LOGO, "brand"));
    expect(layers).toBe(before);
    logos.meanwhile = null;
    await act(() => hook.chooseCameraLogo(LOGO, "brand"));
    expect(layers.map((l) => l.stickerPath)).toEqual(["data:#141414"]);
  });

  it("but a choice of the camera's logo is kept for the next photos", async () => {
    const before = template();
    const placing = hook.chooseCameraLogo(LOGO, "brand");
    turns.drop();
    land();
    await act(() => Promise.all([before, placing]));
    expect(props.frameToolRef.current.setCameraLogo.mock.calls).toEqual([["mine", "brand"]]);
  });
});

it("goes by the picture and the crop there are once there is no more to wait for", async () => {
  const done = adapt(() => [line()], canvas({ mode: "blur" }));
  const turned = { width: 2000, height: 3000 };
  await show({ transformedPreview: turned, normalizedCrop: null, freeAngle: 3 });
  await graded();
  await done;
  expect(cuts.map(({ asked }) => asked)).toEqual([[turned, null, 3]]);
});
