// What a pointer move and a step of the document's commands cost, by how often something is
// laid out, compared, checked or made anew and not by time: the limits hold on a slow machine
// too, and a layout too many is seen at once. Forty layers on the photo, a frame of ten elements,
// thirty texts of the user's own beside it, three slices.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { turnGeometry } from "../../../../shared/editGeometry.mjs";
import { lutOf, setBackground, setCrop, setFill, setLut, setMargins, setPhotoStyle, setRatio } from "./canvasCommands";
import { boardOf, patchFeather, photoOf, setNodeFields, setOcclusion } from "./commands";
import { componentFromBuiltin, componentFromUserTemplate } from "./components";
import { frameOf } from "./frameCommands";
import { attachInMiddle, newText, newWash } from "./newNodes";
import { seenLeaves } from "./seenNodes";
import { resolveSlices, setSliceCount, setSliceRegion } from "./slices";
import { ENV, carryOver, opened, placedOf, put } from "./testing/edit";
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
vi.mock("./blobStore", counted("blobKeysOf"));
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
function costOf(write) {
  for (const key of Object.keys(calls)) delete calls[key];
  write();
  read();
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
    const blobKeysOf = 1 + h.steps.length;
    expect(calls).toEqual({ docEquals: 1, validateDoc: 1, blobKeysOf });
    h.commitCurrent();
    expect(calls).toEqual({ docEquals: 2, validateDoc: 1, blobKeysOf });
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
    ["a paste of all of the photo's", () => pasteOf(idsOf(FORTY)), 0, 1],
    ["a paste of the user's own", () => pasteOf(idsOf(OWN)), 1, 1],
  ];
  // It lets go of the pixels nothing has: it asks the live document, each step and what is
  // copied (`copied`) once.
  it.each(STEPS)("of %s compares and checks the document once, and undo and redo lay out nothing", (_what, make, layouts, copied = 0) => {
    expect(costOf(make)).toEqual({ layouts, docEquals: 1, validateDoc: 1, blobKeysOf: 1 + h.steps.length + copied });
    expect(costOf(() => h.undo())).toEqual({ layouts: 0 });
    expect(costOf(() => h.redo())).toEqual({ layouts: 0 });
  });
});

describe("what is made to every step", () => {
  const S1 = { w: 6048, h: 4024 };
  const SOURCE = { assetId: 1, path: "/a.jpg" }; // the photo's, whose rendition it is
  beforeEach(() => {
    create({ framed: true });
    for (let i = 0; i < 10; i += 1) h.command((doc) => setNodeFields(doc, `t${i}`, { opacity: 40 }));
    read();
  });
  const shown = (s1) => {
    carryOver(h, S1, s1);
    h.setPhoto({ s1, source: SOURCE });
  };

  it("of a rendition of another shape, makes each thing on the photo another once, whatever steps it is in, and checks no step", () => {
    const attached = () => new Set(h.steps.flatMap(({ doc }) => photoOf(doc).children));
    expect(attached().size).toBe(40 + 10);
    const { docEquals = 0, validateDoc = 0 } = costOf(() => shown({ w: 6048, h: 3403 }));
    expect(validateDoc).toBe(0);
    expect(docEquals).toBeLessThanOrEqual(1); // the reader's
    expect(attached().size).toBe(40 + 10);
  });

  it("of one of the same shape, lays out nothing", () => {
    expect(costOf(() => h.setPhoto({ s1: { w: 3024, h: 2012 }, source: SOURCE }))).toEqual({ layouts: 0 });
  });
});

// What a gesture costs on a frame, in layouts and in the widths of text measured for them
// (docs/edit-document.md, D4 plan 5.9): a template of four elements, twenty-five texts of the
// user's own on the artboard, five on the photo. The widths a layout measures are its elements'
// and one for each text of the user's.
describe("a gesture on a frame", () => {
  const BESIDE = 25;
  const ids = (name, n) => times(n, (i) => `${name}${i}`);
  let widths;
  let begun; // at the press, which is no part of the cost
  beforeEach(() => {
    const env = { ...ENV, measure: (...args) => { widths += 1; return ENV.measure(...args); } };
    h = opened({ s1: { w: 6048, h: 4024 }, env, slices: null });
    h.record(cropTo({ w: 0.7, h: 0.7 }));
    h.applyTemplate(componentFromBuiltin({ id: "bar-full" }));
    put(h, [
      ...ids("t", 5).map((id, i) => onPhoto(h, newText({ text: id }, { id }), { x: 0.4, y: 0.2 + i / 10 })),
      ...ids("own", BESIDE).map((id, i) => onBoard(h, newText({ text: id }, { id }), { x: 0.2 + i / 40, y: 0.9 })),
    ]);
    drawn();
    const { doc } = h.live;
    begun = startGesture(doc, [...ids("t", 5), ...ids("own", BESIDE), "frame/model"], h.contextOf(doc));
  });
  const drawn = () => seenLeaves(h.live.doc, h.layoutOf(h.live.doc));
  function costOn(write) {
    widths = 0;
    delete calls.resolveArtboard;
    write();
    drawn();
    return { layouts: calls.resolveArtboard ?? 0, widths };
  }
  const dragged = (which, dx = 0.01) => h.applyDoc((now) => (
    transformed(now, begun, Object.fromEntries(which.map((id) => [id, { dx, dy: 0 }])), { judges: "drag" })
  ));

  it("has what it is said to have", () => {
    const { doc } = h.live;
    expect(h.layoutOf(doc).resolved[frameOf(doc).id].map(({ id }) => id)).toEqual(["frame/model", "frame/lens", "frame/logo", "frame/exif"]);
    expect(placedOf(doc)).toHaveLength(BESIDE);
    expect(photoOf(doc).children).toHaveLength(5);
  });

  // [layouts, at most the widths measured]
  it.each([
    ["a margin's slider", () => h.apply(margins({ bottom: 0.2 })), 1, 10 + BESIDE],
    ["a drag of the photo's text", () => dragged(["t3"]), 0, 1],
    ["a drag of an element", () => dragged(["frame/model"]), 1, 11 + BESIDE],
    ["a drag of all of the user's own", () => dragged(ids("own", BESIDE)), 1, 10 + BESIDE],
    ["a drag of the crop", () => h.apply(cropTo({ w: 0.6 })), 1, 10 + BESIDE],
    ["a LUT's slider", () => h.apply((doc, { head }) => setLut(doc, LUT, head)), 0, 0],
    ["a turn", () => h.recordGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1)), 1, 10 + BESIDE],
    ["another template", () => h.applyTemplate(componentFromBuiltin({ id: "bar-id" })), 1, 10 + BESIDE],
    ["a read again", () => {}, 0, 0],
  ])("%s lays out as often as it is said to, and measures no more", (_what, write, layouts, most) => {
    const cost = costOn(write);
    expect(cost.layouts).toBe(layouts);
    expect(cost.widths).toBeLessThanOrEqual(most);
  });

  it("a drag of all thirty texts, on the photo and beside it, lays out once a move", () => {
    for (let i = 1; i < 4; i += 1) expect(costOn(() => dragged([...ids("t", 5), ...ids("own", BESIDE)], i / 100)).layouts).toBe(1);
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
