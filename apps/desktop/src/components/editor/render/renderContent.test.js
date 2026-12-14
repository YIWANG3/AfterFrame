import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTransformedCanvas, cutRotatedCrop, getSourceDimensions, releaseCanvasImage } from "./canvasHelpers";
import { contentRect, mixContent, mixInto, previewContent, previewContentRect, previewCutRect, renderContent } from "./renderContent";
import { recorder } from "./testing/recordingContext";

afterEach(() => vi.unstubAllGlobals());

// What the save did before it called renderContent, frozen: the lines
// render/saveImage.js (gone since R2's C10) had between decoding the photo and
// choosing the output's shape.
async function asSaved({ sourceImage, quarterTurns, flipX, flipY, freeAngle, normalizedCrop, gradeContent }) {
  const { width: sourceWidth, height: sourceHeight } = getSourceDimensions(sourceImage);
  const direct = ((quarterTurns % 4) + 4) % 4 === 0 && !flipX && !flipY && !freeAngle;
  const transformedFull = direct
    ? null
    : buildTransformedCanvas(sourceImage, sourceWidth, sourceHeight, quarterTurns * 90, flipX, flipY);
  const basis = transformedFull || sourceImage;
  const fullW = transformedFull ? transformedFull.width : sourceWidth;
  const fullH = transformedFull ? transformedFull.height : sourceHeight;
  const contentSrc = normalizedCrop
    ? {
        x: Math.round(normalizedCrop.x * fullW),
        y: Math.round(normalizedCrop.y * fullH),
        width: Math.max(1, Math.round(normalizedCrop.width * fullW)),
        height: Math.max(1, Math.round(normalizedCrop.height * fullH)),
      }
    : { x: 0, y: 0, width: fullW, height: fullH };
  let content = cutRotatedCrop(basis, contentSrc, freeAngle);
  releaseCanvasImage(transformedFull);
  if (gradeContent) {
    const graded = await gradeContent(content);
    releaseCanvasImage(content);
    content = graded;
  }
  return { canvas: content, rect: contentSrc, fullW, fullH };
}

// One run on fresh recording canvases: what was drawn, and what came back.
async function run(render, geometry, graded) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  const steps = [];
  const out = await render({
    sourceImage: r.picture("photo", 601, 399),
    ...geometry,
    gradeContent: graded
      ? async (canvas) => {
          const c = document.createElement("canvas");
          c.width = canvas.width;
          c.height = canvas.height;
          c.getContext("2d").drawImage(canvas, 0, 0);
          return c;
        }
      : null,
    trace: (step) => steps.push([step, r.log.length]),
  });
  return { log: r.log, steps, out: { ...out, canvas: r.nameOf(out.canvas), size: [out.canvas.width, out.canvas.height] } };
}

const zeroed = (log) => log.filter(([, key, v]) => key === "width" && v === 0).map(([name]) => name);

const still = { quarterTurns: 0, flipX: false, flipY: false, freeAngle: 0 };
const GEOMETRIES = {
  "as it is": still,
  "a full turn": { ...still, quarterTurns: 4 },
  ...Object.fromEntries([0, 1, 2, 3, -1].flatMap((quarterTurns) => [[false, false], [true, false], [false, true], [true, true]]
    .filter(([flipX, flipY]) => quarterTurns || flipX || flipY)
    .map(([flipX, flipY]) => [`${quarterTurns} turns${flipX ? ", flipped" : ""}${flipY ? ", upside down" : ""}`, { ...still, quarterTurns, flipX, flipY }]))),
  "straightened": { ...still, freeAngle: 7.3 },
  "turned and straightened": { quarterTurns: 1, flipX: false, flipY: true, freeAngle: -12.5 },
};
const CROPS = {
  "whole": null,
  "cropped": { x: 0.1313, y: 0.0777, width: 0.613, height: 0.557 },
  "cropped past the photo": { x: 0.42, y: -0.06, width: 0.16, height: 1.12 },
  "cropped to nothing": { x: 0.5, y: 0.5, width: 0.0001, height: 0.0001 },
};

