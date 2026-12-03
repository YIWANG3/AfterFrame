import { describe, expect, it } from "vitest";
import { artboardBacking, artboardKeys } from "./artboardBacking";

// A 3:2 photo in margins: 60 px at the sides and above, 180 below, on screen.
const view = (scale = 1, x = 40, y = 25) => {
  const at = (rect) => ({ x: rect.x * scale + x, y: rect.y * scale + y, width: rect.width * scale, height: rect.height * scale });
  return { rect: at({ x: 0, y: 0, width: 1020, height: 880 }), contentRect: at({ x: 60, y: 60, width: 900, height: 600 }) };
};

describe("artboardBacking", () => {
  it("has the screen's pixels, and the photo where it is on screen", () => {
    expect(artboardBacking({ ...view(), dpr: 2 })).toEqual({
      W: 2040, H: 1760, content: { x: 120, y: 120, width: 1800, height: 1200 },
    });
    expect(artboardBacking(view())).toMatchObject({ W: 1020, H: 880 });
  });

  it("is whole pixels, and the photo goes by them: stretched over the artboard it is in its place", () => {
    for (const scale of [0.3371, 0.777, 1.0049, 1.61]) {
      const { rect, contentRect } = view(scale, 13.7, -8.1);
      for (const dpr of [1, 1.1, 1.5, 2]) {
        const { W, H, content } = artboardBacking({ rect, contentRect, dpr });
        expect([W, H].every((side) => Number.isInteger(side))).toBe(true);
        expect(Math.abs(W - rect.width * dpr)).toBeLessThanOrEqual(0.5);
        const onScreen = {
          x: rect.x + (content.x * rect.width) / W, y: rect.y + (content.y * rect.height) / H,
          width: (content.width * rect.width) / W, height: (content.height * rect.height) / H,
        };
        for (const key of ["x", "y", "width", "height"]) expect(onScreen[key]).toBeCloseTo(contentRect[key], 9);
      }
    }
  });

  it("stops at 4096 px on an edge and 16 megapixels, and keeps the shape", () => {
    for (const { rect, contentRect } of [
      view(6), view(40),
      { rect: { x: 0, y: 0, width: 9000, height: 400 }, contentRect: { x: 100, y: 100, width: 8800, height: 200 } },
      { rect: { x: 0, y: 0, width: 300, height: 7000 }, contentRect: { x: 10, y: 10, width: 280, height: 6900 } },
    ]) {
      const { W, H, content } = artboardBacking({ rect, contentRect, dpr: 2 });
      expect(Math.max(W, H)).toBeLessThanOrEqual(4096);
      expect(W * H).toBeLessThanOrEqual(16e6 * 1.001);
      expect(W / H / (rect.width / rect.height)).toBeCloseTo(1, 2);
      expect(content.width / W).toBeCloseTo(contentRect.width / rect.width, 9);
      expect(content.height / H).toBeCloseTo(contentRect.height / rect.height, 9);
    }
    // Both limits are met: a square by its pixels, a strip by its edge.
    const square = { rect: { x: 0, y: 0, width: 5000, height: 5000 }, contentRect: { x: 0, y: 0, width: 5000, height: 5000 } };
    expect(artboardBacking(square)).toMatchObject({ W: 4000, H: 4000 });
    expect(artboardBacking({ rect: { ...square.rect, height: 1000 }, contentRect: square.contentRect }).W).toBe(4096);
    expect(artboardBacking({ ...square, maxEdge: 1000 })).toMatchObject({ W: 1000, H: 1000 });
  });

  it("is never empty", () => {
    const speck = { x: 0, y: 0, width: 0.1, height: 0.1 };
    expect(artboardBacking({ rect: speck, contentRect: speck })).toMatchObject({ W: 1, H: 1 });
  });
});

describe("artboardKeys", () => {
  const keysOf = (patch = {}) => {
    const { rect, contentRect } = patch.view || view();
    return artboardKeys({
      rect, contentRect, backing: artboardBacking({ rect, contentRect, dpr: 2 }),
      plainKey: "photo", bg: { mode: "blur", blur: 40 }, photoStyle: { radius: 10, shadow: 20 }, mockup: { id: "camera", fit: "contain" },
      ...patch,
    });
  };

  it("a pan changes neither", () => {
    for (const [x, y] of [[0, 0], [-812.4, 377.9], [40.25, 25.125]]) expect(keysOf({ view: view(1, x, y) })).toEqual(keysOf());
  });

  it("a zoom changes the size and nothing else, and nothing at all past the limit", () => {
    for (let scale = 0.2; scale < 2; scale *= 1.013) {
      const keys = keysOf({ view: view(scale, scale * 7, -scale * 3) });
      expect(keys.content, `${scale}`).toBe(keysOf().content);
      if (Math.abs(scale - 1) > 0.01) expect(keys.size, `${scale}`).not.toBe(keysOf().size);
    }
    expect(keysOf({ view: view(9) })).toEqual(keysOf({ view: view(7) }));
  });

  it("a zoom changes nothing else with the margins a layout commonly has", () => {
    // With the last of them it is a half of the artboard, or of a side, in one way or other.
    for (const [side, other] of [
      [0.0125, 0.0125], [0.05, 0.05], [0.0625, 0.0625], [0.1, 0.1], [0.2, 0.2], [0.025, 0.075], [0.075, 0.025], [0.5, 0.5], [0.75, 0.75], [0, 1], [1.5, 0.5],
    ]) {
      const seen = new Set();
      for (let scale = 0.3; scale < 3; scale *= 1.0173) {
        const [w, h] = [900 * scale, 600 * scale];
        const contentRect = { x: 11.3 * scale, y: 7.7 * scale, width: w, height: h };
        const rect = {
          x: contentRect.x - side * h, y: contentRect.y - side * h,
          width: w + (side + other) * h, height: h + (side + other) * h,
        };
        seen.add(keysOf({ view: { rect, contentRect } }).content);
      }
      expect(seen.size, `${side} and ${other}`).toBe(1);
    }
  });

  it("a margin dragged by half a percent changes what is in it", () => {
    const { rect, contentRect } = view();
    for (const side of ["left", "right", "top", "bottom"]) {
      const by = 0.005 * 600;
      const moved = { ...rect };
      if (side === "left") moved.x -= by;
      if (side === "top") moved.y -= by;
      moved[side === "left" || side === "right" ? "width" : "height"] += by;
      expect(keysOf({ view: { rect: moved, contentRect } }).content, side).not.toBe(keysOf().content);
    }
  });

  it("so do the photo, the background, the photo's corners and shadow, and the camera", () => {
    const changed = [
      { plainKey: "graded" }, { bg: { mode: "blur", blur: 41 } }, { bg: null }, { photoStyle: { radius: 10, shadow: 21 } },
      { photoStyle: null }, { mockup: { id: "camera", fit: "fill" } }, { mockup: null },
    ].map((patch) => keysOf(patch));
    const contents = changed.map(({ content }) => content);
    expect(new Set([...contents, keysOf().content]).size).toBe(changed.length + 1);
    for (const { size } of changed) expect(size).toBe(keysOf().size);
  });
});
