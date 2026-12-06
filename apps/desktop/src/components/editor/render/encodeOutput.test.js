// A drawn target encoded (encodeOutput.js): the page's encoder, at the quality a file of
// its format takes, 92 being the 0.92 the editor has always used; a WebP the main process
// encodes handed to it lossless.

import { beforeEach, describe, expect, it, vi } from "vitest";

const encodeCanvas = vi.hoisted(() => vi.fn(async () => "bytes"));
vi.mock("./encodeCanvas", () => ({ encodeCanvas }));

const { encodeOutput } = await import("./encodeOutput");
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
    const canvas = {};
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
