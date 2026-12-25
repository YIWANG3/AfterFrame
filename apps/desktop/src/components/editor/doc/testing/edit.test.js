import { describe, expect, it } from "vitest";
import { FLIP_X } from "../../../../../shared/editGeometry.mjs";
import { lutOf } from "../canvasCommands";
import { boardOf, photoOf } from "../commands";
import { componentFromBuiltin } from "../components";
import { blankDoc } from "../photoDoc";
import { initialSlices } from "../slices";
import { S1, adding, atPlace, boardPoint, carryOver, copiedOf, drag, geometry, grab, having, margins, movedTo, numbersOf, onOutput, onTurned, opened, put, settingsOf, withGeometry } from "./edit";

const words = (id, more) => ({ id, type: "text", text: id, fontFamily: "Inter", fontSize: 90, ...more });
const onPhoto = (id, more) => words(id, { anchor: { u: 0.5, v: 0.5 }, ...more });
const onBoard = (id, more) => words(id, { at: [0.5, 0.9], fontSize: 20, ...more });
const idsOf = (nodes) => nodes.map(({ id }) => id);
const attachedTo = ({ doc }) => photoOf(doc).children[0];
const isOneStep = (h, make) => {
  const { length } = h.steps;
  make();
  expect(h.steps).toHaveLength(length + 1);
  expect(h.live.doc).toBe(h.steps.at(-1).doc);
};

