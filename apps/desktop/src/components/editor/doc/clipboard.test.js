// What is copied and pasted (clipboard.js, by the history's copyNodes and paste): where a copy
// goes, what it takes along, and the groups it is in.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GEOMETRY, createGroup, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine, geometryFromLegacy, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { carriedNodes } from "../state/cropGestures";
import { PICTURE_LOOK, TEXT_LOOK, WASH_LOOK, newGroupId } from "../textState";
import { adjustmentsOf, setBackground, setCrop } from "./canvasCommands";
import { boardOf, photoOf, setNodeFields } from "./commands";
import { regroupOf, regrouped, treesOf } from "./copiedTrees";
import { setHidden, setOverride } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { gathered, leavesOn, placeIn } from "./nodeTree";
import { switchSource, takeSource } from "./photoSources";
import { inkFields, logoPicture } from "./pictures";
import { seenNode } from "./seenNodes";
import { UNKNOWN_CAMERA, builtin } from "./testing/boardEdit";
import { ENV, S1, geometry, margins, opened, placedOf, put } from "./testing/edit";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const LEFT_HALF = { x: 0, y: 0, width: 0.5, height: 1 };
const RIGHT_HALF = { x: 0.5, y: 0, width: 0.5, height: 1 };
const ANGLED = { angle: 5, crop: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 } };

let h;
let env;
beforeEach(() => {
  env = ENV;
  h = opened({ env: () => env });
});

const words = (id, more) => ({ id, type: "text", text: id, fontFamily: "Inter", fontSize: 120, ...more });
const onPhoto = (id, { x = 0.3, y = 0.4, ...more } = {}) => words(id, { anchor: { u: x, v: y }, ...more });
const onBoard = (id, at, more) => words(id, { at, fontSize: 40, ...more });
const run = (...commands) => commands.forEach((command) => h.command(command));
const inGroup = (ids, group) => (doc) => gathered(doc, ids, createGroup(group));
const set = (id, fields) => (doc) => setNodeFields(doc, id, fields);
const crop = (box) => geometry(h, { crop: geometryFromLegacy({ normalizedCrop: box }).crop });
const another = (s1 = S1, path = "/b.jpg") => {
  h.end();
  h.seed({ s1, source: { assetId: 2, path }, slices: null });
};

// A copy is called as what it is of, with a plus.
const idOf = ({ id }) => `${id}+`.replace("/", "-");
const paste = () => h.paste({ idOf, groupIdOf: newGroupId });
function pasteOf(...ids) {
  h.copyNodes(ids);
  return paste();
}
const idsOf = (nodes) => nodes.map(({ id }) => id);
const nodeOf = (id) => placeIn(h.live.doc, id).node;
const sideOf = (id) => placeIn(h.live.doc, id).side;
const pastedIds = () => [...leavesOn(h.live.doc, "photo"), ...leavesOn(h.live.doc, "board")].map(({ id }) => id).filter((id) => /\+(-\d+)?$/.test(id));

// Where the middle of each is on the output, a fraction of it, and how large a text is there.
function shownAt(...ids) {
  const { doc } = h.live;
  const { size, boxes } = resolveArtboard(doc, { ...env, sources: { s1: S1 } });
  return ids.map((id) => {
    const [x, y] = affine.apply(boxes[id].matrix, [0.5, 0.5]);
    return { x: x / size.w, y: y / size.h };
  });
}
const closeTo = (places) => places.map(({ x, y }) => ({ x: expect.closeTo(x, 9), y: expect.closeTo(y, 9) }));
const besides = (places) => closeTo(places.map(({ x, y }) => ({ x: x + 0.02, y: y + 0.02 })));

// ── Where it goes ────────────────────────────────────────────────────────────

