// What a pointer move and a step of the document's commands cost, by how often something is
// laid out, compared, checked or made anew and not by time: forty layers on the photo, a frame
// of ten elements, thirty texts of the user's own beside it, three slices. (What v1's ways
// convert: transitionCost.test.js.)

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { turnGeometry } from "../../../../shared/editGeometry.mjs";
import { lutOf, setBackground, setCrop, setFill, setLut, setMargins, setPhotoStyle, setRatio } from "./canvasCommands";
import { boardOf, patchFeather, photoOf, setNodeFields, setOcclusion } from "./commands";
import { componentFromUserTemplate } from "./components";
import { frameOf, placedOf } from "./frameCommands";
import { attachInMiddle, newText, newWash } from "./newNodes";
import { seenLeaves } from "./seenNodes";
import { resolveSlices, setSliceCount, setSliceRegion } from "./slices";
import { opened, put } from "./testing/edit";
import { onBoard, onPhoto, pictureOf } from "./testing/overPhoto";
import { savedTemplate, stubbedDocument } from "./testing/todaysFrame";
import { startGesture, transformed } from "./transformNodes";

const { calls, counted } = vi.hoisted(() => {
  const all = {};
  // A module with its functions of these names counted.
  const module = (...names) => async (original) => {
    const real = await original();
    const count = (name) => (...args) => {
      all[name] = (all[name] ?? 0) + 1;
      return real[name](...args);
    };
    return { ...real, ...Object.fromEntries(names.map((name) => [name, count(name)])) };
  };
  return { calls: all, counted: module };
});
vi.mock("./layout", counted("resolveArtboard"));
vi.mock("./legacyLayers", counted("attachedFromLegacy", "placedFromLegacy", "legacyFromAttached"));
vi.mock("./legacy", counted("legacyFromDoc", "canvasToLegacy", "lutToLegacy"));
vi.mock("../../../../shared/editDocument.mjs", counted("docEquals", "validateDoc", "stableHash"));

const times = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const pixels = (what) => `data:image/png;base64,${what}`;
// Each new, and where it goes over the photo; a wash is all over it.
const FORTY = [
  ...times(25, (i) => [newText({ text: `t${i}`, glow: true }, { id: `t${i}` }), { x: 0.2, y: 0.1 + i / 40 }]),
  ...times(10, (i) => [pictureOf({ src: i < 5 ? pixels(i) : `/l/${i}.png`, natural: { w: 900, h: 600 }, name: "c" }, { scale: 0.2 }, { id: `s${i}` }), { x: 0.3, y: 0.4 }]),
  ...times(5, (i) => [newWash({ edge: "left", coverage: 0.4 }, { id: `o${i}`, name: "w" })]),
];
const OWN = times(30, (i) => [newText({ text: `own ${i}` }, { id: `own${i}` }), { x: 0.2 + i / 60, y: 1.1 }]);

// A template of ten elements: the user's of eight, two of them twice.
function templateOfTen() {
  const { layers, ...template } = savedTemplate();
  return { ...template, layers: [...layers, ...layers.slice(1, 3)] };
}

let h;
function create({ framed }) {
  h = opened({ s1: { w: 6048, h: 4024 }, slices: null });
  h.record((doc, { head }) => setCrop(doc, { ...photoOf(doc).geometry, angle: 5, crop: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 } }, { head }));
  if (framed) h.applyTemplate(componentFromUserTemplate(templateOfTen()));
  put(h, [...FORTY.map(([node, at]) => (at ? onPhoto(h, node, at) : node)), ...(framed ? OWN.map(([node, at]) => onBoard(h, node, at)) : [])]);
  h.command((doc) => setSliceCount(doc, 3, h.layoutOf(doc)));
  read();
}
beforeEach(() => vi.stubGlobal("document", stubbedDocument()));
afterEach(() => vi.unstubAllGlobals());

