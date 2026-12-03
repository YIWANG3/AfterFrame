import { describe, expect, it } from "vitest";
import { createGroup, createImageLayer, createShapeLayer, createTextLayer, deepFreeze, docEquals, findNode, validateDoc } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { addAttached, boardOf, patchBoard, patchPhoto, photoOf, removeNode, reorderChildren, setGeometry, setNodeFields } from "./commands";
import { legacyFromDoc } from "./legacy";
import { rebaseAttached } from "./legacyLayers";
import { PHOTO_ID, photoDoc } from "./photoDoc";

const S1 = { w: 6000, h: 4000 };

// ── Documents ────────────────────────────────────────────────────────────────

const anchor = (u = 0.5, v = 0.5) => ({ u, v });
const text = (id, patch) => createTextLayer({ id, text: id, fontSize: 60, anchor: anchor(), ...patch });
const picture = (id) => createImageLayer({ id, source: { kind: "file", path: `/${id}.png` }, natural: { w: 9, h: 6 }, scale: 0.2, anchor: anchor(0.2, 0.3) });
const wash = (id) => createShapeLayer({ id, mode: "solid", color: "#000000", gradient: null, edge: "bottom", coverage: 1 });
const frameLayer = (id) => ({ id, type: "text", text: id, x: 0.5, y: 1.05, fontSize: 40, rotation: 0, zPosition: 1, fromPreset: true });

