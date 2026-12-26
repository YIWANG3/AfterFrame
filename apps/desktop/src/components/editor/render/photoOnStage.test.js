// Where the photo is on the stage (photoOnStage.js): the plan's place in a frame, the layout's
// own box without one.

import { describe, expect, it } from "vitest";
import { createBoardLayout } from "../doc/boardLayout";
import { photoOf } from "../doc/commands";
import { imageOf } from "./renderPlan";
import { onScreenPx, photoOnStage } from "./photoOnStage";
import { parentCornerOf, stageBoxOf, stagePlanOf } from "./stageLattice";
import { corpusEnv, corpusGroups } from "./testing/saveCorpus";

const entries = Object.values(corpusGroups()).flatMap((make) => make());

// The stage's plan of a corpus document, `W` px wide, at the photo's own size without.
function planOf(name, W = null) {
  const entry = entries.find((one) => one.name === name);
  const layout = createBoardLayout({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) }).layoutOf(entry.doc);
  return stagePlanOf(entry.doc, layout, { sources: { [photoOf(entry.doc).source.sid]: entry.s1 }, W });
}

// An output as the layout has it on screen: a crop of a photo that goes on to its left and
// above, with a bar under it.
const view = {
  rect: { x: 100.3, y: 50.2, width: 600.4, height: 470.1 },
  contentRect: { x: 100.3, y: 50.2, width: 600.4, height: 400.6 },
  photoRect: { x: -20.1, y: 10.2, width: 900.8, height: 600.9 },
};

describe("the photo on the stage", () => {
  it("is the layout's own box without a frame, and all of the photo too: the very same objects", () => {
    const plan = planOf("edge/4032x3024/crop");
    expect(imageOf(plan).place).toEqual({ x: 0, y: 0, ...plan.size });
    const cropped = { ...view, rect: { ...view.contentRect } };
    const { photo, whole } = photoOnStage({ view: cropped, stageRect: cropped.rect, plan });
    expect(photo).toBe(cropped.contentRect);
    expect(whole).toBe(cropped.photoRect);
  });

  it("is so in a frame without a plan to go by, and nowhere without a view", () => {
    const { photo, whole } = photoOnStage({ view, stageRect: view.rect, plan: null });
    expect(photo).toBe(view.contentRect);
    expect(whole).toBe(view.photoRect);
    expect(photoOnStage({ view: null, stageRect: null, plan: null })).toEqual({ photo: null, whole: null });
  });

  it("is where the plan has it in a frame, on the stage's box, all of the photo by the same map", () => {
    const plan = planOf("frame/bar-id/3x2", 901);
    const { place } = imageOf(plan);
    const dpr = 1.5;
    const exact = stageBoxOf(view.rect, plan, dpr, { on: true });
    expect(exact.exact).toBe(true);
    for (const stageRect of [exact, view.rect]) {
      const { photo, whole } = photoOnStage({ view, stageRect, plan });
      const [kx, ky] = [stageRect.width / plan.size.w, stageRect.height / plan.size.h];
      expect(photo.x).toBeCloseTo(stageRect.x + place.x * kx, 9);
      expect(photo.y).toBeCloseTo(stageRect.y + place.y * ky, 9);
      expect(photo.width).toBeCloseTo(place.w * kx, 9);
      expect(photo.height).toBeCloseTo(place.h * ky, 9);
      // What the crop keeps is the same part of the whole as in the layout.
      const { contentRect, photoRect } = view;
      expect((photo.x - whole.x) / whole.width).toBeCloseTo((contentRect.x - photoRect.x) / photoRect.width, 12);
      expect((photo.y - whole.y) / whole.height).toBeCloseTo((contentRect.y - photoRect.y) / photoRect.height, 12);
      expect(photo.width / whole.width).toBeCloseTo(contentRect.width / photoRect.width, 12);
      expect(photo.height / whole.height).toBeCloseTo(contentRect.height / photoRect.height, 12);
    }
    // On the export's lattice, on the screen's px.
    const { photo } = photoOnStage({ view, stageRect: exact, plan });
    for (const side of ["x", "y", "width", "height"]) expect(photo[side] * dpr, side).toBeCloseTo(Math.round(photo[side] * dpr), 9);
  });
});

describe("the photo without a frame, where it is painted", () => {
  // The crop above, the output its photo.
  const cropped = { ...view, rect: { ...view.contentRect } };
  const isWhole = (v) => Math.abs(v - Math.round(v)) < 1e-6;
  // A length's two ends on the page, in the screen's px.
  const ends = (at, length, from, dpr) => [(from + at) * dpr, (from + at + length) * dpr];

  it("has the photo's edges on whole px of the screen, less than a px away, and the crop the same part of it", () => {
    const page = { left: 12.3, top: 48.4 };
    for (const dpr of [1, 1.25, 2]) {
      const { rect, contentRect, photoRect } = onScreenPx(cropped, { dpr, corner: parentCornerOf(page, dpr) });
      const edges = (p) => [...ends(p.x, p.width, page.left, dpr), ...ends(p.y, p.height, page.top, dpr)];
      const was = edges(cropped.photoRect);
      edges(photoRect).forEach((v, i) => {
        expect(isWhole(v), `${v}`).toBe(true);
        expect(Math.abs(v - was[i])).toBeLessThanOrEqual(1);
      });
      expect(rect).toEqual(contentRect);
      expect((contentRect.x - photoRect.x) / photoRect.width).toBeCloseTo((view.contentRect.x - view.photoRect.x) / view.photoRect.width, 12);
      expect(contentRect.height / photoRect.height).toBeCloseTo(view.contentRect.height / view.photoRect.height, 12);
    }
  });

  it("goes a whole half px where the layout has both edges on one: 987 px about the middle of 1440", () => {
    const at = { x: 72.5, y: 61, width: 987, height: 658 };
    const { rect } = onScreenPx({ rect: at, contentRect: at, photoRect: at }, { dpr: 1, corner: { x: 0, y: 0 } });
    expect(rect).toEqual({ x: 73, y: 61, width: 987, height: 658 });
  });

  it("has the same size wherever it is panned to, and goes by whole px", () => {
    const at = (x) => onScreenPx({ ...cropped, photoRect: { ...view.photoRect, x } }, { dpr: 1, corner: { x: 0, y: 0 } }).photoRect;
    const { width, height } = at(0);
    expect([width, height]).toEqual([expect.closeTo(901, 9), expect.closeTo(601, 9)]);
    for (const x of [0.3, 0.6, 5.9]) expect(at(x)).toEqual({ x: Math.round(x), y: 10, width, height });
  });

  it("is only moved when straightened, the corner of what is seen on a px", () => {
    const { rect, contentRect, photoRect } = onScreenPx(cropped, { turned: true, dpr: 1, corner: { x: 0, y: 0 } });
    expect(contentRect).toEqual({ ...view.contentRect, x: 100, y: 50 });
    expect(rect).toEqual(contentRect);
    expect(photoRect.x).toBeCloseTo(view.photoRect.x - 0.3, 9);
    expect([photoRect.width, photoRect.height]).toEqual([view.photoRect.width, view.photoRect.height]);
  });

  it("keeps the size of one less than a px long", () => {
    const at = { x: 10.6, y: 10.6, width: 0.3, height: 0.3 };
    expect(onScreenPx({ contentRect: at, photoRect: at }, { dpr: 1, corner: { x: 0, y: 0 } }).photoRect).toEqual({ x: 11, y: 11, width: 0.3, height: 0.3 });
  });
});
