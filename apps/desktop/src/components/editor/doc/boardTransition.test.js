import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, createTextLayer, docEquals, valueEquals } from "../../../../shared/editDocument.mjs";
import { affine, makeFrames, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { outputGeometry } from "../frameUserTemplates";
import { drawOrder, planDocument } from "../render/renderPlan";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { boardOf, patchBoard, patchPhoto, photoOf, removeNode, setBoardChildren, setNodeFields } from "./commands";
import { addPlaced, applyTemplate, frameOf, placedOf, removeFrame, setMockup } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { legacyFromAttached } from "./legacyLayers";
import { gathered } from "./nodeTree";
import { PHOTO_ID } from "./photoDoc";
import { CANON, UNKNOWN_CAMERA, builtin, framed, openBoard, ownLogo, ownSticker, ownText, userTemplate } from "./testing/boardEdit";
import { EXIF, stubbedDocument, swapLogo } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const idsOf = (items) => items.map(({ id }) => id);
const nodeOf = (edit, id) => placedOf(edit.doc).find((node) => node.id === id);
const overrides = (edit) => frameOf(edit.doc).overrides;
const geometryOf = (edit) => photoOf(edit.doc).geometry;
const copies = (layers) => layers.map((layer) => ({ ...layer }));
const onPhoto = (more) => createDefaultLayer({ id: "t", text: "Text", x: 0.5, y: 0.5, fontSize: 40, ...more });

// The photo upright, turned, cut, straightened.
const GEOMETRIES = [
  ["upright", {}],
  ["turned and mirrored", { orient: { q: 1, flop: true } }],
  ["cut", { crop: { cx: 0.4, cy: 0.55, w: 0.5, h: 0.6 } }],
  ["straightened", { orient: { q: 3, flop: false }, angle: 7, crop: { cx: 0.47, cy: 0.51, w: 0.5, h: 0.5 } }],
];
// A frame on it, where every layer of the template is there.
const framedOn = (geometry, id = "bar-full", options) => {
  const edit = openBoard(options);
  return edit.geometry({ ...geometryOf(edit), ...geometry }).template(builtin(id));
};

// The same, but for the last digits.
function expectNear(actual, expected, path = "") {
  if (typeof expected === "number") expect(actual, path).toBeCloseTo(expected, 8);
  else if (expected && typeof expected === "object") for (const key of Object.keys({ ...actual, ...expected })) expectNear(actual?.[key], expected[key], `${path}.${key}`);
  else expect(actual ?? null, path).toEqual(expected ?? null);
}

// Nothing has come of it: no step, and what is on the artboard are the step's own nodes.
function expectNoStep(edit, steps) {
  edit.commit();
  expect(edit.steps).toBe(steps);
  expect(docEquals(edit.doc, edit.head)).toBe(true);
  boardOf(edit.doc).children.forEach((node, i) => expect(node.id === PHOTO_ID || node === boardOf(edit.head).children[i], node.id).toBe(true));
}

// ── Reading ──────────────────────────────────────────────────────────────────

describe("read", () => {
  it("lays out nothing for a photo alone", () => {
    const edit = openBoard();
    expect(edit.board.read(edit.doc)).toEqual({ onPhoto: [], onBoard: [] });
    expect(edit.board.read(edit.doc)).toBe(edit.board.read(edit.doc));
    expect(edit.layouts).toBe(0);
  });

  it("twice, is the very same", () => {
    const edit = framed("bar-full").add(ownText());
    expect(edit.board.read(edit.doc)).toBe(edit.board.read(edit.doc));
  });

  it("is made once of a layout", () => {
    const edit = framed("bar-full").add(ownSticker());
    const get = vi.spyOn(edit.blobs, "get");
    void edit.layers;
    edit.attach(onPhoto());
    void edit.layers;
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("goes on with the layers that are the same", () => {
    const edit = framed("bar-full").add(ownText(), ownSticker());
    const before = new Map(edit.layers.map((layer) => [layer.id, layer]));
    edit.change("mine", { x: 0.4 });
    for (const layer of edit.layers) expect(layer === before.get(layer.id), layer.id).toBe(layer.id !== "mine");
  });

  it("is the very same again after a change and its undo, and a change that says the same", () => {
    const edit = framed("bar-full").add(ownText());
    const before = edit.board.read(edit.doc);
    edit.change("mine", { x: 0.4 }).undo();
    expect(edit.board.read(edit.doc)).toBe(before);
    edit.run((doc) => patchPhoto(doc, { adjustments: [{ id: "lut", kind: "lut", v: 1, params: { id: "k", name: "K", strength: 1 } }] }));
    expect(edit.board.read(edit.doc)).toBe(before);
  });

  // A sticker's layer has its pixels: one that nothing reads any more is not kept.
  it("has a layer another object, though equal, once none of the last few reads had it", () => {
    const edit = framed("bar-full").add(ownText());
    const { doc } = edit;
    const before = edit.layer("mine");
    edit.remove("mine");
    for (let i = 1; i <= 8; i += 1) void edit.margins({ bottom: 0.1 + 0.01 * i }).layers;
    const again = edit.board.read({ ...doc }).onBoard.find(({ id }) => id === "mine");
    expect(again).toEqual(before);
    expect(again).not.toBe(before);
  });

  // The layout is kept for as long as its document is asked for: read again, its layers are
  // those the next document's are held against, though eight others were read since.
  it("has the same layers in the next document's, once its own is read again", () => {
    const edit = framed("bar-full").add(ownText());
    const { doc } = edit;
    const before = edit.board.read(doc);
    for (let i = 1; i <= 8; i += 1) void edit.margins({ bottom: 0.1 + 0.01 * i }).change("mine", { x: 0.4 + 0.01 * i }).layers;
    expect(edit.board.read(doc)).toBe(before);
    const next = edit.board.read(removeNode(doc, "mine"));
    expect(next.onBoard.length).toBeGreaterThan(0);
    for (const layer of next.onBoard) expect(before.onBoard, layer.id).toContain(layer);
  });

  it("is the very same where the layout is another and says the same", () => {
    const edit = framed("bar-full").add(ownText());
    const { doc } = edit;
    const before = edit.board.read(doc);
    edit.fill({ kind: "solid", color: "#123456" });
    expect(edit.board.layoutOf(edit.doc)).not.toBe(edit.board.layoutOf(doc));
    expect(edit.board.read(edit.doc)).toBe(before);
  });

  it("is otherwise once what is not in the document is, and the same as before once that is back", () => {
    const edit = framed("bar-full").add(ownText({ tokenSource: { content: "{camera_model}" } }));
    const { doc } = edit;
    const before = edit.board.read(doc);
    edit.surroundings({ exif: { s1: EXIF.iPhone } });
    expect(edit.layer("mine").text).toBe("iPhone 15 Pro");
    expect(edit.doc).toBe(doc);
    edit.surroundings({ exif: { s1: EXIF["Canon R5"] } });
    expect(edit.board.read(doc)).toEqual(before);
  });

  it.each([
    ["the photo's EXIF", { exif: { s1: EXIF.iPhone } }],
    ["the profile", { profile: { author: "B" } }],
    ["what the camera's logo is called", { label: { s1: "Another" } }],
    ["the photo's pixels", { renditions: { s1: { w: 3000, h: 2000 } } }],
  ])("is otherwise once %s is, which is no other version", (_what, data) => {
    const edit = framed("bar-full");
    const { doc } = edit;
    const before = edit.board.layoutOf(doc);
    edit.data(data);
    expect(edit.board.layoutOf(doc).key).not.toBe(before.key);
    expect(edit.board.layoutOf(doc)).toBe(edit.board.layoutOf(doc));
  });

  it("has the words of another photo's EXIF, with the same sources", () => {
    const edit = framed("bar-full", { env: { exif: { s1: EXIF["Canon R5"], s2: EXIF.iPhone } } }).add(ownText({ tokenSource: { content: "{camera_model}" } }));
    const { sources } = edit.doc;
    edit.set({ ...edit.doc, sources: { ...sources, s2: sources.s1 } });
    const { doc } = edit;
    expect(edit.layer("mine").text).toBe("Canon EOS R5");
    edit.set(patchPhoto(doc, { source: { ...photoOf(doc).source, sid: "s2" } }));
    expect(edit.doc.sources).toBe(doc.sources);
    expect(edit.layer("mine").text).toBe("iPhone 15 Pro");
  });

  it("has the colours the layout gives", () => {
    const layOut = (doc, env) => ({ ...resolveArtboard(doc, env), colors: { mine: { fillColor: "#f4f4f4" } } });
    const edit = framed("bar-full", { layOut }).add(ownText());
    expect(edit.layer("mine").fillColor).toBe("#f4f4f4");
    expect(nodeOf(edit, "mine").fillColor).not.toBe("#f4f4f4");
  });
});

describe("layoutOf", () => {
  it("is without what is attached to the photo", () => {
    const edit = framed("bar-full").attach(onPhoto());
    expect(Object.keys(edit.board.layoutOf(edit.doc).boxes)).toContain("frame/model");
    expect(Object.keys(edit.board.layoutOf(edit.doc).boxes)).not.toContain("t");
  });

  it.each([
    ["the margins", (edit) => edit.margins({ bottom: 0.3 }), 1],
    ["the ratio", (edit) => edit.run((doc) => patchBoard(doc, { size: { ...boardOf(doc).size, aspect: "4:5" } })), 1],
    ["the background", (edit) => edit.fill({ kind: "solid", color: "#123456" }), 1],
    ["the photo's style", (edit) => edit.run((doc) => patchPhoto(doc, { style: { radius: 0.1, shadow: 0 } })), 1],
    ["the export", (edit) => edit.run((doc) => patchBoard(doc, { export: { ...boardOf(doc).export, long: 1234 } })), 1],
    ["an element", (edit) => edit.change("frame/model", { fillColor: "#ff0000" }), 1],
    ["one's own", (edit) => edit.change("mine", { fillColor: "#ff0000" }), 1],
    ["another template", (edit) => edit.template(builtin("bar-id")), 1],
    ["a turn", (edit) => edit.geometry(turnGeometry(geometryOf(edit), 1)), 1],
    ["what is not in the document", (edit) => edit.surroundings({ profile: { author: "B" } }), 1],
    ["what is attached to the photo", (edit) => edit.attach(onPhoto()), 0],
    ["the LUT", (edit) => edit.run((doc) => patchPhoto(doc, { adjustments: [{ id: "lut", kind: "lut", v: 1, params: { id: "k", name: "K", strength: 1 } }] })), 0],
    ["an undo", (edit) => edit.undo(), 0],
  ])("%s: how often it is all laid out for", (_what, make, times) => {
    const edit = framed("bar-full").add(ownText()).add(ownSticker());
    void edit.layers;
    const before = edit.layouts;
    make(edit);
    void edit.layers;
    void edit.layers;
    expect(edit.layouts - before).toBe(times);
  });

  const GESTURES = [
    ["dragged", ({ x, y }) => ({ x: x + 0.01, y: y + 0.005 })],
    ["set wider", ({ tracking }) => ({ tracking: (tracking ?? 0) + 0.01 })],
  ];
  describe.each(GESTURES)("%s, on every move", (_gesture, patch) => {
    it.each([
      ["one of one's own", ["o1"]],
      ["several of one's own", ["o1", "o2", "o3", "o4", "o5"]],
      ["an element", ["frame/model"]],
      ["several elements and several of one's own", ["frame/model", "frame/lens", "o1", "o2", "o3"]],
    ])("%s, it is laid out once", (_what, ids) => {
      const edit = framed("bar-full");
      for (let i = 0; i < 6; i += 1) edit.add(ownText({ id: `o${i}`, x: 0.1 + i * 0.12 }));
      const move = () => edit.write(edit.layers.map((layer) => (ids.includes(layer.id) ? { ...layer, ...patch(layer) } : layer)));
      move();
      void edit.layers;
      const before = edit.layouts;
      for (let i = 0; i < 4; i += 1) {
        move();
        void edit.layers;
      }
      expect(edit.layouts - before).toBe(4);
    });
  });

  it("is laid out once a move where the camera is turned and not yet a step", () => {
    const edit = framed("camera-screen");
    for (let i = 0; i < 3; i += 1) edit.add(ownText({ id: `o${i}`, x: 0.2 + i * 0.3, y: 1.05 }));
    edit.set(setMockup(edit.doc, { rotation: 90 }, { exif: EXIF["Canon R5"] }));
    const ids = ["frame/model", "o0", "o1"];
    const move = () => edit.write(edit.layers.map((layer) => (ids.includes(layer.id) ? { ...layer, x: layer.x + 0.01 } : layer)));
    move();
    void edit.layers;
    const before = edit.layouts;
    for (let i = 0; i < 4; i += 1) {
      move();
      void edit.layers;
    }
    expect(edit.layouts - before).toBe(4);
  });

  // Where the head's would be seen is asked of the head's own group, not of a new one each time.
  it("is laid out once a move of what is in a group", () => {
    const edit = framed("bar-full").add(ownText({ id: "a", x: 0.2 }), ownText({ id: "b", x: 0.8 }));
    edit.run((doc) => gathered(gathered(doc, ["b"], createGroup({ id: "h" })), ["a", "h"], createGroup({ id: "g", opacity: 50 })));
    const move = () => edit.write(edit.layers.map((layer) => (layer.id === "b" ? { ...layer, x: layer.x + 0.01 } : layer)));
    move();
    void edit.layers;
    const before = edit.layouts;
    for (let i = 0; i < 4; i += 1) {
      move();
      void edit.layers;
    }
    expect(edit.layouts - before).toBe(4);
  });

  it("is kept for a few documents that go back and forth", () => {
    const edit = framed("bar-full");
    const docs = [0.2, 0.3, 0.4].map((bottom) => edit.margins({ bottom }).doc);
    docs.forEach(edit.board.read);
    const before = edit.layouts;
    for (let i = 0; i < 5; i += 1) docs.forEach((doc) => edit.board.read({ ...doc }));
    expect(edit.layouts).toBe(before);
  });

  it("is the newest again when its document is read again, so what a command makes of it next is not laid out anew", () => {
    const edit = framed("bar-full");
    const { doc } = edit;
    edit.board.read(doc);
    for (let i = 1; i <= 8; i += 1) edit.board.read(edit.margins({ bottom: 0.1 + i * 0.01 }).doc);
    edit.board.read(doc);
    const before = edit.layouts;
    edit.board.read({ ...doc });
    expect(edit.layouts).toBe(before);
  });
});

// ── Whose a layer is ─────────────────────────────────────────────────────────

describe("owns", () => {
  const edit = () => framed("bar-full").add(ownText(), ownLogo()).attach(onPhoto());
  const own = { id: "new", type: "text" };

  // [what, the layer, the ids of those to be put on the artboard, whether it is the artboard's]
  it.each([
    ["an element", { id: "frame/model", type: "text" }, [], true],
    ["an element of no template", { id: "frame/nothing", type: "text" }, [], true],
    ["a wash of the template", { id: "frame/scrim", type: "overlay" }, [], true],
    ["what is on the artboard", { id: "mine", type: "text" }, [], true],
    ["what is attached to the photo", { id: "t", type: "text" }, [], false],
    ["what is attached to the photo, put on the artboard", { id: "t", type: "text" }, ["t"], false],
    ["something new put on the artboard", own, ["new"], true],
    ["something new", own, [], false],
    ["something new, another put on the artboard", own, ["other"], false],
    ["a wash of one's own put on the artboard", { ...own, type: "overlay" }, ["new"], false],
    ["without an id", { ...own, id: undefined }, ["new"], false],
  ])("%s", (_what, layer, onBoard, expected) => {
    const { doc, board: { owns } } = edit();
    expect(owns(doc, layer, null, new Set(onBoard))).toBe(expected);
    expect(owns(doc, layer, doc, new Set(onBoard))).toBe(expected);
  });

  it("goes by where a node is, and by nothing a layer says of itself", () => {
    const { doc, board: { owns } } = edit();
    expect(owns(doc, { id: "new", type: "text", fromPreset: true })).toBe(false);
    expect(owns(doc, { id: "t", type: "text", fromPreset: true, presetKey: "model" })).toBe(false);
    expect(owns(doc, { id: "mine", type: "text", fromPreset: false })).toBe(true);
  });

  it("what was on the artboard, or the photo, at the current step is so still", () => {
    const { doc, board: { owns } } = edit();
    const without = removeNode(removeNode(doc, "mine"), "t");
    expect(owns(without, { id: "mine", type: "text" }, doc)).toBe(true);
    expect(owns(without, { id: "t", type: "text" }, doc, new Set(["t"]))).toBe(false);
    expect(owns(without, { id: "mine", type: "text" })).toBe(false);
  });

  it("what is in a group is whose the side is that it is on, and so is what is given by a group's id", () => {
    const { doc, board: { owns } } = edit().run((now) => gathered(gathered(now, ["mine"], createGroup({ id: "g" })), ["t"], createGroup({ id: "h" })));
    for (const id of ["mine", "g"]) expect(owns(doc, { id, type: "text" }), id).toBe(true);
    for (const id of ["t", "h"]) expect(owns(doc, { id, type: "text" }, null, new Set([id])), id).toBe(false);
  });

  it("where it is now comes before where it was", () => {
    const here = framed("bar-full").add(ownText({ id: "x" })).doc;
    const there = framed("bar-full").attach(onPhoto({ id: "x" })).doc;
    const { owns } = edit().board;
    expect(owns(here, { id: "x", type: "text" }, there)).toBe(true);
    expect(owns(there, { id: "x", type: "text" }, here)).toBe(false);
  });

  it("a logo of one's own that is not shown is the artboard's", () => {
    const logoless = edit().surroundings({ exif: { s1: UNKNOWN_CAMERA } });
    expect(logoless.layer("cam")).toBe(undefined);
    expect(logoless.board.owns(logoless.doc, ownLogo())).toBe(true);
  });
});

// ── Writing ──────────────────────────────────────────────────────────────────

describe("write", () => {
  it.each(GEOMETRIES)("what was read, and copies of it, is nothing (%s)", (_what, geometry) => {
    const edit = framedOn(geometry).add(ownText({ rotation: 11 }), ownSticker(), ownLogo());
    const { doc } = edit;
    expect(edit.write(edit.layers).doc).toBe(doc);
    expect(edit.write(copies(edit.layers)).doc).toBe(doc);
  });

  it("and of a document that is the current step's with other objects", () => {
    const edit = framed("bar-full").add(ownText());
    const { doc } = edit.set(setBoardChildren(edit.doc, boardOf(edit.doc).children.map((node) => ({ ...node }))));
    expect(edit.write(copies(edit.layers)).doc).toBe(doc);
  });

  const PATCHES = [
    ["moved", { x: 0.31, y: 0.97 }],
    ["turned", { rotation: -23 }],
    ["moved and turned", { x: 0.31, y: 0.97, rotation: 90 }],
    ["grown", ({ fontSize, scale }) => (scale ? { scale: scale * 1.7 } : { fontSize: fontSize * 1.7 })],
    ["grown, moved and turned", ({ fontSize, scale }) => ({ ...(scale ? { scale: scale * 0.6 } : { fontSize: fontSize * 0.6 }), x: 0.8, y: 1.02, rotation: 4 })],
    ["styled", { opacity: 40, shadow: true, shadowBlur: 7, shadowColor: "#123456" }],
  ];
  describe.each(PATCHES)("a layer that is %s is seen as it was given", (_what, patch) => {
    function expectSeen(open, id) {
      const edit = open();
      const given = { ...edit.layer(id), ...(typeof patch === "function" ? patch(edit.layer(id)) : patch) };
      const others = edit.layers.filter((layer) => layer.id !== id);
      edit.change(id, given);
      expectNear(edit.layer(id), given, id);
      expect(edit.layers.filter((layer) => layer.id !== id)).toEqual(others);
    }

    it.each(GEOMETRIES)("%s", (_where, geometry) => {
      for (const id of ["frame/model", "frame/logo", "mine", "cat", "cam"]) {
        expectSeen(() => framedOn(geometry).add(ownText(), ownSticker(), ownLogo()), id);
      }
    });

    it.each(GEOMETRIES)("of a template over the photo, %s", (_where, geometry) => {
      for (const id of ["frame/logo", "frame/exif"]) expectSeen(() => framedOn(geometry, "overlay-exif"), id);
    });
  });

  it("leaves what is attached to the photo alone", () => {
    const edit = framed("bar-full").attach(onPhoto());
    const { children } = photoOf(edit.doc);
    edit.change("frame/model", { x: 0.4 }).add(ownText());
    expect(photoOf(edit.doc).children).toBe(children);
  });

  it("can be without a current step", () => {
    const edit = framed("bar-full");
    const { board, doc, layers } = edit;
    edit.set(board.write(doc, layers.map((layer) => (layer.id === "frame/model" ? { ...layer, x: 0.4 } : layer))));
    expect(edit.layer("frame/model").x).toBeCloseTo(0.4, 12);
    edit.set(board.write(edit.doc, [...edit.layers, ownText()]));
    expect(edit.layer("mine")).toBeTruthy();
    expect(board.write(doc, layers)).toBe(doc);
  });

  it("is of layers that have an id of their own, whatever they are given with", () => {
    const edit = framed("bar-id").attach(onPhoto());
    const given = [undefined, "", "frame", "frame/mine", PHOTO_ID, "t", "x", "x"];
    edit.add(...given.map((id, i) => ownText({ id, text: `${i}` })));
    const nodes = placedOf(edit.doc);
    expect(nodes.map(({ text }) => text)).toEqual(given.map((_id, i) => `${i}`).filter((i) => i !== "3"));
    expect(new Set([...idsOf(nodes), "t", PHOTO_ID, "frame"]).size).toBe(nodes.length + 3);
    expect(idsOf(nodes)).toContain("x");
  });

  it("of what is called like a template's, and is none of it, is nothing", () => {
    const edit = framed("bar-full");
    const { layers, doc } = edit;
    edit.write([...layers, { ...layers[0], id: "frame/nothing" }]);
    expect(edit.doc).toBe(doc);
    // As of a drag that goes on over the undo of its template.
    edit.undo();
    const bare = edit.doc;
    expect(edit.write(layers).doc).toBe(bare);
  });

  // Templates have elements by the same keys (model, lens, logo): those of another are none
  // of this one's, and neither are copies of them, every one of them changed or none.
  const PAIRS = [["bar-id", "bar-full"], ["bar-full", "overlay-exif"], ["dual-bar", "bar-id"]];
  const HELD = {
    "one changed": (held) => held.map((layer, i) => (i === held.length - 1 ? { ...layer, x: 0.2 } : layer)),
    "all changed": (held) => held.map((layer) => ({ ...layer, x: (layer.x ?? 0.5) + 0.01 })),
    "copied": (held) => held.map((layer) => ({ ...layer })),
  };
  it.each(PAIRS.flatMap((pair) => Object.keys(HELD).map((how) => [...pair, how])))(
    "of another template's, as of a drag that went on over the undo of it put on in place of %s, is nothing (%s, %s)",
    (under, over, how) => {
      const edit = framed(under);
      const { doc, steps } = edit;
      const held = edit.template(builtin(over)).layers;
      edit.undo().write(HELD[how](held));
      expect(edit.doc).toBe(doc);
      expectNoStep(edit, steps);
    },
  );

  // A paste of a template's line (useTextTool.pasteClipboard) is a text of the user's own:
  // its node keeps nothing of which template the line was of.
  it("a copy of an element's layer put on the artboard is a node of the user's own", () => {
    const edit = framed("bar-id");
    const model = edit.layers.find(({ id }) => id === "frame/model");
    edit.add({ ...model, id: "pasted" });
    const node = placedOf(edit.doc).find(({ id }) => id === "pasted");
    expect(node.type).toBe("text");
    expect(Object.getOwnPropertySymbols(node)).toEqual([]);
  });

  // Else what is given is what there is to be: the tools make it of what is read now
  // (layerEdits), and an array held over an undo takes back what the undo brought.
  describe("over the undo of a template taken away, with one's own kept", () => {
    function cleared() {
      const edit = framed("bar-full").add(ownText());
      const { doc, steps } = edit;
      const keys = edit.layers.filter(({ id }) => id.startsWith("frame/")).map(({ id }) => id.slice("frame/".length));
      const held = edit.run((now) => removeFrame(now, { keepPlaced: true })).layers;
      expect(idsOf(held)).toEqual(["mine"]);
      edit.undo();
      expect(edit.doc).toBe(doc);
      return { edit, steps, keys, held };
    }

    it("takes an array read before it as it is: it hides every element", () => {
      const { edit, steps, keys, held } = cleared();
      edit.write(held.map((layer) => ({ ...layer, x: 0.3 }))).commit();
      expect(frameOf(edit.doc).hidden).toEqual(keys);
      expect(edit.steps).toBe(steps + 1);
    });

    it("hides nothing of one read after it", () => {
      const { edit, steps } = cleared();
      edit.put("mine", { x: 0.3 }).commit();
      expect(frameOf(edit.doc).hidden).toEqual([]);
      expect(edit.steps).toBe(steps + 1);
    });
  });

  it("takes no wash that is new", () => {
    const edit = framed("bar-full");
    expect(() => edit.add(createOverlayLayer({ id: "w" }))).toThrow(RangeError);
  });
});

describe("an element that is changed", () => {
  it("goes on following its band along the axis it was not moved along", () => {
    const moved = framed("bar-full").change("frame/model", ({ x }) => ({ x: x + 0.02 }));
    const untouched = framed("bar-full");
    for (const edit of [moved, untouched]) {
      edit.margins({ bottom: boardOf(edit.doc).size.pad.bottom * 2 }).geometry(turnGeometry(geometryOf(edit), 1));
    }
    const centre = (edit) => affine.apply(edit.board.layoutOf(edit.doc).boxes["frame/model"].matrix, [0.5, 0.5]);
    expect(centre(moved)[1]).toBeCloseTo(centre(untouched)[1], 12);
    expect(centre(moved)[0]).not.toBeCloseTo(centre(untouched)[0], 3);
  });

  it("moved, and back along one axis, has the pin of the other alone", () => {
    const edit = framed("bar-full");
    const { x, y } = edit.layer("frame/model");
    edit.put("frame/model", { x: x + 0.1, y: y - 0.2 }).change("frame/model", { x: x + 0.05, y });
    expect(Object.keys(overrides(edit).model.place).sort()).toEqual(["h", "of"]);
    // And on from there.
    const { steps } = edit;
    edit.put("frame/model", { x: x + 0.2, y: y + 0.01 }).put("frame/model", { x: x + 0.05, y });
    expectNoStep(edit, steps);
  });

  it("along one axis and then along the other, has both pins before it is a step", () => {
    const edit = framed("bar-full");
    edit.put("frame/model", { x: 0.4 }).put("frame/model", ({ y }) => ({ y: y - 0.01 }));
    expect(edit.layer("frame/model").x).toBeCloseTo(0.4, 12);
    expect(Object.keys(overrides(edit).model.place).sort()).toEqual(["h", "of", "v"]);
  });

  it("another field of it leaves what was changed before", () => {
    const edit = framed("bar-full").change("frame/model", { x: 0.4 });
    const { place } = overrides(edit).model;
    edit.change("frame/model", { fillColor: "#ff0000" });
    expect(overrides(edit).model).toEqual({ place, fillColor: "#ff0000" });
    edit.change("frame/model", ({ y }) => ({ y: y - 0.01 }));
    expect(overrides(edit).model.place).toMatchObject({ h: place.h, v: expect.anything() });
  });

  it("is as the template has it again once all of it is, whatever the steps were", () => {
    const edit = framed("bar-full");
    const before = edit.layer("frame/model");
    edit.change("frame/model", { x: 0.4, fillColor: "#ff0000", rotation: 8 }).change("frame/model", before);
    // Every value of it; its colour is the user's now, which the ground no longer changes.
    expect(valueEquals(edit.layer("frame/model"), before)).toBe(true);
    expect(overrides(edit).model).not.toHaveProperty("rotation", 8);
  });

  it("is the template's own where there is nothing of it at the current step", () => {
    const edit = framed("bar-full");
    const { fillColor } = edit.layer("frame/model");
    edit.put("frame/model", { fillColor: "#ff0000" }).put("frame/model", { fillColor });
    expect(overrides(edit)).toEqual({});
  });

  it("that another template since the current step has, is all that template's and what is changed", () => {
    const edit = framed("bar-full").change("frame/model", { fillColor: "#ff0000" });
    edit.set(applyTemplate(edit.doc, builtin("bar-id"), { exif: EXIF["Canon R5"] }));
    edit.put("frame/model", { fillColor: "#ff0000" });
    expect(overrides(edit)).toEqual({ model: { fillColor: "#ff0000" } });
  });

  it("is deleted, and back it is no step", () => {
    const edit = framed("bar-full").change("frame/lens", { fillColor: "#ff0000" });
    const { layers, steps } = edit;
    edit.write(layers.filter(({ id }) => id !== "frame/lens"));
    expect(frameOf(edit.doc).hidden).toEqual(["lens"]);
    expect(edit.layer("frame/lens")).toBe(undefined);
    edit.write(layers);
    expectNoStep(edit, steps);
  });

  it("back with a change, it is changed", () => {
    const edit = framed("bar-full");
    const lens = edit.layer("frame/lens");
    edit.remove("frame/lens").add({ ...lens, x: 0.4 });
    expect(frameOf(edit.doc).hidden).toEqual([]);
    expect(edit.layer("frame/lens").x).toBeCloseTo(0.4, 12);
  });

  it("all of them are deleted, what is the user's own is not", () => {
    const edit = framed("bar-full").add(ownText());
    edit.remove(...idsOf(edit.layers).filter((id) => id.startsWith("frame/")));
    expect(idsOf(edit.layers)).toEqual(["mine"]);
  });

  it("the picture of a sticker of it stays", () => {
    const edit = openBoard().template(userTemplate());
    const before = edit.layer("frame/l6");
    edit.change("frame/l6", { stickerPath: "/dog.png", opacity: 50 });
    expect(edit.layer("frame/l6")).toEqual({ ...before, opacity: 50 });
  });
});

// What a gesture does and takes back: each on an element, and on what is the user's own.
const THERE = [
  ["grown", { fontSize: 60 }],
  ["turned", { rotation: 5 }],
  ["moved", { x: 0.4, y: 0.9 }],
  ["moved along x", { x: 0.4 }],
  ["moved along y", { y: 0.9 }],
  ["set wider", { tracking: 0.2 }],
  ["in another font", { fontFamily: "Inter", bold: true, textCase: "upper" }],
  ["made another colour", { fillColor: "#ff0000" }],
  ["given a name", { sourceLabel: "Name" }],
  ["all of that", { fontSize: 60, rotation: 5, x: 0.4, y: 0.9, tracking: 0.2, fontFamily: "Inter", fillColor: "#ff0000" }],
];
const FIRST = { tracking: 0.07, x: 0.31, fillColor: "#112233" };

// A size typed in the inspector, and a style preset, keep a text's pins (`keepsPins`): it
// grows from them, as it does when its words get longer. A corner that is dragged does not:
// what it is stretched about is the text's middle.
describe("a text given another size that keeps its pins", () => {
  const AT = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 };
  const pinned = (h, v) => framed("bar-full").run((doc) => addPlaced(doc, createTextLayer({
    id: "mine", text: "Mine", fontSize: 40, place: { h: { edge: h, d: 0.03 }, v: { edge: v, d: 0.02 }, of: "parent" },
  })));
  const pointOf = (edit, id, h, v) => affine.apply(edit.board.layoutOf(edit.doc).boxes[id].matrix, [AT[h], AT[v]]);
  const put = (edit, id, patch, options) => edit.set(edit.board.write(
    edit.doc, edit.layers.map((layer) => (layer.id === id ? { ...layer, ...patch } : layer)), edit.head, options,
  ));
  const size = (edit, id, times) => ({ fontSize: edit.layer(id).fontSize * times });
  const expectAt = (actual, expected) => actual.forEach((n, i) => expect(n).toBeCloseTo(expected[i], 12));

  it.each([["left", "top"], ["right", "bottom"], ["left", "bottom"], ["right", "top"], ["center", "center"]])("at the %s and the %s, stays there", (h, v) => {
    const edit = pinned(h, v);
    const [pin, { place }] = [pointOf(edit, "mine", h, v), nodeOf(edit, "mine")];
    put(edit, "mine", size(edit, "mine", 3), { keepsPins: true });
    expect(nodeOf(edit, "mine")).toMatchObject({ fontSize: 120 });
    expect(nodeOf(edit, "mine").place).toEqual(place);
    expectAt(pointOf(edit, "mine", h, v), pin);
  });

  it("not told to, stays where its middle is, and its pins are others", () => {
    const edit = pinned("left", "bottom");
    const [middle, { place }] = [pointOf(edit, "mine", "center", "center"), nodeOf(edit, "mine")];
    put(edit, "mine", size(edit, "mine", 3));
    expectAt(pointOf(edit, "mine", "center", "center"), middle);
    expect(nodeOf(edit, "mine").place).not.toEqual(place);
  });

  it("a template's element, has its size changed and nothing else, and back it is no step", () => {
    const edit = framed("bar-full");
    const [pin, fontSize] = [pointOf(edit, "frame/model", "left", "bottom"), edit.layer("frame/model").fontSize];
    put(edit, "frame/model", size(edit, "frame/model", 2), { keepsPins: true });
    expect(Object.keys(overrides(edit).model)).toEqual(["fontSize"]);
    expect(pointOf(edit, "frame/model", "left", "bottom")[0]).toBeCloseTo(pin[0], 12);
    put(edit, "frame/model", { fontSize }, { keepsPins: true });
    expectNoStep(edit, edit.steps);
  });

  it("moved with it, has the pin of the axis it is moved along alone", () => {
    const edit = pinned("left", "bottom");
    const { place } = nodeOf(edit, "mine");
    put(edit, "mine", { ...size(edit, "mine", 3), x: edit.layer("mine").x + 0.2 }, { keepsPins: true });
    expect(nodeOf(edit, "mine").place.v).toEqual(place.v);
    expect(nodeOf(edit, "mine").place.h).not.toEqual(place.h);
  });

  it("turned with it, is turned about its middle, as one that is only turned", () => {
    const edit = pinned("left", "bottom");
    const middle = pointOf(edit, "mine", "center", "center");
    put(edit, "mine", { ...size(edit, "mine", 3), rotation: 20 }, { keepsPins: true });
    expectAt(pointOf(edit, "mine", "center", "center"), middle);
  });
});

describe("changed and changed back", () => {
  function thereAndBack(edit, id, patch) {
    const { steps, doc } = edit;
    const was = edit.layer(id);
    edit.put(id, patch);
    expect(docEquals(edit.doc, doc)).toBe(false);
    edit.put(id, Object.fromEntries(Object.keys(patch).map((key) => [key, was[key]])));
    expectNoStep(edit, steps);
  }

  describe.each(THERE)("%s", (_what, patch) => {
    it("an element", () => thereAndBack(framed("bar-full"), "frame/model", patch));
    it("an element there was a change of", () => thereAndBack(framed("bar-full").change("frame/model", FIRST), "frame/model", patch));
    it("one's own", () => thereAndBack(framed("bar-full").add(ownText({ fontSize: 23.7 })), "mine", patch));
    it("one's own on a photo at an angle", () => thereAndBack(framedOn(GEOMETRIES[3][1]).add(ownText({ fontSize: 23.7 })), "mine", patch));
  });

  it.each([
    ["words", "mine", { text: "Other" }],
    ["a picture's size", "cat", { scale: 0.09 }],
    ["a picture", "cat", { stickerPath: "data:dog", naturalWidth: 300, naturalHeight: 300 }],
    ["a logo's colour", "cam", { logoRef: { variant: "wordmark", kind: null, strict: false, color: "#ff0000", scope: "brand" }, stickerPath: "data:red" }],
  ])("one's own: %s", (_what, id, patch) => thereAndBack(framed("bar-full").add(ownText(), ownSticker(), ownLogo()), id, patch));

  it.each([
    ["a template's logo: its size", "bar-full", "frame/logo", { scale: 0.2 }],
    ["a template's logo: its colour", "bar-full", "frame/logo", { logoRef: { variant: "wordmark", kind: null, strict: false, color: "#ff0000" } }],
    ["a line on the photo: its place", "overlay-exif", "frame/exif", { x: 0.2 }],
    ["a wash: its softness", "overlay-exif", "frame/scrim", { opacity: 12 }],
  ])("%s", (_what, template, id, patch) => thereAndBack(framed(template), id, patch));

  it("a logo of the template's that is chosen has no name: back it has the one it had", () => {
    const edit = openBoard().template(userTemplate());
    const id = "frame/l5";
    const { x, y, logoRef, sourceLabel } = edit.layer(id);
    edit.put(id, { logoRef: { ...logoRef, color: "#ff0000" }, x: 0.2, y: 0.3 });
    expect(edit.layer(id).sourceLabel).not.toBe(sourceLabel);
    edit.put(id, { logoRef, x, y });
    expectNoStep(edit, 2);
  });

  it("anywhere, by bits, at any angle", () => {
    const edit = framedOn(GEOMETRIES[3][1]).add(ownText({ fontSize: 17.3, letterSpacing: 0.013, rotation: 31 }));
    const { steps } = edit;
    for (const id of ["frame/model", "mine"]) {
      const { x, y } = edit.layer(id);
      for (let i = 1; i <= 12; i += 1) edit.put(id, { x: x + Math.sin(i * 7) * 0.3, y: y + Math.cos(i * 3) * 0.3 });
      edit.put(id, { x, y });
    }
    expectNoStep(edit, steps);
  });

  // What is set wider grows from where it is pinned, and the tool gives it where it was.
  it.each([
    ["an element", "frame/model", 0],
    ["one's own", "mine", 0],
    ["an element at an angle", "frame/model", 30],
    ["one's own at an angle", "mine", 30],
  ])("%s set wider, grown, and back in the other order, is no step", (_what, id, rotation) => {
    for (let i = 0; i < 8; i += 1) {
      const edit = framed("bar-full").add(ownText({ x: 0.55 + i * 0.007, fontSize: 23.7 + i * 0.13 }));
      if (rotation) edit.change(id, { rotation });
      const { steps } = edit;
      const { fontSize, tracking } = edit.layer(id);
      edit.put(id, { tracking: 0.2 }).put(id, { fontSize: fontSize * 1.3 + i * 0.01 }).put(id, { fontSize }).put(id, { tracking });
      expectNoStep(edit, steps);
    }
  });

  it("is no step either where the photo was cut meanwhile", () => {
    const edit = framedOn(GEOMETRIES[2][1]).change("frame/model", FIRST).add(ownText());
    const { steps } = edit;
    const { crop } = geometryOf(edit);
    for (const id of ["frame/model", "mine"]) {
      edit.crop({ cx: 0.5, cy: 0.5, w: 1, h: 0.4 });
      const { x, y } = edit.layer(id);
      edit.put(id, { x: x + 0.1, y: y - 0.1 }).put(id, { x, y }).crop(crop);
    }
    expectNoStep(edit, steps);
  });

  it("nor where the margins were others meanwhile", () => {
    const edit = framed("bar-full").add(ownText());
    const { size } = boardOf(edit.doc);
    const { steps } = edit;
    edit.set(patchBoard(edit.doc, { size: { ...size, pad: { ...size.pad, top: 0.2, bottom: 0.5 } } }));
    for (const id of ["frame/model", "mine"]) {
      const { x, y } = edit.layer(id);
      edit.put(id, { x: x + 0.1, y: y - 0.1 }).put(id, { x, y });
    }
    edit.set(patchBoard(edit.doc, { size }));
    expectNoStep(edit, steps);
  });

  // The camera's size and whether it is shown size the artboard the user's own are pinned
  // to; what is back is where the head's are seen on it as it is.
  const camera = (patch) => (doc) => setMockup(doc, patch, { exif: EXIF["Canon R5"] });
  const hidden = (doc) => setNodeFields(doc, frameOf(doc).id, { visible: false });
  it.each([
    ["turned", [camera({ rotation: 90 })], ["frame/model", "mine"]],
    ["hidden", [hidden], ["mine"]],
    ["turned, and then put under the photo", [camera({ rotation: 90 }), camera({ layout: "stack" })], ["frame/model", "mine"]],
    ["turned, and then hidden", [camera({ rotation: 90 }), hidden], ["mine"]],
  ])("nor where the camera was %s meanwhile", (_what, changes, ids) => {
    const edit = framed("camera-screen").add(ownText({ x: 0.8, y: 1.05 }));
    const { doc } = edit;
    const sizes = [edit.board.layoutOf(doc).size];
    for (const change of changes) {
      sizes.push(edit.set(change(edit.doc)).board.layoutOf(edit.doc).size);
      expect(sizes.at(-1)).not.toEqual(sizes.at(-2));
      for (const id of ids) {
        const { x, y } = edit.layer(id);
        edit.put(id, { x: x + 0.1, y: y - 0.1 }).put(id, { x, y });
      }
      expect(nodeOf(edit, "mine")).toBe(placedOf(doc)[0]);
      expect(overrides(edit)).toEqual(frameOf(doc).overrides);
    }
  });

  it("one's own deleted and put back is no step", () => {
    const edit = framed("bar-full").add(ownText({ id: "a" })).add(ownText({ id: "b" })).add(ownText({ id: "c" }));
    const { layers, steps } = edit;
    edit.remove("a", "b");
    edit.undo().write(layers.filter(({ id }) => id !== "b")).write(layers);
    expectNoStep(edit, steps);
  });

  it("a field that is none is the same as one that is left out", () => {
    const edit = framed("bar-full").add(ownText({ textCase: null }));
    const { steps } = edit;
    edit.put("mine", { textCase: undefined, x: 0.4 }).put("mine", { x: 0.5 });
    expectNoStep(edit, steps);
  });

  it("a handwriting that is drawn anew is not the one it was", () => {
    const handwriting = { rawPath: "/raw.png", text: "東", fill: { mode: "solid", color: "#ffffff" } };
    const edit = framed("bar-full").add(ownSticker({ handwriting, stickerPath: "data:ink" }));
    edit.change("cat", { stickerPath: "data:ink2" });
    expect(edit.layer("cat").stickerPath).toBe("data:ink2");
  });

  it("a colour chosen and taken back goes by the background again", () => {
    const edit = framed("bar-full").add(ownText());
    expect(nodeOf(edit, "mine").autoColor).toBe(true);
    edit.put("mine", { fillColor: "#ff0000" });
    expect(nodeOf(edit, "mine").autoColor).toBe(false);
    edit.put("mine", { fillColor: "#1a1a1a" });
    expect(nodeOf(edit, "mine")).toBe(placedOf(edit.head)[0]);
  });
});

describe("the words of a template's line", () => {
  const ofUser = () => openBoard().template(userTemplate());

  it("typed and typed back over its own are no step", () => {
    const edit = ofUser();
    const { id } = edit.texts.find(({ text }) => text === "typed α");
    edit.put(id, { text: "typed" }).put(id, { text: "typed α" });
    expectNoStep(edit, 2);
  });

  it("typed over the photo's are the user's, though they are the same", () => {
    const edit = ofUser();
    const { id, text } = edit.texts.find(({ tokenSource }) => tokenSource);
    edit.put(id, { text: "", tokenSource: undefined }).change(id, { text });
    expect(edit.steps).toBe(3);
    expect(edit.layer(id).text).toBe(text);
    expect(edit.layer(id).tokenSource).toBe(undefined);
  });

  it("typed, then bound again, are the photo's and no step", () => {
    const edit = ofUser();
    const { id, text, tokenSource } = edit.texts.find(({ tokenSource: bound }) => bound);
    edit.put(id, { text: "Mine", tokenSource: undefined }).put(id, { text, tokenSource });
    expectNoStep(edit, 2);
  });

  it("bound to something else are that, and typed over again they are the user's", () => {
    const edit = ofUser();
    const { id } = edit.texts.find(({ tokenSource }) => tokenSource?.content === "{camera_model}");
    edit.change(id, { tokenSource: { content: "{lens_model}" }, text: "RF50mm F1.2 L USM" });
    expect(edit.layer(id)).toMatchObject({ text: "RF50mm F1.2 L USM", tokenSource: { content: "{lens_model}" } });
    edit.surroundings({ exif: { s1: EXIF["Sony α7C II"] } });
    expect(edit.layer(id).text).toBe("FE 35mm F1.8");
    edit.change(id, { text: "Mine", tokenSource: undefined });
    expect(edit.layer(id).text).toBe("Mine");
    expect(edit.layer(id).tokenSource).toBe(undefined);
  });

  it.each([
    ["the app's", () => framed("bar-id")],
    ["the user's", ofUser],
  ])("all deleted, the line stays and the next words are its (%s)", (_what, make) => {
    const edit = make();
    const words = () => edit.texts.map(({ id, text }) => [id, text]);
    const before = words();
    const [[id]] = before;
    edit.change(id, { text: "Leica", tokenSource: undefined });
    const places = edit.layers.map((layer) => [layer.id, layer.y]);
    edit.undo().change(id, { text: "", tokenSource: undefined });
    expect(words()).toEqual([[id, ""], ...before.slice(1)]);
    edit.change(id, { text: "Leica", tokenSource: undefined });
    expect(words()).toEqual([[id, "Leica"], ...before.slice(1)]);
    expect(edit.layers.map((layer) => [layer.id, layer.y])).toEqual(places);
    edit.undo().undo();
    expect(words()).toEqual(before);
  });

  it("that the photo has none of are no line", () => {
    expect(framed("bar-id", { exif: EXIF.none }).texts).toEqual([]);
    expect(openBoard({ exif: EXIF.none }).template(userTemplate()).texts.map(({ text }) => text)).toEqual(["typed α"]);
  });
});

describe("one's own", () => {
  it("new ones are over the others, and a text goes by the background", () => {
    const edit = framed("bar-full").add(ownText({ id: "a" }), ownText({ id: "b" }), ownSticker());
    expect(idsOf(placedOf(edit.doc))).toEqual(["a", "b", "cat"]);
    expect(placedOf(edit.doc).map(({ autoColor }) => autoColor)).toEqual([true, true, undefined]);
  });

  it("only what is changed of one is written", () => {
    const edit = framed("bar-full").add(ownText({ glow: true }));
    const before = nodeOf(edit, "mine");
    edit.change("mine", { x: 0.4 });
    const { place, ...rest } = nodeOf(edit, "mine");
    expect(rest).toEqual({ ...before, place: undefined, ...rest });
    expect(place.v).toBe(before.place.v);
    expect(Object.keys(before).filter((key) => nodeOf(edit, "mine")[key] !== before[key])).toEqual(["place"]);
  });

  it("words of a binding that are stored otherwise are not written by a move", () => {
    const edit = framed("bar-full").add(ownText({ tokenSource: { content: "{camera_model}" }, text: "x" }));
    const { text, bind } = nodeOf(edit, "mine");
    const { x, text: shown } = edit.layer("mine");
    edit.change("mine", { x: 0.2 });
    expect([nodeOf(edit, "mine").text, nodeOf(edit, "mine").bind]).toEqual([text, bind]);
    // And it is where it was put, by the words it is seen in.
    expect(edit.layer("mine").x).toBeCloseTo(0.2, 12);
    expect([x, shown]).toEqual([expect.closeTo(0.5, 12), "Canon EOS R5"]);
  });

  it("are in the order they are given", () => {
    const edit = framed("bar-full").add(ownText({ id: "a" }), ownText({ id: "b" }), ownText({ id: "c" }));
    const byId = new Map(edit.layers.map((layer) => [layer.id, layer]));
    const rest = edit.layers.filter(({ id }) => id.startsWith("frame/"));
    edit.write([...rest, ...["b", "c", "a"].map((id) => byId.get(id))]).commit();
    expect(idsOf(placedOf(edit.doc))).toEqual(["b", "c", "a"]);
    expect(idsOf(edit.layers).slice(-3)).toEqual(["b", "c", "a"]);
  });

  it("with a picture, has it in the blobs", () => {
    const edit = framed("bar-full").add(ownSticker());
    expect(edit.blobs.get(nodeOf(edit, "cat").source.sha1)).toBe("data:cat");
    expect(edit.layer("cat").stickerPath).toBe("data:cat");
  });
});

describe("colours the layout gives", () => {
  // In the dark of the margin, as it is stored on the photo.
  const layOut = (doc, env) => {
    const layout = resolveArtboard(doc, env);
    const { box } = layout.photo;
    const isOff = ({ id }) => layout.boxes[id] && affine.apply(layout.boxes[id].matrix, [0.5, 0.5])[1] > box.y + box.h;
    return { ...layout, colors: Object.fromEntries(placedOf(doc).filter(({ autoColor }) => autoColor).filter(isOff).map(({ id }) => [id, { fillColor: "#f4f4f4" }])) };
  };
  const open = () => framed("bar-full", { layOut }).add(ownText());

  it("are not written by what changes something else", () => {
    const edit = open().change("mine", { fontSize: 33 });
    expect(edit.layer("mine").fillColor).toBe("#f4f4f4");
    expect(nodeOf(edit, "mine")).toMatchObject({ fillColor: "#1a1a1a", autoColor: true });
  });

  it("make no step of a drag that comes back with the colour it had on its way", () => {
    const edit = open();
    const { x, y } = edit.layer("mine");
    edit.put("mine", { x: 0.5, y: 0.5 });
    expect(edit.layer("mine").fillColor).toBe("#1a1a1a");
    edit.put("mine", { x, y });
    expect(nodeOf(edit, "mine")).toBe(placedOf(edit.head)[0]);
  });

  it("nor are they in the way of one that comes back along one axis: its pin there is the head's", () => {
    // Among them some whose pins do not come back to the last digit.
    for (let i = 0; i < 24; i += 1) {
      const edit = framedOn(GEOMETRIES[3][1], "bar-full", { layOut }).add(ownText({ x: 0.43 + 0.011 * i, y: 0.71 + 0.0137 * i, fontSize: 17.3 + i, rotation: 11 + i }));
      const { place } = nodeOf(edit, "mine");
      const from = edit.layer("mine");
      edit.put("mine", { x: from.x + 0.1, y: from.y - 0.3 }).put("mine", { x: from.x + 0.1, y: from.y });
      expect(nodeOf(edit, "mine").place.v).toEqual(place.v);
      expect(nodeOf(edit, "mine").place.h).not.toEqual(place.h);
    }
  });

  it("one the user chose is written, though it is the one that is seen", () => {
    const edit = open();
    edit.change("mine", { y: 0.5 }).change("mine", { fillColor: "#f4f4f4" });
    expect(nodeOf(edit, "mine")).toMatchObject({ fillColor: "#f4f4f4", autoColor: false });
    edit.change("mine", { y: 1.06 });
    expect(edit.layer("mine").fillColor).toBe("#f4f4f4");
    expect(nodeOf(edit, "mine")).toMatchObject({ fillColor: "#f4f4f4", autoColor: false });
  });
});

describe("a camera's logo of one's own", () => {
  const MINE = { src: "data:mine", naturalWidth: 1200, naturalHeight: 200 };
  const withLogo = () => framed("text-margin", { env: { logoImage: () => CANON } }).add(ownLogo());
  const shownAs = (image) => withLogo().surroundings({ logoImage: typeof image === "function" ? image : () => image });

  it("is the one of the photo's camera, of the same weight and at the same end", () => {
    const edit = withLogo();
    const before = edit.layer("cam");
    const { pad } = boardOf(edit.doc).size;
    const after = edit.surroundings({ logoImage: () => MINE }).layer("cam");
    const today = swapLogo({ layer: before, geom: outputGeometry({ fullW: 6000, fullH: 4000, crop: null, pad }), aspect: 6 });
    expect(after).toMatchObject({ stickerPath: "data:mine", naturalWidth: 1200, naturalHeight: 200 });
    expect([after.scale, after.x, after.y]).toEqual([expect.closeTo(today.scale, 9), expect.closeTo(today.x, 9), expect.closeTo(before.y, 9)]);
  });

  it("is in no document, and the one there was comes back as it was", () => {
    const edit = withLogo();
    const { doc, steps } = edit;
    const before = edit.layer("cam");
    edit.surroundings({ logoImage: () => MINE }).write(edit.layers);
    expect(edit.doc).toBe(doc);
    expectNoStep(edit, steps);
    expect(edit.surroundings({ logoImage: () => CANON }).layer("cam")).toEqual(before);
  });

  it("made bigger while it is another, is that much bigger as either", () => {
    const edit = withLogo();
    const before = edit.layer("cam").scale;
    edit.surroundings({ logoImage: () => MINE });
    const { scale, y } = edit.layer("cam");
    edit.change("cam", { scale: scale * 1.5 });
    expect([edit.layer("cam").scale, edit.layer("cam").y]).toEqual([expect.closeTo(scale * 1.5, 9), expect.closeTo(y, 9)]);
    expect(edit.surroundings({ logoImage: () => CANON }).layer("cam").scale).toBeCloseTo(before * 1.5, 9);
  });

  it.each([
    ["along one axis", ({ x }) => ({ x: x - 0.01 })],
    ["and turned", { rotation: 90 }],
  ])("moved %s while it is another, stays where it is otherwise", (_what, patch) => {
    const edit = shownAs(MINE);
    const before = edit.layer("cam");
    const given = { ...before, ...(typeof patch === "function" ? patch(before) : patch) };
    edit.change("cam", given);
    expectNear(edit.layer("cam"), given);
  });

  it("recoloured while it is another, is as big as it was and where it was", () => {
    const edit = shownAs((need) => ({ ...MINE, src: `data:mine,${need.color}` }));
    const { scale, x, y, logoRef } = edit.layer("cam");
    edit.change("cam", { logoRef: { ...logoRef, color: "#cc0011" }, stickerPath: "data:mine,#cc0011", naturalWidth: 1200, naturalHeight: 200 });
    expect(edit.layer("cam")).toMatchObject({ scale: expect.closeTo(scale, 9), x: expect.closeTo(x, 9), y: expect.closeTo(y, 9), logoRef: { color: "#cc0011" } });
  });

  it("moved there and back while it is another, is no step", () => {
    const edit = shownAs(MINE);
    const { steps } = edit;
    const { x, y } = edit.layer("cam");
    edit.put("cam", { x: 0.3, y: 0.4 }).put("cam", { x, y });
    expectNoStep(edit, steps);
  });

  it("nor in a colour the layout gives it where it is", () => {
    const layOut = (doc, env) => {
      const layout = resolveArtboard(doc, env);
      const isLow = !!layout.boxes.cam && affine.apply(layout.boxes.cam.matrix, [0.5, 0.5])[1] > 0.8;
      return isLow ? { ...layout, colors: { cam: { tint: { color: "#f4f4f4" } } } } : layout;
    };
    const edit = framed("text-margin", { env: { logoImage: () => CANON }, layOut }).add(ownLogo()).surroundings({ logoImage: () => MINE });
    const { steps } = edit;
    const { x, y, logoRef } = edit.layer("cam");
    edit.put("cam", { x: 0.3, y: 0.4 });
    expect(edit.layer("cam").logoRef).not.toEqual(logoRef);
    edit.put("cam", { x, y });
    expectNoStep(edit, steps);
  });

  it.each([
    ["the logos", { registry: undefined }],
    ["the photo's EXIF", { exif: {} }],
    ["its picture", { logoImage: () => null }],
  ])("is as it is stored while %s is not at hand", (_what, missing) => {
    const edit = withLogo();
    const before = edit.layer("cam");
    expect(edit.surroundings(missing).layer("cam")).toMatchObject({ stickerPath: CANON.src, scale: before.scale, x: before.x, y: before.y });
  });

  describe("on a camera that has none", () => {
    const without = (edit = withLogo().add(ownText())) => edit.surroundings({ exif: { s1: UNKNOWN_CAMERA } });

    it("is not there, and is left in the document by what the tools write without it", () => {
      const edit = without();
      const [node] = placedOf(edit.doc);
      expect(edit.layer("cam")).toBe(undefined);
      edit.change("mine", { text: "Other" }).write(copies(edit.layers)).commit();
      expect(idsOf(placedOf(edit.doc))).toEqual(["cam", "mine"]);
      expect(placedOf(edit.doc)[0]).toBe(node);
      expect(edit.surroundings({ exif: { s1: EXIF["Canon R5"] } }).layer("cam")).toBeTruthy();
    });

    it("what a tool has of it from before is nothing", () => {
      const edit = without(framed("text-margin", { env: { logoImage: () => CANON } }).add(ownText({ id: "a" }), ownLogo(), ownText({ id: "b" })));
      const { doc } = edit;
      expect(edit.write([...edit.layers, ownLogo({ x: 0.2 })]).doc).toBe(doc);
      expect(edit.write([ownLogo({ x: 0.2 }), ...edit.layers]).doc).toBe(doc);
    });

    it("leaves its name to it: a new one without one of its own is called otherwise", () => {
      const edit = without(framed("text-margin", { env: { logoImage: () => CANON } }).add(ownLogo({ id: "legacy-0" })));
      edit.add(ownText({ id: undefined, text: "New" }));
      expect(placedOf(edit.doc).map(({ type }) => type)).toEqual(["image", "text"]);
      expect(edit.layer(placedOf(edit.doc)[1].id).text).toBe("New");
    });

    it("stays above what is left of those it was above", () => {
      const edit = without(framed("text-margin", { env: { logoImage: () => CANON } }).add(ownText({ id: "a" }), ownText({ id: "b" }), ownLogo(), ownText({ id: "c" })));
      edit.remove("b");
      expect(idsOf(placedOf(edit.doc))).toEqual(["a", "cam", "c"]);
    });

    it("keeps its place among the others when they are deleted and put back", () => {
      const edit = without(framed("text-margin", { env: { logoImage: () => CANON } }).add(ownText({ id: "under" }), ownLogo(), ownText({ id: "over" })));
      const { layers, steps } = edit;
      edit.write(layers.filter(({ id }) => id.startsWith("frame/")));
      expect(idsOf(placedOf(edit.doc))).toEqual(["cam"]);
      edit.write(layers);
      expect(idsOf(placedOf(edit.doc))).toEqual(["under", "cam", "over"]);
      expectNoStep(edit, steps);
    });

    it("stays above what it was above, and under all of them if it was under", () => {
      const above = without(framed("text-margin", { env: { logoImage: () => CANON } }).add(ownText({ id: "a" }), ownLogo(), ownText({ id: "b" })));
      const [a, b] = ["a", "b"].map((id) => above.layer(id));
      const rest = above.layers.filter(({ id }) => id.startsWith("frame/"));
      above.write([...rest, b, a]);
      expect(idsOf(placedOf(above.doc))).toEqual(["b", "a", "cam"]);
      const under = without(withLogo().add(ownText({ id: "a" }), ownText({ id: "b" })));
      under.write([...under.layers.filter(({ id }) => id.startsWith("frame/")), b, a]);
      expect(idsOf(placedOf(under.doc))).toEqual(["cam", "b", "a"]);
    });
  });
});

// An old library entry says its cut-out's size, 40 × 120, and its file, the outline baked
// around it, is 112 × 192: the stage shows it, selects it and snaps it in the file's shape
// (layout.pictureShapeOf), and where it goes, and whether a save leaves it out, go by the
// same shape (13.3 item 8: by the corners of what is drawn).
describe("a sticker attached to the photo whose picture is of another shape than it says", () => {
  const S1 = { w: 6000, h: 4000 };
  const PICTURE = { w: 112, h: 192 };
  const onLibrary = (source) => (source?.kind === "library" ? PICTURE : null);
  const opened = (y = 0.7) => {
    const edit = framed("bar-full", { s1: S1, env: { pictureSize: onLibrary } });
    edit.margins({ bottom: 0.6 });
    edit.attach(createStickerLayer(
      { stickerPath: `/library/${"0123456789".repeat(4)}.png`, naturalWidth: 40, naturalHeight: 120 },
      { id: "old", x: 0.5, y, scale: 0.05 },
    ));
    return edit;
  };
  const frames = (edit) => makeFrames(photoOf(edit.doc).geometry, { s1: S1 });
  const attachedLayer = (edit) => (node) => legacyFromAttached(node, frames(edit), { blobs: edit.blobs });
  const layerOf = (edit) => attachedLayer(edit)(photoOf(edit.doc).children.find(({ id }) => id === "old"));
  // How high its picture is drawn, in the photo's heights (y is of them), at `scale` wide.
  const drawnHigh = (scale) => scale * (PICTURE.h / PICTURE.w) * (S1.w / S1.h);

  it("goes to the artboard once its picture is wholly in the margin, though the shape it says is not", () => {
    const edit = opened();
    const layer = layerOf(edit);
    // Its picture's top a hair under the photo's bottom; the shape it says, three times as
    // high as wide, is still a third on the photo.
    const y = 1 + drawnHigh(layer.scale) / 2 + 0.005;
    expect(y - (layer.scale * 3 * (S1.w / S1.h)) / 2).toBeLessThan(1);
    const moves = edit.board.parentsOf(edit.doc, [{ ...layer, y }], edit.head, attachedLayer(edit));
    expect(moves.get("old")).toBe("board");
  });

  it("is left out of the save once its picture is wholly off the artboard, though the shape it says is not", () => {
    const { size, photo: { box } } = opened().board.layoutOf(opened().doc);
    // The artboard's bottom edge, in the photo's heights from its top.
    const bottom = (size.h - box.y) / box.h;
    const y = bottom + drawnHigh(0.05) / 2 + 0.005;
    expect(y - (0.05 * 3 * (S1.w / S1.h)) / 2).toBeLessThan(bottom);
    const edit = opened(y);
    expect(layerOf(edit).y).toBeCloseTo(y, 12);
    expect(edit.board.offBoardOf(edit.doc)).toEqual(["old"]);
    const sid = photoOf(edit.doc).source.sid;
    const env = { sources: { [sid]: S1 }, measure: (text) => text.length, blobs: edit.blobs };
    const plan = (more) => planDocument(edit.doc, edit.board.layoutOf(edit.doc), { kind: "export" }, { ...env, ...more });
    expect(drawOrder(plan({ pictureSize: onLibrary }))).not.toContain("old");
    // Without the picture's size, in the shape it says: a third of it is still on the artboard.
    expect(drawOrder(plan({}))).toContain("old");
  });
});

// A handwriting sticker is drawn of its stickerPath, the ink cropped out of what was
// generated (600 × 600 here, one character), on the stage and in the save. Its source is
// the file it was generated as (rawPath), a band of 3:1 (1536 × 512) that pictureSize has
// the shape of: where it goes and whether a save leaves it out go by the ink all the same.
describe("a handwriting sticker attached to the photo, by the ink it is drawn of", () => {
  const S1 = { w: 6000, h: 4000 };
  const RAW = { w: 1536, h: 512 };
  const INK = { w: 600, h: 600 };
  const onRaw = (source) => (source?.kind === "file" && source.path === "/gen/raw.png" ? RAW : null);
  const handwriting = (y) => createStickerLayer({ stickerPath: "data:image/png;base64,AAAA", naturalWidth: INK.w, naturalHeight: INK.h }, {
    id: "hw", x: 0.5, y, scale: 0.05, handwriting: { rawPath: "/gen/raw.png", text: "爱", fill: { mode: "solid", color: "#000000" } },
  });
  // In a frame with a margin under the photo, or on the photo alone.
  const opened = (y, { isFramed = true } = {}) => {
    const options = { s1: S1, env: { pictureSize: onRaw } };
    const edit = isFramed ? framed("bar-full", options).margins({ bottom: 0.6 }) : openBoard(options);
    if (y !== undefined) edit.attach(handwriting(y));
    return edit;
  };
  const frames = (edit) => makeFrames(photoOf(edit.doc).geometry, { s1: S1 });
  const attachedLayer = (edit) => (node) => legacyFromAttached(node, frames(edit), { blobs: edit.blobs });
  const layerOf = (edit) => attachedLayer(edit)(photoOf(edit.doc).children.find(({ id }) => id === "hw"));
  // How high a picture of `shape` is drawn, in the photo's heights (y is of them), at `scale` wide.
  const high = (scale, shape) => scale * (shape.h / shape.w) * (S1.w / S1.h);
  const savedIds = (edit) => {
    const sid = photoOf(edit.doc).source.sid;
    const env = { sources: { [sid]: S1 }, measure: (text) => text.length, blobs: edit.blobs, pictureSize: onRaw };
    return drawOrder(planDocument(edit.doc, edit.board.layoutOf(edit.doc), { kind: "export" }, env));
  };

  it("is saved while the top of its ink is on the artboard, though the file it was generated as is wholly off it", () => {
    const bare = opened();
    const { size, photo: { box } } = bare.board.layoutOf(bare.doc);
    // The artboard's bottom edge, in the photo's heights from its top.
    const bottom = (size.h - box.y) / box.h;
    const y = bottom + high(0.05, RAW) / 2 + 0.005;
    expect(y - high(0.05, INK) / 2).toBeLessThan(bottom);
    expect(y - high(0.05, RAW) / 2).toBeGreaterThan(bottom);
    const edit = opened(y);
    expect(layerOf(edit).y).toBeCloseTo(y, 12);
    expect(savedIds(edit)).toContain("hw");
    expect(edit.board.offBoardOf(edit.doc)).toEqual([]);
  });

  it("is saved so on a photo without a frame too", () => {
    const y = 1 + high(0.05, RAW) / 2 + 0.005;
    expect(y - high(0.05, INK) / 2).toBeLessThan(1);
    const edit = opened(y, { isFramed: false });
    expect(savedIds(edit)).toContain("hw");
    expect(edit.board.offBoardOf(edit.doc)).toEqual([]);
  });

  it("stays the photo's while its ink is over it, though the file it was generated as is wholly in the margin", () => {
    const edit = opened(0.7);
    const layer = layerOf(edit);
    const on = 1 + high(layer.scale, RAW) / 2 + 0.005;
    expect(on - high(layer.scale, INK) / 2).toBeLessThan(1);
    expect(edit.board.parentsOf(edit.doc, [{ ...layer, y: on }], edit.head, attachedLayer(edit)).has("hw")).toBe(false);
    // Its ink wholly in the margin, it is the artboard's.
    const off = 1 + high(layer.scale, INK) / 2 + 0.005;
    expect(edit.board.parentsOf(edit.doc, [{ ...layer, y: off }], edit.head, attachedLayer(edit)).get("hw")).toBe("board");
  });
});
