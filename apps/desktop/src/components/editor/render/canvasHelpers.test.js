import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addStop, angledLinearGradient, buildTransformedCanvas, cutRotatedCrop,
  decodeWithin, DECODE_DEADLINE_MS,
  gradientColorAt, gradientStops, gradientToCss, gradientWithStops,
  hexToRgba, normalizeScrim, paintedAlpha, parseCssColor, scrimCoverageRect, stopColor,
} from "./canvasHelpers";
import { getNormalizedCrop } from "../imageMath";
import { panCrop, straighten, zoomCrop } from "../state/cropGestures";
import { createOverlayLayer } from "../textState";
import { geometryFromLegacy, makeFrames, rasterize } from "../../../../shared/editGeometry.mjs";

describe("hexToRgba", () => {
  it("reads a hex colour at the alpha given", () => {
    expect(hexToRgba("#ff8000", 0.5)).toBe("rgba(255,128,0,0.5)");
    expect(hexToRgba("ffffff")).toBe("rgba(255,255,255,1)");
  });
  // A fill that is off (textState.js's withDrawnFill; the Ghost preset's): hollow letters, at
  // whatever opacity the fill has.
  it("is no colour at all for \"transparent\", at any alpha", () => {
    expect(hexToRgba("transparent")).toBe("rgba(0,0,0,0)");
    expect(hexToRgba("transparent", 1)).toBe("rgba(0,0,0,0)");
    expect(hexToRgba("transparent", 0.4)).toBe("rgba(0,0,0,0)");
  });
  it("is black at the alpha given where there is no colour", () => {
    expect(hexToRgba(undefined, 0.6)).toBe("rgba(0,0,0,0.6)");
    expect(hexToRgba("", 1)).toBe("rgba(0,0,0,1)");
  });
});

// The alpha hexToRgba paints at, for what decides by it (layerRaster's textFill, R5).
describe("paintedAlpha", () => {
  it("is none for \"transparent\", else the alpha given, on the scale it is given in", () => {
    expect([paintedAlpha("transparent", 1), paintedAlpha("transparent", 100), paintedAlpha("transparent", undefined)]).toEqual([0, 0, 0]);
    expect([paintedAlpha("#ffffff", 0.4), paintedAlpha("#ffffff", 40), paintedAlpha(undefined, 60), paintedAlpha("", 1)]).toEqual([0.4, 40, 60, 1]);
  });
  it("is the alpha of what hexToRgba paints", () => {
    for (const [color, alpha] of [["transparent", 1], ["transparent", 0.4], ["#ff8000", 0.5], [undefined, 0.6], ["", 1]]) {
      expect(hexToRgba(color, alpha), `${color} at ${alpha}`).toBe(`${hexToRgba(color, 1).replace(/,[\d.]+\)$/, "")},${paintedAlpha(color, alpha)})`);
    }
  });
});

describe("parseCssColor", () => {
  it("reads rgba() strings into hex + alpha", () => {
    expect(parseCssColor("rgba(0,0,0,0.5)")).toEqual({ hex: "#000000", opacity: 0.5 });
    expect(parseCssColor("rgb(255, 128, 0)", 0.3)).toEqual({ hex: "#ff8000", opacity: 0.3 });
    expect(parseCssColor("rgba(255., 127.6, 0, .5)")).toEqual({ hex: "#ff8000", opacity: 0.5 });
  });
  it("reads hex forms", () => {
    expect(parseCssColor("#ABC")).toEqual({ hex: "#aabbcc", opacity: 1 });
    expect(parseCssColor("#11223380").opacity).toBeCloseTo(128 / 255);
  });
});

