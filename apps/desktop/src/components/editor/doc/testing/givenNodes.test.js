import { describe, expect, it } from "vitest";
import { createGroup, docEquals } from "../../../../../shared/editDocument.mjs";
import { affine } from "../../../../../shared/editGeometry.mjs";
import { scaledSizes } from "../../layerSizeFields";
import { boardOf, featherOf, patchFeather, photoOf, setOcclusion } from "../commands";
import { setShown } from "../layerCommands";
import { gathered, placeIn } from "../nodeTree";
import { framed, openBoard } from "./boardEdit";
import { putNodes } from "./givenNodes";

const words = (id, more) => ({ id, type: "text", text: id, fontFamily: "Inter", fontSize: 90, ...more });
const cat = (id, more) => ({ id, type: "image", src: "/cat.png", natural: { w: 900, h: 300 }, ...more });
const wash = (id, more) => ({ id, type: "shape", mode: "solid", color: "#000000", opacity: 60, coverage: 1, ...more });
const MIDDLE = { u: 0.5, v: 0.5 };
const onPhoto = (id, more) => words(id, { anchor: MIDDLE, ...more });
const onBoard = (id, more) => words(id, { at: [0.5, 0.9], fontSize: 20, ...more });

const put = (edit, nodes, options) => edit.run((doc) => putNodes(doc, nodes, { ...edit.board.contextOf(doc), ...options }));
const idsOf = (nodes) => nodes.map(({ id }) => id);
const photoIds = ({ doc }) => idsOf(photoOf(doc).children);
const boardIds = ({ doc }) => idsOf(boardOf(doc).children).slice(1);
const nodeOf = ({ doc }, id) => placeIn(doc, id).node;
const withMargins = () => openBoard().margins({ bottom: 0.4 });
const shadowsOf = (sticker) => (({ scale: _scale, ...sizes }) => sizes)(scaledSizes(sticker, 1.5));
// Its numbers to nine digits: the same sums made in another order.
const nearly = (value) => JSON.parse(JSON.stringify(value, (_key, item) => (typeof item === "number" ? Number(item.toPrecision(9)) : item)));
const inGroup = (edit, ids, id = "pair") => edit.run((doc) => gathered(doc, ids, createGroup({ id })));

