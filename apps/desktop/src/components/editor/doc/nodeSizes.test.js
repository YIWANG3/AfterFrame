// The units of a node's sizes: as they are stored, and as they are shown.

import { describe, expect, it } from "vitest";
import { sizeWays } from "./nodeSizes";
import { geometry, margins, opened } from "./testing/edit";

// 6000 × 4000. A size on the photo is 1/1920 of its 6000 px; one on the artboard is 1/1920 of
// the short edge of what the crop keeps; one that is shown is 1/1920 of the output's width.
const waysOf = (h) => sizeWays(h.contextOf(h.live.doc));
const TURNED = { orient: { q: 1, flop: false } };
const HALF = { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 };

describe("the ways between a size as it is stored and as it is shown", () => {
  it("are none on a photo alone, whatever its margins were or will be", () => {
    const { attached } = waysOf(opened());
    expect(attached.isSame).toBe(true);
    for (const size of [0.1, 1 / 3, 90]) expect([attached.shown(size), attached.stored(size)]).toEqual([size, size]);
  });

  // [what is done, the output's width in px, the short edge of what the crop keeps]
  it.each([
    ["a crop", (h) => geometry(h, { crop: HALF }), 3000, 2000],
    ["margins", (h) => margins(h, { left: 0.25, right: 0.5 }), 6000 + 0.75 * 4000, 4000],
    ["a quarter turn", (h) => geometry(h, TURNED), 4000, 4000],
    ["all of them", (h) => {
      geometry(h, { ...TURNED, crop: HALF });
      margins(h, { left: 0.1, right: 0.1, bottom: 0.4 });
    }, 2000 + 0.2 * 2000, 2000],
    ["a photo that is straightened", (h) => geometry(h, { angle: 5, crop: HALF }), 3000, 2000],
  ])("are by the output's width: %s", (_what, change, width, short) => {
    const h = opened();
    change(h);
    const { attached, placed } = waysOf(h);
    expect(attached.isSame).toBe(false);
    expect(attached.shown(90)).toBeCloseTo((90 * 6000) / width, 9);
    expect(placed.shown(90)).toBeCloseTo((90 * short) / width, 9);
    for (const way of [attached, placed]) expect(way.stored(way.shown(90))).toBeCloseTo(90, 9);
  });

  it("have a size on the artboard shown by the photo's width also where there are no margins", () => {
    const { placed } = waysOf(opened());
    expect(placed.shown(90)).toBeCloseTo(60, 9);
    expect(placed.stored(60)).toBeCloseTo(90, 9);
    // What a node there has none of is written out as its default.
    expect(placed.isSame).toBe(false);
  });
});