describe("what is pasted", () => {
  it("is a little off the one it is a copy of, by the output on screen", () => {
    put(h, [onPhoto("a", { x: 0.5, y: 0.5 })]);
    expect(pasteOf("a")).toEqual(["a+"]);
    expect(nodeOf("a+")).toMatchObject({ anchor: { u: 0.52, v: 0.52 }, text: "a", fontSize: 120 });

    crop(LEFT_HALF);
    put(h, [onPhoto("cut", { x: 0.25, y: 0.5, fontSize: 60.3 })]);
    pasteOf("cut");
    expect(shownAt("cut", "cut+")).toEqual(closeTo([{ x: 0.5, y: 0.5 }, { x: 0.52, y: 0.52 }]));
    // Its size is the copied one's, to the bit.
    expect(nodeOf("cut+").fontSize).toBe(60.3);
  });

  it("is in the output's middle instead where it would land off it", () => {
    crop(LEFT_HALF);
    put(h, [onPhoto("a", { x: 0.25, y: 0.5 })]);
    h.copyNodes(["a"]);
    crop(RIGHT_HALF);
    paste();
    expect(nodeOf("a+").anchor).toEqual({ u: expect.closeTo(0.75, 9), v: expect.closeTo(0.5, 9) });
    expect(shownAt("a+")).toEqual(closeTo([{ x: 0.5, y: 0.5 }]));
  });

  it("stays in a margin: that is the output too", () => {
    margins(h, { bottom: 0.5 });
    put(h, [onPhoto("bar", { x: 0.5, y: 1.2 })]);
    pasteOf("bar");
    expect(nodeOf("bar+").anchor.v).toBeGreaterThan(1.2);
    expect(shownAt("bar+")).toEqual(besides(shownAt("bar")));
  });

  it("is several in the places they have to each other: beside the copied ones, or all of them in the middle", () => {
    crop(LEFT_HALF);
    put(h, [onPhoto("a", { x: 0.15, y: 0.5 }), onPhoto("b", { x: 0.4, y: 0.2 })]);
    pasteOf("a", "b");
    expect(shownAt("a+", "b+")).toEqual(closeTo([{ x: 0.32, y: 0.52 }, { x: 0.82, y: 0.22 }]));
    expect(leavesOn(h.live.doc, "photo")).toHaveLength(4);

    // Off the right half, both: the middle of the two goes to its middle.
    crop(RIGHT_HALF);
    paste();
    expect(shownAt("a+-2", "b+-2")).toEqual(closeTo([{ x: 0.25, y: 0.65 }, { x: 0.75, y: 0.35 }]));
  });

  it("is several, one of them at the edge of the output: none is left on another", () => {
    put(h, [onPhoto("a", { x: 0.5, y: 0.5 }), onPhoto("b", { x: 0.5, y: 0.985 }), onPhoto("c", { x: 0.3, y: 0.7 })]);
    pasteOf("a", "b", "c");
    expect(shownAt("a+", "b+", "c+")).toEqual(closeTo([{ x: 0.6, y: 0.2575 }, { x: 0.6, y: 0.7425 }, { x: 0.4, y: 0.4575 }]));
  });

  it("is beside where the copied one is by the time it is pasted, as large as that is by then", () => {
    put(h, [onPhoto("a", { x: 0.2, y: 0.7, fontSize: 90, shadowBlur: 7 })]);
    h.copyNodes(["a"]);
    geometry(h, mirrorGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1), "h"));
    geometry(h, { ...ANGLED, angle: -4 });
    paste();
    expect(shownAt("a+")).toEqual(besides(shownAt("a")));
    expect(nodeOf("a+")).toMatchObject({ fontSize: expect.closeTo(90, 9), shadowBlur: expect.closeTo(7, 9) });
  });

  it("is put on the artboard where it was there, and on the photo where it was on that", () => {
    margins(h, { bottom: 0.5 });
    put(h, [onPhoto("a"), onBoard("b", [0.4, 0.9], { rotation: 20 })]);
    expect(pasteOf("a", "b")).toEqual(["a+", "b+"]);
    paste();
    expect(["a+", "b+", "a+-2", "b+-2"].map(sideOf)).toEqual(["photo", "board", "photo", "board"]);
    expect(shownAt("b+")).toEqual(besides(shownAt("b")));
    expect(nodeOf("b+")).toMatchObject({ fontSize: expect.closeTo(40, 9), rotation: 20 });
    expect(nodeOf("a+").place).toBeUndefined();
  });

  it("is beside the one on the artboard of a photo that is cut to one side and straightened, and as large", () => {
    margins(h, { left: 0.1, bottom: 0.5 });
    geometry(h, { angle: 5, crop: { cx: 0.6, cy: 0.4, w: 0.4, h: 0.5 } });
    put(h, [onBoard("b", [0.4, 0.9])]);
    pasteOf("b");
    expect(shownAt("b+")).toEqual(besides(shownAt("b")));
    expect(nodeOf("b+").fontSize).toBeCloseTo(40, 9);
  });

  it("is over the others of its side, in one step, which one undo takes back", () => {
    margins(h, { bottom: 0.5 });
    put(h, [onPhoto("a"), onPhoto("b"), onBoard("m", [0.4, 0.9]), onBoard("n", [0.6, 0.9])]);
    const { doc } = h.live;
    const { index } = h;
    pasteOf("m", "a");
    expect(h.index).toBe(index + 1);
    expect(idsOf(photoOf(h.live.doc).children)).toEqual(["a", "b", "a+"]);
    expect(idsOf(boardOf(h.live.doc).children)).toEqual(["photo", "m", "n", "m+"]);
    expect(validateDoc(h.live.doc, { forWrite: true })).toEqual([]);
    h.undo();
    expect(h.live.doc).toBe(doc);
  });

  it("leaves a run of edits before it a step of its own", () => {
    put(h, [onPhoto("a")]);
    h.copyNodes(["a"]);
    h.commandCoalesced("a:opacity", set("a", { opacity: 40 }));
    const { index } = h;
    paste();
    expect(h.index).toBe(index + 2);
    h.undo();
    expect([nodeOf("a").opacity, pastedIds()]).toEqual([40, []]);
  });

  it("is nothing, and no step, where nothing was copied", () => {
    const { live, index } = h;
    expect(h.hasCopied).toBe(false);
    expect(paste()).toEqual([]);
    expect([h.live, h.index]).toEqual([live, index]);
  });

  it("is called as it is given, and otherwise where something there has that id", () => {
    put(h, [onPhoto("a"), onPhoto("a+"), onPhoto("b")]);
    run(set("a+", { visible: false }), inGroup(["b"], { id: "b+" }));
    expect(pasteOf("a", "b")).toEqual(["a+-2", "b+-2"]);
    h.copyNodes(["a", "b"]);
    expect(h.paste({ idOf: () => "same", groupIdOf: newGroupId })).toEqual(["same", "same-2"]);
  });
});

// ── What it is ───────────────────────────────────────────────────────────────