describe("the nodes a spec gives", () => {
  it("are all the user has shown, on each side in their order", () => {
    const edit = put(withMargins(), [onBoard("under"), onPhoto("a"), wash("w"), onBoard("over"), onPhoto("b")]);
    expect([photoIds(edit), boardIds(edit)]).toEqual([["a", "w", "b"], ["under", "over"]]);
    put(edit, [onPhoto("b"), onPhoto("c"), onBoard("over"), onPhoto("a"), onBoard("under")]);
    expect([photoIds(edit), boardIds(edit)]).toEqual([["b", "c", "a"], ["over", "under"]]);
    put(edit, []);
    expect([photoIds(edit), boardIds(edit)]).toEqual([[], []]);
  });

  it("are one step, and none where nothing changes", () => {
    const edit = withMargins();
    const { steps } = edit;
    const nodes = [onPhoto("a", { occlusion: 0.5 }), cat("cat", { anchor: MIDDLE, scale: 0.2 }), wash("w"), onBoard("b")];
    expect(put(edit, nodes).steps).toBe(steps + 1);
    const { doc } = edit;
    expect(put(edit, nodes).steps).toBe(steps + 1);
    expect(edit.doc).toBe(doc);
  });

  it("with `add` go over what there is, and one that is there stays in its place", () => {
    const edit = put(withMargins(), [onPhoto("a"), onPhoto("b"), onBoard("under"), onBoard("over")]);
    put(edit, [onPhoto("c"), onPhoto("a", { text: "again" }), onBoard("last"), onBoard("under", { text: "again" })], { add: true });
    expect([photoIds(edit), boardIds(edit)]).toEqual([["a", "b", "c"], ["under", "over", "last"]]);
    expect([nodeOf(edit, "a").text, nodeOf(edit, "under").text]).toEqual(["again", "again"]);
  });

  it("go to the other side where they are given for it", () => {
    const edit = put(withMargins(), [onPhoto("a"), onPhoto("b"), onBoard("c")]);
    put(edit, [onBoard("a"), onPhoto("c")], { add: true });
    expect([photoIds(edit), boardIds(edit)]).toEqual([["b", "c"], ["a"]]);
    expect(nodeOf(edit, "a")).toMatchObject({ place: expect.any(Object) });
    expect(nodeOf(edit, "a").anchor).toBeUndefined();
  });

  it("stay in the group they are in, which stays where it is and goes with the last of them", () => {
    const edit = inGroup(put(withMargins(), [onPhoto("a"), onPhoto("b"), onPhoto("c")]), ["a", "b"]);
    put(edit, [onPhoto("c"), onPhoto("b", { text: "again" }), onPhoto("a")]);
    expect(photoIds(edit)).toEqual(["pair", "c"]);
    expect(nodeOf(edit, "pair").children.map(({ text }) => text)).toEqual(["a", "again"]);
    put(edit, [onPhoto("c")]);
    expect(photoIds(edit)).toEqual(["c"]);
  });

  it("leave a template's elements and what is hidden as they are, over what they were over", () => {
    const edit = put(framed("bar-id"), [onPhoto("a"), onPhoto("hidden"), onPhoto("b"), onBoard("c"), onBoard("off")]);
    edit.run((doc) => setShown(doc, ["hidden", "off"], false));
    const { frame, hidden, off } = Object.fromEntries(["frame", "hidden", "off"].map((id) => [id, nodeOf(edit, id)]));
    put(edit, [onPhoto("b"), onPhoto("a"), onBoard("d")]);
    expect([photoIds(edit), boardIds(edit)]).toEqual([["b", "a", "hidden"], ["frame", "off", "d"]]);
    expect([nodeOf(edit, "frame"), nodeOf(edit, "hidden"), nodeOf(edit, "off")]).toEqual([frame, hidden, off]);
    for (const id of ["hidden", "off", "photo", "artboard", "frame", "frame/model"]) expect(() => put(edit, [onPhoto(id)]), id).toThrow(/is the id of something else there/);
  });

  it("have their middle where `at` says, and a picture its height, pinned to the edges it is nearest", () => {
    const edit = put(framed("bar-id"), [onBoard("text", { at: [0.8, 0.95] }), cat("cat", { at: [0.1, 0.2], height: 0.05, rotation: 30 })]);
    const { boxes, size } = edit.board.layoutOf(edit.doc);
    const middle = (id) => affine.apply(boxes[id].matrix, [0.5, 0.5]);
    for (const [id, [x, y]] of [["text", [0.8, 0.95]], ["cat", [0.1, 0.2]]]) {
      expect(middle(id)).toEqual([expect.closeTo(x * size.w, 9), expect.closeTo(y * size.h, 9)]);
    }
    expect(nodeOf(edit, "text").place).toMatchObject({ h: { edge: "right" }, v: { edge: "bottom" } });
    expect(nodeOf(edit, "cat")).toMatchObject({ height: 0.05, place: { h: { edge: "left" }, v: { edge: "top" } } });
    const place = { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.2 }, of: "parent" };
    expect(nodeOf(put(edit, [words("text", { place })]), "text").place).toEqual(place);
  });

  it("are behind the subject by their depth alone, with the depth mask while one is, as soft as it was", () => {
    const edit = put(withMargins(), [onPhoto("a", { occlusion: 0.4 }), wash("w", { occlusion: 1 }), onPhoto("b", { occlusion: 1 })]);
    expect(nodeOf(edit, "a").occlusion).toEqual({ mask: "depth", invert: false, z: 0.4 });
    expect(nodeOf(edit, "b").occlusion).toBeNull();
    expect("occlusion" in nodeOf(edit, "w")).toBe(false);
    expect(photoOf(edit.doc).masks).toHaveLength(1);
    edit.run((doc) => patchFeather(doc, 0.3));
    put(edit, [onPhoto("c", { occlusion: 0.1 })]);
    expect(featherOf(edit.doc)).toBe(0.3);
    edit.run((doc) => patchFeather(doc, 0.08));
    put(edit, [onPhoto("c")]);
    expect(photoOf(edit.doc).masks).toEqual([]);
    // As the document has it, too.
    put(edit, [onPhoto("c", { occlusion: { mask: "depth", invert: false, z: 0.2 } })]);
    expect(nodeOf(edit, "c").occlusion.z).toBe(0.2);
  });

  it("have a picture of a path or a data: URL, or beside what it was made from what is drawn of it", () => {
    const logo = { kind: "brand-logo", logoRef: { variant: "wordmark" }, bind: "driver" };
    const at = { anchor: MIDDLE, scale: 0.1 };
    const edit = put(withMargins(), [cat("file", at), cat("data", { ...at, src: "data:dot" }), cat("logo", { ...at, src: "data:canon", source: logo })]);
    expect(nodeOf(edit, "file")).toMatchObject({ source: { kind: "file", path: "/cat.png" } });
    const { source } = nodeOf(edit, "data");
    expect([source.kind, edit.blobs.get(source.sha1)]).toEqual(["blob", "data:dot"]);
    const made = nodeOf(edit, "logo");
    expect([made.source, edit.blobs.get(made.pixels.sha1)]).toEqual([logo, "data:canon"]);
    for (const id of ["file", "data", "logo"]) expect("src" in nodeOf(edit, id)).toBe(false);
    // As the document has it, too.
    const { source: file } = nodeOf(edit, "file");
    expect(nodeOf(put(edit, [cat("again", { ...at, src: undefined, source: file })]), "again").source).toEqual(file);
  });

  it("goes by what is behind it, a text on the artboard, unless it says otherwise", () => {
    const edit = put(withMargins(), [onBoard("a"), onBoard("b", { autoColor: false }), onPhoto("c")]);
    expect(["a", "b", "c"].map((id) => nodeOf(edit, id).autoColor)).toEqual([true, false, false]);
  });

  it("make the document the editor makes of the same things as its own layers", () => {
    // Of a photo three wide to two high: 1.5 R, what the sizes on the artboard are against.
    const style = { fontFamily: "Inter", fillColor: "#ffffff" };
    const own = { id: "mine", type: "text", text: "Mine", fontSize: 20, ...style, x: 0.3, y: 1.1, rotation: 10 };
    const dot = { id: "dot", type: "sticker", stickerPath: "data:dot", naturalWidth: 30, naturalHeight: 10, scale: 0.06, x: 0.9, y: 1.2 };
    const today = withMargins()
      .attach({ id: "text", type: "text", text: "Hm", fontSize: 90, ...style, x: 0.3, y: 0.4 })
      .attach({ id: "cat", type: "sticker", stickerPath: "/cat.png", naturalWidth: 900, naturalHeight: 300, scale: 0.2, rotation: -8, x: 0.7, y: 0.2, zPosition: 1 })
      .attach({ id: "wash", type: "overlay", mode: "solid", color: "#000000", opacity: 60, coverage: 1 })
      .add(own, dot)
      .run((doc) => setOcclusion(doc, "text", 0.4));
    // The artboard is the photo and 0.4 R under it.
    const at = ({ x, y }) => [x, y / 1.4];
    const now = put(withMargins(), [
      { id: "text", type: "text", text: "Hm", fontSize: 90, ...style, anchor: { u: 0.3, v: 0.4 }, occlusion: 0.4 },
      cat("cat", { scale: 0.2, rotation: -8, anchor: { u: 0.7, v: 0.2 } }),
      wash("wash"),
      { id: "mine", type: "text", text: "Mine", ...style, rotation: 10, at: at(own), ...scaledSizes(own, 1.5) },
      { id: "dot", type: "image", src: "data:dot", natural: { w: 30, h: 10 }, height: (0.06 * 1.5) / 3, at: at(dot), ...shadowsOf(dot) },
    ]);
    const parts = ({ doc, blobs }) => ({
      photo: photoOf(doc), board: boardOf(doc).children.slice(1).map((node) => (node.source ? { ...node, source: blobs.get(node.source.sha1) } : node)),
    });
    expect(nearly(parts(now))).toEqual(nearly(parts(today)));
  });

  it("throws of what is none, and puts nothing in", () => {
    const edit = withMargins();
    const { doc } = edit;
    const wrong = [
      [{ id: "a", type: "text", text: "a" }, /is nowhere/],
      [cat("a", { scale: 0.2 }), /is nowhere/],
      [onPhoto("a", { type: "sticker" }), /is of type "sticker"/],
      [{ id: "a", type: "overlay" }, /is of type "overlay"/],
      [createGroup({ id: "a" }), /is of type "group"/],
      ...["x", "y", "zPosition", "stickerPath", "naturalWidth", "naturalHeight", "sourceLabel", "tokenSource", "fromPreset"]
        .map((field) => [onPhoto("a", { [field]: 0.5 }), new RegExp(`has ${field}, which is a v1 layer's`)]),
      [cat("a", { at: [0.5, 0.5], height: 0.1, scale: 0.2 }), /has scale, which nothing on the artboard has/],
      [cat("a", { anchor: MIDDLE, scale: 0.2, height: 0.1 }), /has height, which nothing on the photo has/],
      [cat("a", { at: [0.5, 0.5] }), /has no height/],
      [cat("a", { anchor: MIDDLE }), /has no scale/],
      [cat("a", { anchor: MIDDLE, scale: 0.2, natural: undefined }), /has no natural/],
      ...[undefined, null, ""].map((src) => [cat("a", { anchor: MIDDLE, scale: 0.2, src }), /has no picture/]),
      [cat("a", { at: [0.5, 0.5], height: 0.1, src: undefined }), /has no picture/],
      [onPhoto("a", { at: [0.5, 0.5] }), /has at, which nothing on the photo has/],
      [onBoard("a", { occlusion: 0.5 }), /has an occlusion/],
      [onPhoto("a", { occlusion: 1.5 }), /occlusion of 1.5/],
      [onPhoto("a", { box: { x: 0, y: 0, w: 1, h: 1 } }), /as getState reads it/],
      [onPhoto("a", { anchor: { u: "left", v: 0.5 } }), /putLayers: \[/],
      [words(undefined, { anchor: MIDDLE }), /has no id/],
      [null, /has no id/],
    ];
    for (const [node, why] of wrong) expect(() => put(edit, [onPhoto("sound"), node]), String(why)).toThrow(why);
    expect(() => put(edit, [onPhoto("a"), onBoard("a")])).toThrow(/a is given twice/);
    expect(docEquals(edit.doc, doc)).toBe(true);
  });
});
