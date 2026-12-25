import { describe, expect, it } from "vitest";
import { boardOf, photoOf } from "../commands";
import { componentFromBuiltin } from "../components";
import { blankDoc } from "../photoDoc";
import { initialSlices } from "../slices";
import { S1, geometry, margins, opened, put } from "./edit";

const words = (id, more) => ({ id, type: "text", text: id, fontFamily: "Inter", fontSize: 90, ...more });
const onPhoto = (id, more) => words(id, { anchor: { u: 0.5, v: 0.5 }, ...more });
const onBoard = (id, more) => words(id, { at: [0.5, 0.9], fontSize: 20, ...more });
const idsOf = (nodes) => nodes.map(({ id }) => id);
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

  it("may be useEditDocument's, whose document is in a ref", () => {
    const h = opened();
    const { command, contextOf, recordGeometry } = h;
    const hook = { command, contextOf, recordGeometry, editRef: { get current() { return h.live; } } };
    isOneStep(h, () => put(hook, [onPhoto("a")]));
    isOneStep(h, () => geometry(hook, { angle: 5 }));
    isOneStep(h, () => margins(hook, { top: 0.1 }));
    expect(() => put(hook, [onPhoto("a")])).toThrow(/is there already/);
  });
});