// Frozen through and through: a command that wrote in it would throw. `frame`:
// the ids of the frame's layers; `order`: of them all, as docFromLegacy has it.
function edit({ attached = [], frame = [], order = [...attached.map(({ id }) => id), ...frame], ...options } = {}) {
  return deepFreeze(photoDoc({
    s1: S1,
    photo: { children: attached },
    artboard: { legacyFrame: { layers: frame.map(frameLayer), order, mockup: null, scrim: null } },
    ...options,
  }));
}
// A scrim of the frame's under everything, and a line of its between the photo's.
const framed = () => edit({ attached: [text("a"), picture("b"), wash("c")], frame: ["f", "g"], order: ["f", "a", "g", "b", "c"] });
// The final form: no frame layers, a node on the artboard, a group.
const place = { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" };
const final = () => deepFreeze(photoDoc({
  s1: S1,
  photo: { children: [text("a"), picture("b")] },
  artboard: { children: [createGroup({ id: "g", children: [text("x", { anchor: undefined, place }), text("y", { anchor: undefined, place })] })] },
}));

const idsOf = (items) => items.map(({ id }) => id);
const attachedIds = (doc) => idsOf(photoOf(doc).children);
const orderIds = (doc) => boardOf(doc).legacyFrame.order;
const read = (doc) => idsOf(legacyFromDoc(doc, { s1: S1, blobs: { get: () => "data:" } }).layers);
const node = (doc, id) => findNode(doc, id)?.node;

// What two documents do not share, as paths: a node by its id.
function changesIn(before, after, path = "") {
  if (before === after) return [];
  if (before === null || after === null || typeof before !== "object" || typeof after !== "object") return [path];
  if (Array.isArray(before) && !before.every((item) => typeof item?.id === "string")) return [path];
  const members = (value) => (Array.isArray(value) ? Object.fromEntries(value.map((item) => [item.id, item])) : value);
  const [x, y] = [members(before), members(after)];
  return [path, ...[...new Set([...Object.keys(x), ...Object.keys(y)])].flatMap((key) => changesIn(x[key], y[key], path ? `${path}.${key}` : key))];
}
const PATH = ["", "artboards", "artboards.artboard"];
const PHOTO = [...PATH, "artboards.artboard.children", "artboards.artboard.children.photo"];
const CHILDREN = [...PHOTO, "artboards.artboard.children.photo.children"];
const ORDER = ["artboards.artboard.legacyFrame", "artboards.artboard.legacyFrame.order"];

// Exactly these parts are other ones, and the rest the same objects.
function expectChanges(before, after, paths) {
  expect(changesIn(before, after).sort()).toEqual([...paths].sort());
}

function expectSound(doc) {
  expect(validateDoc(doc, { transition: true })).toEqual([]);
}

// ── The slots ────────────────────────────────────────────────────────────────

describe("the slots", () => {
  it("are the artboard's and its photo's", () => {
    const doc = framed();
    expect(boardOf(doc)).toBe(doc.artboards[0]);
    expect(photoOf(doc)).toBe(doc.artboards[0].children[0]);
    expect(photoOf(doc).id).toBe(PHOTO_ID);
    // By its id, wherever it is on the artboard.
    const under = deepFreeze({ ...doc, artboards: [{ ...boardOf(doc), children: [wash("w"), ...boardOf(doc).children] }] });
    expect(photoOf(under)).toBe(photoOf(doc));
    expect(patchPhoto(under, { name: "x" }).artboards[0].children).toEqual([wash("w"), { ...photoOf(doc), name: "x" }]);
  });

  it("stay as they are when they are patched with what they have", () => {
    const doc = framed();
    const { size, fill } = boardOf(doc);
    expect(patchBoard(doc, {})).toBe(doc);
    expect(patchBoard(doc, { size, fill, slices: null, nothing: undefined })).toBe(doc);
    expect(patchPhoto(doc, {})).toBe(doc);
    expect(patchPhoto(doc, { geometry: photoOf(doc).geometry, style: null, opacity: 100 })).toBe(doc);
  });

  it("are copied on the way to what is patched, and nothing else is", () => {
    const doc = framed();
    const fill = { kind: "solid", color: "#ffffff" };
    const filled = patchBoard(doc, { fill, size: boardOf(doc).size });
    expect(boardOf(filled).fill).toBe(fill);
    expectChanges(doc, filled, [...PATH, "artboards.artboard.fill"]);
    const style = { radius: 4, shadow: 0 };
    const rounded = patchPhoto(filled, { style });
    expect(photoOf(rounded).style).toBe(style);
    expectChanges(filled, rounded, [...PHOTO, "artboards.artboard.children.photo.style"]);
    expect(Object.keys(boardOf(rounded))).toEqual(Object.keys(boardOf(doc)));
    expectSound(rounded);
    // Another artboard is left alone, though there is none yet.
    const other = { ...boardOf(doc), id: "other" };
    expect(patchBoard({ ...doc, artboards: [boardOf(doc), other] }, { fill }).artboards[1]).toBe(other);
  });

  it("are compared by identity: an equal object is another one", () => {
    const doc = framed();
    const size = { ...boardOf(doc).size };
    expect(boardOf(patchBoard(doc, { size })).size).toBe(size);
    const masks = [];
    expect(photoOf(patchPhoto(doc, { masks })).masks).toBe(masks);
  });

  it("are taken away by undefined, as the frame's layers will be", () => {
    const doc = framed();
    expect("legacyFrame" in boardOf(patchBoard(doc, { legacyFrame: undefined }))).toBe(false);
    expect("style" in photoOf(patchPhoto(doc, { style: undefined }))).toBe(false);
  });
});

describe("setGeometry", () => {
  const angled = { angle: 12, crop: { cx: 0.52, cy: 0.5, w: 0.6, h: 0.6 } };
  const turned = (doc, patch) => ({ ...photoOf(doc).geometry, ...patch });

  it("changes nothing for a geometry that is equal, object by object", () => {
    const doc = framed();
    const { geometry } = photoOf(doc);
    const rebase = () => { throw new Error("nothing moved"); };
    expect(setGeometry(doc, geometry, rebase)).toBe(doc);
    expect(setGeometry(doc, { ...geometry, orient: { ...geometry.orient }, crop: { ...geometry.crop } }, rebase)).toBe(doc);
  });

  it("gives the photo the very object, and leaves what is on it where it is", () => {
    const doc = framed();
    const geometry = turned(doc, angled);
    const next = setGeometry(doc, geometry);
    expect(photoOf(next).geometry).toBe(geometry);
    expect(photoOf(next).children).toBe(photoOf(doc).children);
    const own = "artboards.artboard.children.photo.geometry";
    expectChanges(doc, next, [...PHOTO, own, `${own}.angle`, `${own}.crop`, ...["cx", "w", "h"].map((side) => `${own}.crop.${side}`)]);
    expectSound(next);
    // A step too small to see is one all the same.
    const nudged = setGeometry(next, turned(next, { angle: 12.000000000000002 }));
    expect(photoOf(nudged).geometry.angle).toBe(12.000000000000002);
  });

  it("moves what is on it in the same step, and only what moves", () => {
    const doc = framed();
    const seen = [];
    const next = setGeometry(doc, turned(doc, angled), (...given) => {
      seen.push(given);
      return given[0].id === "b" ? { ...given[0], anchor: anchor(0.9, 0.9) } : given[0];
    });
    expect(seen).toEqual(photoOf(doc).children.map((item) => [item]));
    expect(node(next, "b").anchor).toEqual(anchor(0.9, 0.9));
    expect(node(next, "a")).toBe(node(doc, "a"));
    expect(node(next, "c")).toBe(node(doc, "c"));
    expect(boardOf(next).legacyFrame).toBe(boardOf(doc).legacyFrame);
    // Nothing on it moves: the same list.
    expect(photoOf(setGeometry(doc, turned(doc, angled), (item) => item)).children).toBe(photoOf(doc).children);
  });

  it("keeps today's layers where they are with rebaseAttached", () => {
    const doc = framed();
    const framesOf = (geometry) => makeFrames(geometry, { s1: S1 });
    const places = (of) => legacyFromDoc(of, { s1: S1 }).layers.map(({ id, x = 0, y = 0, fontSize = 0, scale = 0 }) => ({ id, x, y, fontSize, scale }));
    const geometry = turned(doc, { ...angled, orient: { q: 1, flop: true } });
    const next = setGeometry(doc, geometry, (item) => rebaseAttached([item], framesOf(photoOf(doc).geometry), framesOf(geometry))[0]);
    expect(node(next, "a").anchor).not.toEqual(anchor());
    expect(node(next, "c")).toBe(node(doc, "c")); // a wash has no anchor
    places(next).forEach((layer, i) => {
      for (const [field, value] of Object.entries(layer)) {
        if (field === "id") expect(value).toBe(places(doc)[i].id);
        else expect(value).toBeCloseTo(places(doc)[i][field], 9);
      }
    });
    expectSound(next);
  });
});

// ── addAttached ──────────────────────────────────────────────────────────────

describe("addAttached", () => {
  it.each([
    [0, ["n", "a", "b", "c"], ["f", "n", "a", "g", "b", "c"]],
    [1, ["a", "n", "b", "c"], ["f", "a", "n", "g", "b", "c"]],
    [2, ["a", "b", "n", "c"], ["f", "a", "g", "b", "n", "c"]],
    [3, ["a", "b", "c", "n"], ["f", "a", "g", "b", "c", "n"]],
    [undefined, ["a", "b", "c", "n"], ["f", "a", "g", "b", "c", "n"]],
  ])("puts a node among the children and in the order, at %s", (index, children, order) => {
    const doc = framed();
    const added = text("n");
    const next = addAttached(doc, { layerId: PHOTO_ID, node: added, index });
    expect(node(next, "n")).toBe(added);
    expect(attachedIds(next)).toEqual(children);
    expect(orderIds(next)).toEqual(order);
    expect(read(next)).toEqual(order);
    expectChanges(doc, next, [...CHILDREN, "artboards.artboard.children.photo.children.n", ...ORDER]);
    expectSound(next);
  });

  it("is an insertion in the array, where there is nothing of the frame's", () => {
    const given = [text("a"), picture("b"), wash("c")];
    for (let index = 0; index <= given.length; index += 1) {
      const next = addAttached(edit({ attached: given }), { layerId: PHOTO_ID, node: text("n"), index });
      const expected = ["a", "b", "c"];
      expected.splice(index, 0, "n");
      expect(read(next)).toEqual(expected);
      expect(attachedIds(next)).toEqual(expected);
    }
  });

  it("goes over the frame's layers, when it is the first on the photo", () => {
    const next = addAttached(edit({ frame: ["f", "g"] }), { layerId: PHOTO_ID, node: text("n") });
    expect(read(next)).toEqual(["f", "g", "n"]);
  });

  it("goes by the order as it is read, where that is behind", () => {
    const given = { attached: [text("a"), text("b")], frame: ["f", "g"] };
    // "a" is not in it, so it is read after what is; the frame has a layer more,
    // and one fewer.
    const doc = edit({ ...given, order: ["gone", "f", "b"] });
    expect(read(doc)).toEqual(["f", "b", "a", "g"]);
    const next = addAttached(doc, { layerId: PHOTO_ID, node: text("n"), index: 1 });
    expect(read(next)).toEqual(["f", "b", "a", "n", "g"]);
    expect(orderIds(next)).toEqual(read(next));
  });

  it("needs no order in the final form, and has none for another photo", () => {
    const doc = final();
    const next = addAttached(doc, { layerId: PHOTO_ID, node: text("n"), index: 1 });
    expect(attachedIds(next)).toEqual(["a", "n", "b"]);
    expect("legacyFrame" in boardOf(next)).toBe(false);
    expectSound(next);

    const bare = patchBoard(framed(), { legacyFrame: null });
    expect(boardOf(addAttached(bare, { layerId: PHOTO_ID, node: text("n") })).legacyFrame).toBe(null);

    const other = createImageLayer({ id: "photo2", source: { kind: "source", sid: "s1" }, width: 1, place });
    const two = patchBoard(framed(), { children: [...boardOf(framed()).children, other] });
    const on = addAttached(two, { layerId: "photo2", node: text("n") });
    expect(idsOf(node(on, "photo2").children)).toEqual(["n"]);
    expect(boardOf(on).legacyFrame).toBe(boardOf(two).legacyFrame);
    expect(photoOf(on)).toBe(photoOf(two));
  });

  it("refuses what cannot be", () => {
    const doc = framed();
    const on = (layerId, added, index) => () => addAttached(doc, { layerId, node: added, index });
    for (const layerId of ["nobody", undefined, "artboard", "a", "b", "f"]) expect(on(layerId, text("n")), `on ${layerId}`).toThrow(RangeError);
    for (const id of ["a", PHOTO_ID, "f", "", undefined, "constructor"]) expect(on(PHOTO_ID, { ...text("n"), id }), `called ${id}`).toThrow(RangeError);
    expect(() => addAttached(final(), { layerId: "g", node: text("n") })).toThrow(RangeError);
    for (const index of [-1, 4, 1.5, NaN, "1"]) expect(on(PHOTO_ID, text("n"), index), `at ${index}`).toThrow(RangeError);
  });
});

// ── removeNode ───────────────────────────────────────────────────────────────

describe("removeNode", () => {
  it("takes a node from the children and the order", () => {
    const doc = framed();
    const next = removeNode(doc, "b");
    expect(attachedIds(next)).toEqual(["a", "c"]);
    expect(orderIds(next)).toEqual(["f", "a", "g", "c"]);
    expect(read(next)).toEqual(["f", "a", "g", "c"]);
    expectChanges(doc, next, [...CHILDREN, "artboards.artboard.children.photo.children.b", ...ORDER]);
    expectSound(next);
  });

  it("takes one with what is in it, wherever it is", () => {
    const doc = final();
    expect(idsOf(boardOf(removeNode(doc, "g")).children)).toEqual([PHOTO_ID]);
    const next = removeNode(doc, "x");
    expect(idsOf(node(next, "g").children)).toEqual(["y"]);
    expect(photoOf(next)).toBe(photoOf(doc));
    expect("legacyFrame" in boardOf(next)).toBe(false);
  });

  it("gives back the document it was before the node was added", () => {
    const doc = framed();
    for (const index of [0, 1, 2, 3]) {
      const back = removeNode(addAttached(doc, { layerId: PHOTO_ID, node: text("n"), index }), "n");
      expect(docEquals(back, doc), `${index}`).toBe(true);
      expect(photoOf(back).children).toEqual(photoOf(doc).children);
    }
  });

  it("refuses what is not there, the frame's layers and the photo", () => {
    for (const id of ["nobody", undefined, "f", "artboard", PHOTO_ID]) expect(() => removeNode(framed(), id), `${id}`).toThrow(RangeError);
  });
});

// ── setNodeFields ────────────────────────────────────────────────────────────

describe("setNodeFields", () => {
  it("changes nothing when the node has them, object by object", () => {
    const doc = framed();
    const { anchor: at, fontSize } = node(doc, "a");
    expect(setNodeFields(doc, "a", {})).toBe(doc);
    expect(setNodeFields(doc, "a", { fontSize, anchor: { ...at }, bind: null, nothing: undefined })).toBe(doc);
    expect(setNodeFields(doc, "b", { source: { path: "/b.png", kind: "file" }, natural: { h: 6, w: 9 }, type: "image", id: "b" })).toBe(doc);
  });

  it("copies the node and the way to it, and keeps each field that is equal", () => {
    const doc = framed();
    const next = setNodeFields(doc, "a", { fontSize: 61, anchor: { ...node(doc, "a").anchor } });
    expect(node(next, "a")).toEqual({ ...node(doc, "a"), fontSize: 61 });
    expect(node(next, "a").anchor).toBe(node(doc, "a").anchor);
    expectChanges(doc, next, [...CHILDREN, "artboards.artboard.children.photo.children.a", "artboards.artboard.children.photo.children.a.fontSize"]);
    expectSound(next);
  });

  it("goes by the last bit of a number", () => {
    const doc = framed();
    const next = setNodeFields(doc, "a", { anchor: { u: 0.5000000000000001, v: 0.5 } });
    expect(node(next, "a").anchor.u).toBe(0.5000000000000001);
    expect(docEquals(next, doc)).toBe(false);
    expect(docEquals(setNodeFields(next, "a", { anchor: anchor() }), doc)).toBe(true);
  });

  it("takes a field away, and one that is not there already", () => {
    const doc = framed();
    const next = setNodeFields(doc, "a", { fontSize: undefined, tracking: undefined, glow: true });
    expect(Object.keys(node(next, "a")).sort()).toEqual([...Object.keys(node(doc, "a")).filter((key) => key !== "fontSize"), "glow"].sort());
    expect(setNodeFields(next, "a", { fontSize: undefined })).toBe(next);
  });

  it("reaches the photo, and what is in a group", () => {
    const doc = final();
    expect(photoOf(setNodeFields(doc, PHOTO_ID, { name: "x" })).name).toBe("x");
    const next = setNodeFields(doc, "y", { text: "Z" });
    expect(node(next, "y").text).toBe("Z");
    expect(node(next, "x")).toBe(node(doc, "x"));
    expect(photoOf(next)).toBe(photoOf(doc));
  });

  it("refuses a node that is not there, and what is for another command", () => {
    const doc = framed();
    for (const id of ["nobody", undefined, "f", "artboard"]) expect(() => setNodeFields(doc, id, { name: "x" }), `${id}`).toThrow(RangeError);
    for (const fields of [{ id: "z" }, { id: undefined }, { type: "image" }, { children: [] }]) {
      expect(() => setNodeFields(doc, "a", fields), JSON.stringify(fields)).toThrow(RangeError);
    }
    expect(() => setNodeFields(doc, PHOTO_ID, { children: [] })).toThrow(RangeError);
  });
});

// ── reorderChildren ──────────────────────────────────────────────────────────

describe("reorderChildren", () => {
  it("changes nothing when they are in this order", () => {
    const doc = framed();
    expect(reorderChildren(doc, PHOTO_ID, ["a", "b", "c"])).toBe(doc);
    expect(reorderChildren(doc, PHOTO_ID, ["a", "b", "c"], ["f", "a", "g", "b", "c"])).toBe(doc);
    expect(reorderChildren(doc, "a", [])).toBe(doc);
    // Nor when the stored order is behind: it is not what was asked about.
    const behind = edit({ attached: [text("a"), text("b")], frame: ["f"], order: ["b"] });
    expect(reorderChildren(behind, PHOTO_ID, ["a", "b"])).toBe(behind);
  });

  it("changes the children and the order, the frame's keeping their places in it", () => {
    const doc = framed();
    const next = reorderChildren(doc, PHOTO_ID, ["c", "a", "b"]);
    expect(attachedIds(next)).toEqual(["c", "a", "b"]);
    expect(orderIds(next)).toEqual(["f", "c", "g", "a", "b"]);
    expect(read(next)).toEqual(["f", "c", "g", "a", "b"]);
    expectChanges(doc, next, [...CHILDREN, ...ORDER]);
    expectSound(next);
  });

  it("changes both to what is given", () => {
    const doc = framed();
    const next = reorderChildren(doc, PHOTO_ID, ["b", "a", "c"], ["b", "f", "a", "c", "g"]);
    expect(attachedIds(next)).toEqual(["b", "a", "c"]);
    expect(read(next)).toEqual(["b", "f", "a", "c", "g"]);
    expectChanges(doc, next, [...CHILDREN, ...ORDER]);
    // The frame's layers only: the children are the list they were.
    const frameOnly = reorderChildren(doc, PHOTO_ID, ["a", "b", "c"], ["g", "a", "b", "c", "f"]);
    expectChanges(doc, frameOnly, [...PATH, ...ORDER]);
    expect(read(frameOnly)).toEqual(["g", "a", "b", "c", "f"]);
  });

  it("gives back the document when the order before is put back", () => {
    const doc = framed();
    const next = reorderChildren(doc, PHOTO_ID, ["c", "b", "a"], ["c", "g", "b", "a", "f"]);
    expect(docEquals(next, doc)).toBe(false);
    const back = reorderChildren(next, PHOTO_ID, attachedIds(doc), orderIds(doc));
    expect(docEquals(back, doc)).toBe(true);
    expect(photoOf(back).children.map((item, i) => item === photoOf(doc).children[i])).toEqual([true, true, true]);
    expect(docEquals(reorderChildren(reorderChildren(doc, PHOTO_ID, ["c", "b", "a"]), PHOTO_ID, ["a", "b", "c"]), doc)).toBe(true);
  });

  it("brings an order that was behind up to what there is", () => {
    const doc = edit({ attached: [text("a"), text("b")], frame: ["f"], order: ["gone", "b"] });
    expect(read(doc)).toEqual(["b", "a", "f"]);
    const next = reorderChildren(doc, PHOTO_ID, ["b", "a"]);
    expect(orderIds(next)).toEqual(["b", "a", "f"]);
    expect(orderIds(reorderChildren(doc, PHOTO_ID, ["a", "b"], ["f", "a", "b"]))).toEqual(["f", "a", "b"]);
  });

  it("reaches a group, and needs no order in the final form", () => {
    const doc = final();
    const next = reorderChildren(doc, "g", ["y", "x"]);
    expect(idsOf(node(next, "g").children)).toEqual(["y", "x"]);
    expect(attachedIds(reorderChildren(doc, PHOTO_ID, ["b", "a"]))).toEqual(["b", "a"]);
  });

  it("refuses what is not an order of them", () => {
    const doc = framed();
    const put = (ids, order, parent = PHOTO_ID) => () => reorderChildren(doc, parent, ids, order);
    for (const parent of ["nobody", undefined, "f", "artboard"]) expect(put([], null, parent), `${parent}`).toThrow(RangeError);
    for (const ids of [[], ["a", "b"], ["a", "b", "b"], ["a", "b", "z"], ["a", "b", "c", "f"], ["a", "b", "c", "c"]]) expect(put(ids), ids.join()).toThrow(RangeError);
    const ids = ["b", "a", "c"];
    for (const order of [[], ids, ["f", "g", ...ids, "z"], ["f", "f", ...ids], ["f", "g", "g", ...ids], ["f", "a", "g", "b", "c"]]) {
      expect(put(ids, order), order.join()).toThrow(RangeError);
    }
    expect(() => reorderChildren(final(), PHOTO_ID, ["b", "a"], ["b", "a"])).toThrow(RangeError);
    expect(() => reorderChildren(doc, "a", [], [])).toThrow(RangeError);
  });
});

// ── All of them ──────────────────────────────────────────────────────────────

// What the panels do: an array of the photo's layers and the frame's.
describe("an array of layers and the document", () => {
  function randomFrom(seed) {
    let state = seed;
    return (n) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
  }

  it.each([1, 2, 3])("stay in step through a random edit (%i)", (seed) => {
    const random = randomFrom(seed);
    let doc = framed();
    let array = read(doc);
    let count = 0;
    const onPhoto = () => array.filter((id) => !["f", "g"].includes(id));
    for (let step = 0; step < 120; step += 1) {
      const what = onPhoto().length < 2 ? 0 : random(4);
      const at = random(array.length);
      if (what === 0) {
        // Inserted anywhere, among the frame's layers too.
        count += 1;
        const id = `n${count}`;
        array = [...array.slice(0, at), id, ...array.slice(at)];
        doc = addAttached(doc, { layerId: PHOTO_ID, node: text(id), index: onPhoto().indexOf(id) });
        doc = reorderChildren(doc, PHOTO_ID, onPhoto(), array);
      } else if (what === 1) {
        const id = onPhoto()[random(onPhoto().length)];
        array = array.filter((item) => item !== id);
        doc = removeNode(doc, id);
      } else if (what === 2) {
        array = [...array.slice(at), ...array.slice(0, at)];
        doc = reorderChildren(doc, PHOTO_ID, onPhoto(), array);
      } else {
        const id = onPhoto()[random(onPhoto().length)];
        doc = setNodeFields(doc, id, { opacity: random(100) });
      }
      deepFreeze(doc);
      expect(read(doc)).toEqual(array);
      expect(attachedIds(doc)).toEqual(onPhoto());
      expect(orderIds(doc)).toEqual(array);
    }
    expectSound(doc);
  });
});