describe("an edit for a test", () => {
  it("is a photo nothing is done to, at its first step", () => {
    const h = opened();
    expect(h.live.doc).toEqual(blankDoc({ s1: S1, source: { assetId: 1, path: "/a.jpg" } }));
    expect([h.steps.length, h.isEdited(h.live), h.problems]).toEqual([1, false, []]);
  });

  it("is of the photo, the env and the view it is given", () => {
    const slices = initialSlices({ aspectKey: "1:1" });
    const source = { assetId: 7, path: "/b.jpg" };
    let zoom = 2;
    let env = { measure: () => 1 };
    const h = opened({ s1: { w: 3000, h: 4500 }, source, slices, env: () => env, view: { get: () => ({ zoom }), set: (next) => { zoom = next.zoom; } } });
    expect(h.live.doc).toEqual(blankDoc({ s1: { w: 3000, h: 4500 }, source, slices }));
    env = { measure: () => 2 };
    expect(h.contextOf(h.live.doc).measure()).toBe(2);
    expect(zoom).toBe(2); // where the test has it, though the editor opens a photo at 1
    geometry(h, { angle: 3 });
    zoom = 3;
    h.undo();
    expect(zoom).toBe(2);
  });

  it("has nodes put over what there is, of both sides as one step", () => {
    const h = opened();
    margins(h, { bottom: 0.4 });
    isOneStep(h, () => put(h, [onPhoto("a"), onBoard("under"), onPhoto("b", { occlusion: 0.4 })]));
    isOneStep(h, () => put(h, [onBoard("over"), onPhoto("c")]));
    expect(idsOf(photoOf(h.live.doc).children)).toEqual(["a", "b", "c"]);
    expect(idsOf(boardOf(h.live.doc).children)).toEqual(["photo", "under", "over"]);
    expect(photoOf(h.live.doc).masks).toHaveLength(1);
  });

  it("takes none that is there: it only adds", () => {
    const h = opened();
    put(h, [onPhoto("a")]);
    const { doc } = h.live;
    for (const id of ["a", "photo"]) expect(() => put(h, [onPhoto("new"), onPhoto(id, { text: "again" })]), id).toThrow(/is there already/);
    expect([h.live.doc, h.steps.length]).toEqual([doc, 2]);
  });

  it("has them put another way than as a step by the command it is", () => {
    const h = opened();
    h.applyDoc(adding(h, [onPhoto("a")]));
    expect(() => h.applyDoc(adding(h, [onPhoto("a")]))).toThrow(/is there already/);
    expect([idsOf(photoOf(h.live.doc).children), h.steps.length]).toEqual([["a"], 1]);
    h.commandCoalesced("typed", adding(h, [onBoard("b")]));
    expect(h.steps).toHaveLength(1);
    isOneStep(h, () => h.flushLayerCommit());
    expect(idsOf(boardOf(h.live.doc).children)).toEqual(["photo", "b"]);
  });

  it("has another geometry, the rest of it as it was, and a camera's margins with it", () => {
    const h = opened();
    const { geometry: was } = photoOf(h.live.doc);
    isOneStep(h, () => geometry(h, { angle: 5 }));
    expect(photoOf(h.live.doc).geometry).toEqual({ ...was, angle: 5 });
    h.applyTemplate(componentFromBuiltin({ id: "camera-screen" }));
    const { pad } = boardOf(h.live.doc).size;
    isOneStep(h, () => geometry(h, { crop: { cx: 0.5, cy: 0.5, w: 0.3, h: 0.8 } }));
    expect(boardOf(h.live.doc).size.pad).not.toEqual(pad);
  });

  it("has other margins, those not given as they were", () => {
    const h = opened();
    isOneStep(h, () => margins(h, { bottom: 0.4 }));
    isOneStep(h, () => margins(h, { left: 0.1 }));
    expect(boardOf(h.live.doc).size).toEqual({ mode: "hug", target: "photo", pad: { top: 0, right: 0, bottom: 0.4, left: 0.1 }, aspect: null });
  });

  it("has its settings said without what is on it, and its geometry given live or as a step", () => {
    const h = opened();
    const { geometry: was } = photoOf(h.live.doc);
    const straightened = { angle: 5, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } };
    h.apply(withGeometry(straightened));
    expect([settingsOf(h.live).geometry, settingsOf(h.steps[0]).geometry, h.steps.length]).toEqual([{ ...was, ...straightened }, was, 1]);
    isOneStep(h, () => h.record(withGeometry({ angle: 6 })));
    const settings = settingsOf(h.live);
    put(h, [onPhoto("a"), onBoard("b")]);
    expect(settingsOf(h.live)).toEqual(settings);
    for (const make of [() => margins(h, { top: 0.1 }), () => geometry(h, { angle: 7 })]) {
      const before = settingsOf(h.live);
      make();
      expect(settingsOf(h.live)).not.toEqual(before);
    }
  });

  it("has what is dragged as far, and on the other side where that takes it: a step", () => {
    const h = opened();
    margins(h, { bottom: 0.5 });
    put(h, [onPhoto("a"), onPhoto("b")]);
    isOneStep(h, () => drag(h, ["a", "b"], { dx: 0.1, dy: 0 }));
    expect(photoOf(h.live.doc).children.map(({ anchor }) => anchor)).toEqual([1, 2].map(() => ({ u: expect.closeTo(0.6, 12), v: 0.5 })));
    isOneStep(h, () => drag(h, ["a"], { dx: 0, dy: 0.5 }));
    expect([idsOf(photoOf(h.live.doc).children), idsOf(boardOf(h.live.doc).children)]).toEqual([["b"], ["photo", "a"]]);
    expect(h.crossings.wasDragged("a")).toBe(true);
  });

  it("has what is held moved by all of the way so far, live, and by a button onto the photo only what was dragged off it", () => {
    const h = opened();
    margins(h, { bottom: 0.5 });
    put(h, [onPhoto("a"), onBoard("mine")]);
    const { steps: { length }, live: { doc } } = h;
    const moveBy = grab(h, ["a"]);
    for (const dy of [0.1, 0.5]) moveBy({ dx: 0, dy });
    expect([h.steps.length, idsOf(boardOf(h.live.doc).children)]).toEqual([length, ["photo", "a", "mine"]]);
    moveBy({ dx: 0, dy: 0 });
    expect(h.live.doc).toEqual(doc);
    drag(h, ["a"], { dx: 0, dy: 0.5 });
    for (const id of ["a", "mine"]) drag(h, [id], { dx: 0, dy: -0.5 }, { judges: "panel" });
    expect([idsOf(photoOf(h.live.doc).children), idsOf(boardOf(h.live.doc).children)]).toEqual([["a"], ["photo", "mine"]]);
  });

  it("has these of the photo and of the artboard, the rest as it was, once a command of them is run", () => {
    const h = opened();
    const { doc: before } = h.live;
    const lut = { id: "L", name: "Look", strength: 0.5 };
    isOneStep(h, () => h.record(having({ geometry: { orient: FLIP_X, angle: 5 }, lut })));
    const { geometry: was } = photoOf(before);
    expect(photoOf(h.live.doc).geometry).toEqual({ ...was, orient: FLIP_X, angle: 5 });
    expect(lutOf(photoOf(h.live.doc).adjustments)).toEqual(lut);
    expect(boardOf(h.live.doc).size).toBe(boardOf(before).size);
    const [pad, style, fill] = [{ top: 0.1, right: 0, bottom: 0.2, left: 0 }, { radius: 12, shadow: 0 }, { kind: "solid", color: "#123456" }];
    isOneStep(h, () => h.record(having({ pad, aspect: "4:5", style, fill })));
    expect(boardOf(h.live.doc)).toMatchObject({ size: { pad, aspect: "4:5" }, fill });
    expect(photoOf(h.live.doc)).toMatchObject({ style, geometry: { orient: FLIP_X, angle: 5 } });
    // What it is taken back to is the step's own: no step.
    const [{ length }, head] = [h.steps, h.live.doc];
    h.apply(having({ lut: null, pad: { ...pad, top: 0.3 } }));
    expect(h.live.doc).not.toEqual(head);
    h.record(having({ lut, pad }));
    expect([h.steps.length, boardOf(h.live.doc).size, photoOf(h.live.doc).adjustments]).toEqual([length, boardOf(head).size, photoOf(head).adjustments]);
    expect(boardOf(h.live.doc).size).toBe(boardOf(head).size);
    expect(() => having({ padding: pad })(head)).toThrow(TypeError);
  });

  it("has what is at a place of the photo as it is turned, as large as it is of its width there", () => {
    const h = opened();
    expect(atPlace(h, onPhoto("a", { scale: 0.2 }), { x: 0.3, y: 0.4 })).toEqual(onPhoto("a", { scale: 0.2, anchor: { u: 0.3, v: 0.4 } }));
    geometry(h, { orient: { q: 1, flop: false } });
    const turned = atPlace(h, onPhoto("a", { scale: 0.3 }), { x: 0.3, y: 0.4 });
    // A quarter turn clockwise: its top is what was the photo's left edge.
    expect(turned.anchor).toEqual({ u: expect.closeTo(0.4, 12), v: expect.closeTo(0.7, 12) });
    expect([turned.fontSize, turned.scale]).toEqual([90 / 1.5, expect.closeTo(0.3 / 1.5, 12)]);
  });

  it("has a place of the photo on the artboard, past its edges too, cropped and turned", () => {
    const h = opened();
    expect(boardPoint(h, { x: 0.25, y: 0.5 })).toEqual([0.25, 0.5]);
    margins(h, { bottom: 0.5 });
    expect(boardPoint(h, { x: 0.5, y: 1.25 })).toEqual([0.5, expect.closeTo(1.25 / 1.5, 12)]);
    // Half of it, from a quarter on, on its side: 2000 px wide and 6000 high of 4000 × 6000.
    geometry(h, { orient: { q: 1, flop: false }, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 1 } });
    margins(h, { bottom: 0, left: 1 });
    expect(boardPoint(h, { x: 0.25, y: 0 })).toEqual([0.5, 0]);
    expect(boardPoint(h, { x: 0, y: 1 })).toEqual([0.25, 1]);
    put(h, [onBoard("there", { at: boardPoint(h, { x: 0.125, y: 0.5 }) })]);
    const [x, y] = h.layoutOf(h.live.doc).boxes.there.quad.reduce(([a, b], [c, d]) => [a + c / 4, b + d / 4], [0, 0]);
    expect([x, y]).toEqual([expect.closeTo(0.75, 9), expect.closeTo(1.5, 9)]);
  });

  it("may be useEditDocument's, whose document is in a ref", () => {
    const h = opened();
    const { command, contextOf, recordGeometry, applyDoc, commitCurrent, crossings } = h;
    const hook = { command, contextOf, recordGeometry, applyDoc, commitCurrent, crossings, editRef: { get current() { return h.live; } } };
    isOneStep(h, () => put(hook, [onPhoto("a")]));
    isOneStep(h, () => geometry(hook, { angle: 5 }));
    isOneStep(h, () => margins(hook, { top: 0.1 }));
    isOneStep(h, () => drag(hook, ["a"], { dx: 0.1, dy: 0 }));
    expect(() => put(hook, [onPhoto("a")])).toThrow(/is there already/);
  });
});

