// The panels a slice region is cut into, in whole pixels: what the renderer shows and the
// main process cuts, so a seam or an overlap here is one in every export.

import test from "node:test";
import assert from "node:assert/strict";
import { boxToPx } from "./editGeometry.mjs";
import { panelBoundaries, windowsOf, windowsTile } from "./splitGeometry.mjs";

const widths = (windows) => windows.map(({ width }) => width);

test("windowsOf cuts a rect into a row, an odd pixel to the panel its rounding gives it", () => {
  assert.deepEqual(windowsOf({ x: 10, y: 20, w: 1001, h: 300 }, 2), [
    { left: 10, top: 20, width: 501, height: 300 },
    { left: 511, top: 20, width: 500, height: 300 },
  ]);
  assert.deepEqual(widths(windowsOf({ x: 0, y: 0, w: 1001, h: 9 }, 3)), [334, 333, 334]);
  assert.deepEqual(windowsOf({ x: 3, y: 4, w: 7, h: 5 }, 1), [{ left: 3, top: 4, width: 7, height: 5 }]);
});

test("windowsOf tiles R for every count, its widths adding up to R's", () => {
  const board = { w: 2545, h: 2156 };
  for (const R of [{ x: 0, y: 230, w: 2545, h: 1697 }, { x: 17, y: 0, w: 1999, h: 2156 }, boxToPx({ x: 0.1, y: 0.2, w: 0.3, h: 0.5 }, board.w, board.h)]) {
    for (let count = 2; count <= 10; count += 1) {
      const windows = windowsOf(R, count);
      assert.equal(windows.length, count);
      assert.equal(windowsTile(windows, board), true, `${JSON.stringify(R)} in ${count}`);
      assert.equal(windows[0].left, R.x);
      assert.equal(windows.at(-1).left + windows.at(-1).width, R.x + R.w);
      assert.equal(widths(windows).reduce((sum, width) => sum + width, 0), R.w);
      const bounds = panelBoundaries(R.w, count);
      assert.deepEqual(windows.map(({ left }) => left - R.x), bounds.slice(0, -1));
    }
  }
});

test("windowsOf is none where a panel would be under a pixel wide, or without a rect or a count", () => {
  assert.equal(windowsOf({ x: 0, y: 0, w: 3, h: 10 }, 4), null);
  assert.deepEqual(widths(windowsOf({ x: 0, y: 0, w: 4, h: 10 }, 4)), [1, 1, 1, 1]);
  assert.equal(windowsOf(null, 2), null);
  for (const count of [0, -1, 2.5, null, undefined]) assert.equal(windowsOf({ x: 0, y: 0, w: 100, h: 10 }, count), null, String(count));
});

test("windowsTile is false for a gap, an overlap, a panel outside, of another height or top, or of a fraction", () => {
  const raster = { w: 100, h: 50 };
  const row = windowsOf({ x: 10, y: 5, w: 80, h: 40 }, 2); // 10..50, 50..90
  assert.equal(windowsTile(row, raster), true);
  const second = (patch) => [row[0], { ...row[1], ...patch }];
  const cases = {
    gap: second({ left: 51 }),
    overlap: second({ left: 49 }),
    "outside on the right": second({ width: 51 }),
    "outside at the bottom": [{ ...row[0], height: 46 }, { ...row[1], height: 46 }],
    "outside on the left": [{ ...row[0], left: -1, width: 51 }, row[1]],
    "another height": second({ height: 39 }),
    "another top": second({ top: 6 }),
    "a fraction": second({ width: 39.5 }),
    "no width": [{ ...row[0], width: 0 }, { ...row[1], left: 10, width: 80 }],
  };
  for (const [name, windows] of Object.entries(cases)) assert.equal(windowsTile(windows, raster), false, name);
  assert.equal(windowsTile([], raster), false);
  assert.equal(windowsTile(null, raster), false);
});
