// What the Frame panel puts in the frame: one of the user's own on the artboard, where
// there is room on it as it is laid out, coloured by the photo as it is seen (waited for
// while its LUT is being graded, and read before it is looked at) or by the margin.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../api", () => ({ default: { has: () => false } }));
const logos = vi.hoisted(() => ({ prepared: [], meanwhile: null }));
vi.mock("../render/personalLogos", async (original) => ({
  ...(await original()),
  preparePersonalLogo: async (logo, color) => {
    logos.prepared.push(color);
    logos.meanwhile?.();
    return { src: `data:${logo.id}`, naturalWidth: 300, naturalHeight: 100 };
  },
}));

import api from "../../../api";
import { createGroup, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { photoOf, setNodeFields } from "../doc/commands";
import { patchOverride, placedOf, setHidden } from "../doc/frameCommands";
import { exportScaleOf } from "../doc/layout";
import { legacyFromDoc } from "../doc/legacy";
import { gathered } from "../doc/nodeTree";
import { builtin, framed, openBoard, ownLogo, ownText } from "../doc/testing/boardEdit";
import { measure } from "../doc/testing/todaysFrame";
import { FRAME_FONTS } from "../frameTemplates";
import { outputGeometry } from "../frameUserTemplates";
import { placeLogo, placeText } from "../logoPlacement";
import { photoLightness } from "../render/sampleBase";
import { createDefaultLayer } from "../textState";
import { createTurns } from "./useTurns";
import { occupiedOn, useFramePlacement } from "./useFramePlacement";

const S1 = { w: 6000, h: 4000 };
const BASE = { width: 3000, height: 2000 }; // the photo as it is seen, half its 6000 × 4000
const CROP = { x: 0.5, y: 0, width: 0.5, height: 1 }; // 1500×2000 of it
const AS_CROPPED = { cx: 0.75, cy: 0.5, w: 0.5, h: 1 }; // the same, in the document
const PAD = { top: 0.1, right: 0.1, bottom: 0.2, left: 0.1 }; // 150 px, 300 under it
const NO_MARGINS = { top: 0, right: 0, bottom: 0, left: 0 };
const DARK = { top: "#101010", bottom: "#202020" };
const LIGHT = { top: "#f0f0f0", bottom: "#e0e0e0" };
const LOGO = { id: "mine", name: "Mine", width: 300, height: 100, tintable: true };
const OWN_COLOURS = { ...LOGO, id: "other", tintable: false };

// Just enough of a document for a component that draws nothing. A canvas has the grey
// of what was drawn on it last, darker by what of it was past the edges of that.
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
let cuts; // every read of the photo as it is seen (useLayoutEnv's photoLight): { geom, grey }
let reading; // where set, a read waits for it: () => promise
let waiting; // resolves whenGraded()s
let edit; // the photo's edit (doc/testing/boardEdit.js)
let log; // what was done to it, in order
let selected;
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

// The edit of a photo cut as CROP, with these margins (or this template), and the
// background the editor's state has.
function open({ pad = PAD, bg = { mode: "blur" }, template = null } = {}) {
  edit = openBoard();
  edit.geometry({ ...photoOf(edit.doc).geometry, crop: AS_CROPPED });
  if (template) edit.template(builtin(template));
  else edit.margins(pad);
  props.editorStateRef.current = { canvas: { pad, bg } };
  return show({ blobs: edit.blobs });
}

// What the user has put on the artboard, and where it is laid out (R).
const own = () => placedOf(edit.doc);
const layout = () => edit.board.layoutOf(edit.doc);
const boxOf = (id) => affine.bbox(layout().boxes[id].quad);
const centreOf = (id) => {
  const { x, y, w, h } = boxOf(id);
  return { x: x + w / 2, y: y + h / 2 };
};
const colourOf = (node) => (node.type === "text" ? node.fillColor : node.tint?.color ?? null);
const near = (value, expected) => expect(value).toBeCloseTo(expected, 9);

beforeEach(async () => {
  cuts = [];
  reading = null;
  waiting = [];
  log = [];
  selected = new Set();
  logos.prepared.length = 0;
  logos.meanwhile = null;
  grey = 20;
  colors = undefined;
  root = createRoot(stubDocument());
  props = {
    transformedPreview: BASE, normalizedCrop: CROP,
    // The photo as it is seen, read at the time it is asked for: what it is then.
    photoLight: async (geom) => {
      await reading?.();
      const canvas = { width: 1500, height: 2000, grey };
      cuts.push({ geom, grey });
      return (spot) => photoLightness(canvas, geom, spot);
    },
    palette: { get: () => (colors === undefined ? (grey < 128 ? DARK : LIGHT) : colors) },
    whenGraded: () => new Promise((resolve) => { waiting.push(resolve); }),
    editorStateRef: { current: null },
    editRef: { get current() { return { doc: edit.doc }; } },
    layersRef: { get current() { return edit.layers; } },
    layoutRef: { get current() { return layout(); } },
    measure, s1: S1,
    command: (make) => {
      log.push("placed");
      edit.run(make);
    },
    stickerImageCache: new Map(),
    frameToolRef: { current: null },
    setSelectedIds: (next) => { selected = typeof next === "function" ? next(selected) : next; },
    setTool: () => {}, pushToast: () => {}, t: (key) => key,
    inTurn: (task) => task(() => false),
  };
  await open();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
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

// What a logo or a text put in the frame goes clear of: what is drawn on the artboard.
describe("what is in the way", () => {
  const SHORT = 1000;
  const boxOf = (layout, id) => {
    const { x, y, w, h } = affine.bbox(layout.boxes[id].quad);
    return { x: x * SHORT, y: y * SHORT, w: w * SHORT, h: h * SHORT };
  };
  const inTheWay = (doc, edit) => occupiedOn({ short: SHORT }, { doc, layout: edit.board.layoutOf(doc), layers: [], measure });
  const boxesOf = (doc, edit, ids) => ids.map((id) => boxOf(edit.board.layoutOf(doc), id));

  it("is the template's elements and the user's own there, but not what is hidden", () => {
    const edit = framed("bar-id").add(ownText());
    const { doc } = edit;
    const elements = edit.board.layoutOf(doc).resolved.frame.filter(({ type }) => type !== "shape").map(({ id }) => id);
    expect(elements.length).toBeGreaterThan(1);
    expect(inTheWay(doc, edit)).toEqual(boxesOf(doc, edit, [...elements, "mine"]));
    const [first, ...others] = elements;
    const cases = [
      [setNodeFields(doc, "mine", { visible: false }), elements],
      [patchOverride(doc, first.slice("frame/".length), { visible: false }), [...others, "mine"]],
      [setNodeFields(doc, "frame", { visible: false }), ["mine"]],
      [patchOverride(doc, first.slice("frame/".length), { locked: true }), [...elements, "mine"]],
    ];
    for (const [hidden, shown] of cases) expect(inTheWay(hidden, edit)).toEqual(boxesOf(hidden, edit, shown));
  });

  // Not the group's own box, which has all between them in it.
  it("is what is in a group each by itself, on the artboard and on the photo, and not what is in a hidden one", () => {
    const edit = framed("bar-id").add(ownText({ x: 0.1 }), ownText({ id: "far", x: 0.9 }))
      .attach(ownText({ id: "on", x: 0.2, y: 0.5 })).attach(ownText({ id: "too", x: 0.8, y: 0.5 }));
    const { doc } = edit;
    const grouped = (more) => gathered(gathered(doc, ["mine", "far"], createGroup({ id: "g", ...more })), ["on", "too"], createGroup({ id: "h", ...more }));
    const given = (of) => {
      const layout = edit.board.layoutOf(of);
      return { doc: of, layout, layers: legacyFromDoc(of, { s1: S1, blobs: edit.blobs, layout }).layers, measure };
    };
    const geom = outputGeometry({ fullW: S1.w, fullH: S1.h, crop: null, pad: edit.board.layoutOf(doc).pad });
    const flat = occupiedOn(geom, given(doc));
    const elements = edit.board.layoutOf(doc).resolved.frame.filter(({ type }) => type !== "shape").length;
    expect(flat).toHaveLength(elements + 4);
    expect(occupiedOn(geom, given(grouped()))).toEqual(flat);
    expect(occupiedOn(geom, given(grouped({ visible: false })))).toHaveLength(elements);
  });
});

describe("what is put in the frame", () => {
  // The artboard as the hook works it out: 1500 × 2000 px of the photo as it is seen.
  const geom = outputGeometry({ fullW: BASE.width, fullH: BASE.height, crop: CROP, pad: PAD });
  const R = geom.short;

  it("is the user's own on the artboard, as a step of its own, and what is selected", async () => {
    const steps = edit.steps;
    await act(() => hook.placePersonalLogo(OWN_COLOURS));
    const [node] = own();
    expect(node).toMatchObject({ type: "image", source: { kind: "personal-logo", key: "other" }, name: "Mine" });
    expect(node.place).toMatchObject({ of: "parent" });
    expect([edit.steps - steps, photoOf(edit.doc).children, [...selected]]).toEqual([1, [], [node.id]]);
    // Read as a layer, it is of the artboard, as it was: its layer says nothing of it.
    expect(edit.layer(node.id)).toMatchObject({ logoRef: { source: "personal", id: "other", color: null } });
    expect(edit.layer(node.id)).not.toHaveProperty("fromPreset");
  });

  it("is a line of text centred on its spot, its size the spot's, its colour the app's to give", async () => {
    expect(await act(() => hook.addFrameText({ text: "f/8" }))).toBe(true);
    const family = FRAME_FONTS.grotesk;
    const spot = placeText({ geom, pad: PAD, widthAt: (fontPx) => measure("f/8", { fontPx, weight: 400, family }), occupied: [] });
    const [node] = own();
    expect(node).toMatchObject({ type: "text", text: "f/8", fontFamily: family, autoColor: true });
    near(node.fontSize, (spot.fontPx * 1920) / R);
    const centre = centreOf(node.id);
    near(centre.x, spot.cx / R);
    near(centre.y, spot.cy / R);
    expect(spot.region).toBe("bottom");
  });

  it("is a logo as wide as its spot, at the right end of the bar", async () => {
    await act(() => hook.placePersonalLogo(OWN_COLOURS));
    const spot = placeLogo({ geom, pad: PAD, aspect: 3, occupied: [] });
    const [node] = own();
    const box = boxOf(node.id);
    near(box.w, spot.width / R);
    near(box.x + box.w / 2, spot.cx / R);
    near(box.y + box.h / 2, spot.cy / R);
    expect(box.x + box.w).toBeGreaterThan(layout().size.w * 0.85);
  });

  it("goes clear of what the template has in the bar, as it is laid out", async () => {
    await open({ template: "bar-id" });
    await act(() => hook.placePersonalLogo(OWN_COLOURS));
    const mine = boxOf(own()[0].id);
    const template = boxOf("frame/logo");
    expect(mine.x + mine.w).toBeLessThan(template.x);
    expect(mine.y).toBeGreaterThan(layout().photo.box.y + layout().photo.box.h);
  });

  it("goes in a camera's band, not on its body", async () => {
    await open({ template: "camera-screen" });
    const { bands, pad, size } = layout();
    expect(bands.bottom).toBeLessThan(pad.bottom - 0.01);
    await act(() => hook.addFrameText({ text: "f/8" }));
    const box = boxOf(own()[0].id);
    expect(box.y).toBeGreaterThan(size.h - bands.bottom);
    expect(box.y + box.h).toBeLessThan(size.h);
  });

  // A logo is placed by a path of its own (placeLogo), the camera's as well as mine.
  it.each([
    ["a logo of mine", () => hook.placePersonalLogo(OWN_COLOURS)],
    ["a logo of the camera's", () => hook.placeCameraLogo()],
  ])("%s goes in a camera's band, not on its body", async (what, place) => {
    await open({ template: "camera-screen", bg: { color: "#ffffff" } }); // nothing to wait for
    cameraLogo();
    await act(place);
    const { bands, size } = layout();
    const box = boxOf(own()[0].id);
    expect(box.y).toBeGreaterThan(size.h - bands.bottom);
    expect(box.y + box.h).toBeLessThan(size.h);
  });

  it("goes in the photo's corner without margins", async () => {
    await open({ pad: NO_MARGINS });
    await act(() => hook.placePersonalLogo(OWN_COLOURS));
    const { x, y, w, h } = boxOf(own()[0].id);
    const { box } = layout().photo;
    expect([x > box.x, y > box.y, x + w < box.x + box.w, y + h < box.y + box.h]).toEqual([true, true, true, true]);
    expect(y + h).toBeGreaterThan(box.y + box.h * 0.85);
  });
});

describe("a picture from a file", () => {
  const PATH = "/Users/me/Paris.jpg";
  // Its image's URL is not its path (utils/format.js).
  const picture = (naturalWidth, naturalHeight) => ({ src: "media:///Users/me/Paris.jpg?r=1", naturalWidth, naturalHeight });
  const putIn = (img, name = "Paris") => act(async () => hook.putPicture({ path: PATH, img, name }));
  const box = () => boxOf(own().at(-1).id);

  it("is the user's own in the middle of the artboard, over the rest, as a step of its own, and what is selected", async () => {
    await open({ template: "bar-id" });
    await act(() => hook.placePersonalLogo(OWN_COLOURS));
    const steps = edit.steps;
    await putIn(picture(3000, 2000));
    const node = own().at(-1);
    expect(node).toMatchObject({ type: "image", name: "Paris", source: { kind: "file", path: PATH }, natural: { w: 3000, h: 2000 } });
    expect(node).not.toHaveProperty("autoColor");
    expect([own().length, edit.steps - steps, [...selected], photoOf(edit.doc).children]).toEqual([2, 1, [node.id], []]);
    const { size } = layout();
    const { x, y } = centreOf(node.id);
    near(x, size.w / 2);
    near(y, size.h / 2);
    expect(edit.layer(node.id)).toMatchObject({ stickerPath: PATH, sourceLabel: "Paris" });
  });

  // The artboard is 1.2 × 1.633 of the photo's short side as cropped, 3000 px.
  it.each([
    ["wide: half the width", [6000, 2000], "w"],
    ["tall: half the height", [2000, 9000], "h"],
  ])("is as large as fits half of both, %s", async (_what, pixels, side) => {
    await putIn(picture(...pixels));
    const { size } = layout();
    near(box()[side], size[side] / 2);
    expect(box()[side === "w" ? "h" : "w"]).toBeLessThan(size[side === "w" ? "h" : "w"] / 2);
    near(box().w / box().h, pixels[0] / pixels[1]);
  });

  it("is never larger than its own pixels in the file that is saved, whatever its scale", async () => {
    await putIn(picture(300, 150));
    near(box().w * exportScaleOf(edit.doc, layout(), S1), 300);
    near(box().w, 300 / 3000);
    // A file half as large has room for more of it.
    edit.run((doc) => ({ ...doc, artboards: [{ ...doc.artboards[0], export: { ...doc.artboards[0].export, scale: { mode: "factor", k: 0.5 } } }] }));
    await putIn(picture(300, 150));
    near(box().w, 300 / 1500);
  });

  // Its shadow is off, and as large as any sticker's once it is on.
  it("goes by the crop of the document, not by the one that was last shown", async () => {
    await putIn(picture(300, 150));
    const [before] = own();
    await show({ normalizedCrop: null, transformedPreview: { width: 10, height: 10 } });
    await putIn(picture(300, 150));
    const { id: _id, ...after } = own().at(-1);
    expect({ id: before.id, ...after }).toEqual(before);
    near(before.shadowBlur, (20 * S1.w) / 3000);
  });

  it("without a name of its own has none", async () => {
    await putIn(picture(300, 150), null);
    expect(own()[0].name ?? null).toBeNull();
    expect(validateDoc(edit.doc)).toEqual([]);
  });
});

describe("a logo of mine", () => {
  it.each([[20, "#ffffff"], [235, "#141414"]])("on the photo as it is seen, %i: %s", async (seen, color) => {
    await open({ pad: NO_MARGINS, bg: null });
    const done = hook.placePersonalLogo(LOGO);
    await flush();
    expect(own()).toEqual([]);
    grey = seen; // under the LUT
    await graded();
    await act(() => done);
    expect(logos.prepared).toEqual([color]);
    expect(own().map(({ source, tint }) => [source, tint])).toEqual([[{ kind: "personal-logo", key: "mine" }, { color }]]);
    expect(cuts.map(({ geom }) => [geom.fullW, geom.fullH, geom.contentW, geom.contentH])).toEqual([[3000, 2000, 1500, 2000]]);
  });

  it("goes clear of what was put in the bar while it waited", async () => {
    grey = 235;
    const done = hook.placePersonalLogo(LOGO);
    await flush();
    await act(() => hook.placePersonalLogo(OWN_COLOURS));
    await graded();
    await act(() => done);
    const [other, mine] = own();
    expect([other.source.key, mine.source.key]).toEqual(["other", "mine"]);
    expect(boxOf(mine.id).x + boxOf(mine.id).w).toBeLessThan(boxOf(other.id).x);
  });

  it("with colours of its own waits for nothing and looks at no photo", async () => {
    await act(() => hook.placePersonalLogo(OWN_COLOURS));
    expect([logos.prepared, own().length, waiting, cuts]).toEqual([[null], 1, [], []]);
    expect(own()[0]).not.toHaveProperty("tint");
  });

  it("goes by the picture and the crop there are once there is no more to wait for", async () => {
    await open({ pad: NO_MARGINS, bg: null });
    const done = hook.placePersonalLogo(LOGO);
    const turned = { width: 2000, height: 3000 };
    await show({ transformedPreview: turned, normalizedCrop: null });
    await graded();
    await act(() => done);
    expect(cuts.map(({ geom }) => [geom.fullW, geom.fullH, geom.contentW, geom.contentH])).toEqual([[2000, 3000, 2000, 3000]]);
  });
});

it("a logo of the camera's is coloured by the photo under its LUT", async () => {
  const asked = cameraLogo();
  grey = 235;
  const done = hook.placeCameraLogo();
  await flush();
  expect([asked, own(), cuts]).toEqual([["#141414"], [], []]); // asked for its shape
  grey = 20; // under the LUT
  await graded();
  await act(() => done);
  expect(asked.at(-1)).toBe("#ffffff");
  expect(own().map(({ source, tint, name }) => [source.kind, source.logoRef.scope, tint.color, name])).toEqual([["brand-logo", "brand", "#ffffff", "Canon"]]);
  expect(cuts.map((read) => read.grey)).toEqual([20]);
});

it.each([[20, "#f4f4f4"], [235, "#1a1a1a"]])("added text does not wait, and is coloured by what is seen, %i: %s", async (seen, color) => {
  grey = seen;
  expect(await hook.addFrameText({ text: "f/8" })).toBe(true);
  expect(own().map(colourOf)).toEqual([color]);
  expect([waiting.length, cuts.length]).toEqual([0, 1]);
});

// R4's C6: the photo is read in a worker (useLayoutEnv's photoLight). What goes on it
// waits for that read, and goes by what was read, not by what there was before.
it.each([
  ["text", () => hook.addFrameText({ text: "f/8" }), "#f4f4f4"],
  ["a logo of mine", () => hook.placePersonalLogo(LOGO), "#ffffff"],
])("%s on the photo waits for the photo to be read, and goes by what was read", async (what, place, light) => {
  await open({ pad: NO_MARGINS, bg: null });
  await show({ whenGraded: async () => {} });
  let read;
  reading = () => new Promise((resolve) => { read = resolve; });
  grey = 235;
  const placing = place();
  await flush();
  expect(own()).toEqual([]);
  grey = 20; // what is seen once it is read
  await act(async () => read());
  await act(() => placing);
  expect(own().map(colourOf)).toEqual([light]);
});

// R4 review: a photo that could not be read in time (photoLight gives none) counts as
// light, as a white board does: what goes on it is dark.
it.each([
  ["text", () => hook.addFrameText({ text: "f/8" }), "#1a1a1a"],
  ["a logo of mine", () => hook.placePersonalLogo(LOGO), "#141414"],
])("%s on a photo that could not be read is dark, as on a light one", async (what, place, dark) => {
  await open({ pad: NO_MARGINS, bg: null });
  grey = 20; // dark, were it read
  await show({ whenGraded: async () => {}, photoLight: async () => null });
  await act(() => place());
  expect(own().map(colourOf)).toEqual([dark]);
});

it("a logo in a white margin reads nothing and waits for nothing", async () => {
  await open({ bg: { color: "#ffffff" } });
  reading = () => new Promise(() => {}); // a read would never end
  await show({ whenGraded: async () => {} });
  await act(() => hook.placePersonalLogo(LOGO));
  expect([own().map(colourOf), cuts]).toEqual([["#141414"], []]);
});

it("text that is not there adds nothing", async () => {
  expect(await hook.addFrameText({ text: "" })).toBe(false);
  expect([own(), log]).toEqual([[], []]);
});

// What is put in a bar goes by the bar, what is put on the photo by the photo; only
// there is there something to wait for, or to cut.
describe.each([
  ["a logo of mine", () => hook.placePersonalLogo(LOGO), ["#141414", "#ffffff"]],
  ["a logo of the camera's", () => hook.placeCameraLogo(), ["#141414", "#ffffff"]],
  ["text", () => hook.addFrameText({ text: "f/8" }), ["#1a1a1a", "#f4f4f4"]],
])("%s", (what, place, [dark, light]) => {
  const on = async (bg, seen, pad) => {
    grey = seen;
    await open({ pad, bg: { color: bg } });
    cameraLogo();
    const placing = place();
    await flush();
    const waited = waiting.length;
    await graded();
    await act(() => placing);
    return { color: own().map(colourOf)[0], waited, cuts: cuts.length };
  };
  it("is dark in a white bar under a dark photo", async () => {
    expect(await on("#ffffff", 20, PAD)).toEqual({ color: dark, waited: 0, cuts: 0 });
  });
  it("is light in a black bar under a light photo", async () => {
    expect(await on("#000000", 235, PAD)).toEqual({ color: light, waited: 0, cuts: 0 });
  });
  it("is light on a dark photo without margins", async () => {
    expect(await on("#ffffff", 20, NO_MARGINS)).toEqual({ color: light, waited: what === "text" ? 0 : 1, cuts: 1 });
  });
  it("is dark on a light photo without margins", async () => {
    expect(await on("#000000", 235, NO_MARGINS)).toEqual({ color: dark, waited: what === "text" ? 0 : 1, cuts: 1 });
  });
});

// A logo chosen for the camera's brand or model is no step: the camera's logos on the
// artboard are laid out with it. A frame that has none gets one.
describe("a logo chosen for the camera", () => {
  beforeEach(async () => {
    cameraLogo();
    await show({ whenGraded: async () => {} }); // graded at once
  });
  const choose = async (logo = LOGO) => {
    const steps = edit.steps;
    await act(() => hook.chooseCameraLogo(logo, "brand"));
    return edit.steps - steps;
  };

  it("is looked for once it is chosen, and put in a frame that has no logo", async () => {
    const asked = cameraLogo();
    await open({ bg: { color: "#000000" } });
    expect(await choose()).toBe(1);
    expect(asked).toEqual(["chosen", "#141414", "#ffffff"]);
    expect(own().map(({ source }) => source.kind)).toEqual(["brand-logo"]);
    expect(props.frameToolRef.current.setCameraLogo.mock.calls).toEqual([["mine", "brand"]]);
  });

  it("is nothing put where the template has the camera's logo", async () => {
    await open({ template: "bar-id" });
    const before = edit.doc;
    expect(await choose()).toBe(0);
    expect(edit.doc).toBe(before);
    expect(props.frameToolRef.current.setCameraLogo).toHaveBeenCalledTimes(1);
  });

  it("is put where the template's is deleted", async () => {
    await open({ template: "bar-id" });
    edit.run((doc) => setHidden(doc, "logo", true));
    expect(await choose()).toBe(1);
    expect(own()).toHaveLength(1);
  });

  it("is nothing put where the user has put the camera's logo, whether or not there is a picture of it now", async () => {
    edit.add(ownLogo());
    const before = edit.doc;
    expect(await choose()).toBe(0);
    expect(edit.doc).toBe(before);
  });

  it("taken back, puts nothing", async () => {
    expect(await choose(null)).toBe(0);
    expect(props.frameToolRef.current.setCameraLogo.mock.calls).toEqual([[null, "brand"]]);
  });
});

describe("what is placed while a change of the frame waits", () => {
  let turns;
  let land; // the change before it
  // A template with no logo, put on once `land()` is called.
  const template = () => {
    const wait = new Promise((resolve) => { land = resolve; });
    return turns.take(async (dropped) => {
      await wait;
      if (dropped()) return;
      log.push("template");
      edit.template(builtin("text-margin"));
    });
  };
  const kinds = () => own().map((node) => node.text ?? node.source.kind);
  const places = [
    ["a logo of mine", () => hook.placePersonalLogo(LOGO), ["personal-logo"]],
    ["a logo of the camera's", () => hook.placeCameraLogo(), ["brand-logo"]],
    ["text", () => hook.addFrameText({ text: "f/8" }), ["f/8"]],
    ["a logo chosen for the camera", () => hook.chooseCameraLogo(LOGO, "brand"), ["brand-logo"]],
  ];
  beforeEach(async () => {
    turns = createTurns();
    cameraLogo();
    await show({ inTurn: turns.take });
  });

  it.each(places)("comes after it, in its margins: %s", async (what, place, placed) => {
    const before = template();
    const placing = place();
    await graded();
    await flush();
    expect(log).toEqual([]);
    land();
    await flush();
    await graded(); // what it waits for itself
    await act(() => Promise.all([before, placing]));
    expect([log, kinds()]).toEqual([["template", "placed"], placed]);
    const { size, pad } = layout();
    expect(boxOf(own()[0].id).y).toBeGreaterThan(size.h - pad.bottom);
  });

  it.each(places)("is not placed any more after a Clear: %s", async (what, place) => {
    const before = template();
    const placing = place();
    turns.drop();
    land();
    await graded();
    await act(() => Promise.all([before, placing]));
    expect([log, cuts]).toEqual([[], []]);
  });

  it.each(places.filter(([what]) => what !== "text"))("nor when it was waiting itself: %s", async (what, place) => {
    await open({ pad: NO_MARGINS });
    const placing = place();
    await flush();
    expect(waiting).toHaveLength(1);
    turns.drop();
    await graded();
    await act(() => placing);
    expect([log, cuts]).toEqual([[], []]);
  });

  // R4 review: the photo is read in a worker (photoLight); a Clear meanwhile drops what
  // waited for it, and no picture of a logo is made for it.
  it.each(places.filter(([what]) => what !== "a logo chosen for the camera"))("nor when dropped while the photo was read: %s", async (what, place) => {
    const asked = cameraLogo();
    await open({ pad: NO_MARGINS });
    await show({ whenGraded: async () => {} });
    let read;
    reading = () => new Promise((resolve) => { read = resolve; });
    const placing = place();
    await flush();
    expect(read).toBeTypeOf("function");
    turns.drop();
    await act(async () => read());
    await act(() => placing);
    expect([log, own(), logos.prepared]).toEqual([[], [], []]);
    // The camera's logo is asked for once, for its shape, before the photo is read.
    expect(asked).toEqual(what === "a logo of the camera's" ? ["#141414"] : []);
  });

  it.each(places.filter(([what]) => what !== "text"))("nor when its image was still being made: %s", async (what, place) => {
    await open({ bg: { color: "#ffffff" } });
    logos.meanwhile = turns.drop;
    await act(() => place());
    expect(log).toEqual([]);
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

describe("Save as template", () => {
  // What is kept of it, and how, is doc/userTemplate.js's: the hook gives it the artboard
  // as it is seen, not the layers the tools have.
  it("is of the edit's document as it is laid out, with what text is measured with there", async () => {
    await open({ template: "overlay-exif" });
    edit.attach(createDefaultLayer({ id: "on it", text: "on it", x: 0.5, y: 0.5 })).add(ownLogo());
    const saveTemplate = vi.fn(async () => null);
    props.frameToolRef.current = { saveTemplate };
    await show({ layersRef: { get current() { throw new Error("the layers are not what is saved"); } } });
    await act(() => hook.saveFrameTemplate("Mine"));
    expect(saveTemplate.mock.calls).toEqual([["Mine", { doc: edit.doc, layout: layout(), measure }]]);
    const [[, given]] = saveTemplate.mock.calls;
    expect(given.doc).toBe(edit.doc);
    expect(given.layout).toBe(layout());
  });

  // What was dragged onto the photo is the photo's, and is not in the template: that is said.
  it.each([
    ["all of it", { skipped: 0, leftOnPhoto: 0 }, "Mine", 4000],
    ["without what is only pixels", { skipped: 2, leftOnPhoto: 0 }, "border.templateSkipped 2", 7000],
    ["without what is on the photo", { skipped: 0, leftOnPhoto: 3 }, "border.templateOnPhoto 3", 7000],
    ["without either", { skipped: 2, leftOnPhoto: 3 }, "border.templateSkipped 2 · border.templateOnPhoto 3", 7000],
  ])("says what is not in it: %s", async (_what, res, message, ttl) => {
    const pushToast = vi.fn();
    props.frameToolRef.current = { saveTemplate: async () => ({ template: {}, ...res }) };
    await show({ pushToast, t: (key, { count } = {}) => [key, count].filter((part) => part !== undefined).join(" ") });
    await act(() => hook.saveFrameTemplate("Mine"));
    expect(pushToast.mock.calls).toEqual([[{ title: "border.templateSaved", message, ttl }]]);
  });
});

// A PNG dragged in from Finder is one of my logos, but not while the layers are locked
// (Split, D3): the drag is not taken (App's own handler then has nothing dropped), the
// file not imported, the tool not changed.
describe("a logo dropped in from Finder", () => {
  const was = { ...api };
  let imported;
  let tools;
  beforeEach(() => {
    imported = [];
    tools = [];
    Object.assign(api, {
      has: (name) => name === "importPersonalLogo",
      getPathForFile: (file) => `/logos/${file.name}`,
      importPersonalLogo: async (filePath) => {
        imported.push(filePath);
        return { error: "unreadable" };
      },
    });
    props.setTool = (tool) => tools.push(tool);
  });
  afterEach(() => {
    for (const key of Object.keys(api)) delete api[key];
    Object.assign(api, was);
  });
  const dragOver = () => ({
    dataTransfer: { items: [{ kind: "file", type: "image/png" }], dropEffect: "none" }, preventDefault: vi.fn(),
  });
  const drop = () => ({ dataTransfer: { files: [{ name: "mine.png" }] }, preventDefault: vi.fn() });

  it("is taken where the layers are not locked", async () => {
    await show();
    const over = dragOver();
    await act(async () => hook.handleLogoDragOver(over));
    expect([over.preventDefault.mock.calls.length, over.dataTransfer.dropEffect, hook.logoDropActive]).toEqual([1, "copy", true]);
    const event = drop();
    await act(() => hook.handleLogoDrop(event));
    expect([event.preventDefault.mock.calls.length, imported, hook.logoDropActive]).toEqual([1, ["/logos/mine.png"], false]);
  });

  it("is not while they are locked: nothing is taken, imported or opened", async () => {
    await show({ locked: true });
    const over = dragOver();
    await act(async () => hook.handleLogoDragOver(over));
    expect([over.preventDefault.mock.calls.length, over.dataTransfer.dropEffect, hook.logoDropActive]).toEqual([0, "none", false]);
    const event = drop();
    await act(() => hook.handleLogoDrop(event));
    expect([event.preventDefault.mock.calls.length, imported, tools]).toEqual([0, [], []]);
  });

  // What the edit is when the logo is one of mine may not be what it was when it was dropped.
  describe("whose import takes a while", () => {
    let arrive; // the logo is one of mine
    let asked; // whether the edit could take it, each time it was asked
    let takes;
    const toasts = [];
    beforeEach(async () => {
      asked = [];
      takes = true;
      toasts.length = 0;
      api.importPersonalLogo = () => new Promise((resolve) => { arrive = () => resolve({ logo: OWN_COLOURS }); });
      const onLogoDropped = () => {
        asked.push(takes);
        return takes;
      };
      await show({ onLogoDropped, pushToast: ({ title }) => toasts.push(title) });
    });
    afterEach(() => vi.useRealTimers());
    const dropped = () => ({ dropping: hook.handleLogoDrop(drop()) });

    it("is placed at once where the edit can take it, and closes nothing itself", async () => {
      const { dropping } = dropped();
      await flush();
      expect(asked).toEqual([]);
      arrive();
      await act(() => dropping);
      expect([asked, own().length, tools, toasts]).toEqual([[true], 1, [], ["border.logoImported"]]);
    });

    it("waits for the end of a drag of the crop", async () => {
      vi.useFakeTimers();
      takes = false;
      const { dropping } = dropped();
      arrive();
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect([asked.length > 1, own()]).toEqual([true, []]);
      takes = true;
      await act(() => vi.advanceTimersByTimeAsync(50));
      await act(() => dropping);
      expect(own()).toHaveLength(1);
    });

    it("stays in the library where Split is open by then, and Split stays open", async () => {
      const { dropping } = dropped();
      await show({ locked: true });
      arrive();
      await act(() => dropping);
      expect([asked, own(), toasts]).toEqual([[], [], ["border.logoImported"]]);
    });

    it("nor is it placed where Split is opened while it waits, or the photo is left", async () => {
      vi.useFakeTimers();
      takes = false;
      const turns = createTurns();
      for (const leave of [() => show({ locked: true }), async () => turns.drop()]) {
        await show({ locked: false, inTurn: turns.take });
        const { dropping } = dropped();
        arrive();
        await act(() => vi.advanceTimersByTimeAsync(100));
        await leave();
        await act(() => vi.advanceTimersByTimeAsync(50));
        await act(() => dropping);
      }
      expect(own()).toEqual([]);
    });

    // The next photo has its turns too: nothing of the last one's is waited for in them.
    it("stays in the library where another photo is open by then, or the same one again", async () => {
      const first = { id: "first" };
      for (const next of [[{ id: "second" }], [null, first]]) {
        await show({ owner: first });
        const { dropping } = dropped();
        for (const owner of next) await show({ owner });
        arrive();
        await act(() => dropping);
      }
      expect([asked, own(), toasts]).toEqual([[], [], ["border.logoImported", "border.logoImported"]]);
    });

    it("opens the Frame tool where nothing else is to be done", async () => {
      await show({ onLogoDropped: null });
      const { dropping } = dropped();
      arrive();
      await act(() => dropping);
      expect([tools, own().length]).toEqual([["frame"], 1]);
    });
  });
});
