import { describe, expect, it } from "vitest";
import { boxAbout, nodeSize, pinsAt, placedCentre } from "./boxes";

describe("pins", () => {
  const parent = { x: 0.3, y: -0.2, w: 1.5, h: 1.1 };
  const size = { w: 0.4, h: 0.1 };

  it("keep a node where it is, whichever edges it is nearest", () => {
    for (const rotation of [0, 30, 90, -45]) {
      for (const at of [{ x: 0.6, y: 0 }, { x: 1.05, y: 0.35 }, { x: 1.7, y: 0.8 }, { x: 0, y: 2 }]) {
        const place = pinsAt(at, size, rotation, parent);
        expect(place.of).toBe("parent");
        const back = placedCentre({ place, rotation }, size, parent);
        expect(back.x).toBeCloseTo(at.x, 12);
        expect(back.y).toBeCloseTo(at.y, 12);
      }
    }
  });

  it("are to the nearest edge of what it is in, by the box it turns in", () => {
    expect(pinsAt({ x: 0.6, y: 0.7 }, size, 0, parent)).toEqual({ h: { edge: "left", d: expect.closeTo(0.1, 12) }, v: { edge: "bottom", d: expect.closeTo(0.15, 12) }, of: "parent" });
    expect(pinsAt({ x: 1.05, y: 0.35 }, size, 0, parent)).toEqual({ h: { edge: "center", d: expect.closeTo(0, 12) }, v: { edge: "center", d: expect.closeTo(0, 12) }, of: "parent" });
    expect(pinsAt({ x: 1.6, y: -0.1 }, size, 90, parent)).toEqual({ h: { edge: "right", d: expect.closeTo(0.15, 12) }, v: { edge: "top", d: expect.closeTo(-0.1, 12) }, of: "parent" });
  });
});

describe("a box", () => {
  it("is as big as its node, turned about its centre", () => {
    const { w, h } = nodeSize({ type: "image", height: 0.2 }, { aspect: 1.5 });
    expect([w, h]).toEqual([expect.closeTo(0.3, 12), expect.closeTo(0.2, 12)]);
    const { quad } = boxAbout({ x: 1, y: 2 }, { w, h }, 90);
    expect(quad.map(([x, y]) => [x, y].map((value) => Number(value.toFixed(9))))).toEqual([[1.1, 1.85], [1.1, 2.15], [0.9, 2.15], [0.9, 1.85]]);
  });
});
