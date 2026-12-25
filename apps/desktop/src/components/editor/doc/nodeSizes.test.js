// The units of a node's sizes: as they are stored, and as they are shown.

import { describe, expect, it } from "vitest";
import { sizeWays, sizesOnTarget } from "./nodeSizes";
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

  // Worked out, the output of these is a last digit wider or narrower than the photo.
  it.each([{ w: 1037, h: 1383 }, { w: 1333, h: 1777 }])("are the photo's own width on one that is turned and alone, to the bit: %o", (s1) => {
    const h = opened({ s1 });
    geometry(h, TURNED);
    const { attached, k } = waysOf(h);
    expect(k).toBe(1);
    for (const size of [0.1, 1 / 3, 90]) expect(attached.shown(size)).toBe(size * (1 / (s1.h / s1.w)));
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

  // A size is stored in a saved edit, and one that is off in its last digit is another edit.
  it("multiply by one factor after the other, in this order, to the bit", () => {
    const h = opened({ s1: { w: 1621, h: 1077 } });
    geometry(h, { ...TURNED, crop: HALF });
    margins(h, { left: 0.1, right: 0.2, bottom: 0.4 });
    const ctx = h.contextOf(h.live.doc);
    const { attached, placed, k } = sizeWays(ctx);
    const { s1, s2, s3 } = ctx.frames;
    const others = [];
    const hold = (what, is, expected) => { if (!Object.is(is, expected)) others.push([what, is, expected]); };
    for (let size = 0.1; size < 400; size *= 1.03) {
      for (const [side, way, width] of [["photo", attached, s2.w / s1.w], ["board", placed, s2.w / Math.min(s3.w, s3.h)]]) {
        hold(`${side}, shown`, way.shown(size), size * (1 / width) * k);
        hold(`${side}, stored`, way.stored(size), size * (1 / k) * width);
        const { fontSize, glowBlur } = sizesOnTarget({ type: "text", fontSize: size }, { side, frames: ctx.frames, k });
        hold(`${side}, drawn`, fontSize, size * (1 / width) * k);
        hold(`${side}, drawn, its default`, glowBlur, 24 * (1 / width) * k);
        const picture = sizesOnTarget({ type: "image", scale: size }, { side, frames: ctx.frames, k });
        hold(`${side}, a picture's width`, picture.scale, size * (1 / width) * k);
      }
    }
    expect(others).toEqual([]);
  });

  it("have a size on the artboard shown by the photo's width also where there are no margins", () => {
    const { placed } = waysOf(opened());
    expect(placed.shown(90)).toBeCloseTo(60, 9);
    expect(placed.stored(60)).toBeCloseTo(90, 9);
    // What a node there has none of is written out as its default.
    expect(placed.isSame).toBe(false);
  });
});