describe("renderContent", () => {
  for (const [turned, geometry] of Object.entries(GEOMETRIES)) {
    it(`makes the calls the save made: ${turned}`, async () => {
      for (const [cropped, normalizedCrop] of Object.entries(CROPS)) {
        for (const graded of [false, true]) {
          const label = `${cropped}${graded ? ", graded" : ""}`;
          const now = await run(renderContent, { ...geometry, normalizedCrop }, graded);
          const then = await run(asSaved, { ...geometry, normalizedCrop }, graded);
          expect(now.log, label).toEqual(then.log);
          expect(now.out, label).toEqual(then.out);

          // It lets go of the turned copy and of what the LUT was given, and
          // of nothing else: the content is the caller's.
          const turnedCopy = geometry.quarterTurns % 4 !== 0 || geometry.flipX || geometry.flipY || geometry.freeAngle;
          const cut = turnedCopy ? "c1" : "c0";
          expect(zeroed(now.log), label).toEqual([...(turnedCopy ? ["c0"] : []), ...(graded ? [cut] : [])]);
          expect(now.out.canvas, label).toBe(graded ? (turnedCopy ? "c2" : "c1") : cut);

          // "cut" comes once the turned copy is gone, before the LUT.
          const ungraded = graded ? (await run(renderContent, { ...geometry, normalizedCrop }, false)).log.length : now.log.length;
          expect(now.steps, label).toEqual([["cut", ungraded]]);
        }
      }
    });
  }

  it("is the whole photo, untouched, without an edit", async () => {
    const { log, out } = await run(renderContent, { ...still, normalizedCrop: null }, false);
    expect(log.filter(([, method]) => method === "drawImage")).toEqual([["c0.ctx", "drawImage", "photo", 0, 0, 601, 399, 0, 0, 601, 399]]);
    expect(out).toEqual({ canvas: "c0", rect: { x: 0, y: 0, width: 601, height: 399 }, fullW: 601, fullH: 399, size: [601, 399] });
  });

  it("hands on what the LUT throws", async () => {
    vi.stubGlobal("document", recorder().document);
    await expect(renderContent({
      sourceImage: { width: 4, height: 4 }, ...still, normalizedCrop: null,
      gradeContent: async () => { throw new Error("no such LUT"); },
    })).rejects.toThrow("no such LUT");
  });
});

describe("contentRect", () => {
  it("is in whole pixels, never empty, and not held inside the photo", () => {
    expect(contentRect(null, 601, 399)).toEqual({ x: 0, y: 0, width: 601, height: 399 });
    expect(contentRect({ x: 0.1313, y: 0.0777, width: 0.613, height: 0.557 }, 601, 399)).toEqual({ x: 79, y: 31, width: 368, height: 222 });
    expect(contentRect({ x: 0.5, y: 0.5, width: 0, height: 0 }, 601, 399)).toEqual({ x: 301, y: 200, width: 1, height: 1 });
    expect(contentRect({ x: 0.42, y: -0.06, width: 0.16, height: 1.12 }, 601, 399)).toEqual({ x: 252, y: -24, width: 96, height: 447 });
  });
});

