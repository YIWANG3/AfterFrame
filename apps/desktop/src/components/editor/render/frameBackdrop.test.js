import { afterEach, describe, expect, it, vi } from "vitest";
import {
  averageBlocks, bgBlurPx, bgUsesPhoto, colorDelta, dominantColor, drawBlurredCover, drawCanvasBackground, grownPhoto, innerBorderPx, mixedPalette,
  paletteFromPixels, photoPalette, photoRadiusPx, photoShadow, textBgRadius, vividHex,
} from "./frameBackdrop";
import { CANVAS_LIMIT } from "./canvasLimit";
import { aspectRatioOf } from "../../../../shared/aspectRatios.mjs";
import { canvasActive, resolveCanvasPad } from "../imageMath";
import { recorder } from "./testing/recordingContext";

// An N×N RGBA buffer: the top half one colour, the bottom half another.
function split(size, top, bottom) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const [r, g, b] = y < size / 2 ? top : bottom;
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
  }
  return data;
}

const rgbOf = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const hue = (hex) => {
  const [r, g, b] = rgbOf(hex);
  return r >= g && r >= b ? "r" : g >= b ? "g" : "b";
};
const lightness = (hex) => {
  const c = rgbOf(hex);
  return (Math.max(...c) + Math.min(...c)) / 510;
};

describe("photo colours", () => {
  it("takes the top colour from the top of the photo and the bottom from the bottom", () => {
    const p = paletteFromPixels(split(20, [40, 90, 200], [200, 120, 30]), 20);
    expect(hue(p.top)).toBe("b");
    expect(hue(p.bottom)).toBe("r");
  });

  it("lets a saturated hue win over a larger grey area", () => {
    const size = 10;
    const data = split(size, [128, 128, 128], [128, 128, 128]);
    for (let i = 0; i < 30; i++) { data[i * 4] = 220; data[i * 4 + 1] = 40; data[i * 4 + 2] = 40; }
    const [r, g, b] = dominantColor(data, size, 0, size);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeLessThan(60);
    expect(b).toBeLessThan(60);
  });

  it("keeps a grey photo grey and away from black and white", () => {
    expect(vividHex([10, 10, 10])).toBe("#525252");
    expect(vividHex([250, 250, 250])).toBe("#adadad");
  });

  it("gives the ends two different colours when top and bottom look alike", () => {
    // A gold frame on a navy wall, the same at the top and the bottom: gold
    // wins both regions on saturation, so one end takes the wall's blue.
    const size = 20;
    const data = split(size, [0, 0, 0], [0, 0, 0]);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const c = x < 9 ? [25, 50, 110] : x < 15 ? [185, 130, 35] : [60, 60, 60];
        data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2];
      }
    }
    const p = paletteFromPixels(data, size);
    expect(new Set([hue(p.top), hue(p.bottom)])).toEqual(new Set(["r", "b"]));
    expect(colorDelta(rgbOf(p.top), rgbOf(p.bottom))).toBeGreaterThan(20);
  });

  it("makes a one-colour photo lighter at the end where the photo is lighter", () => {
    const down = paletteFromPixels(split(20, [70, 130, 235], [20, 45, 130]), 20);
    expect([hue(down.top), hue(down.bottom)]).toEqual(["b", "b"]);
    expect(lightness(down.top) - lightness(down.bottom)).toBeGreaterThan(0.2);
    const up = paletteFromPixels(split(20, [20, 45, 130], [70, 130, 235]), 20);
    expect(lightness(up.bottom) - lightness(up.top)).toBeGreaterThan(0.2);
    // A flat photo: the top is the lighter end.
    const flat = paletteFromPixels(split(20, [40, 90, 200], [40, 90, 200]), 20);
    expect(lightness(flat.top) - lightness(flat.bottom)).toBeGreaterThan(0.2);
  });

  it("does not hand an end to a small accent", () => {
    // Blue all over with a few orange lights low down: both ends stay blue.
    const size = 20;
    const data = split(size, [40, 90, 200], [30, 60, 160]);
    for (let x = 0; x < 6; x++) {
      const i = ((size - 2) * size + x) * 4;
      data[i] = 230; data[i + 1] = 120; data[i + 2] = 20;
    }
    const p = paletteFromPixels(data, size);
    expect([hue(p.top), hue(p.bottom)]).toEqual(["b", "b"]);
  });

  // The stage and the file can read the same photo a level apart: the GPU and the CPU do
  // not round alike. Six in ten pixels in the middle of a hue's bucket, the others on its
  // edge, in it or out of it by that one level. Taken whole or not at all, they moved the
  // average by 10 levels, and the colour made of it by 17.
  it.each([
    ["yellow and green", [200, 165, 60], [171, 170, 60], [170, 171, 60]],
    ["green and cyan", [60, 200, 165], [60, 171, 170], [60, 170, 171]],
    ["red and magenta", [200, 60, 95], [171, 60, 61], [171, 61, 60]],
  ])("does not jump where a hue's edge pixels differ by one level: %s", (_, middle, inside, outside) => {
    const size = 20;
    const photo = (edge) => {
      const data = new Float32Array(size * size * 4).fill(255);
      for (let i = 0; i < size * size; i++) data.set(i % 5 < 3 ? middle : edge, i * 4);
      return data;
    };
    const [a, b] = [inside, outside].map((edge) => dominantColor(photo(edge), size, 0, size));
    a.forEach((v, c) => expect(Math.abs(v - b[c])).toBeLessThan(3));
    const [p, q] = [inside, outside].map((edge) => paletteFromPixels(photo(edge), size));
    for (const end of ["top", "bottom"]) {
      rgbOf(p[end]).forEach((v, c) => expect(Math.abs(v - rgbOf(q[end])[c]), end).toBeLessThanOrEqual(4));
    }
  });

  it("leaves two ends that already differ alone", () => {
    const p = paletteFromPixels(split(20, [40, 90, 200], [200, 120, 30]), 20);
    expect(colorDelta(rgbOf(p.top), rgbOf(vividHex([40, 90, 200])))).toBeLessThan(1);
    expect(colorDelta(rgbOf(p.bottom), rgbOf(vividHex([200, 120, 30])))).toBeLessThan(1);
  });
});

