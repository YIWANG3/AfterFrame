// The outlines of the shapes (shapes.js), in numbers.
import { describe, expect, it } from "vitest";
import { LINE_KINDS, SHAPE_KINDS } from "../../../shared/editDocument.mjs";
import { cornerRadii, cornersOf, hasCorners, lineStrokes, lookOfKind, shapeSize, strokeOf } from "./shapes";

const KINDS = SHAPE_KINDS.filter((kind) => kind !== "wash");
const near = (points) => points.map((point) => point.map((v) => expect.closeTo(v, 9)));

describe("a new shape", () => {
  it("is as wide as it is asked for: white inside and no stroke, or a white line", () => {
    const sizes = Object.fromEntries(KINDS.map((kind) => {
      const { width, height } = lookOfKind(kind, 200);
      return [kind, [width, height]];
    }));
    expect(sizes).toEqual({
      rect: [200, 200], ellipse: [200, 200], polygon: [200, 200], star: [200, 200], triangle: [200, expect.closeTo(173.2050808, 6)],
      line: [200, undefined], arrow: [200, undefined],
    });
    for (const kind of KINDS) {
      const look = lookOfKind(kind, 200);
      if (LINE_KINDS.includes(kind)) expect(look).toMatchObject({ strokeColor: "#ffffff", strokeWidth: 6 });
      else expect(look).toMatchObject({ fillEnabled: true, fillColor: "#ffffff", strokeEnabled: false });
    }
  });

  it("has of its own what its kind has", () => {
    const own = (kind) => Object.fromEntries(Object.entries(lookOfKind(kind, 1)).filter(([key]) => ["cornerRadius", "sides", "points", "inner", "fillColor"].includes(key)));
    expect(own("rect")).toEqual({ fillColor: "#ffffff", cornerRadius: 0 });
    expect(own("ellipse")).toEqual({ fillColor: "#ffffff" });
    expect(own("polygon")).toEqual({ fillColor: "#ffffff", cornerRadius: 0, sides: 6 });
    expect(own("star")).toEqual({ fillColor: "#ffffff", cornerRadius: 0, points: 5, inner: 0.38 });
    expect(own("line")).toEqual({});
    expect(KINDS.filter((shape) => hasCorners({ shape }))).toEqual(["rect", "triangle", "polygon", "star"]);
  });
});

describe("how large a shape is", () => {
  it("is its width and height; a line is as high as its stroke, an arrow as its head", () => {
    expect(shapeSize({ type: "shape", shape: "rect", width: 30, height: 20, strokeEnabled: true, strokeWidth: 9 })).toEqual({ w: 30, h: 20 });
    expect(shapeSize({ type: "shape", shape: "line", width: 30, height: 20, strokeWidth: 4 })).toEqual({ w: 30, h: 4 });
    expect(shapeSize({ type: "shape", shape: "arrow", width: 300, strokeWidth: 4 })).toEqual({ w: 300, h: expect.closeTo(28 + 4 * Math.SQRT1_2, 9) });
    // No head is more than half as long as its line.
    expect(shapeSize({ type: "shape", shape: "arrow", width: 10, strokeWidth: 4 }).h).toBeCloseTo(10 + 4 * Math.SQRT1_2, 9);
  });

  it("of one that says nothing is none, and never less", () => {
    expect(shapeSize({ type: "shape", shape: "star" })).toEqual({ w: 0, h: 0 });
    expect(shapeSize({ type: "shape", shape: "star", width: -4, height: -2 })).toEqual({ w: 0, h: 0 });
  });

  it("a stroke is there where it is on, and always of a line", () => {
    expect(strokeOf({ type: "shape", shape: "rect", strokeWidth: 9 })).toBe(0);
    expect(strokeOf({ type: "shape", shape: "rect", strokeEnabled: true, strokeWidth: 9 })).toBe(9);
    expect(strokeOf({ type: "shape", shape: "line", strokeWidth: 9 })).toBe(9);
    expect(strokeOf({ type: "shape", shape: "line" })).toBe(6);
  });
});

describe("the corners", () => {
  it("of a rectangle and a triangle are the box's", () => {
    expect(cornersOf({ shape: "rect" }, 40, 20)).toEqual([[-20, -10], [20, -10], [20, 10], [-20, 10]]);
    expect(cornersOf({ shape: "triangle" }, 40, 20)).toEqual([[0, -10], [20, 10], [-20, 10]]);
  });

  it("of a polygon are on the ellipse in the box, the first at its top", () => {
    expect(cornersOf({ shape: "polygon", sides: 4 }, 40, 20)).toEqual(near([[0, -10], [20, 0], [0, 10], [-20, 0]]));
    expect(cornersOf({ shape: "polygon", sides: 6 }, 40, 40)).toHaveLength(6);
  });

  it("of a star are as many again further in", () => {
    const corners = cornersOf({ shape: "star", points: 5, inner: 0.5 }, 200, 200);
    expect(corners).toHaveLength(10);
    expect(corners.map(([x, y]) => Math.hypot(x, y))).toEqual(corners.map((_, i) => expect.closeTo(i % 2 ? 50 : 100, 9)));
  });

  it("are no fewer than three and no more than sixty, and as a new one's where nothing is said", () => {
    const count = (node) => cornersOf(node, 10, 10).length;
    expect([1, 3, 7.4, 60, 1000, undefined, NaN].map((sides) => count({ shape: "polygon", sides }))).toEqual([3, 3, 7, 60, 60, 6, 6]);
    expect(count({ shape: "star" })).toBe(10);
  });

  it("of an ellipse and a line there are none", () => {
    for (const shape of ["ellipse", "line", "arrow"]) expect(cornersOf({ shape }, 10, 10)).toBe(null);
  });

  it("are rounded up to where the next one's begins", () => {
    const rect = cornersOf({ shape: "rect" }, 40, 20);
    expect(cornerRadii(rect, 0)).toEqual([0, 0, 0, 0]);
    expect(cornerRadii(rect, 4)).toEqual([4, 4, 4, 4]);
    // Half the shorter side, as a pill.
    expect(cornerRadii(rect, 400)).toEqual([10, 10, 10, 10].map((v) => expect.closeTo(v, 9)));
    // A sharper corner takes less: its arc begins further along its sides.
    const [top, right, left] = cornerRadii(cornersOf({ shape: "triangle" }, 20, 100), 1000);
    expect(top).toBeLessThan(right);
    expect(right).toBeCloseTo(left, 9);
  });
});

describe("a line", () => {
  it("is all of its length, and ends square", () => {
    expect(lineStrokes({ shape: "line" }, 100, 4)).toEqual({ from: [-50, 0], to: [50, 0], head: null });
  });

  it("an arrow's tip is at its end, whatever its stroke", () => {
    for (const stroke of [2, 10]) {
      const { from, to, head } = lineStrokes({ shape: "arrow" }, 200, stroke);
      expect(from).toEqual([-100, 0]);
      // A corner of 90° sticks out by the half of the stroke times √2.
      expect(to[0] + stroke * Math.SQRT1_2).toBeCloseTo(100, 9);
      expect(head[1]).toEqual(to);
      expect(head[0]).toEqual([to[0] - 3.5 * stroke, -3.5 * stroke]);
      expect(head[2]).toEqual([to[0] - 3.5 * stroke, 3.5 * stroke]);
    }
  });
});
