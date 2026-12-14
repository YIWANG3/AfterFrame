import { afterEach, describe, expect, it, vi } from "vitest";
import { STRIP_BYTES, drawInStrips } from "./drawInStrips";

// createImageBitmap(bitmap, sx, sy, sw, sh) as a record of the crop, and a context that
// records where each crop was drawn.
function stub() {
  const crops = [];
  vi.stubGlobal("createImageBitmap", async (source, x, y, width, height) => {
    const crop = { source, x, y, width, height, close: vi.fn() };
    crops.push(crop);
    return crop;
  });
  const draws = [];
  const ctx = { drawImage: vi.fn((image, x, y) => draws.push({ image, x, y })) };
  return { crops, draws, ctx };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("drawInStrips", () => {
  it("covers every row once, each strip whole rows of at most stripBytes, drawn where it was", async () => {
    const { crops, draws, ctx } = stub();
    const bitmap = { width: 10, height: 23, close: vi.fn() };
    // 3 rows of 10 RGBA pixels fit in 130 bytes.
    await drawInStrips(ctx, bitmap, 130);
    expect(crops.map(({ x, y, width, height }) => [x, y, width, height])).toEqual([
      [0, 0, 10, 3], [0, 3, 10, 3], [0, 6, 10, 3], [0, 9, 10, 3],
      [0, 12, 10, 3], [0, 15, 10, 3], [0, 18, 10, 3], [0, 21, 10, 2],
    ]);
    expect(crops.every((c) => c.source === bitmap)).toBe(true);
    expect(draws.map(({ image, x, y }) => [crops.indexOf(image), x, y])).toEqual(crops.map((c, i) => [i, 0, c.y]));
    expect(crops.every((c) => c.close.mock.calls.length === 1)).toBe(true);
    // The snapshot is the caller's to close.
    expect(bitmap.close).not.toHaveBeenCalled();
  });

  it("reads a row at a time where one row is more than stripBytes", async () => {
    const { crops, ctx } = stub();
    await drawInStrips(ctx, { width: 100, height: 3 }, 10);
    expect(crops.map((c) => [c.y, c.height])).toEqual([[0, 1], [1, 1], [2, 1]]);
  });

  it("reads a 45 MP snapshot in strips of no more than STRIP_BYTES", async () => {
    const { crops, ctx } = stub();
    await drawInStrips(ctx, { width: 8256, height: 5504 });
    // 254 rows of 8256 pixels a strip.
    expect(crops.length).toBe(22);
    expect(Math.max(...crops.map((c) => c.width * c.height * 4))).toBeLessThanOrEqual(STRIP_BYTES);
    expect(crops.reduce((rows, c) => rows + c.height, 0)).toBe(5504);
  });

  it("closes a strip whose draw throws", async () => {
    const { crops, ctx } = stub();
    ctx.drawImage.mockImplementation(() => {
      throw new Error("lost");
    });
    await expect(drawInStrips(ctx, { width: 4, height: 4 }, 16)).rejects.toThrow("lost");
    expect(crops).toHaveLength(1);
    expect(crops[0].close).toHaveBeenCalledTimes(1);
  });
});