// A canvas's gradient throws on a colour that is none, and with the stage drawing the texts
// itself that took the app's window.
describe("a gradient's stop", () => {
  it.each([["#ff8000"], ["ffffff"], ["#11223380"], ["transparent"], [""], [undefined], [null]])("is hexToRgba's of what that reads: %s", (color) => {
    expect(stopColor(color, 0.5)).toBe(hexToRgba(color, 0.5));
    expect(stopColor(color)).toBe(hexToRgba(color));
  });
  it("is the picker's of what that does not, at the opacity said beside it", () => {
    expect(stopColor("#fff", 0.5)).toBe("rgba(255,255,255,0.5)");
    expect(stopColor("#ABC")).toBe("rgba(170,187,204,1)");
    expect(stopColor("rgba(255, 128, 0, 0)", 0.5)).toBe("rgba(255,128,0,0.5)");
    for (const none of ["white", "rgb(1,2,.)", "rgba(200,100,0,0..5)"]) expect(stopColor(none, 0.5), none).toBe("rgba(0,0,0,0.5)");
  });
  it("is given as it says, and opaque only where the canvas refuses that", () => {
    const given = (refused, ...stop) => {
      const taken = [];
      addStop({ addColorStop: (pos, color) => {
        if (refused.some((part) => color.includes(part))) throw new SyntaxError("not a colour");
        taken.push([pos, color]);
      } }, ...stop);
      return taken;
    };
    const refused = ["NaN", "oops"];
    for (const opacity of [0.5, "50%", "min(0.5,1)"]) expect(given(refused, 1, "#112233", opacity)).toEqual([[1, `rgba(17,34,51,${opacity})`]]);
    for (const opacity of [NaN, "oops"]) expect(given(refused, 0, "#112233", opacity)).toEqual([[0, "rgba(17,34,51,1)"]]);
    expect(() => given(["rgba"], 0, "#112233", 1)).toThrow(SyntaxError);
  });
  it("is opaque in a wash or a ground whose opacity the canvas refuses, the other stop as it says", () => {
    const tried = [];
    const ctx = { createLinearGradient: () => ({ addColorStop: (pos, color) => {
      tried.push([pos, color]);
      if (color.includes("oops")) throw new SyntaxError("not a colour");
    } }) };
    angledLinearGradient(ctx, { from: "#112233", fromOpacity: "oops", to: "#445566", toOpacity: 0.3 }, 100, 50);
    expect(tried).toEqual([[0, "rgba(17,34,51,oops)"], [0, "rgba(17,34,51,1)"], [1, "rgba(68,85,102,0.3)"]]);
  });
  it("is every gradient's, on the canvas and in CSS", () => {
    const colors = [];
    const ctx = { createLinearGradient: () => ({ addColorStop: (_pos, color) => colors.push(color) }) };
    const gradient = { from: "#fff", to: "#000", angle: 90 };
    angledLinearGradient(ctx, gradient, 100, 50);
    expect(colors).toEqual(["rgba(255,255,255,1)", "rgba(0,0,0,1)"]);
    expect(gradientToCss(gradient)).toBe("linear-gradient(90deg, rgba(255,255,255,1) 0%, rgba(0,0,0,1) 100%)");
  });
});

describe("gradient stops", () => {
  it("derives two stops from the legacy from/to shape", () => {
    expect(gradientStops({ from: "#111111", fromOpacity: 0.2, to: "#222222", toOpacity: 0.8 })).toEqual([
      { pos: 0, color: "#111111", opacity: 0.2 },
      { pos: 1, color: "#222222", opacity: 0.8 },
    ]);
  });
  it("prefers explicit stops, sorted by position", () => {
    const g = { from: "#ffffff", to: "#000000", stops: [
      { pos: 1, color: "#000000", opacity: 1 },
      { pos: 0.5, color: "#ff0000", opacity: 0.5 },
      { pos: 0, color: "#ffffff", opacity: 0 },
    ] };
    expect(gradientStops(g).map((s) => s.pos)).toEqual([0, 0.5, 1]);
    expect(gradientToCss({ ...g, angle: 90 })).toBe(
      "linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,0,0,0.5) 50%, rgba(0,0,0,1) 100%)",
    );
  });
  it("keeps from/to in sync with the outer stops", () => {
    const g = gradientWithStops({ angle: 45 }, [
      { pos: 0.7, color: "#333333", opacity: 0.3 },
      { pos: 0.1, color: "#aaaaaa", opacity: 1 },
    ]);
    expect(g.from).toBe("#aaaaaa");
    expect(g.to).toBe("#333333");
    expect(g.toOpacity).toBe(0.3);
    expect(g.angle).toBe(45);
  });
  it("interpolates a new stop's color from its neighbours", () => {
    const stops = [{ pos: 0, color: "#000000", opacity: 0 }, { pos: 1, color: "#ffffff", opacity: 1 }];
    const mid = gradientColorAt(stops, 0.5);
    expect(mid.color).toBe("#808080");
    expect(mid.opacity).toBeCloseTo(0.5);
  });
});

