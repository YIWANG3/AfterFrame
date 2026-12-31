// How a shape is put on a canvas (drawShape.js): straight on it where one paint does, by way of
// one of its own where two would show through each other. What its outline is, shapes.test.js has.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lookOfKind } from "../shapes";
import { drawShape, shapeBox, shapeReach } from "./drawShape";
import { recorder } from "./testing/recordingContext";

let rec;
let ctx;
beforeEach(() => {
  rec = recorder();
  vi.stubGlobal("document", rec.document);
  const canvas = rec.document.createElement("canvas");
  Object.assign(canvas, { width: 960, height: 640 });
  ctx = canvas.getContext("2d");
  rec.log.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

const shape = (kind, more) => ({ type: "shape", ...lookOfKind(kind, 200), shape: kind, ...more });
const STROKE = { strokeEnabled: true, strokeWidth: 10, strokeColor: "#ff0000" };
const SHADOW = { shadow: true, shadowX: 0, shadowY: 8, shadowBlur: 20 };
// Drawn on a target 960 wide, at its middle: half the sizes. → what was called on the target, by name.
function drawn(layer) {
  const box = drawShape(ctx, layer, 960, 480, 320);
  const calls = rec.log.filter(([on]) => on === "c0.ctx").map(([, name, ...args]) => [name, ...args]);
  return { box, calls, names: calls.map(([name]) => name), of: (name) => calls.filter(([called]) => called === name).map(([, ...args]) => args), canvases: new Set(rec.log.map(([on]) => on.split(".")[0])).size };
}

describe("where a shape is", () => {
  it("is its box, before it is turned", () => {
    expect(shapeBox(shape("rect", { height: 100 }), 960)).toEqual({ x: -50, y: -25, width: 100, height: 50 });
    expect(drawn(shape("rect", { height: 100, rotation: 30 })).box).toEqual({ x: 430, y: 295, width: 100, height: 50 });
  });

  it("reaches as far as it is turned, and its shadow with it", () => {
    const upright = shapeReach(shape("rect", { height: 100, rotation: 90 }), 960, 480, 320);
    expect(upright).toEqual({ x: expect.closeTo(454, 6), y: expect.closeTo(269, 6), width: expect.closeTo(52, 6), height: expect.closeTo(102, 6) });
    expect(shapeReach(shape("rect", { height: 100, rotation: 90, ...SHADOW }), 960, 480, 320).width).toBeGreaterThan(upright.width + 40);
  });
});

describe("a shape is drawn", () => {
  it.each(["rect", "ellipse", "triangle", "polygon", "star"])("filled, straight on the target: %s", (kind) => {
    const { names, of, canvases } = drawn(shape(kind));
    expect(canvases).toBe(1);
    expect([of("fill").length, of("stroke").length, of("fillStyle")]).toEqual([1, 0, [["rgba(255,255,255,1)"]]]);
    expect(names.filter((name) => name === "ellipse")).toHaveLength(kind === "ellipse" ? 1 : 0);
    expect(names.includes("arcTo")).toBe(false);
  });

  it("stroked alone inside its outline: twice as wide, cut to it", () => {
    const { names, of, canvases } = drawn(shape("ellipse", { ...STROKE, fillEnabled: false }));
    expect(canvases).toBe(1);
    expect(of("lineWidth")).toEqual([[10]]);
    expect(names.indexOf("clip")).toBeLessThan(names.indexOf("stroke"));
    expect(of("fill")).toEqual([]);
  });

  it("filled and stroked on a canvas of its own, for no fill to show past the stroke", () => {
    const { of, canvases } = drawn(shape("rect", STROKE));
    expect(canvases).toBe(2);
    expect([of("drawImage").length, of("fill").length, of("stroke").length]).toEqual([1, 0, 0]);
    expect(rec.log.filter(([on, name]) => on === "c1.ctx" && name === "globalCompositeOperation").map(([, , value]) => value)).toEqual(["destination-in"]);
  });

  it("with round corners as far as they go", () => {
    expect(drawn(shape("rect", { cornerRadius: 20 })).of("arcTo").map((args) => args.at(-1))).toEqual([10, 10, 10, 10]);
  });

  it("a line and an arrow, one stroke each", () => {
    const { of, names, canvases } = drawn(shape("line", { strokeWidth: 10 }));
    expect([of("moveTo"), of("lineTo"), of("lineWidth"), of("strokeStyle"), canvases]).toEqual([[[-50, 0]], [[50, 0]], [[5]], [["rgba(255,255,255,1)"]], 1]);
    expect(names).not.toContain("fill");
    rec.log.length = 0;
    const arrow = drawn(shape("arrow", { strokeWidth: 10 }));
    expect([arrow.of("moveTo").length, arrow.of("lineTo").length, arrow.of("stroke").length]).toEqual([2, 3, 1]);
  });

  it("turned about its middle", () => {
    const { of } = drawn(shape("rect", { rotation: 90 }));
    expect([of("translate"), of("rotate")]).toEqual([[[480, 320]], [[Math.PI / 2]]]);
  });

  it("faint, all of it at once: two paints by way of a canvas", () => {
    expect(drawn(shape("rect", { opacity: 50 })).of("globalAlpha")).toEqual([[0.5]]);
    rec.log.length = 0;
    const { of } = drawn(shape("rect", { ...STROKE, opacity: 50 }));
    expect([of("globalAlpha"), of("drawImage").length]).toEqual([[[0.5]], 1]);
  });

  it("with a gradient over its box", () => {
    drawn(shape("rect", { fillMode: "gradient", gradientFrom: "#ff0000", gradientTo: "#0000ff", gradientAngle: 90 }));
    expect(rec.log.filter(([, name]) => name === "createLinearGradient")).toHaveLength(1);
    expect(rec.log.filter(([, name]) => name === "addColorStop").map((entry) => entry.slice(2))).toEqual([[0, "rgba(255,0,0,1)"], [1, "rgba(0,0,255,1)"]]);
  });

  it("with a gradient whose colours were saved in three digits", () => {
    drawn(shape("rect", { fillMode: "gradient", gradientFrom: "#fff", gradientTo: "#f00", gradientAngle: 90 }));
    expect(rec.log.filter(([, name]) => name === "addColorStop").map((entry) => entry.slice(2))).toEqual([[0, "rgba(255,255,255,1)"], [1, "rgba(255,0,0,1)"]]);
  });
});

describe("a shape's shadow", () => {
  it("falls from all of it, blurred and moved as on this target", () => {
    const { of } = drawn(shape("star", { ...SHADOW, ...STROKE }));
    expect(of("drawImage")).toHaveLength(1);
    expect([of("shadowOffsetX"), of("shadowOffsetY")]).toEqual([[[expect.closeTo(0, 9)]], [[4]]]);
    expect(of("shadowBlur")[0][0]).toBeGreaterThan(0);
  });

  it("turns with it", () => {
    const { of } = drawn(shape("rect", { ...SHADOW, rotation: 90 }));
    expect([of("shadowOffsetX"), of("shadowOffsetY")]).toEqual([[[expect.closeTo(-4, 9)]], [[expect.closeTo(0, 9)]]]);
  });

  it("is not seen through a faint one: both are drawn first, and are as faint as it", () => {
    const { of, canvases } = drawn(shape("rect", { ...SHADOW, opacity: 40 }));
    expect([of("globalAlpha"), of("shadowBlur"), canvases]).toEqual([[[0.4]], [], 3]);
  });
});

describe("a shape is not drawn", () => {
  it.each([
    ["of no size", { width: 0 }], ["seen through", { opacity: 0 }], ["neither filled nor stroked", { fillEnabled: false }],
  ])("%s", (_what, more) => {
    expect(drawn(shape("rect", more)).calls).toEqual([]);
  });

  it("wholly past the target, where it takes a canvas", () => {
    drawShape(ctx, shape("rect", STROKE), 960, -400, 320);
    expect(rec.log).toEqual([]);
  });
});