describe("what is attached to the photo, on the photo as it is turned", () => {
  it("is where its file has it and as large, on one that is the way up it is", () => {
    const h = opened();
    put(h, [onPhoto("a", { anchor: { u: 0.3, v: 0.4 } })]);
    expect(onTurned(h, "a")).toMatchObject({ ...attachedTo(h.live), x: 0.3, y: 0.4, fontSize: 90 });
    const was = h.live.doc;
    geometry(h, { orient: { q: 1, flop: false } });
    // The top is on the right now, and the photo is as wide as it was high.
    expect(onTurned(h, "a")).toMatchObject({ x: expect.closeTo(0.6, 12), y: expect.closeTo(0.3, 12), fontSize: expect.closeTo(135, 9) });
    expect(onTurned(h, "a", was)).toMatchObject({ x: 0.3, y: 0.4, fontSize: 90 });
  });

  it("is moved to a place there, straightened too, and is as large", () => {
    const h = opened();
    put(h, [onPhoto("a")]);
    geometry(h, { orient: { q: 3, flop: true }, angle: 6, crop: { cx: 0.45, cy: 0.55, w: 0.5, h: 0.4 } });
    const { y, fontSize } = onTurned(h, "a");
    isOneStep(h, () => h.command(movedTo(h, "a", { x: 0.6 })));
    expect(onTurned(h, "a")).toMatchObject({ x: expect.closeTo(0.6, 12), y: expect.closeTo(y, 12), fontSize });
    h.command(movedTo(h, "a", { x: 0.2, y: 0.7 }));
    expect(onTurned(h, "a")).toMatchObject({ x: expect.closeTo(0.2, 12), y: expect.closeTo(0.7, 12) });
  });
});