describe("overlay / scrim model", () => {
  it("converts a frame-template edge scrim into the unified overlay shape", () => {
    const s = normalizeScrim({ edge: "top", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.5)", height: 0.3 });
    expect(s.edge).toBe("top");
    expect(s.coverage).toBe(0.3);
    expect(s.mode).toBe("gradient");
    // stops run inner → edge; for a top band that is angle 0 (upwards)
    expect(s.gradient.angle).toBe(0);
    expect(s.gradient.stops).toEqual([
      { pos: 0, color: "#000000", opacity: 0 },
      { pos: 1, color: "#000000", opacity: 0.5 },
    ]);
  });
  it("defaults a bare overlay to a full-photo bottom-up wash", () => {
    const s = normalizeScrim({});
    expect(s.coverage).toBe(1);
    expect(s.edge).toBe("bottom");
    expect(s.gradient.angle).toBe(180);
    expect(s.gradient.stops.map((x) => x.opacity)).toEqual([0, 0.7]);
  });
  it("computes the covered sub-rect from edge + coverage", () => {
    const rect = { x: 10, y: 20, width: 200, height: 100 };
    expect(scrimCoverageRect({ edge: "bottom", coverage: 0.25 }, rect)).toEqual({ x: 10, y: 95, width: 200, height: 25 });
    expect(scrimCoverageRect({ edge: "top", coverage: 0.5 }, rect)).toEqual({ x: 10, y: 20, width: 200, height: 50 });
    expect(scrimCoverageRect({ edge: "left", coverage: 0.1 }, rect)).toEqual({ x: 10, y: 20, width: 20, height: 100 });
    expect(scrimCoverageRect({ edge: "right", coverage: 0.5 }, rect)).toEqual({ x: 110, y: 20, width: 100, height: 100 });
    expect(scrimCoverageRect({ coverage: 1 }, rect)).toEqual(rect);
  });
  it("reads a template scrim and its layer form as the same wash", () => {
    const tpl = { edge: "bottom", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.5)", height: 0.32 };
    const layer = createOverlayLayer(tpl);
    expect(layer.type).toBe("overlay");
    expect(layer.kind).toBeUndefined();
    expect(layer.coverage).toBe(0.32);
    expect(normalizeScrim(layer)).toEqual(normalizeScrim(tpl));
    expect(gradientToCss(normalizeScrim(layer).gradient)).toBe("linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.5) 100%)");
  });
  it("createOverlayLayer keeps explicit multi-stop gradients and coverage", () => {
    const layer = createOverlayLayer({
      mode: "gradient", edge: "left", coverage: 0.4,
      gradient: { angle: 90, stops: [
        { pos: 0, color: "#000000", opacity: 0.8 }, { pos: 0.5, color: "#000000", opacity: 0.2 }, { pos: 1, color: "#000000", opacity: 0 },
      ] },
    });
    expect(layer.edge).toBe("left");
    expect(layer.coverage).toBe(0.4);
    expect(layer.gradient.stops).toHaveLength(3);
    expect(layer.gradient.from).toBe("#000000");
    expect(layer.gradient.fromOpacity).toBe(0.8);
  });
});

// On CI a save twice waited until the test gave up, stuck before it wrote
// anything (2026-11-30, 12-01): the decode ahead of a save's draw may not hold
// it up for good.
describe("decodeWithin", () => {
  it("resolves true once the image has decoded, false when the decode fails", async () => {
    await expect(decodeWithin({ decode: () => Promise.resolve() }, "test")).resolves.toBe(true);
    await expect(decodeWithin({ decode: () => Promise.reject(new Error("broken")) }, "test")).resolves.toBe(false);
  });

  it("stops waiting for a decode that does not end, and says so", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      let settled = null;
      decodeWithin({ decode: () => new Promise(() => {}) }, "test").then((decoded) => { settled = decoded; });
      await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS - 1);
      expect(settled).toBe(null);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(false);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[test\] the picture had not decoded/));
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });
});