// Pixels do not exist here (no canvas in vitest): this one shrinks the way
// Chromium does. "low", the default, reads the four pixels around one point,
// so a big photo's noise comes through whole; the others average what each
// pixel covers.
function shrink(source, r, size, quality) {
  const data = new Uint8ClampedArray(size * size * 4);
  const { width: W, height: H } = source;
  const kx = r.width / size, ky = r.height / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const box = quality === "low"
        ? [r.x + (x + 0.5) * kx - 1, r.y + (y + 0.5) * ky - 1, 2, 2]
        : [r.x + x * kx, r.y + y * ky, Math.max(1, kx), Math.max(1, ky)];
      const [x0, y0] = [Math.max(0, Math.round(box[0])), Math.max(0, Math.round(box[1]))];
      const [x1, y1] = [Math.min(W, Math.round(box[0] + box[2])), Math.min(H, Math.round(box[1] + box[3]))];
      const sum = [0, 0, 0, 0];
      for (let v = y0; v < y1; v++) {
        for (let u = x0; u < x1; u++) for (let c = 0; c < 4; c++) sum[c] += source.data[(v * W + u) * 4 + c];
      }
      for (let c = 0; c < 4; c++) data[(y * size + x) * 4 + c] = sum[c] / ((x1 - x0) * (y1 - y0));
    }
  }
  return data;
}

