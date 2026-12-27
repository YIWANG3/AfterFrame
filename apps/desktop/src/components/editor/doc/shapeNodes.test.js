// Shapes in the document: a new one, what a gesture, a panel, the clipboard and the photo's edge
// make of one, and one in a template of the user's. What each kind is, shared/editDocument.test.mjs
// has; edits of them at random, among all else, editHistory.sequences.test.js.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createGroup, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { newGroupId } from "../textState";
import { quadOfNode } from "./boardLayers";
import { removeNode } from "./commands";
import { componentFromUserTemplate } from "./components";
import { setFields, setLook } from "./fieldCommands";
import { addPlaced, applyTemplate, detachElement, frameOf } from "./frameCommands";
import { deleteNodes } from "./layerCommands";
import { attachInMiddle, newShape } from "./newNodes";
import { gathered, leavesOn, placeIn } from "./nodeTree";
import { shownNode } from "./seenNodes";
import { convertNode } from "./sides";
import { ENV, drag, geometry, grab, margins, opened, put } from "./testing/edit";
import { EXIF, measure, stubbedDocument } from "./testing/todaysFrame";
import { userTemplateFromArtboard } from "./userTemplate";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

let h;
beforeEach(() => { h = opened(); });
const near = (v) => expect.closeTo(v, 9);
const nodeOf = (id) => placeIn(h.live.doc, id).node;
const sideOf = (id) => placeIn(h.live.doc, id).side;
const sound = () => expect(validateDoc(h.live.doc, { forWrite: true })).toEqual([]);
const shape = (kind, id, { width = 400, height, ...more } = {}) => newShape({ shape: kind, ...(height && { height }), ...more }, { id, width });
const onPhoto = (kind, id, { u = 0.5, v = 0.5, ...more } = {}) => ({ ...shape(kind, id, more), anchor: { u, v } });
const onBoard = (kind, id, at, more) => ({ ...shape(kind, id, more), at });
// Its corners on the artboard, in R, from its own top left round it, whichever side it is on or
// a template's element; and how wide and high that is.
const cornersOf = (id) => {
  const ctx = h.contextOf(h.live.doc);
  const box = ctx.layout.boxes[id];
  return box ? affine.quad(box.matrix, { x: 0, y: 0, w: 1, h: 1 }) : quadOfNode(nodeOf(id), ctx);
};
const boxOf = (id) => {
  const [a, b, c] = cornersOf(id);
  return [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1])];
};

describe("a new shape", () => {
  it("is put in the middle of the photo, sized by what is seen of it", () => {
    h.command((doc) => attachInMiddle(doc, shape("rect", "r"), h.contextOf(doc)));
    expect(nodeOf("r")).toMatchObject({ type: "shape", shape: "rect", anchor: { u: 0.5, v: 0.5 }, width: 400, height: 400, fillColor: "#ffffff" });
    sound();
    geometry(h, { crop: { cx: 0.25, cy: 0.5, w: 0.5, h: 1 } });
    h.command((doc) => attachInMiddle(doc, shape("star", "s"), h.contextOf(doc)));
    expect(nodeOf("s")).toMatchObject({ anchor: { u: near(0.25), v: near(0.5) }, width: near(200), height: near(200) });
    sound();
  });
});

