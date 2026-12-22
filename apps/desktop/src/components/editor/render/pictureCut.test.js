// The one cut there is of a crop (renderPlan.js, cutOf): the main process's, a canvas's and
// the preview's (pictureCutOf) are the same block of the photo.

import { describe, expect, it } from "vitest";
import { affine, cropFits, d4Dims, geometryFromLegacy, makeFrames, rotatedBounds, sharpLattice } from "../../../../shared/editGeometry.mjs";
import { resolveArtboard } from "../doc/layout";
import { photoDoc } from "../doc/photoDoc";
import { imageOf, pictureCutOf, planDocument } from "./renderPlan";

const NO_CROP = { x: 0, y: 0, width: 1, height: 1 };
const doc = photoDoc({ s1: { w: 3, h: 2 }, photo: {} });
const layout = resolveArtboard(doc, { measure: () => 0 });
// What an export of the photo at its own size cuts: a canvas (`cut`), and the main process
// (`lattice`, null where it cuts none).
const exportOf = (geometry, s1) => {
  const [board] = doc.artboards;
  const [photo] = board.children;
  const edited = { ...doc, artboards: [{ ...board, children: [{ ...photo, geometry }] }] };
  const { cut, lattice } = imageOf(planDocument(edited, layout, { kind: "export" }, { sources: { [photo.source.sid]: s1 } })).source;
  return { cut, extract: lattice?.expected.extract ?? null };
};
const onOwn = (geometry, s1) => {
  const { w, h } = makeFrames(geometry, { s1 }).s2;
  return pictureCutOf(geometry, { s1, size: { w, h } });
};

// The same numbers in every run.
function numbers(seed) {
  let at = seed;
  const random = () => {
    at = (Math.imul(at, 1103515245) + 12345) & 0x7fffffff;
    return at / 0x80000000;
  };
  return { random, whole: (from, to) => from + Math.floor(random() * (to - from + 1)) };
}

// Photos of any size, turned any way, cut anywhere: at edges on whole and on half pixels, as
// the crop tool's centred ratios are, at others, past the edges, straightened or not. A
// document of an agent's says of one past the edges that it may be there (`overflow`).
function crops(count, seed = 20261222) {
  const { random, whole } = numbers(seed);
  return Array.from({ length: count }, (_, i) => {
    const s1 = { w: whole(300, 9000), h: whole(300, 9000) };
    const quarterTurns = whole(0, 3);
    const [W, H] = quarterTurns % 2 ? [s1.h, s1.w] : [s1.w, s1.h];
    const freeAngle = i % 5 < 2 ? 0 : whole(-450, 450) / 10;
    const side = (length) => {
      const size = random() < 0.5 ? whole(2, 2 * length) / 2 : 1 + random() * (length - 1);
      const start = i % 2 ? (length - size) / 2 : random() * (length - size);
      const past = i % 7 === 3 ? (random() - 0.5) * length : 0;
      return [(random() < 0.5 ? Math.round(2 * start) / 2 : start) + past, size].map((v) => v / length);
    };
    const [[x, width], [y, height]] = [side(W), side(H)];
    const geometry = geometryFromLegacy({ quarterTurns, flipX: random() < 0.5, freeAngle, normalizedCrop: i % 11 === 5 ? NO_CROP : { x, y, width, height } });
    return { s1, geometry: { ...geometry, overflow: !cropFits(geometry, { w: W, h: H }) } };
  });
}