function stubCanvas() {
  const reads = [];
  vi.stubGlobal("document", {
    createElement: () => {
      const canvas = { width: 0, height: 0 };
      let pixels;
      const ctx = {
        imageSmoothingQuality: "low",
        drawImage(source, x, y, width, height) {
          reads.push(source);
          pixels = shrink(source, { x, y, width, height }, canvas.width, ctx.imageSmoothingQuality);
        },
        getImageData: () => ({ data: pixels }),
      };
      canvas.getContext = () => ctx;
      return canvas;
    },
  });
  return reads;
}

// A grey photo, a little blue at the top and a little brown below, under heavy
// noise; the same numbers every run.
function noisyPhoto(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 7;
  const noise = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed / 2 ** 32 - 0.5) * 160; };
  for (let i = 0; i < width * height; i++) {
    const c = i < (width * height) / 2 ? [110, 120, 150] : [150, 125, 105];
    for (let j = 0; j < 3; j++) data[i * 4 + j] = c[j] + noise();
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

// A photo shrunk k times, each pixel the average of k×k: the editor's preview.
function smaller(photo, k) {
  const width = photo.width / k, height = photo.height / k;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let v = 0; v < k; v++) for (let u = 0; u < k; u++) sum += photo.data[((y * k + v) * photo.width + x * k + u) * 4 + c];
        data[(y * width + x) * 4 + c] = sum / (k * k);
      }
    }
  }
  return { width, height, data };
}

// A part of a picture, as fractions of it.
function cropped(photo, crop) {
  const [x0, y0, width, height] = [crop.x * photo.width, crop.y * photo.height, crop.width * photo.width, crop.height * photo.height];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y0 + y) * photo.width + x0) * 4;
    data.set(photo.data.subarray(from, from + width * 4), y * width * 4);
  }
  return { width, height, data };
}

describe("photo colours at any size of the photo", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("averages an RGBA buffer in blocks", () => {
    // 4×4 in 2×2 blocks: each block's four pixels differ, and so do the blocks.
    const data = new Uint8ClampedArray(4 * 4 * 4).map((_, i) => i);
    const block = (i) => (data[i] + data[i + 4] + data[i + 16] + data[i + 20]) / 4;
    expect([...averageBlocks(data, 2, 2)]).toEqual([0, 8, 32, 40].flatMap((i) => [0, 1, 2, 3].map((c) => block(i + c))));
  });

  it("are the same for a noisy photo and its preview, whole and cropped", () => {
    stubCanvas();
    const photo = noisyPhoto(2400, 1600);
    const preview = smaller(photo, 4);
    for (const crop of [{ x: 0, y: 0, width: 1, height: 1 }, { x: 0.25, y: 0.125, width: 0.5, height: 0.75 }]) {
      const exported = photoPalette(cropped(photo, crop)), shown = photoPalette(cropped(preview, crop));
      expect(colorDelta(rgbOf(exported.top), rgbOf(shown.top))).toBeLessThan(1);
      expect(colorDelta(rgbOf(exported.bottom), rgbOf(shown.bottom))).toBeLessThan(1);
    }
  });
});

describe("photoPalette", () => {
  afterEach(() => vi.unstubAllGlobals());

  const photo = () => noisyPhoto(840, 560);

  it("judges the picture it is given, and reads each once", () => {
    const reads = stubCanvas();
    const source = photo();
    // Its top: bluer than the whole of it.
    const top = cropped(source, { x: 0, y: 0, width: 1, height: 200 / 560 });
    expect(photoPalette(top)).not.toEqual(photoPalette(source));
    expect(photoPalette(source)).toBe(photoPalette(source));
    expect(photoPalette(top)).toBe(photoPalette(top));
    expect(reads).toHaveLength(2);
  });

  it("is grey without a photo", () => {
    expect(photoPalette(null)).toEqual({ top: "#888888", bottom: "#444444" });
  });

  it("is what the background takes, of the photo it is given", () => {
    stubCanvas();
    const source = photo();
    const stops = [];
    const ctx = { createLinearGradient: () => ({ addColorStop: (_, colour) => stops.push(colour) }), fillRect() {} };
    drawCanvasBackground(ctx, { kind: "derived", mode: "palette" }, { W: 10, H: 10, source, short: 10 });
    const css = (hex) => `rgba(${rgbOf(hex).join(",")},1)`;
    const palette = photoPalette(source);
    expect(stops).toEqual([css(palette.top), css(palette.bottom)]);
  });
});