describe("a copy", () => {
  const cat = (id, more) => ({ id, type: "image", name: "cat", src: "/l/cat.png", natural: { w: 9, h: 6 }, ...more });
  const wash = (id, more) => ({ ...WASH_LOOK, id, type: "shape", shape: "wash", edge: "bottom", coverage: 0.4, color: "#123456", opacity: 70, ...more });

  it("is of the kind of what was copied: a picture is a picture, a wash a wash", () => {
    put(h, [onPhoto("t", { x: 0.5, y: 0.5 }), cat("s", { anchor: { u: 0.3, v: 0.4 }, scale: 0.2 }), wash("w", { name: "Dusk" })]);
    expect(pasteOf("t", "s", "w")).toEqual(["t+", "s+", "w+"]);
    expect(photoOf(h.live.doc).children.map(({ type }) => type)).toEqual(["text", "image", "shape", "text", "image", "shape"]);
    expect(nodeOf("t+")).toMatchObject({ anchor: { u: 0.52, v: 0.52 }, text: "t" });
    expect(nodeOf("s+")).toMatchObject({
      source: { kind: "file", path: "/l/cat.png" }, natural: { w: 9, h: 6 }, name: "cat", scale: 0.2,
      anchor: { u: expect.closeTo(0.32, 9), v: expect.closeTo(0.42, 9) },
    });
    expect(["text", "fontSize", "fontFamily"].filter((field) => field in nodeOf("s+"))).toEqual([]);
    // A wash has no place: it is where the one copied is, over the photo from its edge.
    expect({ ...nodeOf("w+"), id: "w" }).toEqual(nodeOf("w"));
  });

  it("says all of how what it is of looks, and nothing of what else it was", () => {
    margins(h, { bottom: 0.5 });
    const look = { rotation: 20, opacity: 60, shadow: true, shadowColor: "#123456" };
    put(h, [onPhoto("t", look), cat("s", { anchor: { u: 0.3, v: 0.4 }, scale: 0.2, ...look }), onBoard("b", [0.3, 0.9], look), cat("p", { at: [0.6, 0.9], height: 0.1, ...look })]);
    const ids = ["t", "s", "b", "p"];
    const before = ids.map(nodeOf);
    // A style that is no corners' is drawn of neither.
    const other = { blend: "multiply", fit: "contain", style: { shadow: 10 }, masks: [], process: [], matte: { kind: "luminance" }, adjustments: { lut: null } };
    run(...ids.map((id) => set(id, other)));
    pasteOf(...ids);
    for (const [i, id] of ids.entries()) {
      const copy = nodeOf(`${id}+`);
      expect(copy, id).toMatchObject(look);
      for (const field of Object.keys(other)) expect(copy[field], `${id} ${field}`).toEqual(before[i][field]);
    }
    expect(nodeOf("p+").height).toBeCloseTo(0.1, 12);
  });

  it.each([
    ["crop", { geometry: { ...DEFAULT_GEOMETRY, crop: { cx: 0.25, cy: 0.5, w: 0.5, h: 1 } } }],
    ["LUT", { adjustments: adjustmentsOf({ id: "k", name: "K", strength: 70 }) }],
    ["corners", { style: { radius: 12 } }],
  ])("of a picture has its %s, on the photo and on the artboard, and of a text it is none", (_what, edit) => {
    margins(h, { bottom: 0.5 });
    put(h, [cat("s", { anchor: { u: 0.3, v: 0.4 }, scale: 0.2 }), cat("p", { at: [0.6, 0.9], height: 0.1 }), onPhoto("t")]);
    const fields = { ...edit, process: 2 };
    const text = nodeOf("t");
    run(...["s", "p", "t"].map((id) => set(id, fields)));
    pasteOf("s", "p", "t");
    for (const id of ["s+", "p+"]) expect(nodeOf(id), id).toMatchObject(fields);
    for (const field of Object.keys(fields)) expect(nodeOf("t+")[field], field).toEqual(text[field]);
  });

  // A library sticker's entry has its size without the outline, which its file has too.
  it("of a picture on the artboard is as large as that is drawn, in the shape its file has", () => {
    env = { ...ENV, pictureSize: () => ({ w: 924, h: 324 }) };
    margins(h, { bottom: 0.5 });
    put(h, [cat("p", { natural: { w: 900, h: 300 }, at: [0.5, 0.9], height: 0.1 })]);
    pasteOf("p");
    expect(nodeOf("p+").height).toBeCloseTo(0.1, 12);
  });

  it("of a picture that says no width is as wide as that is drawn, on a photo that is turned too", () => {
    put(h, [cat("s", { anchor: { u: 0.3, v: 0.4 }, scale: 0.2 })]);
    run(set("s", { scale: undefined }));
    geometry(h, turnGeometry(photoOf(h.live.doc).geometry, 1));
    pasteOf("s");
    expect(nodeOf("s+").scale).toBeCloseTo(PICTURE_LOOK.scale, 12);
  });

  it("of a wash alone is one more of it, in front of the subject, and has a name", () => {
    put(h, [wash("w", { occlusion: 0.4 })]);
    pasteOf("w");
    expect(nodeOf("w").occlusion).toMatchObject({ z: 0.4 });
    expect(nodeOf("w+").occlusion).toBeUndefined();
    expect(nodeOf("w+").name).toBe("Overlay");
  });

  it("is as far behind the subject as what it is of", () => {
    // One that is said to be before all of it is in front, as one that says nothing is.
    put(h, [onPhoto("a", { occlusion: 0.4 }), onPhoto("b"), onPhoto("c", { occlusion: { mask: "depth", invert: false, z: 1 } })]);
    pasteOf("a", "b", "c");
    expect(["a+", "b+", "c+"].map((id) => nodeOf(id).occlusion)).toEqual([{ mask: "depth", invert: false, z: 0.4 }, null, null]);
    another();
    paste();
    expect(nodeOf("a+").occlusion).toEqual({ mask: "depth", invert: false, z: 0.4 });
    expect(photoOf(h.live.doc).masks).toHaveLength(1);
  });

  it("is what it was of when it was copied, whatever is done to that, or to it, since", () => {
    geometry(h, ANGLED);
    put(h, [onPhoto("a"), onPhoto("b", { x: 0.7 })]);
    const { id: _id, anchor, ...a } = nodeOf("a");
    h.copyNodes(["a"]);
    run(set("a", { text: "other", anchor: { u: 0.9, v: 0.4 }, opacity: 20 }));
    const copyOfIt = () => { const { id: _copy, anchor: at, ...copy } = nodeOf("a+"); return { copy, at }; };
    paste();
    const first = copyOfIt();
    expect(first.copy).toEqual(expect.objectContaining(a));
    expect(shownAt("a+")).toEqual(besides(seenThere(anchor)));
    run(set("a+", { text: "third" }));
    for (let i = 0; i < 4; i += 1) h.undo();
    expect(leavesOn(h.live.doc, "photo")).toEqual([]);
    paste();
    expect(copyOfIt()).toEqual(first);
  });
  // Where a point of the photo is shown.
  function seenThere(anchor) {
    put(h, [onPhoto("point", { anchor })]);
    const at = shownAt("point");
    h.undo();
    return at;
  }

  it("of a hidden one is shown, and not locked, and that stays as it is", () => {
    margins(h, { bottom: 0.5 });
    put(h, [onPhoto("a"), onPhoto("b"), onBoard("m", [0.4, 0.9])]);
    run(set("a", { visible: false, locked: true }), set("m", { visible: false, locked: true }));
    expect(h.canCopy(["a"])).toBe(true);
    expect(pasteOf("a", "m")).toEqual(["a+", "m+"]);
    expect(["a", "m", "a+", "m+"].map((id) => [nodeOf(id).visible, nodeOf(id).locked])).toEqual([[false, true], [false, true], [true, false], [true, false]]);
    expect(shownAt("a+")).toEqual(besides([{ x: 0.3, y: 0.4 }].map(({ x, y }) => ({ x, y: y / 1.5 }))));
  });

  it("of handwriting is of the same ink, and of a logo the same one in the same colour, drawn of the same pixels", () => {
    margins(h, { bottom: 0.5 });
    const made = { dataUrl: "data:ink", natural: { w: 90, h: 30 }, handwriting: { rawPath: "/gen/raw.png", text: "a", fill: { mode: "solid", color: "#ff0000" } } };
    const { pixels: _pixels, ...ink } = inkFields(made, h.blobs);
    put(h, [
      { id: "ink", type: "image", ...ink, src: "data:ink", anchor: { u: 0.3, v: 0.4 }, scale: 0.2 },
      { id: "me", type: "image", ...logoPicture({ source: "personal", id: "k", color: "#00ff00" }), src: "data:me", natural: { w: 3, h: 1 }, at: [0.5, 0.9], height: 0.1 },
    ]);
    pasteOf("ink", "me");
    for (const [id, drawn] of [["ink", "data:ink"], ["me", "data:me"]]) {
      const { source, tint, natural, generation, matte } = nodeOf(id);
      const copy = nodeOf(`${id}+`);
      expect({ ...copy }).toMatchObject({ source, tint, natural });
      expect([copy.generation, copy.matte]).toEqual([generation, matte]);
      expect(h.blobs.get(copy.pixels.sha1)).toBe(drawn);
    }
    expect(nodeOf("me+").height).toBeCloseTo(0.1, 12);
  });
});

