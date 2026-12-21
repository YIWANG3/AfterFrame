// A piece of the view (stageWindow.js, R5's C6): the margin and density a piece is made at,
// and the artboard's box on the layer canvas's px.

import { describe, expect, it } from "vitest";
import { VIEW_MARGINS, WINDOW_DEFER_GAIN, WINDOW_GAIN, artboardDeviceBox, pieceWithin, windowCovers, windowOf, windowPutOff } from "./stageWindow";

// What is seen, 1000 × 800 px at the density asked, and `m` px about it.
const seenAt = (k = 1) => (d, m) => ({ x: -m, y: -m, width: Math.ceil(1000 * k * (d / 100)) + 2 * m, height: Math.ceil(800 * k * (d / 100)) + 2 * m });

describe("a piece within the pixels it may have", () => {
  it("has the largest margin it is within at, 256 to none", () => {
    expect(VIEW_MARGINS).toEqual([256, 128, 64, 0]);
    expect(pieceWithin(100, 1512 * 1312, seenAt())).toEqual({ d: 100, m: 256, need: { x: -256, y: -256, width: 1512, height: 1312 } });
    expect(pieceWithin(100, 1512 * 1312 - 1, seenAt()).m).toBe(128);
    expect(pieceWithin(100, 1128 * 928, seenAt()).m).toBe(64);
    expect(pieceWithin(100, 1000 * 800, seenAt())).toMatchObject({ d: 100, m: 0 });
  });

  it("past that, is at the density it is within at, to 1/64 px, lowered again till it is", () => {
    const asked = [];
    const needAt = (d, m) => {
      asked.push([d, m]);
      return seenAt()(d, m);
    };
    const { d, m, need } = pieceWithin(100, 640000, needAt);
    expect(m).toBe(0);
    expect(need.width * need.height).toBeLessThanOrEqual(640000);
    expect(d * 64).toBe(Math.round(d * 64));
    // √(0.64 / 0.8) of it, to a 1/64 below, and no lower than one step under that.
    const first = Math.floor(100 * Math.sqrt(640000 / 800000) * 64) / 64;
    expect(d).toBeLessThanOrEqual(first);
    expect(d).toBeGreaterThan(first - 1);
    expect(asked.slice(0, 4)).toEqual(VIEW_MARGINS.map((margin) => [100, margin]));
    expect(asked.slice(4).every(([at, margin]) => at < 100 && margin === 0)).toBe(true);
  });

  it("lowers at most eight times, never below 1/64, and asks for nothing more where nothing is seen", () => {
    let asks = 0;
    // A px past them at any density.
    const never = () => {
      asks += 1;
      return { x: 0, y: 0, width: 1000, height: 1001 };
    };
    const { d, m } = pieceWithin(100, 1e6, never);
    expect([m, asks]).toEqual([0, VIEW_MARGINS.length + 8]);
    expect(d).toBeLessThan(100);
    expect(pieceWithin(100, 1, () => ({ x: 0, y: 0, width: 1e6, height: 1e6 })).d).toBe(1 / 64);
    expect(pieceWithin(1 / 64, 1e6, never).d).toBe(1 / 64);
    expect(pieceWithin(100, 1, () => null)).toEqual({ d: 100, m: 256, need: null });
  });
});