// Each pixel of a picture made anew.
function remade(photo, pixel) {
  const data = new Uint8ClampedArray(photo.data.length);
  for (let i = 0; i < data.length; i += 4) data.set([...pixel(photo.data, i), 255], i);
  return { width: photo.width, height: photo.height, data };
}

describe("photo colours under a LUT", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Blue above, brown below, and a LUT that swaps red and blue and lifts green.
  const photo = () => noisyPhoto(840, 560);
  const underLut = (base) => remade(base, (d, i) => [d[i + 2], Math.min(255, d[i + 1] + 30), d[i]]);

  it("are the photo's at no strength and the graded photo's at full strength", () => {
    stubCanvas();
    const base = photo(), graded = underLut(base);
    expect(mixedPalette(base, graded, 0)).toEqual(photoPalette(base));
    expect(mixedPalette(base, graded, 1)).toEqual(photoPalette(graded));
    expect(photoPalette(base)).not.toEqual(photoPalette(graded));
  });

  it("are the colours of the two mixed pixel by pixel in between", () => {
    stubCanvas();
    const base = photo(), graded = underLut(base);
    for (const strength of [0.15, 0.35, 0.8, 0.93]) {
      const mixed = remade(base, (d, i) => [0, 1, 2].map((c) => d[i + c] * (1 - strength) + graded.data[i + c] * strength));
      const [got, expected] = [mixedPalette(base, graded, strength), photoPalette(mixed)];
      for (const end of ["top", "bottom"]) {
        rgbOf(got[end]).forEach((v, c) => expect(Math.abs(v - rgbOf(expected[end])[c]), `${strength} ${end}`).toBeLessThanOrEqual(1));
      }
    }
  });

  it("are the photo's without a LUT, and grey without a photo", () => {
    stubCanvas();
    const base = photo();
    expect(mixedPalette(base, null, 0.5)).toEqual(photoPalette(base));
    expect(mixedPalette(null, null, 1)).toEqual({ top: "#888888", bottom: "#444444" });
  });

  it("read each picture once, whatever the strength", () => {
    const reads = stubCanvas();
    const base = photo(), graded = underLut(base);
    for (const strength of [0, 0.2, 0.4, 0.6, 0.8, 1]) mixedPalette(base, graded, strength);
    expect(reads).toEqual([base, graded]);
  });

  it("are grey for a picture that can't be read, and not asked for again", () => {
    const reads = stubCanvas();
    const unreadable = { width: 10, height: 10, get data() { throw new Error("tainted"); } };
    for (let i = 0; i < 2; i++) expect(mixedPalette(unreadable, null, 1)).toEqual({ top: "#888888", bottom: "#444444" });
    expect(photoPalette(unreadable)).toEqual({ top: "#888888", bottom: "#444444" });
    expect(reads).toHaveLength(2); // once for each of the two functions
  });
});

describe("the photo-colour background", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes the colours it is given and leaves the photo alone", () => {
    const untouchable = new Proxy({}, { get: (_, key) => { throw new Error(`read ${String(key)}`); } });
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const ctx = document.createElement("canvas").getContext("2d");
    const palette = { top: "#112233", bottom: "#ddaa44" };
    const fill = { kind: "derived", mode: "palette", angle: 0 };
    drawCanvasBackground(ctx, fill, { W: 300, H: 200, source: untouchable, short: 100, palette });
    expect(r.log.slice(1)).toEqual([
      ["c0.ctx", "createLinearGradient", "g0", 150, 200, 150, 0],
      ["g0", "addColorStop", 0, "rgba(17,34,51,1)"],
      ["g0", "addColorStop", 1, "rgba(221,170,68,1)"],
      ["c0.ctx", "fillStyle", "g0"],
      ["c0.ctx", "fillRect", 0, 0, 300, 200],
    ]);
    // The same without a photo at all; without the colours, it takes the photo's.
    const before = r.log.length;
    drawCanvasBackground(ctx, fill, { W: 300, H: 200, short: 100, palette });
    expect(r.log.length - before).toBe(5);
    expect(() => drawCanvasBackground(ctx, fill, { W: 300, H: 200, source: untouchable, short: 100 })).toThrow("read ");
  });
});