// ── What is copied ───────────────────────────────────────────────────────────

describe("what is copied", () => {
  beforeEach(() => {
    h.applyTemplate(builtin("bar-id"));
    put(h, [onPhoto("a"), onPhoto("b"), onBoard("own", [0.5, 0.5]), onBoard("mine", [0.5, 0.2])]);
  });
  // The ids of what a paste of these puts there.
  const pastedOf = (...ids) => {
    pasteOf(...ids);
    const out = pastedIds();
    h.undo();
    return out;
  };

  it("is what is attached to the photo, the user's own on the artboard and a template's element, hidden or not, in the order they are drawn", () => {
    run(set("a", { visible: false }), set("own", { visible: false }));
    pasteOf("artboard", "photo", "frame", "own", "frame/model", "mine", "a");
    expect(pastedIds()).toEqual(["a+", "frame-model+", "own+", "mine+"]);
    expect(pastedIds().map(sideOf)).toEqual(["photo", "board", "board", "board"]);
  });

  it("is for a group all that is in it, on the photo and on the artboard, each once, hidden or in a hidden group or not", () => {
    run((doc) => gathered(gathered(doc, ["b"], createGroup({ id: "h", visible: false })), ["a", "h"], createGroup({ id: "g" })));
    run((doc) => setNodeFields(gathered(doc, ["own", "mine"], createGroup({ id: "k", visible: false })), "own", { visible: false }));
    expect(pastedOf("g")).toEqual(["a+", "b+"]);
    expect(pastedOf("k")).toEqual(["own+", "mine+"]);
    expect(pastedOf("h")).toEqual(["b+"]);
    expect(pastedOf("k", "mine", "g", "b", "frame/model").sort()).toEqual(["a+", "b+", "frame-model+", "mine+", "own+"]);
  });

  it("stays where nothing of these can be: the template, the photo, the artboard, what is not there, and a template's element that is hidden", () => {
    h.copyNodes(["b"]);
    const isNone = (...ids) => {
      expect(h.canCopy(ids), String(ids)).toBe(false);
      h.copyNodes(ids);
      paste();
      expect(pastedIds()).toEqual(["b+"]);
      h.undo();
    };
    expect(h.canCopy(["frame/model"])).toBe(true);
    isNone("frame", "photo", "artboard");
    isNone("frame/nothing", "gone");
    isNone();
    for (const hide of [(doc) => setOverride(doc, "model", { visible: false }), (doc) => setHidden(doc, "model", true), set("frame", { visible: false })]) {
      run(hide);
      isNone("frame/model");
      h.undo();
    }
    expect(h.canCopy(["frame/model"])).toBe(true);
  });

  it("is no camera's logo where this photo's camera has none", () => {
    put(h, [{ id: "cam", type: "image", source: { kind: "brand-logo", logoRef: {}, bind: "driver" }, natural: { w: 3, h: 1 }, at: [0.5, 0.95], height: 0.05 }]);
    expect(h.canCopy(["cam"])).toBe(true);
    env = { ...envOf(UNKNOWN_CAMERA), version: 2 };
    expect(h.layoutOf(h.live.doc).logos.cam).toBe(null);
    expect([h.canCopy(["cam"]), h.canCopy(["cam", "a"])]).toEqual([false, true]);
    expect(pastedOf("cam", "a")).toEqual(["a+"]);
  });

  it("a template's line is a text of the user's own, with what it says bound, where it was and as it was seen", () => {
    const seen = seenNode(h.live.doc, "frame/model", h.layoutOf(h.live.doc));
    pasteOf("frame/model");
    const copy = nodeOf("frame-model+");
    expect(copy).toMatchObject({
      text: "Canon EOS R5", bind: { content: "{camera_model}", from: "driver", resolved: "Canon EOS R5" }, autoColor: true,
      fontSize: expect.closeTo(seen.fontSize, 9), fillColor: seen.fillColor,
    });
    expect(copy).not.toHaveProperty("element");
    expect(shownAt("frame-model+")).toEqual(besides(shownAt("frame/model")));
    expect(placedOf(h.live.doc)).toContain(copy);
  });

  it("a template's wash, and its line on the photo: the one goes on the photo, the other on the artboard", () => {
    h.removeFrame();
    h.applyTemplate(builtin("overlay-exif"));
    const { doc } = h.live;
    const [scrim, line] = ["scrim", "exif"].map((key) => h.layoutOf(doc).resolved.frame.find(({ element }) => element === key));
    expect([scrim.type, line.place, line.id]).toEqual(["shape", undefined, "frame/exif"]);
    pasteOf(scrim.id, line.id);
    const copies = [idOf(scrim), idOf(line)];
    expect(copies.map(sideOf)).toEqual(["photo", "board"]);
    const { mode, color, opacity, gradient, edge, coverage } = scrim;
    expect(nodeOf(copies[0])).toMatchObject({ type: "shape", name: "Overlay", mode, color, opacity, gradient, edge, coverage });
    expect(shownAt(copies[1])).toEqual(besides(shownAt(line.id)));
  });
});

