// The photo of a thumbnail: 260 px wide, as tall as the photo is for it, drawn whole once.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THUMB_WIDTH, thumbPhoto } from "./thumbPhoto";

let drawn;
beforeEach(() => {
  drawn = [];
  vi.stubGlobal("document", {
    createElement: () => {
      const ctx = { drawImage: (...args) => drawn.push(args) };
      return { getContext: () => ctx, ctx };
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("a thumbnail's photo", () => {
  it("is the content at 260 px wide, drawn whole and smoothed well", () => {
    const content = { width: 6000, height: 4000 };
    const small = thumbPhoto(content);
    expect([THUMB_WIDTH, small.width, small.height]).toEqual([260, 260, 173]);
    expect(small.ctx.imageSmoothingQuality).toBe("high");
    expect(drawn).toEqual([[content, 0, 0, 260, 173]]);
  });

  it("is a pixel tall at the least", () => {
    expect(thumbPhoto({ width: 60000, height: 10 }).height).toBe(1);
  });
});