describe("previewContentRect", () => {
  const cut = { x: 0.1313, y: 0.0777, width: 0.613, height: 0.557 };

  it("is what the save cuts, for a crop inside the photo", () => {
    for (const crop of [null, cut, { x: 0.5, y: 0.5, width: 0, height: 0 }]) {
      expect(previewContentRect(crop, 601, 399)).toEqual(contentRect(crop, 601, 399));
      expect(previewContentRect(crop, 601, 399, 7.3)).toEqual(contentRect(crop, 601, 399));
    }
  });

  it("is moved back by the pixel that rounding put past the right and the bottom edge, and is of the same size", () => {
    // From half a pixel to the edge: both its start and its length are rounded up.
    const half = { x: 1100.5 / 2200, y: 600.5 / 1201, width: 1099.5 / 2200, height: 600.5 / 1201 };
    expect(contentRect(half, 2200, 1201)).toEqual({ x: 1101, y: 601, width: 1100, height: 601 });
    expect(previewContentRect(half, 2200, 1201)).toEqual({ x: 1100, y: 600, width: 1100, height: 601 });
  });

  it("ends inside the photo at every place a crop can end at its edge", () => {
    for (let x = 0; x < 100; x += 1) {
      const crop = { x: x / 137, y: x / 173, width: 1 - x / 137, height: 1 - x / 173 };
      const r = previewContentRect(crop, 2201, 1467);
      const saved = contentRect(crop, 2201, 1467);
      expect([r.width, r.height]).toEqual([saved.width, saved.height]);
      expect(r.x >= 0 && r.x + r.width <= 2201 && r.y >= 0 && r.y + r.height <= 1467, `${x}`).toBe(true);
      expect(Math.abs(r.x - saved.x) <= 1 && Math.abs(r.y - saved.y) <= 1, `${x}`).toBe(true);
    }
  });

  it("is the same for a crop on half a pixel, whichever way a zoom's float noise puts it", () => {
    // A square of a 3:2 preview begins at 366.5, a 16:9 of it is 1237.5 high.
    const square = { x: 366.5 / 2200, y: 0, width: 1467 / 2200, height: 1 };
    const wide = { x: 0, y: 114.75 / 1467, width: 1, height: 1237.5 / 1467 };
    for (const [crop, at] of [[square, { x: 367, y: 0, width: 1467, height: 1467 }], [wide, { x: 0, y: 115, width: 2200, height: 1238 }]]) {
      for (const d of [0, 1e-15, -1e-15, 3e-14, -3e-14]) {
        const noisy = { x: crop.x + d, y: crop.y - d, width: crop.width + d, height: crop.height + d };
        expect(previewContentRect(noisy, 2200, 1467), `${d}`).toEqual(at);
      }
    }
    // The save goes by the crop as it is.
    expect(contentRect({ ...square, x: square.x - 1e-15 }, 2200, 1467).x).toBe(366);
    // A crop really moved is another.
    expect(previewContentRect({ ...square, x: 366.49 / 2200 }, 2200, 1467).x).toBe(366);
  });

  it("is left past the photo with an angle: the upright box of a straightened photo may be", () => {
    const tall = { x: 0.42, y: -0.06, width: 0.16, height: 1.12 };
    expect(previewContentRect(tall, 601, 399, 12)).toEqual({ x: 252, y: -24, width: 96, height: 447 });
    expect(previewCutRect({ x: -3.2, y: 4.6, width: 50.4, height: 0.2 }, 60, 40, -5)).toEqual({ x: -3, y: 5, width: 50, height: 1 });
  });
});

describe("previewContent", () => {
  const rect = { x: 120, y: 40, width: 300, height: 200 };
  // The calls made on fresh recording canvases, and the canvas that came back.
  function cutOut(options) {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const base = r.picture("base", 600, 400);
    const graded = r.picture("graded", 600, 400);
    const out = previewContent({ base, rect, ...options, graded: options.graded ? graded : null });
    return { log: r.log, name: r.nameOf(out), size: [out.width, out.height] };
  }
  const draws = (log) => log.filter(([, method]) => method === "drawImage");

  it("is the preview's own cut without a LUT, and at no strength", () => {
    for (const options of [{ graded: false }, { graded: false, strength: 0.4 }, { graded: true, strength: 0 }]) {
      const { log, name, size } = cutOut(options);
      expect(draws(log)).toEqual([["c0.ctx", "drawImage", "base", 120, 40, 300, 200, 0, 0, 300, 200]]);
      expect([name, size]).toEqual(["c0", [300, 200]]);
    }
  });

  it("is the graded copy's cut at full strength", () => {
    const { log, name } = cutOut({ graded: true });
    expect(draws(log)).toEqual([["c0.ctx", "drawImage", "graded", 120, 40, 300, 200, 0, 0, 300, 200]]);
    expect(name).toBe("c0");
  });

  it("is both cuts mixed in between: added, by their shares, and the cuts let go of", () => {
    const { log, name, size } = cutOut({ graded: true, strength: 0.3 });
    expect([name, size]).toEqual(["c2", [300, 200]]);
    expect(zeroed(log).sort()).toEqual(["c0", "c1"]);
    expect(log.filter(([on]) => on === "c2.ctx")).toEqual([
      ["c2.ctx", "globalAlpha", 0.7],
      ["c2.ctx", "drawImage", "c1", 0, 0],
      ["c2.ctx", "globalCompositeOperation", "lighter"],
      ["c2.ctx", "globalAlpha", 0.3],
      ["c2.ctx", "drawImage", "c0", 0, 0],
    ]);
    expect(draws(log).slice(0, 2).map(([on, , of]) => [on, of])).toEqual([["c0.ctx", "graded"], ["c1.ctx", "base"]]);
  });

  it("straightens both the same way", () => {
    const { log } = cutOut({ graded: true, strength: 0.5, freeAngle: 7 });
    const of = (name) => log.filter(([on]) => on === `${name}.ctx`).map(([, ...call]) => call)
      .map((call) => (call[0] === "drawImage" ? ["drawImage", ...call.slice(2)] : call));
    expect(of("c0")).toEqual(of("c1"));
    expect(of("c0")).toContainEqual(["rotate", (7 * Math.PI) / 180]);
  });

  it("the shares it mixes by come to one, so what is part transparent stays so by as much", () => {
    for (const strength of [0.1, 0.25, 0.5, 0.9]) {
      const r = recorder();
      vi.stubGlobal("document", r.document);
      const canvas = mixContent(r.picture("a", 7, 5), r.picture("b", 7, 5), strength);
      expect([canvas.width, canvas.height]).toEqual([7, 5]);
      const shares = r.log.filter(([, key]) => key === "globalAlpha").map(([, , v]) => v);
      expect(shares).toHaveLength(2);
      expect(shares[0] + shares[1]).toBe(1);
    }
  });
});