// ── On another photo, or another picture of it ───────────────────────────────

describe("what is copied, and the photo another by then", () => {
  // 4:3, of which a picture at 3:2 is one of another shape.
  const NARROW = { w: 5328, h: 3996 };
  // As the editor takes in another rendition (useCarriedCrop, then setPhoto).
  function rendition(s1) {
    const [was, is] = [S1, s1].map(({ w, h: height }) => ({ width: w / 4, height: height / 4 }));
    h.mapHistory({ mapGeometry: (now) => now, mapNode: carriedNodes(was, is, true) });
    h.setPhoto({ s1, source: { assetId: 1, path: "/a.jpg" } });
  }

  it("goes with the photo to another rendition of it", () => {
    put(h, [onPhoto("a", { fontSize: 97 })]);
    h.copyNodes(["a"]);
    rendition({ w: 6000, h: 3376 });
    paste();
    expect(nodeOf("a").anchor.u).not.toBeCloseTo(0.3, 3);
    expect(nodeOf("a+").anchor).toEqual({ u: nodeOf("a").anchor.u + 0.02, v: nodeOf("a").anchor.v + 0.02 });
    expect(nodeOf("a+").fontSize).toBe(nodeOf("a").fontSize);
  });

  const picture = (sid, s1Aspect) => ({ sid, source: { assetId: 7, path: `/${sid}.png`, s1Aspect }, via: "repaint", at: "2026-12-23T09:00:00.000Z", job: null });
  const take = (s1Aspect) => h.changeSource((doc) => takeSource(doc, picture(h.newSid(), s1Aspect)));
  // Cut to a ratio, it is cut to the same of the scene on a picture of another shape.
  function cutSquare() {
    another(NARROW);
    geometry(h, { aspect: "1:1", crop: { cx: 0.5, cy: 0.5, w: 0.75, h: 1 } });
  }
  const isBesideTheOne = () => {
    paste();
    const [of, copy] = [nodeOf("a"), nodeOf("a+")];
    expect(shownAt("a+")).toEqual(besides(shownAt("a")));
    expect(copy.fontSize).toBeCloseTo(of.fontSize, 9);
    h.undo();
  };

  it("goes from picture to picture of the photo with what is on it, and back as an undo does", () => {
    cutSquare();
    put(h, [onPhoto("a", { x: 0.4, fontSize: 97 })]);
    h.copyNodes(["a"]);
    take(1.5);
    expect(nodeOf("a").fontSize).toBeCloseTo(97 * (8 / 9), 9);
    isBesideTheOne();
    h.undo();
    expect(nodeOf("a").fontSize).toBe(97);
    isBesideTheOne();
    h.redo();
    isBesideTheOne();
    h.changeSource((doc) => switchSource(doc, "s1"));
    isBesideTheOne();
  });

  // Carried there and back it is the document's own node again (photoSources.js), and so what is
  // read of it is, to the bit.
  it("copied on a picture of the photo, is at home as large as it was before there was that picture, and where it was", () => {
    cutSquare();
    const ids = ["a", "b", "c"];
    put(h, ids.map((id, i) => onPhoto(id, { x: 0.2 + i / 7, y: 0.3 + i / 11, fontSize: 60 + i / 13 })));
    pasteOf(...ids);
    const copies = () => ids.map((id) => nodeOf(`${id}+`));
    const atHome = copies();
    h.undo();
    take(1.5);
    h.copyNodes(ids);
    for (const back of [() => h.undo(), () => { h.redo(); h.changeSource((doc) => switchSource(doc, "s1")); }]) {
      back();
      paste();
      expect(copies()).toEqual(atHome);
      h.undo();
    }
  });

  it("carried to another picture or rendition of the photo, is on another photo as large as it was when it was copied", () => {
    for (const carry of [() => take(1.5), () => rendition({ w: 6000, h: 3376 })]) {
      cutSquare();
      put(h, [onPhoto("a", { x: 0.4, fontSize: 90 })]);
      h.copyNodes(["a"]);
      carry();
      expect(nodeOf("a").fontSize).not.toBe(90);
      another();
      paste();
      // What it said nothing of is a new text's.
      expect(nodeOf("a+")).toMatchObject({ fontSize: 90, shadowY: TEXT_LOOK.shadowY, anchor: { u: expect.closeTo(0.42, 9), v: expect.closeTo(0.42, 9) } });
    }
  });

  it("on a picture made of the photo is not carried with the photo to its next rendition", () => {
    take(1);
    put(h, [onPhoto("a", { x: 0.4 })]);
    h.copyNodes(["a"]);
    rendition({ w: 6000, h: 3376 });
    expect(nodeOf("a").anchor).toEqual({ u: 0.4, v: 0.4 });
    isBesideTheOne();
  });

  it("is on another photo where it was on this one when it was copied, and as large, whatever its shape and which way up", () => {
    put(h, [onPhoto("a", { x: 0.35, fontSize: 90 })]);
    h.copyNodes(["a"]);
    geometry(h, turnGeometry(photoOf(h.live.doc).geometry, 1));
    another({ w: 3000, h: 3000 });
    paste();
    expect(nodeOf("a+")).toMatchObject({ anchor: { u: 0.35 + 0.02, v: 0.4 + 0.02 }, fontSize: 90 });
    h.undo();
    // Turned, the photo is as wide as it was high.
    another({ w: 3000, h: 2000 });
    geometry(h, turnGeometry(photoOf(h.live.doc).geometry, 1));
    paste();
    expect(shownAt("a+")).toEqual(closeTo([{ x: 0.37, y: 0.42 }]));
    expect(nodeOf("a+").fontSize).toBeCloseTo(60, 9);
  });

  it("is on the side of another photo it was on of this one, until something else is copied", () => {
    h.applyTemplate(builtin("bar-id"));
    put(h, [onPhoto("a"), onBoard("own", [0.5, 0.5])]);
    h.copyNodes(["a", "own", "frame/model"]);
    run(set("own", { opacity: 10 }));
    another({ w: 6000, h: 3376 });
    expect(h.hasCopied).toBe(true);
    paste();
    expect(["a+", "frame-model+", "own+"].map(sideOf)).toEqual(["photo", "board", "board"]);
    expect(nodeOf("own+").opacity).toBe(100);
    put(h, [onPhoto("c")]);
    expect(pasteOf("c")).toEqual(["c+"]);
  });

  it("says what that photo's data say, for words bound to them (9.2 #11)", () => {
    put(h, [onBoard("m", [0.5, 0.5], { text: "Canon EOS R5", bind: { content: "{camera_model}" } }), onPhoto("p", { text: "Canon EOS R5", bind: { content: "{camera_model}" } })]);
    h.copyNodes(["m", "p"]);
    env = { ...envOf(EXIF["Ricoh GR"]), version: 2 };
    another({ w: 6000, h: 3376 });
    paste();
    const { texts } = h.layoutOf(h.live.doc);
    for (const id of ["m+", "p+"]) {
      expect(texts[id]).toBe("RICOH GR III");
      expect(nodeOf(id).bind).toEqual({ content: "{camera_model}", from: "driver", resolved: "Canon EOS R5" });
    }
  });

  it("says the words it had when it was copied where the photo has no data to say others, not those it had stored", () => {
    const bound = { text: "as stored", bind: { content: "{camera_model}", from: "driver", resolved: "as stored" } };
    put(h, [onBoard("m", [0.5, 0.5], bound), onPhoto("p", bound)]);
    h.copyNodes(["m", "p"]);
    env = { ...ENV, exif: {}, version: 2 };
    another();
    paste();
    const { texts } = h.layoutOf(h.live.doc);
    for (const id of ["m+", "p+"]) expect([texts[id], nodeOf(id).text, nodeOf(id).bind.resolved]).toEqual(["Canon EOS R5", "Canon EOS R5", "Canon EOS R5"]);
  });
});