describe("a shape on either side", () => {
  // A third of the photo's height below it: on the artboard, sizes are of R.
  beforeEach(() => margins(h, { bottom: 0.4 }));

  it("has a box as large as it says", () => {
    put(h, [onPhoto("rect", "a", { width: 480, height: 192 }), onBoard("ellipse", "b", [0.5, 0.9], { width: 480, height: 192 }), onBoard("line", "l", [0.2, 0.9], { width: 480, strokeWidth: 19.2 })]);
    // The photo is 1.5 R wide.
    expect(boxOf("a")).toEqual([near(0.375), near(0.15)]);
    expect(boxOf("b")).toEqual([near(0.25), near(0.1)]);
    expect(boxOf("l")).toEqual([near(0.25), near(0.01)]);
    sound();
  });

  it("is widened and heightened by a gesture, its corner across from the handle staying", () => {
    for (const thing of [onPhoto("rect", "a"), onBoard("rect", "b", [0.5, 0.9], { width: 100 })]) {
      put(h, [thing]);
      const { id } = thing;
      const before = h.layoutOf(h.live.doc);
      const corner = () => cornersOf(id)[0];
      const [left, top] = corner();
      const [w, hi] = boxOf(id);
      // Half as wide again, and three quarters as high.
      drag(h, [id], { kw: 1.5, kh: 0.75, dx: (0.25 * w) / before.size.w, dy: (-0.125 * hi) / before.size.h });
      expect(boxOf(id)).toEqual([near(1.5 * w), near(0.75 * hi)]);
      expect(corner()).toEqual([near(left), near(top)]);
      expect(sideOf(id)).toBe(id === "a" ? "photo" : "board");
      // Its look is as it was: that is what a corner of several takes along.
      expect(nodeOf(id)).toMatchObject({ width: near(1.5 * thing.width), height: near(0.75 * thing.height), strokeWidth: thing.strokeWidth, cornerRadius: 0 });
      h.undo();
      expect(boxOf(id)).toEqual([near(w), near(hi)]);
      h.redo();
      sound();
    }
  });

  it("scales as a text does, with its stroke and its corners where the look goes with it", () => {
    put(h, [onPhoto("rect", "a", { cornerRadius: 20, strokeWidth: 10 }), onPhoto("arrow", "l", { strokeWidth: 10 })]);
    drag(h, ["a", "l"], { k: 2, effects: true });
    expect(nodeOf("a")).toMatchObject({ width: 800, height: 800, cornerRadius: 40, strokeWidth: 20 });
    expect(nodeOf("l")).toMatchObject({ width: 800, strokeWidth: 20 });
    expect(nodeOf("l")).not.toHaveProperty("height");
    drag(h, ["a"], { k: 0.5 });
    expect(nodeOf("a")).toMatchObject({ width: 400, height: 400, cornerRadius: 40, strokeWidth: 20 });
  });

  it("goes off the photo into the margin as large as it is, and back", () => {
    put(h, [onPhoto("star", "s", { v: 0.8, width: 240, cornerRadius: 12 })]);
    const [w, hi] = boxOf("s");
    const { size } = h.layoutOf(h.live.doc);
    const by = grab(h, ["s"]);
    by({ dy: 0.4 / size.h });
    expect(sideOf("s")).toBe("board");
    // R is two thirds of the photo's width.
    expect(nodeOf("s")).toMatchObject({ width: near(360), height: near(360), cornerRadius: near(18), points: 5, inner: 0.38 });
    expect(boxOf("s")).toEqual([near(w), near(hi)]);
    expect(nodeOf("s")).not.toHaveProperty("anchor");
    by({ dy: 0 });
    h.commitCurrent();
    expect(sideOf("s")).toBe("photo");
    expect(nodeOf("s")).toMatchObject({ width: 240, height: 240, cornerRadius: 12, anchor: { u: 0.5, v: 0.8 } });
    sound();
  });

  it("is the same there and back by way of either side", () => {
    put(h, [{ ...onPhoto("triangle", "t", { u: 0.3, v: 0.4, width: 300, rotation: 20 }), occlusion: 0.4 }]);
    const ctxOf = (doc) => ({ ...h.contextOf(doc), env: ENV });
    const { node: beside } = convertNode(nodeOf("t"), "board", ctxOf(h.live.doc));
    expect(beside).toMatchObject({ type: "shape", shape: "triangle", rotation: 20, width: near(450) });
    const was = cornersOf("t");
    h.command((doc) => addPlaced(removeNode(doc, "t"), beside));
    sound();
    expect(cornersOf("t")).toEqual(was.map((corner) => corner.map(near)));
    const { node: back } = convertNode(beside, "photo", ctxOf(h.live.doc));
    // In front of the subject again: nothing beside the photo is behind it.
    expect(back).toMatchObject({ width: near(300), anchor: { u: near(0.3), v: near(0.4) }, occlusion: null });
  });
});