describe("an artboard's background", () => {
  afterEach(() => vi.unstubAllGlobals());

  // What a rectangle over the whole artboard is filled with.
  const filledWith = (fill) => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    drawCanvasBackground(document.createElement("canvas").getContext("2d"), fill, { W: 300, H: 200, short: 100 });
    return r.log.slice(1);
  };

  it("is its colour, its gradient from end to end, and white where it has none", () => {
    expect(filledWith({ kind: "solid", color: "#d8c7a1" })).toEqual([["c0.ctx", "fillStyle", "#d8c7a1"], ["c0.ctx", "fillRect", 0, 0, 300, 200]]);
    expect(filledWith({ kind: "gradient", color: "#d8c7a1", gradient: { from: "#000000", to: "#ffffff", angle: 0 } })).toEqual([
      ["c0.ctx", "createLinearGradient", "g0", 150, 200, 150, 0],
      ["g0", "addColorStop", 0, "rgba(0,0,0,1)"],
      ["g0", "addColorStop", 1, "rgba(255,255,255,1)"],
      ["c0.ctx", "fillStyle", "g0"],
      ["c0.ctx", "fillRect", 0, 0, 300, 200],
    ]);
    expect(filledWith(null)).toEqual([["c0.ctx", "fillStyle", "#ffffff"], ["c0.ctx", "fillRect", 0, 0, 300, 200]]);
  });

  // White would hide a caller that gives it under another name.
  it("has to be said", () => {
    expect(() => filledWith(undefined)).toThrow("with its fill");
  });
});

describe("canvas ratio", () => {
  it("reads w:h ratios and nothing else", () => {
    expect(aspectRatioOf("9:16")).toBeCloseTo(0.5625);
    expect(aspectRatioOf("1:1")).toBe(1);
    expect(aspectRatioOf(null)).toBeNull();
    expect(aspectRatioOf("wide")).toBeNull();
    expect(aspectRatioOf("0:3")).toBeNull();
  });

  it("is active with a ratio even without margins", () => {
    expect(canvasActive({ pad: { top: 0, right: 0, bottom: 0, left: 0 }, aspect: null })).toBe(false);
    expect(canvasActive({ pad: { top: 0, right: 0, bottom: 0, left: 0 }, aspect: "4:5" })).toBe(true);
  });

  it("widens a landscape photo's margins top and bottom to reach 9:16", () => {
    const pad = resolveCanvasPad({ pad: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 }, aspect: "9:16" }, 3000, 2000);
    const s = 2000;
    const W = 3000 + (pad.left + pad.right) * s;
    const H = 2000 + (pad.top + pad.bottom) * s;
    expect(W / H).toBeCloseTo(9 / 16, 6);
    expect(pad.left).toBeCloseTo(0.05);
    expect(pad.top).toBeCloseTo(pad.bottom);
  });

  it("widens a tall photo's margins left and right to reach 1:1", () => {
    const pad = resolveCanvasPad({ pad: { top: 0, right: 0, bottom: 0.1, left: 0 }, aspect: "1:1" }, 1000, 1500);
    const W = 1000 + (pad.left + pad.right) * 1000;
    const H = 1500 + (pad.top + pad.bottom) * 1000;
    expect(W).toBeCloseTo(H, 6);
    expect(pad.left).toBeCloseTo(pad.right);
    expect(pad.bottom).toBeCloseTo(0.1);
  });

  it("leaves the margins alone without a ratio", () => {
    const pad = { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 };
    expect(resolveCanvasPad({ pad, aspect: null }, 300, 200)).toEqual(pad);
  });
});