// Read as the tools and the stage do after every write.
function read() {
  const { doc } = h.live;
  const layout = h.layoutOf(doc);
  return [seenLeaves(doc, layout), h.offBoardOf(doc), lutOf(photoOf(doc).adjustments), resolveSlices(doc, layout), h.isOnItsWay(h.live)];
}
const V1 = ["attachedFromLegacy", "placedFromLegacy", "legacyFromAttached", "legacyFromDoc", "canvasToLegacy", "lutToLegacy"];
// `write` itself makes nothing v1's: some of the readers still go by that.
function costOf(write) {
  for (const key of Object.keys(calls)) delete calls[key];
  write();
  expect(Object.keys(calls).filter((name) => V1.includes(name))).toEqual([]);
  read();
  for (const name of V1) delete calls[name];
  const { resolveArtboard: layouts = 0, ...others } = calls;
  return { layouts, ...others };
}

const LUT = { id: "a", name: "A", strength: 0.4 };
const PALETTE = { kind: "derived", mode: "palette" };
const cropTo = (patch) => (doc, { head }) => {
  const { geometry } = photoOf(doc);
  return setCrop(doc, { ...geometry, crop: { ...geometry.crop, ...patch } }, { head });
};
const margins = (pad) => (doc, { head }) => setMargins(doc, { ...boardOf(doc).size.pad, ...pad }, head);
const dragOf = (ids, i = 1) => (doc) => {
  const gesture = startGesture(doc, ids, h.contextOf(doc));
  return transformed(doc, gesture, Object.fromEntries(ids.map((id) => [id, { dx: i / 100, dy: 0 }])), { judges: "drag" });
};
const idsOf = (things) => things.map(([{ id }]) => id);
const pasteOf = (ids) => {
  h.copyNodes(ids);
  h.paste({ idOf: ({ id }) => `${id} again`, groupIdOf: () => "group" });
};

// [what, the move, how often it lays out with a frame, and without]. `isEqual` is asked with
// docEquals of what is on its way, once a move, and is said apart.
const MOVES = [
  ["the margins", () => h.apply(margins({ bottom: 0.3 })), 1, 1],
  ["the canvas's ratio", () => h.apply((doc, { head }) => setRatio(doc, "4:5", head)), 1, 1],
  ["the background", () => h.apply((doc, { head }) => setFill(doc, { kind: "solid", color: "#123456" }, head)), 1, 1],
  ["the photo's corners", () => h.apply((doc, { head }) => setPhotoStyle(doc, { radius: 9, shadow: 4 }, head)), 1, 1],
  ["the crop", () => h.apply(cropTo({ w: 0.6 })), 1, 1],
  ["the photo under the crop", () => h.apply(cropTo({ cx: 0.51 })), 1, 1],
  ["the ruler", () => h.apply((doc, { head }) => setCrop(doc, { ...photoOf(doc).geometry, angle: 6 }, { head })), 1, 1],
  ["a LUT's strength", () => h.apply((doc, { head }) => setLut(doc, LUT, head)), 0, 0],
  ["the LUTs passed", () => h.browse((doc, { head }) => setLut(doc, LUT, head)), 0, 0],
  ["the split's region", () => h.applyDoc((doc) => setSliceRegion(doc, { x: 0.1, y: 0, w: 0.4, h: 1 })), 0, 0],
  ["the depth's softness", () => h.applyDoc((doc) => patchFeather(doc, 0.3)), 0, 0],
  ["one of the photo's", () => h.applyDoc(dragOf(["t3"])), 0, 0],
  ["all of the photo's", () => h.applyDoc(dragOf(idsOf(FORTY).filter((id) => !id.startsWith("o")))), 0, 0],
  ["the opacity of one of the photo's", () => h.commandCoalesced("t3", (doc) => setNodeFields(doc, "t3", { opacity: 40 }), { ifChanged: true }), 0, 0],
  ["nothing", () => h.applyDoc((doc) => doc, { ifChanged: true }), 0, 0],
];