// ── Whose its colour is ──────────────────────────────────────────────────────

describe("the colour of a copy on the artboard", () => {
  const RED = "#e04030";
  const colourOf = (id) => seenNode(h.live.doc, id, h.layoutOf(h.live.doc)).fillColor;
  const onDark = () => run((doc) => setBackground(doc, { mode: "solid", color: "#000000" }));

  // F5: a colour the user picked stays when the ground changes, and so it does on a copy.
  it("is the one picked for it, on another photo's ground too, and with none picked goes by the ground", () => {
    h.applyTemplate(builtin("bar-id"));
    put(h, [onBoard("picked", [0.3, 0.95], { autoColor: false, fillColor: RED }), onBoard("auto", [0.7, 0.95])]);
    h.copyNodes(["picked", "auto"]);
    another({ w: 6000, h: 3376 });
    h.applyTemplate(builtin("bar-id"));
    paste();
    const [picked, light] = [colourOf("picked+"), colourOf("auto+")];
    onDark();
    expect([picked, colourOf("picked+")]).toEqual([RED, RED]);
    expect(colourOf("auto+")).not.toBe(light);
  });

  it("of a text that is hidden, or in a group, is the one picked for it, though the ground's is the same", () => {
    h.applyTemplate(builtin("bar-id"));
    put(h, [onBoard("t", [0.5, 0.95], { fillColor: "#ffffff" })]);
    const { fillColor, shadowColor } = seenNode(h.live.doc, "t", h.layoutOf(h.live.doc));
    expect(fillColor).not.toBe("#ffffff");
    run(set("t", { autoColor: false, fillColor, shadowColor }));
    pasteOf("t");
    run(set("t", { visible: false }));
    pasteOf("t");
    run(inGroup(["t"], { id: "g" }));
    pasteOf("t");
    expect(["t+", "t+-2", "t+-3"].map((id) => [nodeOf(id).autoColor, nodeOf(id).fillColor])).toEqual([[false, fillColor], [false, fillColor], [false, fillColor]]);
  });

  // A template's line with a colour picked for it stays that colour (frameColors), in a margin
  // or on the photo, and so does a copy of it, which is a text of the user's own.
  it.each([["bar-id", "model", { fillColor: RED }], ["overlay-exif", "exif", { fillColor: RED }], ["bar-id", "model", { autoColor: false }]])("of a template's line is the one picked for that, on another ground: %s, %s %o", (template, key, picked) => {
    h.applyTemplate(builtin(template));
    run((doc) => setOverride(doc, key, picked));
    const colour = colourOf(`frame/${key}`);
    if (picked.fillColor) expect(colour).toBe(RED);
    const [copy] = pasteOf(`frame/${key}`);
    expect(nodeOf(copy).autoColor).toBe(false);
    onDark();
    expect([`frame/${key}`, copy].map(colourOf)).toEqual([colour, colour]);
  });

  it("of a camera's logo is the ground's, unless it is said to keep its own", () => {
    const logo = (id, x, more) => ({ id, type: "image", source: { kind: "brand-logo", logoRef: { scope: "brand", variant: "wordmark" }, bind: "driver" }, tint: { color: "#141414" }, natural: { w: 3, h: 1 }, at: [x, 0.9], height: 0.05, ...more });
    margins(h, { bottom: 0.5 });
    put(h, [logo("free", 0.3), logo("kept", 0.7, { autoColor: false }), { ...logo("cat", 0.5, { autoColor: false }), source: undefined, src: "/cat.png" }]);
    const seen = seenNode(h.live.doc, "free", h.layoutOf(h.live.doc));
    pasteOf("free", "kept", "cat");
    // Of a picture that is no logo there is no colour to say it of.
    expect(["free+", "kept+", "cat+"].map((id) => nodeOf(id).autoColor)).toEqual([undefined, false, undefined]);
    // The logo of this photo's camera, as it was seen.
    expect(nodeOf("free+").natural).toEqual(seen.natural);
    expect(h.blobs.get(nodeOf("free+").pixels.sha1)).toBe(seen.src);
  });

  it("of a template's logo is the ground's, also where that one keeps its own", () => {
    h.applyTemplate(builtin("bar-full"));
    run((doc) => setOverride(doc, "logo", { autoColor: false }));
    const [copy] = pasteOf("frame/logo");
    expect(nodeOf(copy).source.kind).toBe("brand-logo");
    expect(nodeOf(copy)).not.toHaveProperty("autoColor");
  });
});

