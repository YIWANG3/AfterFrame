import { describe, expect, it } from "vitest";
import { testHooksInPlace } from "../../../testing/testHooksInPlace";
import { CANVAS_LIMIT } from "./canvasLimit";
import { LayerTooLarge, isEmptyCut, layerCanvasLimit, layerCut } from "./layerCut";

// A picture as large as the target or larger, about a place in the middle of the target.
const TARGET = { width: 8000, height: 1536 };
const PLACE = { x: 4000, y: 768, rotation: 0 };

describe("the part of a layer's picture that is drawn", () => {
  const hooks = testHooksInPlace();

  it("is all of it, as ever, where all of it fits", () => {
    expect(layerCut({ x: -32000, y: -300, width: 64000, height: 600 }, PLACE, TARGET)).toBe(null);
    expect(layerCut({ x: -8192, y: -8192, width: 16384, height: 16384 }, PLACE, TARGET)).toBe(null);
  });

  it("is the target in the picture's px, a pixel and the shadows' reach more, held to the picture", () => {
    // 70,000 wide: past the edge. The target is x 31,000 to 39,000 of it, y -468 to 1068.
    const long = { x: -35000, y: -300, width: 70000, height: 600 };
    expect(layerCut(long, PLACE, TARGET)).toEqual({ x: 30999, y: 0, width: 8002, height: 600 });
    expect(layerCut(long, PLACE, TARGET, { reach: 50 })).toEqual({ x: 30949, y: 0, width: 8102, height: 600 });
    // Fractions of a px rounded out: the corner at -35000.5.
    expect(layerCut({ ...long, x: -35000.5 }, PLACE, TARGET)).toEqual({ x: 30999, y: 0, width: 8003, height: 600 });
    // Its end on the target: up to the picture's own.
    expect(layerCut({ ...long, x: -66000 }, PLACE, TARGET)).toEqual({ x: 61999, y: 0, width: 8001, height: 600 });
  });

  it("is the target turned back, where the layer is turned", () => {
    const tall = { x: -300, y: -35000, width: 600, height: 70000 };
    // A quarter turn: the target is 1536 across the picture and 8000 along it.
    const cut = layerCut(tall, { ...PLACE, rotation: 90 }, TARGET);
    expect(cut).toEqual({ x: 0, y: 30999, width: 600, height: 8002 });
    // Turned 30°: along the line the target reaches 4000 cos 30° + 768 sin 30° either way.
    const along = 4000 * Math.cos(Math.PI / 6) + 768 * Math.sin(Math.PI / 6);
    const turned = layerCut({ x: -35000, y: -300, width: 70000, height: 600 }, { ...PLACE, rotation: 30 }, TARGET);
    expect(turned).toEqual({ x: Math.floor(35000 - along - 1), y: 0, width: Math.ceil(35000 + along + 1) - Math.floor(35000 - along - 1), height: 600 });
  });

  it("is nothing where none of it is on the target", () => {
    const below = layerCut({ x: -35000, y: -300, width: 70000, height: 600 }, { ...PLACE, y: 5000 }, TARGET);
    expect(isEmptyCut(below)).toBe(true);
    // Nothing, not LayerTooLarge, where the band it would be along the target is past a
    // canvas's edge: a target 65,535 px wide, the line far below it.
    const band = layerCut({ x: -35000, y: -300, width: 70000, height: 600 }, { x: 32767.5, y: 5000, rotation: 0 }, { width: 65535, height: 4 });
    expect(band).toEqual({ x: 2231, y: 0, width: 65538, height: 0 });
    expect(isEmptyCut(band)).toBe(true);
    expect(isEmptyCut(null)).toBe(false);
    expect(isEmptyCut({ x: 0, y: 0, width: 1, height: 1 })).toBe(false);
  });

  it("throws LayerTooLarge where the part on the target does not fit either", () => {
    // A square sticker 32,008 px a side turned 45° on a target 16,000 square: its part there
    // is the target turned, 22,629 across.
    const huge = { x: -16004, y: -16004, width: 32008, height: 32008 };
    const thrown = (() => {
      try {
        return layerCut(huge, { x: 8000, y: 8000, rotation: 45 }, { width: 16000, height: 16000 });
      } catch (error) {
        return error;
      }
    })();
    expect(thrown).toBeInstanceOf(LayerTooLarge);
    expect(thrown.name).toBe("LayerTooLarge");
    expect(thrown.cut.width).toBe(thrown.cut.height);
    expect(thrown.cut.width).toBeGreaterThan(22600);
    expect(thrown.message).toMatch(/too large/);
    // Not turned, it fits: 16,002 square.
    expect(layerCut(huge, { x: 8000, y: 8000, rotation: 0 }, { width: 16000, height: 16000 })).toEqual({ x: 8003, y: 8003, width: 16002, height: 16002 });
  });

  it("goes by Chromium's limit, or the area a test lowers it to until it is set back", () => {
    expect(layerCanvasLimit()).toEqual(CANVAS_LIMIT);
    hooks().setLayerCanvasLimit(1_000_000);
    expect(layerCanvasLimit()).toEqual({ area: 1_000_000, edge: 65535 });
    expect(() => layerCut({ x: -1000, y: -300, width: 2000, height: 600 }, PLACE, TARGET)).toThrow(LayerTooLarge);
    expect(layerCanvasLimit()).toEqual({ area: 1_000_000, edge: 65535 });
    hooks().setLayerCanvasLimit(null);
    expect(layerCanvasLimit()).toEqual(CANVAS_LIMIT);
    expect(layerCut({ x: -1000, y: -300, width: 2000, height: 600 }, PLACE, TARGET)).toBe(null);
    for (const wrong of [0, -1, 2.5, "1000", undefined]) expect(() => hooks().setLayerCanvasLimit(wrong)).toThrow(RangeError);
  });
});