describe("what a panel writes of a shape", () => {
  beforeEach(() => margins(h, { bottom: 0.4 }));
  const write = (id, how, patch) => h.command((doc, { head }) => how(doc, id, patch, { ctx: { ...h.contextOf(doc), env: ENV, layoutOf: h.layoutOf }, head }));

  it("is what it is, its colour no text's", () => {
    put(h, [onPhoto("star", "s"), onBoard("polygon", "p", [0.5, 0.9], { width: 100 })]);
    for (const id of ["s", "p"]) {
      write(id, setFields, { fillColor: "#ff0000", points: 7, sides: 7, opacity: 40 });
      expect(nodeOf(id)).toMatchObject({ fillColor: "#ff0000", points: 7, sides: 7, opacity: 40 });
      expect(nodeOf(id)).not.toHaveProperty("autoColor");
    }
    sound();
  });

  it("a size it shows is stored in the unit of its side", () => {
    put(h, [onPhoto("rect", "a"), onBoard("rect", "b", [0.5, 0.9], { width: 100 })]);
    for (const id of ["a", "b"]) {
      write(id, setLook, { cornerRadius: 10, width: 300 });
      const shown = shownNode(h.live.doc, id, { ...h.contextOf(h.live.doc), env: ENV, layoutOf: h.layoutOf });
      expect(shown).toMatchObject({ cornerRadius: near(10), width: near(300) });
      // As wide there, and in R half as many again.
      expect(nodeOf(id).width).toBeCloseTo(id === "a" ? 300 : 450, 9);
      expect(boxOf(id)[0]).toBeCloseTo((1.5 * 300) / 1920, 9);
    }
  });

  it("a line on the artboard whose stroke is wider stays where its middle was", () => {
    put(h, [onBoard("line", "l", [0.3, 0.9], { width: 300 })]);
    const middle = () => {
      const [a, , c] = cornersOf("l");
      return [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
    };
    const was = middle();
    write("l", setFields, { strokeWidth: 60 });
    expect(middle()).toEqual(was.map(near));
    expect(boxOf("l")[1]).toBeCloseTo(60 / 1920, 9);
  });
});

describe("a shape among others", () => {
  it("is copied with all it has", () => {
    put(h, [onPhoto("star", "s", { points: 8, inner: 0.7, cornerRadius: 5, strokeEnabled: true, shadow: true })]);
    h.copyNodes(["s"]);
    h.paste({ idOf: ({ id }) => `${id}-2`, groupIdOf: newGroupId });
    const { id: _id, anchor, ...of } = nodeOf("s-2");
    const { id: _own, anchor: _was, ...own } = nodeOf("s");
    expect(of).toEqual(own);
    expect(anchor).toEqual({ u: near(0.52), v: near(0.52) });
    sound();
  });

  it("is grouped with a text, moved in the group, and deleted", () => {
    put(h, [onPhoto("rect", "r"), { id: "t", type: "text", text: "On it", fontSize: 40, anchor: { u: 0.5, v: 0.5 } }]);
    h.command((doc) => gathered(doc, ["r", "t"], createGroup({ id: "g" })));
    sound();
    drag(h, ["g"], { dx: 0.1 });
    expect([nodeOf("r").anchor.u, nodeOf("t").anchor.u]).toEqual([near(0.6), near(0.6)]);
    h.command((doc) => deleteNodes(doc, ["r"]));
    expect(leavesOn(h.live.doc, "photo").map(({ id }) => id)).toEqual(["t"]);
  });
});

describe("a shape in a template of the user's", () => {
  it("is where it was and as large, whatever the photo is, and can be taken out of the frame", () => {
    margins(h, { bottom: 0.4 });
    put(h, [
      onBoard("star", "s", [0.8, 0.9], { width: 120, points: 8, cornerRadius: 6, rotation: 15, strokeEnabled: true, strokeWidth: 9 }),
      onBoard("arrow", "a", [0.2, 0.9], { width: 300, strokeWidth: 12 }),
      onPhoto("rect", "mine"),
    ]);
    const layout = h.layoutOf(h.live.doc);
    const { template, leftOnPhoto } = userTemplateFromArtboard(h.live.doc, layout, { id: "user:1", name: "Mine", measure, exif: EXIF["Canon R5"], stickers: [] });
    expect(leftOnPhoto).toBe(1);
    expect(template.layers).toMatchObject([
      { type: "shape", shape: "star", points: 8, sizeS: { width: near(120 / 1920), height: near(120 / 1920), cornerRadius: near(6 / 1920), strokeWidth: near(9 / 1920) } },
      { type: "shape", shape: "arrow", sizeS: { width: near(300 / 1920), strokeWidth: near(12 / 1920) } },
    ]);
    // By way of the file it is saved in.
    const component = componentFromUserTemplate(JSON.parse(JSON.stringify(template)));

    for (const s1 of [{ w: 6000, h: 4000 }, { w: 3000, h: 4500 }]) {
      h = opened({ s1 });
      h.command((doc) => applyTemplate(doc, component, { exif: EXIF["Canon R5"] }));
      sound();
      const layoutNow = h.layoutOf(h.live.doc);
      const parts = layoutNow.resolved[frameOf(h.live.doc).id];
      expect(parts.map(({ type, shape: kind, points, rotation }) => [type, kind, points, rotation])).toEqual([["shape", "star", 8, 15], ["shape", "arrow", undefined, 0]]);
      const [star, arrow] = parts.map(({ id }) => boxOf(id));
      expect(star).toEqual([near(120 / 1920), near(120 / 1920)]);
      expect(arrow[0]).toBeCloseTo(300 / 1920, 9);

      const { matrix } = layoutNow.boxes[parts[0].id];
      h.command((doc) => detachElement(doc, parts[0].element, { env: ENV, seen: layoutNow, id: "mine" }));
      sound();
      expect(nodeOf("mine")).toMatchObject({ type: "shape", shape: "star", points: 8, width: near(120), height: near(120), cornerRadius: near(6), rotation: 15 });
      expect(h.layoutOf(h.live.doc).boxes.mine.matrix).toEqual(matrix.map(near));
    }
  });
});
