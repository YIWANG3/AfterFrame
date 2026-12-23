// Aligning and distributing by the edges of what is selected: by how much each moves.

import { describe, expect, it } from "vitest";
import { aligned } from "./textAlign";

const item = (id, x, y, w, h) => ({ id, box: { x, y, w, h } });
// Three of different sizes, not in the order they are across; they span 0.1 to 0.9 across and
// 0.1 to 0.8 down.
const ITEMS = [item("b", 0.4, 0.1, 0.1, 0.2), item("a", 0.1, 0.5, 0.2, 0.3), item("c", 0.5, 0.3, 0.4, 0.1)];

// Where each one's box starts once it has moved, across and down.
const after = (items, how) => {
  const moves = aligned(items, how);
  return Object.fromEntries(items.map(({ id, box }) => [id, [box.x + (moves[id]?.dx ?? 0), box.y + (moves[id]?.dy ?? 0)].map((n) => Number(n.toFixed(9)))]));
};

describe("aligned", () => {
  // By hand, from the edges they span; a middle is that of each box, whatever its size.
  it.each([
    ["left", { b: [0.1, 0.1], a: [0.1, 0.5], c: [0.1, 0.3] }],
    ["centerH", { b: [0.45, 0.1], a: [0.4, 0.5], c: [0.3, 0.3] }],
    ["right", { b: [0.8, 0.1], a: [0.7, 0.5], c: [0.5, 0.3] }],
    ["top", { b: [0.4, 0.1], a: [0.1, 0.1], c: [0.5, 0.1] }],
    ["centerV", { b: [0.4, 0.35], a: [0.1, 0.3], c: [0.5, 0.4] }],
    ["bottom", { b: [0.4, 0.6], a: [0.1, 0.5], c: [0.5, 0.7] }],
  ])("%s puts each one's own edge or middle on that of all of them", (how, to) => {
    expect(after(ITEMS, how)).toEqual(to);
  });

  it("gives only those that move, along the one axis; none once they are there", () => {
    expect(aligned(ITEMS, "left")).toEqual({ b: { dx: expect.closeTo(-0.3), dy: 0 }, c: { dx: expect.closeTo(-0.4), dy: 0 } });
    expect(Object.keys(aligned(ITEMS, "bottom")).sort()).toEqual(["b", "c"]);
    for (const how of ["left", "centerH", "right", "top", "centerV", "bottom", "distributeH", "distributeV"]) {
      const to = after(ITEMS, how);
      const there = ITEMS.map(({ id, box }) => ({ id, box: { ...box, x: to[id][0], y: to[id][1] } }));
      expect(aligned(there, how), how).toEqual({});
    }
  });

  it("distributes them with the same gap between any two, the first and the last where they are", () => {
    // 0.8 across less 0.7 of boxes; 0.7 down less 0.6.
    expect(after(ITEMS, "distributeH")).toEqual({ a: [0.1, 0.5], b: [0.35, 0.1], c: [0.5, 0.3] });
    expect(after(ITEMS, "distributeV")).toEqual({ b: [0.4, 0.1], c: [0.5, 0.35], a: [0.1, 0.5] });
    // No room between them: they lie over one another by the same.
    const wide = [item("a", 0, 0, 0.4, 0.1), item("b", 0.5, 0, 0.4, 0.1), item("c", 0.6, 0, 0.4, 0.1)];
    expect(after(wide, "distributeH")).toEqual({ a: [0, 0], b: [0.3, 0], c: [0.6, 0] });
  });

  it("distributes no fewer than three", () => {
    for (const how of ["distributeH", "distributeV"]) expect(aligned(ITEMS.slice(0, 2), how), how).toEqual({});
  });
});