// ── Pixels ───────────────────────────────────────────────────────────────────

describe("the pixels of a copy", () => {
  const sticker = (id, more) => ({ id, type: "image", src: "data:cat", natural: { w: 3, h: 2 }, ...more });
  const drawnOf = (id) => h.blobs.get(nodeOf(id).source.sha1);

  it("are kept while it is copied, though no step has them any more, and no longer", () => {
    put(h, [sticker("cat", { anchor: { u: 0.3, v: 0.4 }, scale: 0.2 })]);
    h.copyNodes(["cat"]);
    h.undo();
    put(h, [onPhoto("t")]);
    expect(h.blobs.size()).toBe(1);
    paste();
    expect(drawnOf("cat+")).toBe("data:cat");
    // The paste undone and something else copied: nothing has them.
    h.undo();
    h.copyNodes(["t"]);
    run(set("t", { opacity: 60 }));
    expect(h.blobs.size()).toBe(0);
  });

  it("are there on another photo, and of what was on the artboard, whose own the store has let go of", () => {
    margins(h, { bottom: 0.5 });
    put(h, [sticker("cat", { anchor: { u: 0.3, v: 0.4 }, scale: 0.2 }), sticker("dog", { src: "data:dog", at: [0.5, 0.9], height: 0.1 })]);
    h.copyNodes(["cat", "dog"]);
    another();
    expect(h.blobs.size()).toBe(0);
    paste();
    expect([drawnOf("cat+"), drawnOf("dog+")]).toEqual(["data:cat", "data:dog"]);
  });
});

// ── The groups it is in ──────────────────────────────────────────────────────

const SHOWN = { visible: true, locked: false };
const group = (more) => ({ name: null, opacity: 100, ...SHOWN, ...more });

describe("how what is copied is grouped", () => {
  const itemsOf = (ids) => ids.map((id) => ({ node: { id } }));
  beforeEach(() => put(h, [onPhoto("a"), onPhoto("b"), onPhoto("c"), onPhoto("d"), onBoard("m", [0.3, 0.9]), onBoard("n", [0.7, 0.9])]));

  it("is one tree for each that is in no other of them, with where each leaf is among the copies", () => {
    h.applyTemplate(builtin("bar-id"));
    run(inGroup(["b"], { id: "h", opacity: 40, locked: true }), inGroup(["a", "h"], { id: "g", name: "Sky" }), set("b", { visible: false }));
    const g = { group: group({ name: "Sky" }), children: [{ leaf: 0, ...SHOWN }, { group: group({ opacity: 40, locked: true }), children: [{ leaf: 1, visible: false, locked: false }] }] };
    const { doc } = h.live;
    expect(treesOf(doc, ["g"], itemsOf(["a", "b"]))).toEqual([g]);
    expect(treesOf(doc, ["b", "g", "a", "d"], itemsOf(["a", "b", "d"]))).toEqual([g, { leaf: 2, ...SHOWN }]);
    expect(treesOf(doc, ["b"], itemsOf(["b"]))).toEqual([{ leaf: 0, visible: false, locked: false }]);
    expect(treesOf(doc, ["frame/model", "photo", "artboard", "frame", "m"], itemsOf(["frame/model", "m"]))).toEqual([{ leaf: 0, ...SHOWN }, { leaf: 1, ...SHOWN }]);
  });

  it("has nothing of what was not copied, nor of a group with nothing else in it", () => {
    run(inGroup(["b"], { id: "h" }), inGroup(["a", "h"], { id: "g" }), inGroup(["m"], { id: "k" }), inGroup(["n"], { id: "empty" }), (doc) => {
      const at = placeIn(doc, "empty").node;
      return { ...doc, artboards: [{ ...doc.artboards[0], children: doc.artboards[0].children.map((node) => (node === at ? { ...at, children: [] } : node)) }] };
    });
    expect(treesOf(h.live.doc, ["g", "k", "empty"], itemsOf(["a"]))).toEqual([{ group: group(), children: [{ leaf: 0, ...SHOWN }] }]);
  });
});

describe("the groups of what is pasted", () => {
  it("are made the inner ones first, the outermost shown and not locked, and what is in no group is what is selected", () => {
    const inner = { group: group({ opacity: 30, visible: false }), children: [{ leaf: 1, visible: false, locked: true }] };
    const trees = [{ group: group({ name: "Sky", visible: false, locked: true }), children: [{ leaf: 0, ...SHOWN }, inner] }, { leaf: 2, visible: false, locked: true }];
    const ids = ["new-1", "new-2"];
    const newId = () => ids.shift();
    expect(regroupOf(trees, ["x", "y", "z"], newId)).toEqual({
      regroup: [
        { id: "new-1", ids: ["y"], group: inner.group, leaves: { y: { visible: false, locked: true } } },
        { id: "new-2", ids: ["x", "new-1"], group: group({ name: "Sky" }), leaves: { x: SHOWN } },
      ],
      top: ["new-2", "z"],
    });
    expect(regroupOf([], [], newId)).toEqual({ regroup: [], top: [] });
  });

  it("are none of a document there is nothing to group in", () => {
    const { doc } = h.live;
    expect(regrouped(doc, [])).toBe(doc);
  });
});

