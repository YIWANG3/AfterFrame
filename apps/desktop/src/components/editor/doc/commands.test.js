import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_FEATHER, createGroup, createImageLayer, createInstance, createShapeLayer, createTextLayer, deepFreeze, docEquals, findNode, validateDoc,
} from "../../../../shared/editDocument.mjs";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { createBlobStore } from "./blobStore";
import {
  addAttached, boardOf, featherOf, mapAttached, patchBoard, patchFeather, patchPhoto, photoOf, removeNode, reorderChildren, setGeometry, setNodeFields,
  setOcclusion,
} from "./commands";
import { docFromLegacy } from "./legacy";
import { PHOTO_ID, photoDoc } from "./photoDoc";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { createTransition } from "./transition";

const S1 = { w: 6000, h: 4000 };

// ── Documents ────────────────────────────────────────────────────────────────

const anchor = (u = 0.5, v = 0.5) => ({ u, v });
const text = (id, patch) => createTextLayer({ id, text: id, fontSize: 60, anchor: anchor(), ...patch });
const picture = (id) => createImageLayer({ id, source: { kind: "file", path: `/${id}.png` }, natural: { w: 9, h: 6 }, scale: 0.2, anchor: anchor(0.2, 0.3) });
const wash = (id) => createShapeLayer({ id, mode: "solid", color: "#000000", gradient: null, edge: "bottom", coverage: 1 });
const place = { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" };
// One of the user's own on the artboard, pinned to its edges.
const placed = (id) => createTextLayer({ id, text: id, fontSize: 40, place: { ...place, v: { edge: "bottom", d: 0.05 } } });

// Frozen through and through: a command that wrote in it would throw. `own`: the ids
// of the user's own on the artboard.
function edit({ attached = [], own = [], ...options } = {}) {
  return deepFreeze(photoDoc({
    s1: S1,
    photo: { children: attached },
    artboard: { children: own.map(placed) },
    ...options,
  }));
}
// Words and a picture on the photo, a wash over it, and two lines on the artboard.
const framed = () => edit({ attached: [text("a"), picture("b"), wash("c")], own: ["f", "g"] });
// The same on the photo, `b` and `c` in groups there, one in the other.
const grouped = () => edit({ attached: [text("a"), createGroup({ id: "g1", children: [picture("b"), createGroup({ id: "g2", children: [wash("c")] })] })], own: ["f"] });
// A node on the artboard in a group.
const final = () => deepFreeze(photoDoc({
  s1: S1,
  photo: { children: [text("a"), picture("b")] },
  artboard: { children: [createGroup({ id: "g", children: [text("x", { anchor: undefined, place }), text("y", { anchor: undefined, place })] })] },
}));

// A camera's frame that shows the photo, and which the artboard hugs. `instance`: it,
// or what it is in.
const component = (format, parts) => ({ c: { name: "c", format, def: { [parts]: [] } } });
const camera = createInstance({ id: "frame", component: "c", slots: { photo: PHOTO_ID } });
const mounted = (instance = camera, others = []) => deepFreeze(photoDoc({
  s1: S1,
  photo: { children: [text("a")] },
  size: { target: "frame" },
  components: component("frame-user@1", "layers"),
  artboard: { children: [instance, ...others] },
}));
// Two photos in the cells of a collage, which hugs neither.
const cell = (id) => createImageLayer({ id, source: { kind: "source", sid: "s1" }, fit: "fill" });
function collage() {
  const doc = photoDoc({ s1: S1, components: component("collage@1", "cells") });
  const grid = createInstance({ id: "grid", component: "c", slots: { cells: { c1: "p1", c2: "p2" } } });
  const board = { ...boardOf(doc), driver: null, size: { mode: "fixed", aspect: { w: 4, h: 5 } }, children: [cell("p1"), cell("p2"), grid] };
  return deepFreeze({ ...doc, artboards: [board] });
}
// `doc` with a second artboard, which no command is for: its photo "q" and the text
// "qa" on it, and a group "qg".
function withSecond(doc) {
  const photo = createImageLayer({ id: "q", source: { kind: "source", sid: "s1" }, children: [text("qa"), text("qb")] });
  const board = { ...boardOf(doc), id: "second", driver: "q", size: { ...boardOf(doc).size, target: "q" }, children: [photo, createGroup({ id: "qg" })] };
  return deepFreeze({ ...doc, artboards: [boardOf(doc), board] });
}

const idsOf = (items) => items.map(({ id }) => id);
const attachedIds = (doc) => idsOf(photoOf(doc).children);
const ownOf = (doc) => boardOf(doc).children.filter((item) => item.id !== PHOTO_ID);
const node = (doc, id) => findNode(doc, id)?.node;
// What is on the artboard is the very nodes it was.
const expectOwnKept = (doc, next) => {
  expect(idsOf(ownOf(next))).toEqual(idsOf(ownOf(doc)));
  ownOf(doc).forEach((item, i) => expect(ownOf(next)[i]).toBe(item));
};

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

// Exactly these parts are other ones, and the rest the same objects.
function expectChanges(before, after, paths) {
  expect(changesIn(before, after).sort()).toEqual([...paths].sort());
}

function expectSound(doc) {
  expect(validateDoc(doc)).toEqual([]);
}

// ── The slots ────────────────────────────────────────────────────────────────

describe("the slots", () => {
  it("are the artboard's and its photo's", () => {
    const doc = framed();
    expect(boardOf(doc)).toBe(doc.artboards[0]);
    expect(photoOf(doc)).toBe(doc.artboards[0].children[0]);
    expect(photoOf(doc).id).toBe(PHOTO_ID);
    // By its id, wherever it is on the artboard, and whatever other photos are.
    const other = createImageLayer({ id: "photo2", source: { kind: "source", sid: "s1" }, width: 1, place });
    const under = deepFreeze({ ...doc, artboards: [{ ...boardOf(doc), children: [wash("w"), other, ...boardOf(doc).children] }] });
    expect(photoOf(under)).toBe(photoOf(doc));
    expect(patchPhoto(under, { name: "x" }).artboards[0].children).toEqual([wash("w"), other, { ...photoOf(doc), name: "x" }, ...ownOf(doc)]);
  });

  it("are not the photo's where the artboard hugs none", () => {
    const doc = collage();
    expectSound(doc);
    expect(() => photoOf(doc)).toThrow(RangeError);
    expect(() => patchPhoto(doc, { style: { radius: 2, shadow: 0 } })).toThrow(RangeError);
    expect(() => patchPhoto(doc, {})).toThrow(RangeError);
    expect(() => setGeometry(doc, { ...node(doc, "p1").geometry, angle: 1 })).toThrow(RangeError);
    // The artboard's are what they were, and so are its nodes'.
    expect(boardOf(patchBoard(doc, { fill: { kind: "solid", color: "#ffffff" } })).fill.color).toBe("#ffffff");
    expect(node(setNodeFields(doc, "p2", { name: "x" }), "p2").name).toBe("x");
  });

  it("are not what they are, nor what is in them", () => {
    const doc = framed();
    const { children } = photoOf(doc);
    for (const patch of [{ id: "z" }, { id: undefined }, { type: "text" }, { children: [] }, { children: [...children] }, { name: "x", children: undefined }]) {
      expect(() => patchPhoto(doc, patch), JSON.stringify(patch)).toThrow(RangeError);
    }
    for (const patch of [{ id: "z" }, { type: "artboard" }, { children: [] }, { children: [...boardOf(doc).children] }]) {
      expect(() => patchBoard(doc, patch), JSON.stringify(patch)).toThrow(RangeError);
    }
    expect(patchPhoto(doc, { id: PHOTO_ID, type: "image", children })).toBe(doc);
    expect(patchBoard(doc, { children: boardOf(doc).children })).toBe(doc);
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

  it("are taken away by undefined", () => {
    const doc = framed();
    expect("slices" in boardOf(patchBoard(doc, { slices: undefined }))).toBe(false);
    expect("style" in photoOf(patchPhoto(doc, { style: undefined }))).toBe(false);
  });
});

describe("the depth's softness", () => {
  const behind = { occlusion: { mask: "depth", invert: false, z: 0.4 } };
  const mask = (feather, model = null) => ({ id: "depth", kind: "depth", v: 1, feather, model });
  const masksOf = (doc) => photoOf(doc).masks;
  const withMasks = (doc, masks) => deepFreeze(patchPhoto(doc, { masks }));
  // With something behind the subject: text, a wash. Nothing on the artboard is.
  const isBehind = {
    text: () => edit({ attached: [text("a", behind), picture("b")], own: ["f"] }),
    wash: () => edit({ attached: [text("a"), { ...wash("c"), ...behind }] }),
  };

  it("is the default without a depth mask, and the mask's with one", () => {
    const doc = framed();
    expect(featherOf(doc)).toBe(DEFAULT_FEATHER);
    expect(featherOf(withMasks(doc, [{ id: "brush", kind: "brush", v: 1, feather: 0.5 }]))).toBe(DEFAULT_FEATHER);
    for (const feather of [0, 0.08, 0.3]) expect(featherOf(withMasks(doc, [mask(feather)]))).toBe(feather);
  });

  it("makes a mask where there is none, of no model", () => {
    const doc = framed();
    const soft = patchFeather(doc, 0.3);
    expect(masksOf(soft)).toEqual([mask(0.3)]);
    expectChanges(doc, soft, [...PHOTO, "artboards.artboard.children.photo.masks", "artboards.artboard.children.photo.masks.depth"]);
    expectSound(soft);
    expect(masksOf(patchFeather(doc, 0))).toEqual([mask(0)]);
  });

  it("changes nothing of a mask but that, nor any other mask", () => {
    const model = { key: "dav2", name: "V2" };
    const brush = { id: "brush", kind: "brush", v: 1 };
    const doc = withMasks(framed(), [mask(0.2, model), brush]);
    const soft = patchFeather(doc, 0.3);
    expect(masksOf(soft)).toEqual([mask(0.3, model), brush]);
    expect(masksOf(soft)[0].model).toBe(model);
    expect(masksOf(soft)[1]).toBe(brush);
    expect(masksOf(patchFeather(soft, DEFAULT_FEATHER))).toEqual([brush]);
    expect(masksOf(patchFeather(withMasks(framed(), [brush]), 0.3))).toEqual([brush, mask(0.3)]);
  });

  it("is the same document for the softness it has", () => {
    const doc = framed();
    expect(patchFeather(doc, DEFAULT_FEATHER)).toBe(doc);
    const soft = patchFeather(doc, 0.3);
    expect(patchFeather(soft, 0.3)).toBe(soft);
  });

  it("of the default is no mask, and the document there was", () => {
    const doc = framed();
    const back = patchFeather(patchFeather(doc, 0.3), DEFAULT_FEATHER);
    expect(masksOf(back)).toEqual([]);
    expect(docEquals(back, doc)).toBe(true);
  });

  it.each(Object.keys(isBehind))("has a mask whatever it is while there is something behind the subject: %s", (what) => {
    const doc = isBehind[what]();
    const masked = patchFeather(doc, DEFAULT_FEATHER);
    expect(masksOf(masked)).toEqual([mask(DEFAULT_FEATHER)]);
    expect(patchFeather(masked, DEFAULT_FEATHER)).toBe(masked);
    const soft = patchFeather(masked, 0.3);
    expect(masksOf(soft)).toEqual([mask(0.3)]);
    const back = patchFeather(soft, DEFAULT_FEATHER);
    expect(masksOf(back)).toEqual([mask(DEFAULT_FEATHER)]);
    expect(docEquals(back, masked)).toBe(true);
    expectSound(soft);
  });

  it("is the photo's in the final form too, and there is none without a photo", () => {
    const soft = patchFeather(final(), 0.3);
    expect(masksOf(soft)).toEqual([mask(0.3)]);
    expect(docEquals(patchFeather(soft, DEFAULT_FEATHER), final())).toBe(true);
    for (const ask of [featherOf, (doc) => patchFeather(doc, 0.3)]) expect(() => ask(collage())).toThrow(RangeError);
  });
});

// The panel's "behind the subject" of a node hidden from the layers' array (U2): what the
// tools do with v1's zPosition, as a command.
describe("setOcclusion", () => {
  const behind = (z) => ({ mask: "depth", invert: false, z });
  const occlusionOf = (doc, id) => node(doc, id).occlusion;
  const masksOf = (doc) => photoOf(doc).masks;

  it("puts what is attached behind the subject, with the depth mask, and in front again without it", () => {
    const doc = framed();
    for (const id of ["a", "b", "c"]) {
      const out = deepFreeze(setOcclusion(doc, id, 0.4));
      expect(occlusionOf(out, id)).toEqual(behind(0.4));
      expect(masksOf(out)).toEqual([{ id: "depth", kind: "depth", v: 1, feather: DEFAULT_FEATHER, model: null }]);
      expectSound(out);
      expect(docEquals(setOcclusion(out, id, 1), doc)).toBe(true);
    }
    expect(occlusionOf(setOcclusion(doc, "a", 0), "a")).toEqual(behind(0));
  });

  it("keeps the softness the mask has, and the mask while another is behind", () => {
    const doc = deepFreeze(patchFeather(setOcclusion(setOcclusion(framed(), "a", 0.4), "b", 0.2), 0.3));
    const out = setOcclusion(doc, "a", 1);
    expect(masksOf(out)).toEqual(masksOf(doc));
    expect(featherOf(setOcclusion(doc, "a", 0.6))).toBe(0.3);
  });

  it("is the document itself where it is there already", () => {
    const doc = deepFreeze(setOcclusion(framed(), "a", 0.4));
    expect(setOcclusion(doc, "a", 0.4)).toBe(doc);
    expect(setOcclusion(doc, "b", 1)).toBe(doc);
    expect(setOcclusion(doc, "c", 1)).toBe(doc);
  });

  it("of what is in a group on the photo is its own, and holds the mask as any other's", () => {
    const doc = grouped();
    for (const id of ["b", "c"]) {
      const out = deepFreeze(setOcclusion(doc, id, 0.4));
      expect(occlusionOf(out, id)).toEqual(behind(0.4));
      expect(masksOf(out)).toHaveLength(1);
      expectSound(out);
      // Another in front again, and a softness as it was: the mask is this one's yet.
      expect(masksOf(setOcclusion(deepFreeze(setOcclusion(out, "a", 0.2)), "a", 1))).toEqual(masksOf(out));
      expect(patchFeather(out, DEFAULT_FEATHER)).toBe(out);
      expect(docEquals(setOcclusion(out, id, 1), doc)).toBe(true);
    }
    for (const id of ["g1", "g2", "f"]) expect(() => setOcclusion(doc, id, 0.4)).toThrow(RangeError);
  });

  it("is only of what is attached to the photo, and of a place in front of or behind its subject", () => {
    const doc = framed();
    for (const id of ["f", PHOTO_ID, "nothing"]) expect(() => setOcclusion(doc, id, 0.4)).toThrow(RangeError);
    for (const z of [-0.1, 1.2, Number.NaN, "0.4", null]) expect(() => setOcclusion(doc, "a", z)).toThrow(RangeError);
  });

  describe("as today's tools write it (transition.writeLayers)", () => {
    beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
    afterAll(() => vi.unstubAllGlobals());

    const ENV = Object.freeze({ ...envOf(EXIF["Canon R5"]), version: 1 });
    const LAYERS = [
      createDefaultLayer({ id: "t", text: "t", x: 0.3, y: 0.6, fontSize: 120 }),
      createStickerLayer({ stickerPath: "/cat.png", naturalWidth: 900, naturalHeight: 600, sourceLabel: "c" }, { id: "s", x: 0.7, y: 0.4, scale: 0.2 }),
      createOverlayLayer({ id: "w", sourceLabel: "w", edge: "left", coverage: 0.4 }),
    ];

    it.each([["t"], ["s"], ["w"]])("is the same document: %s", (id) => {
      const blobs = createBlobStore();
      const T = createTransition({ s1: S1, blobs, env: () => ENV });
      const doc = deepFreeze(docFromLegacy({ editorState: BASE_STATE, layers: LAYERS }, { s1: S1, blobs, env: ENV }));
      const v1 = (from, z) => T.writeLayers(from, T.layers(from).map((layer) => (layer.id === id ? { ...layer, zPosition: z } : layer)), from);
      let mine = doc;
      let theirs = doc;
      for (const z of [0.4, 0, 0.7, 1]) {
        mine = deepFreeze(setOcclusion(mine, id, z));
        theirs = deepFreeze(v1(theirs, z));
        expect(docEquals(mine, theirs), `${id} at ${z}`).toBe(true);
      }
      expect(docEquals(mine, doc)).toBe(true);
    });
  });
});

describe("setGeometry", () => {
  const angled = { angle: 12, crop: { cx: 0.52, cy: 0.5, w: 0.6, h: 0.6 } };
  const turned = (doc, patch) => ({ ...photoOf(doc).geometry, ...patch });

  it("changes nothing for a geometry that is equal, object by object", () => {
    const doc = framed();
    const { geometry } = photoOf(doc);
    expect(setGeometry(doc, geometry)).toBe(doc);
    expect(setGeometry(doc, { ...geometry, orient: { ...geometry.orient }, crop: { ...geometry.crop } })).toBe(doc);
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
});

// ── mapAttached ──────────────────────────────────────────────────────────────

describe("mapAttached", () => {
  const movedB = (item) => (item.id === "b" ? { ...item, anchor: anchor(0.9, 0.9) } : item);

  it("makes each what it is made, and leaves the others and the order", () => {
    const doc = framed();
    const seen = [];
    const next = mapAttached(doc, (item) => {
      seen.push(item);
      return movedB(item);
    });
    expect(seen).toEqual(photoOf(doc).children);
    expect(node(next, "b").anchor).toEqual(anchor(0.9, 0.9));
    for (const id of ["a", "c"]) expect(node(next, id)).toBe(node(doc, id));
    expectOwnKept(doc, next);
    expect(photoOf(next).geometry).toBe(photoOf(doc).geometry);
    expectSound(next);
  });

  it("of nothing that is another one is the document itself", () => {
    const doc = framed();
    expect(mapAttached(doc, (item) => item)).toBe(doc);
    expect(mapAttached(doc, (item) => item, mapAttached(doc, movedB))).toBe(doc);
  });

  it("reaches into groups, and one is another only where what is in it is", () => {
    const doc = grouped();
    const seen = [];
    const next = mapAttached(doc, (item) => {
      seen.push(item.id);
      return movedB(item);
    });
    expect(seen).toEqual(["a", "b", "c"]);
    expect(node(next, "b").anchor).toEqual(anchor(0.9, 0.9));
    expect(node(next, "g1")).toEqual({ ...node(doc, "g1"), children: [node(next, "b"), node(doc, "g2")] });
    for (const id of ["a", "g2", "c"]) expect(node(next, id)).toBe(node(doc, id));
    expect(mapAttached(doc, (item) => item)).toBe(doc);
    expectSound(next);
  });

  it("shares groups with a document that has the same", () => {
    const doc = grouped();
    const made = movedB(node(doc, "b"));
    const map = (item) => (item.id === "b" ? made : item);
    const before = mapAttached(doc, map);
    const styled = patchPhoto(doc, { style: { radius: 1 } });
    expect(photoOf(mapAttached(styled, map, before)).children).toBe(photoOf(before).children);
    // One of them otherwise: the others are the same yet.
    const seenThrough = mapAttached(setNodeFields(styled, "g1", { opacity: 40 }), map, before);
    expect(node(seenThrough, "g1")).toEqual({ ...node(before, "g1"), opacity: 40 });
    expect(node(seenThrough, "g1").children).toBe(node(before, "g1").children);
    const nested = mapAttached(styled, (item) => (item.id === "b" ? movedB(item) : item), before);
    expect(node(nested, "g1")).not.toBe(node(before, "g1"));
    expect(node(nested, "g2")).toBe(node(before, "g2"));
  });

  it("shares the list with a document that has the same", () => {
    const doc = framed();
    const made = movedB(node(doc, "b"));
    const map = (item) => (item.id === "b" ? made : item);
    const before = mapAttached(doc, map);
    expect(photoOf(mapAttached(patchPhoto(doc, { style: { radius: 1 } }), map, before)).children).toBe(photoOf(before).children);
    expect(photoOf(mapAttached(doc, movedB, before)).children).not.toBe(photoOf(before).children);
  });
});

// ── addAttached ──────────────────────────────────────────────────────────────

describe("addAttached", () => {
  it.each([
    [0, ["n", "a", "b", "c"]],
    [1, ["a", "n", "b", "c"]],
    [2, ["a", "b", "n", "c"]],
    [3, ["a", "b", "c", "n"]],
    [undefined, ["a", "b", "c", "n"]],
  ])("puts a node among the children, at %s, and leaves the artboard's", (index, children) => {
    const doc = framed();
    const added = text("n");
    const next = addAttached(doc, { layerId: PHOTO_ID, node: added, index });
    expect(node(next, "n")).toBe(added);
    expect(attachedIds(next)).toEqual(children);
    expectOwnKept(doc, next);
    expectChanges(doc, next, [...CHILDREN, "artboards.artboard.children.photo.children.n"]);
    expectSound(next);
  });

  it.each([["picture", picture("n")], ["wash", wash("n")]])("puts a %s there", (type, added) => {
    const next = addAttached(framed(), { layerId: PHOTO_ID, node: added });
    expect(node(next, "n")).toBe(added);
    expectSound(next);
  });

  it("is an insertion in the array, where there is nothing on the artboard", () => {
    const given = [text("a"), picture("b"), wash("c")];
    for (let index = 0; index <= given.length; index += 1) {
      const next = addAttached(edit({ attached: given }), { layerId: PHOTO_ID, node: text("n"), index });
      const expected = ["a", "b", "c"];
      expected.splice(index, 0, "n");
      expect(attachedIds(next)).toEqual(expected);
    }
  });

  it("is the first on the photo, under what is on the artboard", () => {
    const doc = edit({ own: ["f", "g"] });
    const next = addAttached(doc, { layerId: PHOTO_ID, node: text("n") });
    expect(idsOf(boardOf(next).children)).toEqual([PHOTO_ID, "f", "g"]);
    expect(attachedIds(next)).toEqual(["n"]);
    expectOwnKept(doc, next);
  });

  it("is a node of the photo in a group too, and of another photo", () => {
    const doc = final();
    const next = addAttached(doc, { layerId: PHOTO_ID, node: text("n"), index: 1 });
    expect(attachedIds(next)).toEqual(["a", "n", "b"]);
    expectSound(next);

    const other = createImageLayer({ id: "photo2", source: { kind: "source", sid: "s1" }, width: 1, place });
    const two = deepFreeze({ ...framed(), artboards: [{ ...boardOf(framed()), children: [...boardOf(framed()).children, other] }] });
    const on = addAttached(two, { layerId: "photo2", node: text("n") });
    expect(idsOf(node(on, "photo2").children)).toEqual(["n"]);
    expect(photoOf(on)).toBe(photoOf(two));
  });

  it("refuses what cannot be", () => {
    const doc = framed();
    const on = (layerId, added, index) => () => addAttached(doc, { layerId, node: added, index });
    for (const layerId of ["nobody", undefined, "artboard", "a", "b", "f"]) expect(on(layerId, text("n")), `on ${layerId}`).toThrow(RangeError);
    for (const id of ["a", PHOTO_ID, "f", "", undefined, "constructor"]) expect(on(PHOTO_ID, { ...text("n"), id }), `called ${id}`).toThrow(RangeError);
    expect(() => addAttached(final(), { layerId: "g", node: text("n") })).toThrow(RangeError);
    const added = [
      createGroup({ id: "n" }), createGroup({ id: "n", children: [text("a")] }), createInstance({ id: "n", component: "c" }),
      createImageLayer({ id: "n", source: { kind: "file", path: "/n.png" }, anchor: anchor() }, { attached: false }),
      { ...text("n"), children: [] }, { ...text("n"), type: "artboard" }, { ...text("n"), type: undefined },
    ];
    for (const it of added) expect(on(PHOTO_ID, it), JSON.stringify(it)).toThrow(RangeError);
    for (const index of [-1, 4, 1.5, NaN, "1"]) expect(on(PHOTO_ID, text("n"), index), `at ${index}`).toThrow(RangeError);
  });

  it("refuses an id that is taken: by an instance's nodes, or on another artboard", () => {
    const doc = mounted();
    const on = (id) => () => addAttached(doc, { layerId: PHOTO_ID, node: text(id) });
    for (const id of ["frame/model", "frame/", "frame/a/b"]) expect(on(id), id).toThrow(RangeError);
    for (const id of ["frames", "frame2/model", "photo/model", "a/model", "/frame/model"]) expectSound(on(id)());
    // One in a group has them too.
    const grouped = mounted(createGroup({ id: "g", children: [camera] }));
    expect(() => addAttached(grouped, { layerId: PHOTO_ID, node: text("frame/model") })).toThrow(RangeError);
    expectSound(addAttached(grouped, { layerId: PHOTO_ID, node: text("g/model") }));
    for (const id of ["q", "qb", "qg"]) expect(() => addAttached(withSecond(framed()), { layerId: PHOTO_ID, node: text(id) }), id).toThrow(RangeError);
  });
});

// ── removeNode ───────────────────────────────────────────────────────────────

describe("removeNode", () => {
  it("takes a node from the children", () => {
    const doc = framed();
    const next = removeNode(doc, "b");
    expect(attachedIds(next)).toEqual(["a", "c"]);
    expectOwnKept(doc, next);
    expectChanges(doc, next, [...CHILDREN, "artboards.artboard.children.photo.children.b"]);
    expectSound(next);
  });

  it("takes one of the artboard's", () => {
    const doc = framed();
    const next = removeNode(doc, "f");
    expect(idsOf(boardOf(next).children)).toEqual([PHOTO_ID, "g"]);
    expect(photoOf(next)).toBe(photoOf(doc));
    expectChanges(doc, next, [...PATH, "artboards.artboard.children", "artboards.artboard.children.f"]);
    expectSound(next);
  });

  it("takes one with what is in it, wherever it is", () => {
    const doc = final();
    expect(idsOf(boardOf(removeNode(doc, "g")).children)).toEqual([PHOTO_ID]);
    const next = removeNode(doc, "x");
    expect(idsOf(node(next, "g").children)).toEqual(["y"]);
    expect(photoOf(next)).toBe(photoOf(doc));
  });

  it("takes an instance once nothing is hugged but the photo, and leaves the photo", () => {
    for (const [doc, id] of [[mounted(), "frame"], [mounted(createGroup({ id: "g", children: [camera] })), "g"]]) {
      const next = removeNode(patchBoard(doc, { size: { ...boardOf(doc).size, target: PHOTO_ID } }), id);
      expect(boardOf(next).children).toEqual([photoOf(doc)]);
      expectSound(next);
    }
    // One that is hugged by nothing, beside the one that is.
    const two = mounted(createGroup({ id: "g", children: [camera, createInstance({ id: "other", component: "c" })] }));
    expectSound(removeNode(two, "other"));
    // A size that hugs nothing has no target, whatever it was before.
    const fixed = patchBoard(collage(), { size: { ...boardOf(collage()).size, target: "grid" } });
    expect(findNode(removeNode(fixed, "grid"), "grid")).toBe(null);
  });

  it("gives back the document it was before the node was added", () => {
    const doc = framed();
    for (const index of [0, 1, 2, 3]) {
      const back = removeNode(addAttached(doc, { layerId: PHOTO_ID, node: text("n"), index }), "n");
      expect(docEquals(back, doc), `${index}`).toBe(true);
      expect(photoOf(back).children).toEqual(photoOf(doc).children);
    }
  });

  it("refuses what is not there, and the photo", () => {
    for (const id of ["nobody", undefined, "artboard", PHOTO_ID]) expect(() => removeNode(framed(), id), `${id}`).toThrow(RangeError);
  });

  it("refuses what is referred to: what is hugged, and what an instance shows", () => {
    const grouped = mounted(createGroup({ id: "g", children: [camera] }));
    const shown = deepFreeze({ ...collage(), artboards: [{ ...boardOf(collage()), children: boardOf(collage()).children.slice(1) }] });
    const asked = [[mounted(), "frame"], [mounted(), PHOTO_ID], [grouped, "frame"], [grouped, "g"], [collage(), "p1"], [collage(), "p2"], [shown, "p2"]];
    for (const [doc, id] of asked) expect(() => removeNode(doc, id), id).toThrow(RangeError);
    expect(idsOf(boardOf(removeNode(shown, "grid")).children)).toEqual(["p2"]);
    // By one in a group too.
    const wall = mounted(camera, [cell("p2"), createGroup({ id: "g", children: [createInstance({ id: "wall", component: "c", slots: { cells: { c1: "p2" } } })] })]);
    expectSound(wall);
    expect(() => removeNode(wall, "p2")).toThrow(RangeError);
    // The artboard's photo is, whatever shows it.
    expect(() => removeNode(setNodeFields(mounted(), "frame", { slots: {} }), PHOTO_ID)).toThrow(RangeError);
    // A photo in no cell is nothing to anyone.
    const emptied = setNodeFields(collage(), "grid", { slots: { cells: { c2: "p2" } } });
    expectSound(removeNode(emptied, "p1"));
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
    for (const id of ["nobody", undefined, "frame/model", "artboard"]) expect(() => setNodeFields(doc, id, { name: "x" }), `${id}`).toThrow(RangeError);
    for (const fields of [{ id: "z" }, { id: undefined }, { type: "image" }, { children: [] }]) {
      expect(() => setNodeFields(doc, "a", fields), JSON.stringify(fields)).toThrow(RangeError);
    }
    expect(() => setNodeFields(doc, PHOTO_ID, { children: [] })).toThrow(RangeError);
    expect(setNodeFields(doc, PHOTO_ID, { id: PHOTO_ID, type: "image", children: structuredClone(photoOf(doc).children) })).toBe(doc);
  });
});

// ── reorderChildren ──────────────────────────────────────────────────────────

describe("reorderChildren", () => {
  it("changes nothing when they are in this order", () => {
    const doc = framed();
    expect(reorderChildren(doc, PHOTO_ID, ["a", "b", "c"])).toBe(doc);
    expect(reorderChildren(doc, "a", [])).toBe(doc);
  });

  it("changes the children, and leaves what is on the artboard", () => {
    const doc = framed();
    const next = reorderChildren(doc, PHOTO_ID, Object.freeze(["c", "a", "b"]));
    expect(attachedIds(next)).toEqual(["c", "a", "b"]);
    expectOwnKept(doc, next);
    expectChanges(doc, next, CHILDREN);
    expectSound(next);
  });

  it("gives back the document when the order before is put back", () => {
    const doc = framed();
    const next = reorderChildren(doc, PHOTO_ID, ["c", "b", "a"]);
    expect(docEquals(next, doc)).toBe(false);
    const back = reorderChildren(next, PHOTO_ID, attachedIds(doc));
    expect(docEquals(back, doc)).toBe(true);
    expect(photoOf(back).children.map((item, i) => item === photoOf(doc).children[i])).toEqual([true, true, true]);
  });

  it("reaches a group", () => {
    const doc = final();
    const next = reorderChildren(doc, "g", ["y", "x"]);
    expect(idsOf(node(next, "g").children)).toEqual(["y", "x"]);
    expect(attachedIds(reorderChildren(doc, PHOTO_ID, ["b", "a"]))).toEqual(["b", "a"]);
  });

  it("refuses what is not an order of them", () => {
    const doc = framed();
    const put = (ids, parent = PHOTO_ID) => () => reorderChildren(doc, parent, ids);
    for (const parent of ["nobody", undefined, "artboard"]) expect(put([], parent), `${parent}`).toThrow(RangeError);
    for (const ids of [[], ["a", "b"], ["a", "b", "b"], ["a", "b", "z"], ["a", "b", "c", "f"], ["a", "b", "c", "c"]]) expect(put(ids), ids.join()).toThrow(RangeError);
    expect(() => reorderChildren(doc, "a", ["a"])).toThrow(RangeError);
  });
});

// ── All of them ──────────────────────────────────────────────────────────────

it("no command is for a node of another artboard", () => {
  const doc = withSecond(framed());
  for (const [what, command] of [
    ["addAttached", () => addAttached(doc, { layerId: "q", node: text("n") })],
    ["removeNode", () => removeNode(doc, "qa")],
    ["removeNode, of its photo", () => removeNode(doc, "q")],
    ["setNodeFields", () => setNodeFields(doc, "qa", { text: "Z" })],
    ["reorderChildren", () => reorderChildren(doc, "q", ["qb", "qa"])],
    ["reorderChildren, of none", () => reorderChildren(doc, "qg", [])],
  ]) expect(command, what).toThrow(RangeError);
  // And the first one's are there as ever, the other artboard the same object.
  for (const next of [removeNode(doc, "b"), setNodeFields(doc, "a", { text: "Z" }), reorderChildren(doc, PHOTO_ID, ["c", "b", "a"])]) {
    expect(next).not.toBe(doc);
    expect(next.artboards[1]).toBe(doc.artboards[1]);
  }
});

// What the panels do: an array of the photo's layers and the document. What is on the
// artboard is over all of them, and none of this.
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
    const first = framed();
    let doc = first;
    let array = attachedIds(doc);
    let count = 0;
    for (let step = 0; step < 120; step += 1) {
      const what = array.length < 2 ? 0 : random(4);
      const at = random(array.length + 1);
      if (what === 0) {
        count += 1;
        const id = `n${count}`;
        array = [...array.slice(0, at), id, ...array.slice(at)];
        doc = addAttached(doc, { layerId: PHOTO_ID, node: text(id), index: at });
      } else if (what === 1) {
        const id = array[random(array.length)];
        array = array.filter((item) => item !== id);
        doc = removeNode(doc, id);
      } else if (what === 2) {
        array = [...array.slice(at), ...array.slice(0, at)];
        doc = reorderChildren(doc, PHOTO_ID, array);
      } else {
        doc = setNodeFields(doc, array[random(array.length)], { opacity: random(100) });
      }
      deepFreeze(doc);
      expect(attachedIds(doc)).toEqual(array);
      expectOwnKept(first, doc);
    }
    expectSound(doc);
  });
});