describe.each([["with a frame", true], ["without one", false]])("%s, a pointer move", (_name, framed) => {
  beforeEach(() => create({ framed }));

  it("is of what it is said to be", () => {
    const { doc } = h.live;
    expect(photoOf(doc).children).toHaveLength(40);
    expect(placedOf(doc)).toHaveLength(framed ? 30 : 0);
    expect(framed ? h.layoutOf(doc).resolved[frameOf(doc).id] : []).toHaveLength(framed ? 10 : 0);
    expect(boardOf(doc).slices.count).toBe(3);
  });

  it.each(MOVES)("of %s lays out at most once, and compares no step and checks nothing", (_what, move, withFrame, without) => {
    const { layouts, docEquals = 0, ...others } = costOf(move);
    expect([layouts, others]).toEqual([framed ? withFrame : without, {}]);
    // Whether it is on its way: the reader's question of a document that is another one.
    expect(docEquals).toBeLessThanOrEqual(1);
  });

  it.each(MOVES)("of %s, back to where it began, lays out nothing", (_what, move) => {
    const { doc } = h.live;
    move();
    read();
    expect(costOf(() => h.applyDoc(() => doc)).layouts).toBe(0);
  });
});

describe("a drag", () => {
  beforeEach(() => create({ framed: true }));

  it("of thirty texts of the user's own lays out once a move", () => {
    const ids = idsOf(OWN);
    const gesture = startGesture(h.live.doc, ids, h.contextOf(h.live.doc));
    for (let i = 1; i < 4; i += 1) {
      const by = Object.fromEntries(ids.map((id) => [id, { dx: i / 100, dy: 0 }]));
      expect(costOf(() => h.applyDoc((doc) => transformed(doc, gesture, by, { judges: "drag" })))).toMatchObject({ layouts: 1 });
    }
  });

  it("of the crop, from the document it began on, lays out once a move", () => {
    const from = h.live.doc;
    const { geometry } = photoOf(from);
    for (let i = 1; i < 4; i += 1) {
      const crop = { ...geometry.crop, w: 0.7 - i / 100 };
      expect(costOf(() => h.apply((doc, { head }) => setCrop(doc, { ...geometry, crop }, { head, from }), { from, stash: i === 1 }))).toMatchObject({ layouts: 1 });
    }
  });

  it("compares and checks nothing by itself, and its release is one of each", () => {
    for (const key of Object.keys(calls)) delete calls[key];
    for (let i = 0; i < 5; i += 1) h.apply(margins({ top: i / 100 }));
    expect(calls).toEqual({});
    h.commitCurrent();
    expect(calls).toEqual({ docEquals: 1, validateDoc: 1 });
    h.commitCurrent();
    expect(calls).toEqual({ docEquals: 2, validateDoc: 1 });
  });

  // A layout has a key that is text (layout.layoutKey), so that is not read here after a move
  // that lays anything out.
  it.each([["with a frame", true], ["without one", false]])("%s makes no text of anything, a hundred times", (_what, framed) => {
    create({ framed });
    const stringify = vi.spyOn(JSON, "stringify");
    const from = h.live.doc;
    for (let i = 0; i < 100; i += 1) {
      h.apply((doc, { head }) => setLut(doc, { ...LUT, strength: i / 100 }, head));
      h.applyDoc((doc) => setNodeFields(doc, "t3", { opacity: i }));
      h.applyDoc((doc) => setSliceRegion(doc, { x: i / 1000, y: 0, w: 0.4, h: 1 }));
      h.applyDoc((doc) => patchFeather(doc, i / 200));
      read();
    }
    for (let i = 0; i < 100; i += 1) {
      h.apply(cropTo({ w: 0.5 + i / 1000 }), { from });
      h.apply(margins({ top: i / 1000 }));
      h.apply((doc, { head }) => setBackground(doc, i % 2 ? PALETTE : { kind: "solid", color: "#123456" }, head));
    }
    const said = stringify.mock.calls.length;
    stringify.mockRestore();
    expect(said).toBe(0);
  });
});