describe("what was copied", () => {
  it("is by its numbers what it was of, on either side, and asking leaves the edit as it is", () => {
    const h = opened();
    expect(copiedOf(h)).toEqual([]);
    margins(h, { bottom: 0.4 });
    put(h, [onPhoto("a", { anchor: { u: 0.3, v: 0.4 } }), onPhoto("other"), onBoard("b")]);
    expect(onOutput(h, "b")).toEqual({ x: expect.closeTo(0.5, 12), y: expect.closeTo(0.9, 12) });
    geometry(h, { orient: { q: 1, flop: false }, angle: 4, crop: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.6 } });
    const numbers = ["a", "b"].map((id) => numbersOf(h, id));
    expect(numbers).toMatchObject([{ id: "a", side: "photo", x: expect.any(Number) }, { id: "b", side: "board", x: expect.closeTo(onOutput(h, "b").x, 12) }]);
    expect(numbers[0]).not.toHaveProperty("anchor");
    h.copyNodes(["a", "b"]);
    const { doc } = h.live;
    const { length } = h.steps;
    // The copy says every field of a text's look, these ones only some.
    expect(copiedOf(h)).toMatchObject([numbers[0], { ...numbers[1], fontSize: expect.closeTo(20, 9) }]);
    expect([h.live.doc, h.steps[h.index].doc, h.index]).toEqual([doc, doc, length - 1]);
    // They stay what was copied, wherever what they are of goes. And what is on its way stays so.
    h.applyDoc(movedTo(h, "a", { x: 0.6 }));
    const { doc: onItsWay } = h.live;
    expect(copiedOf(h)[0]).toMatchObject(numbers[0]);
    expect([h.live.doc === onItsWay, h.steps[h.index].doc === doc]).toEqual([true, true]);
    expect(numbersOf(h, "a").x).toBeCloseTo(0.6, 12);
  });
});

describe("an edit carried over to another rendition of the photo", () => {
  it("has every step's crop and what is on it over the same of the picture, and is no step", () => {
    const h = opened();
    put(h, [onPhoto("a", { anchor: { u: 0.7, v: 0.4 } })]);
    geometry(h, { crop: { cx: 0.4, cy: 0.5, w: 0.5, h: 0.6 } });
    h.applyDoc(movedTo(h, "a", { x: 0.3 }));
    carryOver(h, S1, { w: 6000, h: 6000 });
    // A square has as much again above and below it.
    const lies = (v) => expect.closeTo(0.5 + (v - 0.5) * (2 / 3), 12);
    for (const { doc } of [h.steps[2], h.live]) {
      expect(photoOf(doc).geometry.crop).toEqual({ cx: 0.4, cy: 0.5, w: 0.5, h: expect.closeTo(0.4, 12) });
    }
    expect(photoOf(h.baseline.doc).geometry.crop).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: expect.closeTo(2 / 3, 12) });
    expect(attachedTo(h.live)).toMatchObject({ anchor: { u: expect.closeTo(0.3, 12), v: lies(0.4) }, fontSize: 90 });
    expect(attachedTo(h.steps[1]).anchor).toEqual({ u: expect.closeTo(0.7, 12), v: lies(0.4) });
    expect([h.index, h.steps.length]).toEqual([2, 3]);
  });
});
