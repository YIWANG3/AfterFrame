import { afterEach, describe, expect, it, vi } from "vitest";
import { matteHandwriting } from "./handwritingMatte";

afterEach(() => vi.unstubAllGlobals());

// Paper, with a stroke of ink and one of grey on it.
const W = 8;
const H = 4;
const PAGE = new Uint8ClampedArray(W * H * 4).fill(235);
for (let i = 0; i < W * H; i += 1) PAGE[i * 4 + 3] = 255;
for (const [i, v] of [[9, 30], [10, 30], [11, 150], [20, 150]]) PAGE.fill(v, i * 4, i * 4 + 3);

// The alpha of every pixel of the page, as it is cut out; null for nothing.
function alphaOf(options) {
  let written = null;
  const ctx = {
    drawImage() {},
    getImageData: () => ({ data: PAGE }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(image) { written = image; },
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ctx }) });
  return matteHandwriting({ naturalWidth: W, naturalHeight: H }, options) && Array.from(written.data.filter((_, i) => i % 4 === 3));
}

describe("matteHandwriting", () => {
  it("cuts the ink out of the paper by the numbers handwriting is cut out with", () => {
    const alpha = alphaOf();
    expect(alpha.filter((a) => a > 0)).toHaveLength(4);
    expect(alphaOf({ noiseCut: 18, gain: 1.1, alphaFloor: 8 })).toEqual(alpha);
  });

  it.each([
    ["none of them", {}],
    ["one of them as undefined", { gain: undefined }],
    ["the others as undefined", { noiseCut: undefined, alphaFloor: undefined }],
  ])("goes by them for what it is not given: %s", (_what, options) => {
    expect(alphaOf(options)).toEqual(alphaOf());
  });

  it("goes by what it is given", () => {
    expect(alphaOf({ gain: 2 })).not.toEqual(alphaOf());
  });
});