describe("a step", () => {
  beforeEach(() => create({ framed: true }));

  const STEPS = [
    ["the margins", () => h.record(margins({ bottom: 0.3 })), 1],
    ["the background", () => h.record((doc, { head }) => setBackground(doc, PALETTE, head)), 1],
    ["a turn", () => h.recordGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1)), 1],
    ["a LUT", () => h.record((doc, { head }) => setLut(doc, LUT, head)), 0],
    ["a field of one of the photo's", () => h.command((doc) => setNodeFields(doc, "t3", { opacity: 40 })), 0],
    ["one of the photo's behind the subject", () => h.command((doc) => setOcclusion(doc, "t3", 0.4), { ifChanged: true }), 0],
    ["a new text", () => h.command((doc) => attachInMiddle(doc, newText({ text: "new" }, { id: "new" }), h.contextOf(doc))), 0],
    ["a paste of all of the photo's", () => pasteOf(idsOf(FORTY)), 0],
    ["a paste of the user's own", () => pasteOf(idsOf(OWN)), 1],
  ];
  it.each(STEPS)("of %s compares and checks the document once, and undo and redo lay out nothing", (_what, make, layouts) => {
    expect(costOf(make)).toEqual({ layouts, docEquals: 1, validateDoc: 1 });
    expect(costOf(() => h.undo())).toEqual({ layouts: 0 });
    expect(costOf(() => h.redo())).toEqual({ layouts: 0 });
  });
});

// What reads a document goes by whether a thing is the same object: nothing else of it is drawn,
// measured or laid out again.
describe("what is another object after it", () => {
  beforeEach(() => create({ framed: true }));

  // Every object of a document by where it is, the arrays too; of a list, by its ids.
  function objectsOf(value, at = "", found = new Map()) {
    if (!value || typeof value !== "object") return found;
    found.set(at, value);
    for (const [key, part] of Object.entries(value)) objectsOf(part, `${at}/${Array.isArray(value) && part?.id ? part.id : key}`, found);
    return found;
  }
  const changedIn = (before, after) => {
    const was = objectsOf(before);
    return [...objectsOf(after)].filter(([at, value]) => was.get(at) !== value).map(([at]) => at);
  };
  const [board, photo] = ["/artboards/artboard", "/artboards/artboard/children/photo"];
  const BOARD = ["", "/artboards", board];
  const PHOTO = [...BOARD, `${board}/children`, photo];

  it.each([
    ["the margins", () => h.apply(margins({ bottom: 0.3 })), [...BOARD, `${board}/size`, `${board}/size/pad`]],
    ["the ratio", () => h.apply((doc, { head }) => setRatio(doc, "4:5", head)), [...BOARD, `${board}/size`]],
    ["the background", () => h.apply((doc, { head }) => setFill(doc, { kind: "solid", color: "#123456" }, head)), [...BOARD, `${board}/fill`]],
    ["the crop", () => h.apply(cropTo({ w: 0.6 })), [...PHOTO, `${photo}/geometry`, `${photo}/geometry/crop`]],
    ["the photo's corners", () => h.apply((doc, { head }) => setPhotoStyle(doc, { radius: 9, shadow: 4 }, head)), [...PHOTO, `${photo}/style`]],
    ["the LUT", () => h.apply((doc, { head }) => setLut(doc, LUT, head)), [
      ...PHOTO, ...["", "/lut", "/lut/lut"].map((at) => `${photo}/adjustments${at}`),
    ]],
    ["a field of one of the photo's", () => h.applyDoc((doc) => setNodeFields(doc, "t3", { opacity: 40 })), [
      ...PHOTO, `${photo}/children`, `${photo}/children/t3`,
    ]],
  ])("%s: that, and what holds it", (_what, write, expected) => {
    const { doc } = h.live;
    write();
    expect(changedIn(doc, h.live.doc).sort()).toEqual([...expected].sort());
  });
});