describe("the photo's corners and shadow", () => {
  it("scales with the short edge", () => {
    expect(photoRadiusPx({ radius: 100 }, 1000)).toBeCloseTo(100);
    expect(photoRadiusPx({ radius: 50 }, 2000)).toBeCloseTo(100);
    expect(photoRadiusPx(null, 1000)).toBe(0);
  });

  it("has no shadow at zero, and one that scales with the short edge", () => {
    expect(photoShadow({ shadow: 0 }, 1000)).toBeNull();
    expect(photoShadow(null, 1000)).toBeNull();
    const sh = photoShadow({ shadow: 100 }, 1000);
    expect(sh.color).toBe("rgba(0,0,0,0.650)");
    expect(sh.blur).toBeCloseTo(90);
    expect(sh.offsetY).toBeCloseTo(25);
    expect(photoShadow({ shadow: 100 }, 500)).toEqual({ color: sh.color, blur: sh.blur / 2, offsetY: sh.offsetY / 2 });
  });
});

describe("the photo's inner border", () => {
  const ROOM = { top: 500, right: 500, bottom: 500, left: 500 };
  const LINE = { innerBorderWidth: 100 };

  it("is a share of the short edge, and none at zero", () => {
    expect(innerBorderPx(LINE, 1000, ROOM)).toEqual({ top: 50, right: 50, bottom: 50, left: 50 });
    expect(innerBorderPx({ innerBorderWidth: 50 }, 2000, ROOM)).toEqual({ top: 50, right: 50, bottom: 50, left: 50 });
    for (const style of [null, {}, { radius: 20, shadow: 20 }, { innerBorderWidth: 0 }, { ...LINE, innerBorderSides: [] }]) {
      expect(innerBorderPx(style, 1000, ROOM), JSON.stringify(style)).toBeNull();
    }
  });

  it("is on the sides chosen", () => {
    for (const side of ["top", "right", "bottom", "left"]) {
      expect(innerBorderPx({ ...LINE, innerBorderSides: [side] }, 1000, ROOM)).toEqual({ top: 0, right: 0, bottom: 0, left: 0, [side]: 50 });
    }
  });

  it("is no wider on a side than the margin there, and nothing where there is none", () => {
    expect(innerBorderPx(LINE, 1000, { top: 30, right: 0, bottom: 80, left: 50 })).toEqual({ top: 30, right: 0, bottom: 50, left: 50 });
    // Side by side with one that has room, a margin less than nothing is none.
    expect(innerBorderPx(LINE, 1000, { ...ROOM, right: -1e-13 }).right).toBe(0);
    expect(innerBorderPx(LINE, 1000, { top: 0, right: 0, bottom: 0, left: 0 })).toBeNull();
    expect(innerBorderPx({ ...LINE, innerBorderSides: ["right"] }, 1000, { ...ROOM, right: 0 })).toBeNull();
  });

  const PHOTO = { x: 100, y: 200, width: 600, height: 400 };

  it("goes outward from the photo, square around a square photo", () => {
    expect(grownPhoto(PHOTO, 0, { top: 10, right: 20, bottom: 30, left: 40 })).toEqual({
      x: 60, y: 190, width: 660, height: 440, corners: Array(4).fill({ x: 0, y: 0 }),
    });
  });

  it("around round corners is rounded by the photo's radius and its own width", () => {
    const even = grownPhoto(PHOTO, 25, { top: 10, right: 10, bottom: 10, left: 10 });
    expect(even.corners).toEqual(Array(4).fill({ x: 35, y: 35 }));
    // The bottom alone: its ends run up the photo's corners to nothing, and the top's are the photo's.
    const { corners, ...box } = grownPhoto(PHOTO, 25, { top: 0, right: 0, bottom: 10, left: 0 });
    expect(box).toEqual({ x: 100, y: 200, width: 600, height: 410 });
    expect(corners).toEqual([{ x: 25, y: 25 }, { x: 25, y: 25 }, { x: 25, y: 35 }, { x: 25, y: 35 }]);
  });
});