// A canvas that draws nothing and keeps what it was told: the transform, as a
// browser composes it, and where each drawImage puts the source's pixels.
function recordingCanvas() {
  let [a, b, c, d, e, f] = [1, 0, 0, 1, 0, 0];
  const draws = [];
  const context = {
    translate(x, y) {
      e += a * x + c * y;
      f += b * x + d * y;
    },
    rotate(rad) {
      const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
      [a, b, c, d] = [a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin];
    },
    scale(sx, sy) {
      [a, b, c, d] = [a * sx, b * sx, c * sy, d * sy];
    },
    setTransform(...six) {
      [a, b, c, d, e, f] = six;
    },
    // (source, dx, dy), the same with the source's own size, or a 1:1 cut of it.
    drawImage(source, ...args) {
      const [sx, sy, w, h, dx, dy, dw, dh] = args.length === 8 ? args : [0, 0, args[2], args[3], args[0], args[1], args[2], args[3]];
      expect([dw, dh]).toEqual([w, h]);
      const m = [a, b, c, d, e, f];
      draws.push({
        source, args, matrix: m,
        map: ([x, y]) => [
          m[0] * (x - sx + dx) + m[2] * (y - sy + dy) + m[4],
          m[1] * (x - sx + dx) + m[3] * (y - sy + dy) + m[5],
        ],
      });
    },
  };
  return { width: 0, height: 0, draws, context, getContext: () => context };
}

const pointsOf = (w, h) => [0, 0.3, 1].flatMap((u) => [0, 0.45, 1].map((v) => [u * w, v * h]));

function expectPoint([x, y], [ex, ey], label) {
  expect(Math.abs(x - ex), label).toBeLessThan(1e-9);
  expect(Math.abs(y - ey), label).toBeLessThan(1e-9);
}