describe("the preview's cut", () => {
  it("of a picture as large as the photo is the file's, a canvas's and the main process's, to the pixel", () => {
    const seen = { upright: 0, straightened: 0, uncropped: 0, past: 0, half: 0 };
    for (const { geometry, s1 } of crops(4000)) {
      const { cut, extract } = exportOf(geometry, s1);
      const preview = onOwn(geometry, s1);
      const frames = makeFrames(geometry, { s1 });
      const at = () => JSON.stringify({ s1, geometry, cut, preview, extract });
      const same = geometry.angle
        // Turned about the same point, to a thousandth of a pixel.
        ? Math.abs(preview.x - cut.x) <= 5.1e-4 && Math.abs(preview.y - cut.y) <= 5.1e-4
        : preview.x === cut.x && preview.y === cut.y;
      if (!same || preview.width !== cut.width || preview.height !== cut.height) expect.fail(at());
      // A straightened photo not cropped, but one so long that turned it is narrower than it was.
      const bounds = rotatedBounds(frames.s2.w, frames.s2.h, geometry.angle);
      const uncropped = !!geometry.angle && geometry.crop.w === 1 && geometry.crop.h === 1 && bounds.width >= frames.s2.w && bounds.height >= frames.s2.h;
      if (extract) {
        const { centreS2 } = sharpLattice(frames);
        const [cx, cy] = [cut.x + cut.width / 2, cut.y + cut.height / 2];
        const cuts = geometry.angle
          ? Math.abs(cx - centreS2.x) < 1e-9 && Math.abs(cy - centreS2.y) < 1e-9
          : cut.x === extract.left && cut.y === extract.top;
        if (!cuts || cut.width !== extract.width || cut.height !== extract.height) expect.fail(at());
      } else if (!geometry.overflow || uncropped) {
        expect.fail(`the main process does not cut it: ${at()}`);
      }
      seen.upright += geometry.angle ? 0 : 1;
      seen.straightened += geometry.angle && !geometry.overflow ? 1 : 0;
      seen.uncropped += uncropped ? 1 : 0;
      seen.past += extract ? 0 : 1;
      seen.half += !geometry.angle && Math.abs(((frames.crop.cx - frames.crop.w / 2) % 1) - 0.5) < 1e-9 ? 1 : 0;
    }
    for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(100);
  });

  it("of a smaller picture is that block, on the whole pixels nearest to it", () => {
    for (const { geometry, s1 } of crops(1500, 7)) {
      const { cut } = exportOf(geometry, s1);
      const { s2 } = makeFrames(geometry, { s1 });
      const k = 2200 / Math.max(s2.w, s2.h);
      const size = { w: Math.max(1, Math.round(s2.w * k)), h: Math.max(1, Math.round(s2.h * k)) };
      const r = pictureCutOf(geometry, { s1, size });
      for (const [at, length, whole, own] of [["x", "width", size.w, s2.w], ["y", "height", size.h, s2.h]]) {
        const by = whole / own;
        const far = () => JSON.stringify({ s1, geometry, size, cut, r });
        if (r[length] < 1 || !Number.isInteger(r[length]) || Math.abs(r[length] - Math.max(1, cut[length] * by)) > 0.501) expect.fail(far());
        const [middle, wanted] = [r[at] + r[length] / 2, (cut[at] + cut[length] / 2) * by];
        // Its start on a whole pixel, and moved back by one that rounding put past the edge.
        if (geometry.angle ? Math.abs(middle - wanted) > 5.1e-4 : Math.abs(r[at] - cut[at] * by) > 1.001) expect.fail(far());
        if (!geometry.angle && (!Number.isInteger(r[at]) || (!geometry.overflow && (r[at] < 0 || r[at] + r[length] > whole)))) expect.fail(far());
      }
    }
  });

  const cutOn = (normalizedCrop, w, h, { s1 = { w, h }, ...more } = {}) => (
    pictureCutOf({ ...geometryFromLegacy({ normalizedCrop }), ...more }, { s1, size: { w, h } })
  );

  it("is in whole pixels, never empty", () => {
    expect(cutOn(null, 601, 399)).toEqual({ x: 0, y: 0, width: 601, height: 399 });
    expect(cutOn({ x: 0.1313, y: 0.0777, width: 0.613, height: 0.557 }, 601, 399)).toEqual({ x: 79, y: 31, width: 368, height: 222 });
    expect(cutOn({ x: 0.5, y: 0.5, width: 0, height: 0 }, 601, 399)).toEqual({ x: 301, y: 200, width: 1, height: 1 });
  });

  it("is moved back by the pixel that rounding put past the right and the bottom edge, and is of the same size", () => {
    // From half a pixel to the edge: both its start and its length are rounded up.
    const half = { x: 1100.5 / 2200, y: 600.5 / 1201, width: 1099.5 / 2200, height: 600.5 / 1201 };
    expect(cutOn(half, 2200, 1201)).toEqual({ x: 1100, y: 600, width: 1100, height: 601 });
  });

  it("is the same for a crop that is the same but for float noise", () => {
    // A square of a 3:2 preview begins at 366.5, a 16:9 of it at 114.75: of 24 MP at whole
    // pixels, 1000 and 312 or 313.
    const s1 = { w: 6000, h: 4000 };
    const square = { x: 1000 / 6000, y: 0, width: 4000 / 6000, height: 1 };
    const wide = { x: 0, y: 312 / 4000, width: 1, height: 3375 / 4000 };
    for (const [crop, at] of [[square, { x: 367, y: 0, width: 1467, height: 1467 }], [wide, { x: 0, y: 114, width: 2200, height: 1238 }]]) {
      for (const d of [0, 1e-15, -1e-15, 3e-14, -3e-14]) {
        expect(cutOn({ x: crop.x + d, y: crop.y - d, width: crop.width + d, height: crop.height + d }, 2200, 1467, { s1 }), `${d}`).toEqual(at);
      }
    }
  });

  // Where the file's own cut goes one way or the other by the noise, the preview goes with it.
  it("begins where the file does, of a crop that begins on half a pixel of the photo", () => {
    const s1 = { w: 6001, h: 4000 };
    for (const d of [0, 1e-13, -1e-13]) {
      const geometry = geometryFromLegacy({ normalizedCrop: { x: 1000.5 / 6001 + d, y: 0, width: 4000 / 6001, height: 1 } });
      expect(onOwn(geometry, s1).x, `${d}`).toBe(exportOf(geometry, s1).cut.x);
    }
  });

  it("is left past the photo with an angle: the upright box of a straightened photo may be", () => {
    const tall = { x: 0.42, y: -0.06, width: 0.16, height: 1.12 };
    // Its middle is the photo's: 96 × 447 about 300.5, 199.5.
    expect(cutOn(tall, 601, 399, { angle: 12 })).toEqual({ x: 252.5, y: -24, width: 96, height: 447 });
  });

  it("is left past the photo where the crop may be there, and moved back inside where it may not", () => {
    const out = { x: -0.1, y: 0.7, width: 0.5, height: 0.5 };
    expect(cutOn(out, 600, 400, { overflow: true })).toEqual({ x: -60, y: 280, width: 300, height: 200 });
    expect(cutOn(out, 600, 400)).toEqual({ x: 0, y: 200, width: 300, height: 200 });
  });

  it("is of a photo whose size is not known as of one as large as the picture", () => {
    const geometry = geometryFromLegacy({ quarterTurns: 1, normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 } });
    expect(pictureCutOf(geometry, { s1: null, size: { w: 400, h: 600 } })).toEqual(pictureCutOf(geometry, { s1: { w: 600, h: 400 }, size: { w: 400, h: 600 } }));
  });

  // The sharp raster has a part of the photo (roiRaster.js), at its own pixels or fewer.
  it("on a picture of a part of the photo is where that part has it", () => {
    for (const { geometry, s1 } of crops(500, 3)) {
      const cut = onOwn(geometry, s1);
      const { s2 } = makeFrames(geometry, { s1 });
      const from = { x: Math.floor(cut.x) - 7, y: Math.floor(cut.y) - 12 };
      const size = { w: cut.width + 30, h: cut.height + 30 };
      const part = pictureCutOf(geometry, { s1, size, whole: { x: -from.x, y: -from.y, width: s2.w, height: s2.h } });
      expect(part.x + from.x).toBeCloseTo(cut.x, 6);
      expect(part.y + from.y).toBeCloseTo(cut.y, 6);
      expect([part.width, part.height]).toEqual([cut.width, cut.height]);
    }
  });

  it("puts the pixel the file has in its middle in its own", () => {
    const s1 = { w: 6000, h: 4000 };
    const geometry = geometryFromLegacy({ quarterTurns: 1, freeAngle: 7, normalizedCrop: { x: 0.2, y: 0.3, width: 0.41, height: 0.37 } });
    const size = { w: 1467, h: 2200 };
    const [own, small] = [onOwn(geometry, s1), pictureCutOf(geometry, { s1, size })];
    const { w, h } = d4Dims(geometry.orient, s1.w, s1.h);
    const [x, y] = affine.apply(affine.scale(size.w / w, size.h / h), [own.x + own.width / 2, own.y + own.height / 2]);
    expect([small.x + small.width / 2 - x, small.y + small.height / 2 - y].every((d) => Math.abs(d) < 1e-3)).toBe(true);
  });
});