describe("a group copied and pasted", () => {
  // What a node is and what is in it, without the ids of the groups.
  const treeOf = ({ id, type, name, opacity, visible, locked, children }) => (
    type === "group" ? [{ name, opacity, visible, locked }, children.map(treeOf)] : [id, visible, locked]
  );
  const pastedTrees = (top) => top.map((id) => treeOf(nodeOf(id)));
  const fill = () => {
    h.applyTemplate(builtin("bar-id"));
    put(h, [
      onPhoto("a", { rotation: 20 }), onPhoto("b", { x: 0.6, occlusion: 0.4 }), onPhoto("c", { x: 0.5, y: 0.7 }), onPhoto("d"),
      onBoard("m", [0.3, 0.95], { fontSize: 20 }), onBoard("n", [0.7, 0.95], { fontSize: 20 }),
    ]);
  };
  beforeEach(fill);

  it("is another like it on the same side, over the others, in one step, with what was hidden or locked in it so", () => {
    run(inGroup(["b"], { id: "h", opacity: 40, visible: false, locked: true }), inGroup(["a", "h"], { id: "g", name: "Sky", opacity: 0, locked: true }), set("a", { locked: true }));
    run(inGroup(["m", "n"], { id: "k", visible: false }), set("n", { visible: false }));
    const { index } = h;
    const before = h.live.doc;
    const top = pasteOf("g", "k", "d");
    expect(pastedTrees(top)).toEqual([
      [group({ name: "Sky", opacity: 0 }), [["a+", true, true], [group({ opacity: 40, visible: false, locked: true }), [["b+", true, false]]]]],
      ["d+", true, false],
      [group(), [["m+", true, false], ["n+", false, false]]],
    ]);
    expect(h.index).toBe(index + 1);
    expect(validateDoc(h.live.doc)).toEqual([]);
    const [g, d, k] = top;
    expect(idsOf(photoOf(h.live.doc).children)).toEqual(["g", "c", "d", g, d]);
    expect(idsOf(boardOf(h.live.doc).children)).toEqual(["photo", "frame", "k", k]);
    h.undo();
    expect(h.live.doc).toBe(before);
  });

  it("one, a group in one, and what is in neither, copied together", () => {
    run(inGroup(["a", "b"], { id: "g" }), inGroup(["m"], { id: "k" }));
    expect(pastedTrees(pasteOf("b", "k", "g", "c", "frame/model"))).toEqual([
      [group(), [["a+", true, false], ["b+", true, false]]], ["c+", true, false], ["frame-model+", true, false], [group(), [["m+", true, false]]],
    ]);
    // One alone out of a group is in none.
    expect(pastedTrees(pasteOf("b"))).toEqual([["b+-2", true, false]]);
  });

  it("has groups of its own each time it is pasted", () => {
    run(inGroup(["b"], { id: "h" }), inGroup(["a", "h"], { id: "g" }));
    const [first, second] = [pasteOf("g"), paste()];
    const groupsOf = ([id]) => [id, ...nodeOf(id).children.filter(({ type }) => type === "group").map((node) => node.id)];
    expect(new Set(["g", "h", ...groupsOf(first), ...groupsOf(second)]).size).toBe(6);
  });

  // A camera's logo where the photo's camera has none is no picture, and is not copied.
  it("is without what is not copied, and none where that leaves nothing", () => {
    put(h, [{ id: "cam", type: "image", source: { kind: "brand-logo", logoRef: {}, bind: "driver" }, natural: { w: 3, h: 1 }, at: [0.5, 0.95], height: 0.05 }]);
    run(inGroup(["cam"], { id: "h" }), inGroup(["m", "h"], { id: "k" }));
    env = { ...envOf(UNKNOWN_CAMERA), version: 2 };
    expect(h.layoutOf(h.live.doc).logos.cam).toBe(null);
    h.copyNodes(["a"]);
    h.copyNodes(["h"]);
    expect(pastedTrees(paste())).toEqual([["a+", true, false]]);
    expect(pastedTrees(pasteOf("k"))).toEqual([[group(), [["m+", true, false]]]]);
  });

  // The copies go by the photo's points, and as numbers to another photo: grouped or not they
  // are the same nodes.
  it.each([
    ["the photo turned, mirrored and cut meanwhile", () => {
      geometry(h, mirrorGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1), "h"));
      geometry(h, { angle: -4, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } });
    }],
    ["another rendition of it, of another shape", () => {
      const [was, is] = [{ width: 1500, height: 1000 }, { width: 1500, height: 844 }];
      h.mapHistory({ mapGeometry: (now) => now, mapNode: carriedNodes(was, is, true) });
      h.setPhoto({ s1: { w: 6000, h: 3376 }, source: { assetId: 1, path: "/a.jpg" } });
    }],
    ["another photo, of another shape", () => {
      env = { ...envOf(EXIF["Ricoh GR"]), version: 2 };
      another({ w: 1620, h: 1080 });
      h.applyTemplate(builtin("bar-id"));
      h.record((doc, { head }) => setCrop(doc, { ...turnGeometry(photoOf(doc).geometry, 1), crop: { cx: 0.4, cy: 0.5, w: 0.5, h: 0.6 } }, { head }));
    }],
  ])("has what is in it where it would be out of it, and as large: %s", (_what, meanwhile) => {
    const leaves = (ids, groups) => {
      env = ENV;
      h = opened({ env: () => env });
      fill();
      run(inGroup(["b"], { id: "h" }), inGroup(["a", "h"], { id: "g", opacity: 50 }), inGroup(["m", "n"], { id: "k" }));
      h.copyNodes(ids);
      meanwhile();
      paste();
      expect(pastedIds()).toEqual(["a+", "b+", "m+", "n+"]);
      expect(pastedIds().map((id) => placeIn(h.live.doc, id).groups.length)).toEqual(groups);
      return pastedIds().map(nodeOf);
    };
    expect(leaves(["g", "k"], [1, 2, 1, 1])).toEqual(leaves(["a", "b", "m", "n"], [0, 0, 0, 0]));
  });
});