describe("the photo's turns and straightening on a canvas", () => {
  const source = { the: "photo" };
  beforeEach(() => vi.stubGlobal("document", { createElement: recordingCanvas }));
  afterEach(() => vi.unstubAllGlobals());

  // What buildTransformedCanvas told a canvas before it was given d4Matrix, and
  // still does for a fraction of a turn (an agent's unchecked quarter_turns).
  function reference(width, height, rotationDeg, flipX, flipY) {
    const radians = (rotationDeg * Math.PI) / 180;
    const [cos, sin] = [Math.abs(Math.cos(radians)), Math.abs(Math.sin(radians))];
    const canvas = recordingCanvas();
    canvas.width = Math.max(1, Math.round(width * cos + height * sin));
    canvas.height = Math.max(1, Math.round(width * sin + height * cos));
    canvas.context.translate(canvas.width / 2, canvas.height / 2);
    canvas.context.rotate(radians);
    canvas.context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    canvas.context.drawImage(source, -width / 2, -height / 2, width, height);
    return canvas;
  }

  for (const [name, turns] of [
    ["every turn", [0, 90, 180, 270, -90, 360, 450]],
    ["part of a turn", [45, 30, -60, 135, 200]],
  ]) {
    it(`buildTransformedCanvas puts every pixel where it always has: ${name} × flip`, () => {
      for (const [w, h] of [[60, 40], [61, 39], [1, 1]]) {
        for (const deg of turns) {
          for (const flipX of [false, true]) {
            for (const flipY of [false, true]) {
              const label = `${w}×${h} ${deg}° ${flipX} ${flipY}`;
              const canvas = buildTransformedCanvas(source, w, h, deg, flipX, flipY);
              const expected = reference(w, h, deg, flipX, flipY);
              expect([canvas.width, canvas.height], label).toEqual([expected.width, expected.height]);
              expect(canvas.draws.length, label).toBe(1);
              const [draw] = canvas.draws;
              expect(draw.source).toBe(source);
              expect(draw.args.slice(2)).toEqual([w, h]);
              for (const point of pointsOf(w, h)) expectPoint(draw.map(point), expected.draws[0].map(point), label);
              if (deg % 90 === 0) expect(draw.matrix.every(Number.isInteger), `${label}: ${draw.matrix}`).toBe(true);
            }
          }
        }
      }
    });
  }

  it("cutRotatedCrop draws a straightened photo by rasterize()'s photoMatrix, for the rect it is given", () => {
    const s1 = { w: 601, h: 399 };
    for (const freeAngle of [0.1, 7, -12.5, 45]) {
      for (const box of [{ x: 0.125, y: 0.25, width: 0.5, height: 0.5 }, { x: 0.31, y: 0.11, width: 0.533, height: 0.247 }]) {
        const { size, photoMatrix: m } = rasterize(makeFrames(geometryFromLegacy({ freeAngle, normalizedCrop: box }), { s1 }));
        const rect = { x: box.x * s1.w, y: box.y * s1.h, width: box.width * s1.w, height: box.height * s1.h };
        const canvas = cutRotatedCrop(source, rect, freeAngle);
        expect([canvas.width, canvas.height]).toEqual([size.w, size.h]);
        expect(canvas.draws.length).toBe(1);
        const [draw] = canvas.draws;
        expect(draw.source).toBe(source);
        for (const [x, y] of pointsOf(s1.w, s1.h)) {
          expectPoint(draw.map([x, y]), [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]], `${freeAngle}°`);
        }
      }
    }
  });

  // The crop tool's box, rounded to the photo's pixels as saveImage rounds it,
  // longer than the photo is high: the cut is that long, not the photo's height.
  it("cutRotatedCrop cuts the whole of a straightened photo's narrow crop", () => {
    const photo = { width: 3000, height: 1000 };
    const upright = { crop: { cx: 0.5, cy: 0.5, w: 0.2 / 3, h: 1 }, zoom: 1, angle: 0 };
    for (const freeAngle of [45, -45]) {
      const { crop } = panCrop(zoomCrop(straighten(upright, freeAngle, photo), 0, photo), 560, 0, photo, { fitScale: 1 });
      const box = getNormalizedCrop({ crop, freeAngle });
      const rect = {
        x: Math.round(box.x * photo.width),
        y: Math.round(box.y * photo.height),
        width: Math.round(box.width * photo.width),
        height: Math.round(box.height * photo.height),
      };
      const canvas = cutRotatedCrop(source, rect, freeAngle);
      expect([canvas.width, canvas.height], `${freeAngle}°`).toEqual([235, 1175]);
      const [draw] = canvas.draws;
      const [centerX, centerY] = [rect.x + rect.width / 2, rect.y + rect.height / 2];
      expect(draw.args.slice(0, 2)).toEqual([-centerX, -centerY]); // the box's centre on the canvas's
      // Both ends of the cut come from the photo: no corner is past its edge.
      const [a, b, c, d, e, f] = draw.matrix;
      for (const [x, y] of [[0, 0], [235, 0], [0, 1175], [235, 1175]]) {
        const photoX = a * (x - e) + b * (y - f) + centerX; // the matrix is a turn: its transpose undoes it
        const photoY = c * (x - e) + d * (y - f) + centerY;
        expect(photoX >= 0 && photoX <= photo.width && photoY >= 0 && photoY <= photo.height, `${photoX}, ${photoY}`).toBe(true);
      }
    }
  });

  it("cutRotatedCrop without an angle copies whole pixels", () => {
    const canvas = cutRotatedCrop(source, { x: 60.4, y: 79.6, width: 300.2, height: 99.7 });
    expect([canvas.width, canvas.height]).toEqual([300, 100]);
    expect(canvas.draws[0].matrix).toEqual([1, 0, 0, 1, 0, 0]);
    expect(canvas.draws[0].args).toEqual([60, 80, 300, 100, 0, 0, 300, 100]);
  });
});
