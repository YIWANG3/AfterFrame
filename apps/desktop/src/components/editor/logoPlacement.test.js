import { describe, expect, it } from "vitest";
import {
  backgroundLightness, layerBoxes, placeLogo, placeText, plainSampleRect, readableLogoColor, readableTextColor,
} from "./logoPlacement";
import { outputGeometry } from "./frameUserTemplates";

const measure = (text, { fontPx }) => String(text).length * fontPx * 0.5;
const BAR = { top: 0, right: 0, bottom: 0.12, left: 0 };

describe("where my logo goes", () => {
  it("into a bottom bar: its right end, 34% of the bar tall, centred in it", () => {
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, pad: BAR });
    const spot = placeLogo({ geom, pad: BAR, aspect: 3 });
    expect(spot.region).toBe("bottom");
    expect(spot.height).toBeCloseTo(0.12 * 2000 * 0.4 * 0.85, 6); // 81.6px
    expect(spot.width).toBeCloseTo(spot.height * 3, 6);
    expect(spot.cy).toBeCloseTo(2000 + 240 / 2, 6);
    expect(geom.outW - (spot.cx + spot.width / 2)).toBeCloseTo(0.075 * 2000, 6); // 150px in from the right
  });

  it("slides left from the bar's right end to the first gap clear of what is there", () => {
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, pad: BAR });
    const brand = { type: "image", x: 2800 / 3000, y: 2120 / 2000, scale: 0.05, natural: { w: 100, h: 100 } };
    const boxes = layerBoxes([brand], geom, measure);
    const spot = placeLogo({ geom, pad: BAR, aspect: 3, occupied: boxes });
    // Just left of the brand logo (at x 2725..2875), a 60px gap (0.03 × 2000) between.
    const gap = 60;
    expect(spot.cx + spot.width / 2 + gap).toBeLessThanOrEqual(boxes[0].x + 1e-6);
    expect(boxes[0].x - (spot.cx + spot.width / 2 + gap)).toBeLessThan(gap);
  });

  it("a full bar gives the spot that overlaps least", () => {
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, pad: BAR });
    const wall = [{ x: 0, y: 2000, w: 1400, h: 240 }, { x: 1600, y: 2000, w: 1400, h: 240 }];
    const spot = placeLogo({ geom, pad: BAR, aspect: 3, occupied: wall });
    // Over the narrow opening in the middle (any spot across it overlaps as little).
    expect(Math.abs(spot.cx - 1500)).toBeLessThan(120);
  });

  it("a very wide logo is held to under half the bar's width", () => {
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, pad: BAR });
    const spot = placeLogo({ geom, pad: BAR, aspect: 20 });
    expect(spot.width).toBeCloseTo(3000 * 0.45, 6);
    expect(spot.height).toBeCloseTo(spot.width / 20, 6);
  });

  it("one of several lines is as much taller, in the bar's height, and in the photo's corner", () => {
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, pad: BAR });
    const [one, taller, tallest] = [1, 1.8, 4].map((growth) => placeLogo({ geom, pad: BAR, aspect: 1.5, growth }));
    expect(taller.height).toBeCloseTo(one.height * 1.8, 9);
    expect(taller.width).toBeCloseTo(taller.height * 1.5, 9);
    expect(tallest.height).toBeCloseTo(0.8 * 0.12 * 2000, 9);
    for (const { cx, cy, width } of [taller, tallest]) {
      expect(cy).toBeCloseTo(one.cy, 9);
      expect(cx + width / 2).toBeCloseTo(one.cx + one.width / 2, 9);
    }
    const bare = outputGeometry({ fullW: 3000, fullH: 2000 });
    const [corner, large] = [1, 3].map((growth) => placeLogo({ geom: bare, pad: null, aspect: 1.5, growth }));
    expect(large.height).toBeCloseTo(corner.height * 3, 9);
    expect([large.cx + large.width / 2, large.cy + large.height / 2]).toEqual([corner.cx + corner.width / 2, corner.cy + corner.height / 2].map((v) => expect.closeTo(v, 9)));
  });

  it("clear of a shape, where that is; a wash covers nothing", () => {
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, pad: BAR });
    const at = { x: 2800 / 3000, y: 2120 / 2000 };
    const [box, ...more] = layerBoxes([
      { type: "shape", shape: "rect", ...at, width: 192, height: 64 }, { type: "shape", shape: "wash", edge: "full" },
    ], geom, measure);
    expect(more).toEqual([]);
    expect(box).toEqual({ x: expect.closeTo(2800 - 150, 9), y: expect.closeTo(2120 - 50, 9), w: expect.closeTo(300, 9), h: expect.closeTo(100, 9) });
    const spot = placeLogo({ geom, pad: BAR, aspect: 3, occupied: [box] });
    expect(spot.cx + spot.width / 2).toBeLessThanOrEqual(box.x);
  });

  it("with only a top band, in the top band; with none, the photo's corner", () => {
    const top = { top: 0.1 };
    const topGeom = outputGeometry({ fullW: 2000, fullH: 3000, pad: top });
    expect(placeLogo({ geom: topGeom, pad: top, aspect: 2 })).toMatchObject({ region: "top", cy: 100 });
    // A hairline border is not a bar.
    const thin = { top: 0.01, right: 0.01, bottom: 0.01, left: 0.01 };
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, crop: { x: 0.1, y: 0, width: 0.8, height: 1 }, pad: thin });
    const spot = placeLogo({ geom, pad: thin, aspect: 2 });
    expect(spot.region).toBe("photo");
    expect(spot.height).toBeCloseTo(0.06 * 0.85 * 2000, 6);
    expect(geom.left + geom.contentW - (spot.cx + spot.width / 2)).toBeCloseTo(0.075 * 2000, 6);
  });

  it("reads a background's lightness to choose black or white", () => {
    expect(backgroundLightness({ color: "#ffffff" })).toBeCloseTo(1, 6);
    expect(backgroundLightness({ color: "#0c0c0c" })).toBeLessThan(0.1);
    expect(backgroundLightness({ kind: "gradient", gradient: { from: "#000000", to: "#ffffff" } })).toBeCloseTo(0.5, 6);
    expect(backgroundLightness(null)).toBeCloseTo(1, 6); // a margin with no colour set is white
  });

  it("a line of text goes to a bar's left end, then its centre; with no bar, the photo's bottom-left", () => {
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, pad: BAR });
    const widthAt = (fontPx) => 12 * fontPx * 0.5; // a 12-character line
    const first = placeText({ geom, pad: BAR, widthAt });
    expect(first.fontPx).toBeCloseTo(240 * 0.2, 6);
    expect(first.cx - widthAt(first.fontPx) / 2).toBeCloseTo(150, 6);
    expect(first.cy).toBeCloseTo(2120, 6);
    // Something at the left end: the line starts just after it, a gap between.
    const taken = [{ x: 100, y: 2080, w: 400, h: 80 }];
    const next = placeText({ geom, pad: BAR, widthAt, occupied: taken });
    const nextLeft = next.cx - widthAt(next.fontPx) / 2;
    expect(nextLeft - 60).toBeGreaterThanOrEqual(500 - 1e-6);
    expect(nextLeft - 60 - 500).toBeLessThan(60);
    // A secondary line is smaller.
    expect(placeText({ geom, pad: BAR, widthAt, scale: 0.75 }).fontPx).toBeCloseTo(36, 6);

    const bare = outputGeometry({ fullW: 3000, fullH: 2000 });
    const corner = placeText({ geom: bare, pad: null, widthAt });
    expect(corner.region).toBe("photo");
    expect(corner.fontPx).toBeCloseTo(0.035 * 2000, 6);
    expect(corner.cx - widthAt(corner.fontPx) / 2).toBeCloseTo(150, 6);
  });

  it("a line too long for the frame is shrunk to fit", () => {
    const geom = outputGeometry({ fullW: 1000, fullH: 1000, pad: BAR });
    const widthAt = (fontPx) => 200 * fontPx * 0.5;
    const spot = placeText({ geom, pad: BAR, widthAt });
    expect(widthAt(spot.fontPx)).toBeCloseTo(1000 - 2 * 75, 6);
  });
});

