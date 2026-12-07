// A drawn target encoded (encodeOutput.js): the page's encoder, at the quality a file of
// its format takes, 92 being the 0.92 the editor has always used; a WebP the main process
// encodes handed to it lossless.

import { beforeEach, describe, expect, it, vi } from "vitest";

const encodeCanvas = vi.hoisted(() => vi.fn(async () => "bytes"));
vi.mock("./encodeCanvas", () => ({ encodeCanvas }));

const { MAIN_ENCODES_MAX_PIXELS, encodeOutput } = await import("./encodeOutput");
const { encodeQuality } = await import("./canvasHelpers");

beforeEach(() => encodeCanvas.mockClear());

describe("an output encoded", () => {
  it("is the page's encode of it, at the quality its format takes", async () => {
    const canvas = {};
    expect(await encodeOutput(canvas, { format: "jpeg", quality: 80 })).toBe("bytes");
    await encodeOutput(canvas, { format: "webp", quality: 100 });
    await encodeOutput(canvas, { format: "png", quality: 80 });
    expect(encodeCanvas.mock.calls).toEqual([[canvas, "image/jpeg", 0.8], [canvas, "image/webp", 1], [canvas, "image/png", undefined]]);
  });

  // The desktop's main process encodes a WebP from what it is handed (saveImage,
  // Overwrite): a PNG, so the file is one lossy generation. The web build downloads what
  // the page encoded: the WebP itself.
  it("is a PNG for a WebP the main process encodes, and the page's WebP where it does not", async () => {
    const canvas = { width: 1200, height: 800 };
    await encodeOutput(canvas, { format: "webp", quality: 40, mainEncodes: true });
    await encodeOutput(canvas, { format: "jpeg", quality: 40, mainEncodes: true });
    await encodeOutput(canvas, { format: "png", quality: 40, mainEncodes: true });
    await encodeOutput(canvas, { format: "webp", quality: 40, mainEncodes: false });
    await encodeOutput(canvas, { format: "webp", quality: 40 });
    expect(encodeCanvas.mock.calls).toEqual([
      [canvas, "image/png", undefined],
      [canvas, "image/jpeg", 0.4],
      [canvas, "image/png", undefined],
      [canvas, "image/webp", 0.4],
      [canvas, "image/webp", 0.4],
    ]);
  });

  // R2's M3: the PNG is copied to the main process on the page's thread, which a 45 MP one
  // held for 98 ms. Up to 24 MP it is handed over; past that the page's worker encodes the
  // WebP, as before C5.
  it("is the page's WebP past 24 MP, where the main process encodes it", async () => {
    expect(MAIN_ENCODES_MAX_PIXELS).toBe(24_000_000);
    const at = { width: 6000, height: 4000 };
    const past = { width: 24_000_001, height: 1 };
    await encodeOutput(at, { format: "webp", quality: 70, mainEncodes: true });
    await encodeOutput(past, { format: "webp", quality: 70, mainEncodes: true });
    expect(encodeCanvas.mock.calls).toEqual([[at, "image/png", undefined], [past, "image/webp", 0.7]]);
  });

  // R3's slices: a file of a block of the target. The WebP's limit is of the block, what
  // is copied to the main process.
  it("is of a block of the target where it is given one, a WebP's limit of the block's pixels", async () => {
    const canvas = { width: 24_000_001, height: 3 };
    const rect = { left: 8_000_000, top: 0, width: 8_000_000, height: 3 };
    const past = { left: 0, top: 0, width: 8_000_001, height: 3 };
    await encodeOutput(canvas, { format: "webp", quality: 70, mainEncodes: true, rect });
    await encodeOutput(canvas, { format: "webp", quality: 70, mainEncodes: true, rect: past });
    await encodeOutput(canvas, { format: "jpeg", quality: 70, mainEncodes: true, rect });
    await encodeOutput(canvas, { format: "png", rect });
    await encodeOutput(canvas, { format: "webp", quality: 70, rect });
    expect(encodeCanvas.mock.calls).toEqual([
      [canvas, "image/png", undefined, rect],
      [canvas, "image/webp", 0.7, past],
      [canvas, "image/jpeg", 0.7, rect],
      [canvas, "image/png", undefined, rect],
      [canvas, "image/webp", 0.7, rect],
    ]);
  });

  it("is at the editor's quality where it is 92, to the bit, and where none is given", async () => {
    for (const [format, mime] of [["jpeg", "image/jpeg"], ["webp", "image/webp"], ["png", "image/png"]]) {
      await encodeOutput({}, { format, quality: 92 });
      await encodeOutput({}, { format });
      const [first, second] = encodeCanvas.mock.calls.slice(-2).map(([, , quality]) => quality);
      expect(first).toBe(encodeQuality(mime));
      expect(second).toBe(encodeQuality(mime));
    }
  });
});
