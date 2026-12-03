import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTransformedCanvas, cutRotatedCrop, getSourceDimensions, releaseCanvasImage } from "./canvasHelpers";
import { contentRect, renderContent } from "./renderContent";
import { recorder } from "./testing/recordingContext";

afterEach(() => vi.unstubAllGlobals());

// What the save did before it called renderContent, frozen: the lines
// saveImage.js had between decoding the photo and choosing the output's shape.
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