describe("backgrounds", () => {
  it("knows which ones are made from the photo", () => {
    expect(bgUsesPhoto({ mode: "palette" })).toBe(true);
    expect(bgUsesPhoto({ mode: "blur" })).toBe(true);
    expect(bgUsesPhoto({ mode: "gradient" })).toBe(false);
    expect(bgUsesPhoto(null)).toBe(false);
  });

  it("blurs by a share of the short edge", () => {
    expect(bgBlurPx({ blur: 100 }, 1000)).toBeCloseTo(80);
    expect(bgBlurPx({ blur: 0 }, 1000)).toBe(0);
  });
});

// The copy blurred is a blur's reach larger than the output each way. Of an output a canvas
// only just draws (a save drawn smaller to fit, saveDocument.js) it would be past the limit,
// and a canvas past it draws nothing: the background would be black.
describe("the photo blurred", () => {
  afterEach(() => vi.unstubAllGlobals());

  // The sizes of the canvases it makes, as they were set (each made 300 × 150).
  function copiesOf(W, H, blurPx, limit) {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const ctx = document.createElement("canvas").getContext("2d");
    drawBlurredCover(ctx, r.picture("photo", 900, 600), W, H, blurPx, limit && { limit });
    const sizes = new Map();
    for (const [name, key, v] of r.log) {
      if (key === "width" || key === "height") sizes.set(name, { width: 300, height: 150, ...sizes.get(name), [key]: v });
    }
    sizes.delete("c0");
    const filter = r.log.find(([, key]) => key === "filter")?.[2] ?? null;
    return { copies: [...sizes.values()], filter };
  }

  it("is worked on canvases a canvas draws, along an edge and in all, and the same where they fit", () => {
    // 65535 px long, at no blur, a little, and a little past where the copy is made smaller:
    // a pixel or more past the edge with its margin.
    for (const blur of [0, 0.5, 10.001]) {
      const { copies } = copiesOf(65535, 120, blur);
      expect(Math.max(...copies.map(({ width }) => width)), `blur ${blur}`).toBeLessThanOrEqual(CANVAS_LIMIT.edge);
      expect(copies.at(-1).width, `blur ${blur}`).toBeGreaterThan(65400);
    }
    // In all, under a limit of a square of 1000.
    const limit = { area: 1000 * 1000, edge: CANVAS_LIMIT.edge };
    for (const blur of [0, 2, 10.5]) {
      const { copies, filter } = copiesOf(1000, 1000, blur, limit);
      for (const { width, height } of copies) expect(width * height, `blur ${blur}`).toBeLessThanOrEqual(limit.area);
      // Blurred by as much of the smaller copy.
      if (blur) expect(Number(/blur\(([\d.]+)px\)/.exec(filter)[1]), `blur ${blur}`).toBeCloseTo((blur * copies[1].width) / 1000, 9);
    }
    // Where they fit, as before: the output and a margin of three times the blur and a pixel.
    expect(copiesOf(1000, 600, 2).copies).toEqual([{ width: 1014, height: 614 }, { width: 1000, height: 600 }]);
    expect(copiesOf(1000, 600, 20).copies).toEqual([{ width: 562, height: 362 }, { width: 500, height: 300 }]);
  });
});

describe("a text background's corners", () => {
  it("are square by default and a share of half the short side", () => {
    expect(textBgRadius({ bgMode: "solid" }, 200, 40)).toBe(0);
    expect(textBgRadius({ bgMode: "solid", bgRadius: 50 }, 200, 40)).toBe(10);
    expect(textBgRadius({ bgMode: "solid", bgRadius: 100 }, 200, 40)).toBe(20);
  });
});