// One pixel of each picture, premultiplied, on a context that composites as a canvas does:
// source-over, or "lighter" (added, held to 1).
function pixelDocument() {
  const canvasOf = (px = [0, 0, 0, 0]) => {
    const canvas = { width: 1, height: 1, px };
    const ctx = {
      canvas, globalAlpha: 1, globalCompositeOperation: "source-over",
      setTransform() {},
      drawImage(picture) {
        const source = picture.px.map((v) => v * this.globalAlpha);
        canvas.px = this.globalCompositeOperation === "lighter"
          ? canvas.px.map((v, i) => Math.min(1, v + source[i]))
          : canvas.px.map((v, i) => source[i] + v * (1 - source[3]));
      },
    };
    canvas.getContext = () => ctx;
    return canvas;
  };
  return { createElement: () => canvasOf(), canvasOf };
}

describe("mixInto", () => {
  it("makes on a context the calls mixContent makes on its own canvas, and sets the matrix it is given first", () => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const [a, b] = [r.picture("a", 7, 5), r.picture("b", 7, 5)];
    mixContent(a, b, 0.3);
    const target = r.document.createElement("canvas").getContext("2d");
    mixInto(target, a, b, 0.3);
    mixInto(target, a, b, 0.3, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const calls = (on) => r.log.filter(([of]) => of === on).map(([, ...call]) => call);
    expect(calls("c1.ctx")).toEqual([...calls("c0.ctx"), ...calls("c0.ctx")]);
    r.log.length = 0;
    mixInto(target, a, b, 0.3, [0, 1, 4, -1, 0, 9, 0, 0, 1]);
    expect(calls("c1.ctx")[0]).toEqual(["setTransform", 0, -1, 1, 0, 4, 9]);
  });

  it("draws the picture alone without a graded copy or at no strength, and the copy alone at the whole of it", () => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const ctx = r.document.createElement("canvas").getContext("2d");
    for (const [graded, strength, drawn] of [[null, 0.5, "a"], ["b", 0, "a"], ["b", 1, "b"]]) {
      r.log.length = 0;
      mixInto(ctx, r.picture("a", 2, 2), graded && r.picture("b", 2, 2), strength);
      expect(r.log).toEqual([["c0.ctx", "drawImage", drawn, 0, 0]]);
    }
  });

  // N22: a pixel part transparent stays so by as much under the LUT, on the stage as in the
  // file: both mixed by adding their shares.
  it("on pixels part transparent is mixContent's mix: the shares added, its cover no more than theirs", () => {
    const doc = pixelDocument();
    vi.stubGlobal("document", doc);
    const base = doc.canvasOf([0.3, 0.1, 0.05, 0.5]);
    const graded = doc.canvasOf([0.05, 0.2, 0.4, 0.5]);
    for (const strength of [0.25, 0.5, 0.8]) {
      const mixed = mixContent(base, graded, strength);
      const onto = doc.canvasOf();
      mixInto(onto.getContext("2d"), base, graded, strength);
      onto.px.forEach((v, i) => expect(v).toBeCloseTo(mixed.px[i], 12));
      onto.px.forEach((v, i) => expect(v).toBeCloseTo((1 - strength) * base.px[i] + strength * graded.px[i], 12));
      expect(onto.px[3]).toBeCloseTo(0.5, 12);
    }
  });
});
