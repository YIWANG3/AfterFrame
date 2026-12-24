// A crop, and what is attached to the photo, by the factors that take one picture's fractions
// to another's. (Over a RAW's renditions, with the crop held inside: state/cropGestures.test.js;
// over pictures made of the photo: photoSources.test.js.)

import { describe, expect, it } from "vitest";
import { scaledCrop, scaledOnPhoto, shapeChange } from "./carriedCrop";

const size = (width, height) => ({ width, height });

describe("how one picture lies in another", () => {
  it.each([
    ["wider into a square", size(3, 2), size(1, 1), [1, 2 / 3]],
    ["wider into an upright one", size(3, 2), size(2, 3), [1, 4 / 9]],
    ["a square into a wider one", size(1, 1), size(3, 2), [2 / 3, 1]],
    ["whatever their px", size(6048, 4032), size(100, 100), [1, 2 / 3]],
  ])("all of it, middle on middle: %s", (_, from, to, factors) => {
    const [x, y] = shapeChange(from, to, true);
    expect([x, y]).toEqual(factors.map((value) => expect.closeTo(value, 12)));
    // And the way back is the same way.
    const [u, v] = shapeChange(to, from, false);
    expect([x * u, y * v]).toEqual([expect.closeTo(1, 12), expect.closeTo(1, 12)]);
  });

  it("is nothing within half a percent", () => {
    expect(shapeChange(size(1500, 1000), size(1507, 1000), true)).toBe(null);
    expect(shapeChange(size(1507, 1000), size(1500, 1000), true)).toBe(null);
    expect(shapeChange(size(1500, 1000), size(1508, 1000), true)).not.toBe(null);
  });
});

it("scales a crop and a node about the middle, the node's sizes by the width", () => {
  expect(scaledCrop({ cx: 0.5, cy: 0.3, w: 0.4, h: 0.6 }, [1, 0.5])).toEqual({ cx: 0.5, cy: 0.4, w: 0.4, h: 0.3 });
  const node = { id: "t", type: "text", fontSize: 90, shadowBlur: 8, anchor: { u: 0.2, v: 0.9 } };
  const patch = scaledOnPhoto(node, [0.5, 1]);
  expect(patch).toMatchObject({ fontSize: 45, shadowBlur: 4, anchor: { u: 0.35, v: 0.9 } });
  expect(patch).not.toHaveProperty("id");
});
