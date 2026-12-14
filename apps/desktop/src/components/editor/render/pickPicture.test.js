// Which picture of the photo a view is drawn from (pickPicture.js, R4's 丙 3): the sharp
// raster only where it covers what is seen and, under a LUT, its graded copy has come, the
// preview otherwise; each with its px → the photo's own, and turned as the photo is.

import { describe, expect, it } from "vitest";
import { affine, d4Dims, d4Matrix, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { pickPicture, pickTier, picturesOf } from "./pickPicture";
import { roiCovers } from "./roiRaster";

const S1 = { w: 6000, h: 4000 };
const canvas = (name, width, height) => ({ name, width, height, getContext: () => ({}) });
const TURN = { quarterTurns: 1, flipX: true, freeAngle: 4, normalizedCrop: { x: 0.3, y: 0.3, width: 0.3, height: 0.3 } };
const frames = makeFrames(geometryFromLegacy(TURN), { s1: S1 });

// The editor's pictures: the preview 2200 × 1467 and its copies, the raster of a box of the
// photo at 0.8 of its pixels.
function pictures({ lut = false, gradedRoi = "film", box = { x: 1600, y: 1000, w: 2800, h: 2000 } } = {}) {
  const roiSize = { w: 2240, h: 1600 };
  return {
    preview: canvas("preview", 2200, 1467),
    gradedPreview: lut ? canvas("gradedPreview", 2200, 1467) : null,
    gradedId: lut ? "film" : null,
    transformedPreview: canvas("turned", 1467, 2200),
    gradedTransformed: lut ? canvas("gradedTurned", 1467, 2200) : null,
    roi: { key: "roi|k", box, size: roiSize, canvas: canvas("raster", roiSize.w, roiSize.h) },
    gradedRoi: gradedRoi && { key: "roi|k", id: gradedRoi, canvas: canvas("gradedRaster", roiSize.w, roiSize.h) },
    lutShown: lut,
    frames,
  };
}

describe("pickPicture", () => {
  it("is the preview with its px to the photo's own, and the turned preview 1:1", () => {
    const picked = pickPicture({ ...pictures(), roi: null });
    expect(picked).toMatchObject({ tier: "preview", lower: null, lutId: null, graded: null });
    expect(picked.base.name).toBe("preview");
    expect(picked.toS1).toEqual(affine.scale(6000 / 2200, 4000 / 1467));
    expect(picked.turned).toMatchObject({ matrix: affine.identity(), size: { w: 1467, h: 2200 }, graded: null });
    expect(picked.turned.base.name).toBe("turned");
  });

  it("is the raster where it covers what is seen: its box's px to the photo's, turned as the photo is", () => {
    const given = pictures();
    expect(roiCovers(given.roi, frames)).toBe(true);
    const picked = pickPicture(given);
    expect(picked).toMatchObject({ tier: "roi", key: "roi|k", graded: null });
    expect(picked.base.name).toBe("raster");
    expect(picked.lower.tier).toBe("preview");
    expect(picked.toS1).toEqual(affine.mul(affine.translate(1600, 1000), affine.scale(2800 / 2240, 2000 / 1600)));
    expect(picked.turned.size).toEqual(d4Dims(frames.orient, 2240, 1600));
    expect(picked.turned.matrix).toEqual(d4Matrix(frames.orient, 2240, 1600));
  });

  // Each of the three at once, in one frame: never ungraded where the LUT is on, nor a
  // raster that leaves part of the content out.
  it("changes tier whole: the preview while the raster leaves part out, or its graded copy has not come", () => {
    const short = pickPicture(pictures({ box: { x: 1600, y: 1000, w: 1000, h: 2000 } }));
    expect(short).toMatchObject({ tier: "preview", lower: null });
    const waiting = pickPicture(pictures({ lut: true, gradedRoi: "another" }));
    expect(waiting).toMatchObject({ tier: "preview", lutId: "film" });
    expect([waiting.graded.name, waiting.turned.graded.name]).toEqual(["gradedPreview", "gradedTurned"]);
    const come = pickPicture(pictures({ lut: true }));
    expect(come).toMatchObject({ tier: "roi", lutId: "film" });
    expect([come.base.name, come.graded.name, come.turned.graded.name]).toEqual(["raster", "gradedRaster", "gradedRaster"]);
    // A raster let go of, or a graded copy of it that is, is no raster.
    const gone = pictures({ lut: true });
    gone.gradedRoi.canvas.width = 0;
    expect(pickPicture(gone).tier).toBe("preview");
  });

  it("draws no graded copy where the LUT is not seen, or its copy is of another picture", () => {
    expect(pickPicture({ ...pictures({ lut: true }), lutShown: false })).toMatchObject({ tier: "roi", graded: null, lutId: null });
    const other = { ...pictures({ lut: true }), gradedTransformed: canvas("old", 1000, 1000) };
    expect(pickPicture(other)).toMatchObject({ graded: null, lutId: null });
  });

  it("gives the tier asked for, or none where it is not there", () => {
    expect(pickPicture(pictures(), { tier: "preview" }).tier).toBe("preview");
    expect(pickPicture(pictures(), { tier: "roi" }).tier).toBe("roi");
    expect(pickPicture({ ...pictures(), roi: null }, { tier: "roi" })).toBeNull();
    expect(pickPicture({ ...pictures(), preview: null })).toBeNull();
    expect(picturesOf({ ...pictures(), frames: null })).toEqual({ preview: null, roi: null, lutId: null });
    expect(picturesOf({ ...pictures(), frames: null, s1: S1 }).roi).toBeNull();
  });
});

describe("pickTier", () => {
  it.each([
    // a raster, the LUT shown, the LUT the raster is graded by → seen from
    [false, null, null, "preview"],
    [false, "a", null, "preview"],
    [false, "a", "a", "preview"],
    [true, null, null, "roi"],
    [true, null, "a", "roi"], // comparing: the raster as it is
    [true, "a", null, "preview"], // not graded yet
    [true, "a", "b", "preview"], // by another
    [true, "a", "a", "roi"],
  ])("a raster %s, under %s, graded by %s: from the %s", (there, lutId, gradedBy, tier) => {
    expect(pickTier({ roi: there ? {} : null, lutId, gradedRoi: gradedBy && { id: gradedBy } })).toBe(tier);
  });
});
