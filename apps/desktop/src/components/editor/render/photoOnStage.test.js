// Where the photo is on the stage (photoOnStage.js): the plan's place in a frame, the layout's
// own box without one.

import { describe, expect, it } from "vitest";
import { createBoardLayout } from "../doc/boardLayout";
import { photoOf } from "../doc/commands";
import { imageOf } from "./renderPlan";
import { photoOnStage } from "./photoOnStage";
import { stageBoxOf, stagePlanOf } from "./stageLattice";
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