describe("the artboard's box on the layer canvas's px", () => {
  it("is each side rounded from the canvas's corner, a px at least", () => {
    const rect = { x: 120.3, y: 40.71, width: 935.5, height: 691.6 };
    expect(artboardDeviceBox(rect, { x: 0.3, y: -0.2 }, 2)).toEqual({ x: 240, y: 82, width: 1871, height: 1383 });
    expect(artboardDeviceBox(rect, { x: 0, y: 0 }, 1.5)).toEqual({ x: 180, y: 61, width: 1403, height: 1037 });
    expect(artboardDeviceBox({ x: 0, y: 0, width: 0.1, height: 0.2 }, { x: 0, y: 0 }, 2)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});

// The framed artboard past its caps at 4× of a 600 × 500 one, 2400 × 2000 css px at a
// density of 2, its canvas stretched from 4096 px across (artboardBacking's); on a stage of
// 1000 × 700, the parent's corner 0.25 and -0.25 css px from the screen's px.
const PAST = {
  rect: { x: -500.3, y: -300.2, width: 2400, height: 2000 }, corner: { x: 0.25, y: -0.25 }, viewport: { width: 1000, height: 700 },
  density: 2, underDensity: 4096 / 2400, stretched: true,
};

describe("the framed artboard's window past its caps", () => {
  it("is what of it is on the stage and 256 px about it, in whole px of its box at the density from its corner", () => {
    const box = { x: -1001, y: -600, width: 4800, height: 4000 };
    expect(windowOf(PAST)).toEqual({
      box, density: 2, margin: 256,
      // The stage from the canvas's corner is -0.5 to 1999.5 px across, -1001 from the box's.
      x: 744, y: 344, width: 2513, height: 1913,
      seen: { x: 1000, y: 600, width: 2001, height: 1401 },
    });
    expect(box).toEqual(artboardDeviceBox(PAST.rect, PAST.corner, 2));
    // Within the box only: its right edge 100 css px past the stage's, within the margin, is the
    // window's (the box at -2600 px: the stage from 2600.5 px on it, 256 about it).
    const edge = windowOf({ ...PAST, rect: { ...PAST.rect, x: 1000 + 100 - 2400 } });
    expect([edge.box.x, edge.x, edge.x + edge.width, edge.box.width]).toEqual([-2600, 2343, 4800, 4800]);
    // Off the stage: nothing seen, the margin's part of it only; past the margin, none.
    expect(windowOf({ ...PAST, rect: { ...PAST.rect, x: 1001 } })).toMatchObject({ x: 0, width: 254, seen: null });
    expect(windowOf({ ...PAST, rect: { ...PAST.rect, x: 1200 } })).toMatchObject({ width: 0, height: 0, seen: null });
  });

  it("has a lower margin where 256 px would be past 16 MP, a lower density where none would not be", () => {
    const large = { ...PAST, rect: { x: -1000, y: -1000, width: 4000, height: 4000 }, corner: { x: 0, y: 0 }, viewport: { width: 1900, height: 1950 } };
    expect(windowOf(large)).toMatchObject({ density: 2, margin: 64, width: 3800 + 128, height: 3900 + 128 });
    const huge = { ...large, rect: { x: -500, y: -300, width: 8000, height: 6000 }, viewport: { width: 5000, height: 4000 }, density: 1, underDensity: 0.5 };
    const at = windowOf(huge);
    expect(at).toMatchObject({ density: 57 / 64, margin: 0, box: artboardDeviceBox(huge.rect, huge.corner, 57 / 64) });
    expect(at.width * at.height).toBeLessThanOrEqual(16e6);
    expect(at.seen).toEqual({ x: at.x, y: at.y, width: at.width, height: at.height });
    expect(windowOf({ ...large, maxPixels: 3800 * 3900 })).toMatchObject({ margin: 0, width: 3800, height: 3900 });
  });

  it("is none where the canvas is not stretched, nor where it would not be WINDOW_GAIN denser than it, unless always", () => {
    expect(windowOf({ ...PAST, stretched: false })).toBe(null);
    expect(windowOf({ ...PAST, stretched: false, always: true })).toBe(null);
    expect(WINDOW_GAIN).toBe(1.02);
    // A stage past the layer canvas's budget at the fit: 1.641 px a css px over 1.995 (C6's
    // measure, 3200 × 1900 css at DPR 2 with the 16 MP budget before C6c).
    const dense = { ...PAST, density: 1.641, underDensity: 1.995 };
    expect(windowOf(dense)).toBe(null);
    expect(windowOf({ ...dense, always: true })).toMatchObject({ density: 1.641 });
    expect(windowOf({ ...PAST, underDensity: 2 / 1.02 })).toBe(null);
    expect(windowOf({ ...PAST, underDensity: 2 / 1.0201 })).not.toBe(null);
  });

  it("is the same for a pan within its margin, and not for one past it", () => {
    const drawn = windowOf(PAST);
    const panned = (dx, dy) => windowOf({ ...PAST, rect: { ...PAST.rect, x: PAST.rect.x + dx, y: PAST.rect.y + dy } });
    for (const [dx, dy] of [[100, 0], [-127, 127], [0, -127.5]]) {
      const now = panned(dx, dy);
      // The same artboard, moved: what is seen is on the window drawn, by the box it was drawn on.
      const by = { x: now.box.x - drawn.box.x, y: now.box.y - drawn.box.y };
      expect(windowCovers(drawn, { ...now.seen, x: now.seen.x + by.x, y: now.seen.y + by.y }), `${dx}, ${dy}`).toBe(true);
    }
    for (const [dx, dy] of [[130, 0], [0, -129]]) {
      const now = panned(dx, dy);
      expect(windowCovers(drawn, now.seen), `${dx}, ${dy}`).toBe(false);
    }
    expect(windowCovers(null, drawn.seen)).toBe(false);
    expect(windowCovers(null, null)).toBe(true);
  });
});

// R5's C6d: while a change is on its way from the panel, a window little denser than the canvas
// under it is put off (the fit on a large screen, or zoomed in just past the caps on any); a
// denser one (zoomed in further) is not.
describe("a window put off while a change is on its way", () => {
  it("is one at most WINDOW_DEFER_GAIN denser than the canvas under it, while a change is on its way", () => {
    expect(WINDOW_DEFER_GAIN).toBe(1.25);
    // At the fit: 3200 × 1900 css at DPR 2 (4123 px on 4096), 3600 × 2200 (1.758 over 1.691).
    expect(windowPutOff({ density: 2 }, 4096 / 2061.5, true)).toBe(true);
    expect(windowPutOff({ density: 1.7581 }, 4096 / 2421.6, true)).toBe(true);
    expect(windowPutOff({ density: 2 }, 2 / 1.25, true)).toBe(true);
    // Zoomed in just past the caps: this Mac's window at 2.9 × the fit (4915 px on 4096).
    expect(windowPutOff({ density: 2 }, 4096 / 2457.5, true)).toBe(true);
    // Zoomed in past the caps: CI's at 10× (1.34), this Mac's at 4× (1.66).
    expect(windowPutOff({ density: 2 }, 2 / 1.2501, true)).toBe(false);
    expect(windowPutOff({ density: 1 }, 0.7461, true)).toBe(false);
    expect(windowPutOff({ density: 2 }, 1.2058, true)).toBe(false);
  });

  it("is none with no change on its way, nor without a window", () => {
    expect(windowPutOff({ density: 2 }, 4096 / 2061.5, false)).toBe(false);
    expect(windowPutOff(null, 1, true)).toBe(false);
  });
});