describe("frame colours that read on what is behind them", () => {
  it("lightens a template's dark ink on a dark background, keeping the grey line quieter", () => {
    expect(readableTextColor("#1a1a1a", 0.2)).toBe("#f4f4f4");
    expect(readableTextColor("#9a9a9a", 0.4)).toBe("#b8b8b8");
    expect(readableTextColor("rgba(255,255,255,0.85)", 0.8)).toBe("#1a1a1a");
  });

  it("leaves a colour that already reads", () => {
    expect(readableTextColor("#1a1a1a", 0.95)).toBeNull();
    expect(readableTextColor("#f4f4f4", 0.15)).toBeNull();
  });

  it("re-tints only a plain logo that would not read", () => {
    expect(readableLogoColor(null, 0.2)).toBe("#ffffff");
    expect(readableLogoColor("#ffffff", 0.9)).toBe("#141414");
    expect(readableLogoColor("#141414", 0.9)).toBeNull();
    expect(readableLogoColor("#c9a227", 0.2)).toBeNull();
  });
});

describe("where a spot is on the photo as it is seen", () => {
  const PAD = { top: 0.1, right: 0.2, bottom: 0.3, left: 0.1 };
  const spot = (cx, cy, width, height) => ({ cx, cy, width, height });

  it("is the spot without the margins, on the whole photo", () => {
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, pad: PAD });
    expect(plainSampleRect({ width: 3000, height: 2000 }, geom, spot(200 + 600, 200 + 500, 100, 40)))
      .toEqual({ x: 550, y: 480, width: 100, height: 40 });
  });

  it("is on the crop's own pixels, whatever is cropped away", () => {
    const crop = { x: 0.5, y: 0.25, width: 0.4, height: 0.5 };
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, crop, pad: PAD });
    // 1200×1000 of it: margins of 100 px on its left and top.
    expect(plainSampleRect({ width: 1200, height: 1000 }, geom, spot(100 + 600, 100 + 500, 60, 20)))
      .toEqual({ x: 570, y: 490, width: 60, height: 20 });
  });

  it("goes by the plain's size where that is not the crop's to the pixel", () => {
    const crop = { x: 0.1, y: 0.1, width: 0.33317, height: 0.5 };
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, crop }); // 999.51 px wide, the plain 1000
    const { x, width } = plainSampleRect({ width: 1000, height: 1000 }, geom, spot(geom.contentW / 2, 500, geom.contentW / 10, 20));
    expect(x + width / 2).toBeCloseTo(500, 9);
    expect(width).toBeCloseTo(100, 9);
  });

  it("is only the part that is on the photo, of a spot half past its edge", () => {
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, pad: PAD });
    const plain = { width: 3000, height: 2000 };
    expect(plainSampleRect(plain, geom, spot(200, 200 + 1990, 80, 40))).toEqual({ x: 0, y: 1970, width: 40, height: 30 });
    expect(plainSampleRect(plain, geom, spot(200 + 2990, 200, 80, 40))).toEqual({ x: 2950, y: 0, width: 50, height: 20 });
  });

  it("is the photo's edge nearest it, of a spot in the margin, and a pixel at the least", () => {
    const geom = outputGeometry({ fullW: 3000, fullH: 2000, pad: PAD });
    const plain = { width: 3000, height: 2000 };
    expect(plainSampleRect(plain, geom, spot(1000, 2500, 100, 40))).toEqual({ x: 750, y: 1999, width: 100, height: 1 });
    expect(plainSampleRect(plain, geom, spot(20, 20, 10, 10))).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it("stays on a photo of one pixel", () => {
    const geom = outputGeometry({ fullW: 1, fullH: 1 });
    expect(plainSampleRect({ width: 1, height: 1 }, geom, spot(0.5, 0.5, 4, 4))).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});
