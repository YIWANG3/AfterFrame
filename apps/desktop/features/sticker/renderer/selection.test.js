import { describe, expect, it } from "vitest";
import {
  affine, cropFits, geometryFromLegacy, makeFrames, mirrorGeometry, turnGeometry,
} from "../../../shared/editGeometry.mjs";
import { planRegion } from "../../../src/components/editor/render/renderPhotoRegion";
import {
  clampDrag, dragQuad, dragRect, isCropped, litRect, overlayLayout, overlayPoint, photoQuad,
  selectionFromDrag, selectionKey, selectionRect, stageMatrix,
} from "./selection";

const FLAGS = [false, true];
const D4 = [0, 1, 2, 3].flatMap((quarterTurns) => FLAGS.map((flipX) => ({ quarterTurns, flipX })));
const ANGLES = [0, 2.5, 12.5, -30, 45];
const PREVIEW = { w: 2200, h: 1467 };
const CROP = { x: 0.15, y: 0.3, width: 0.5, height: 0.4 }; // off centre

const geometry = (patch = {}) => geometryFromLegacy({ normalizedCrop: CROP, ...patch });
const framesOf = (patch, s1 = PREVIEW) => makeFrames(geometry(patch), { s1 });
const ways = D4.flatMap((turn) => ANGLES.map((freeAngle) => ({ ...turn, freeAngle })));

// The same numbers every run.
function random(seed) {
  let state = seed;
  return (min, max) => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return min + (state / 4294967296) * (max - min);
  };
}

describe("selectionKey", () => {
  const base = geometry({ quarterTurns: 1, freeAngle: 3 });

  it("changes with a turn, a mirror and the angle", () => {
    const keys = [
      base, turnGeometry(base, 1), turnGeometry(base, -1), mirrorGeometry(base, "h"), mirrorGeometry(base, "v"), { ...base, angle: 3.1 },
    ].map(selectionKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("does not with the crop box, its ratio, or the same turn said another way", () => {
    const key = selectionKey(base);
    expect(selectionKey({ ...base, crop: { cx: 0.2, cy: 0.2, w: 0.1, h: 0.1 } })).toBe(key);
    expect(selectionKey({ ...base, aspect: "3:2" })).toBe(key);
    expect(selectionKey(turnGeometry(turnGeometry(turnGeometry(turnGeometry(base, 1), 1), 1), 1))).toBe(key);
    expect(selectionKey(geometry({ flipX: true, flipY: true }))).toBe(selectionKey(geometry({ quarterTurns: 2 })));
  });
});

describe("a selection and its place on screen", () => {
  it("is there and back the same", () => {
    const at = random(1);
    for (const way of ways) {
      const frames = framesOf(way);
      const drag = { start: [at(0, 2000), at(0, 1400)], current: [at(0, 2000), at(0, 1400)] };
      const rect = selectionRect(frames, selectionFromDrag(frames, drag));
      const was = dragRect(drag);
      for (const side of ["x", "y", "w", "h"]) expect(Math.abs(rect[side] - was[side])).toBeLessThan(1e-9);
    }
  });

  it("is whichever way it was dragged", () => {
    const frames = framesOf({ freeAngle: 12.5 });
    const [a, b, c, d] = [[500, 300], [900, 300], [900, 700], [500, 700]];
    const box = selectionFromDrag(frames, { start: a, current: c });
    for (const [start, current] of [[c, a], [b, d], [d, b]]) expect(selectionFromDrag(frames, { start, current })).toEqual(box);
  });

  it("holds the photo that is inside it on screen, where it is on screen", () => {
    const at = random(2);
    for (const way of ways) {
      const frames = framesOf(way);
      const rect = { x: at(300, 900), y: at(200, 500), w: at(100, 600), h: at(100, 500) };
      const region = selectionFromDrag(frames, { start: [rect.x, rect.y], current: [rect.x + rect.w, rect.y + rect.h] });
      // The picture made of it: the region in place of the crop box.
      const cut = makeFrames({ ...geometry(way), crop: region }, { s1: PREVIEW });
      for (let i = 0; i < 50; i += 1) {
        const point = [at(0, PREVIEW.w), at(0, PREVIEW.h)];
        const [wx, wy] = frames.P("S1", "W")(point);
        const [x, y] = cut.P("S1", "S3")(point);
        expect(Math.abs(wx - rect.x - x)).toBeLessThan(1e-9);
        expect(Math.abs(wy - rect.y - y)).toBeLessThan(1e-9);
        const onScreen = wx > rect.x && wx < rect.x + rect.w && wy > rect.y && wy < rect.y + rect.h;
        expect(x > 0 && x < cut.s3.w && y > 0 && y < cut.s3.h).toBe(onScreen);
      }
    }
  });

  it("stays on the same part of the photo when the crop box moves, at its new place on screen", () => {
    const region = { cx: 0.4, cy: 0.45, w: 0.2, h: 0.1 };
    const before = framesOf({ freeAngle: 12.5 });
    const after = framesOf({ freeAngle: 12.5, normalizedCrop: { x: 0.5, y: 0.1, width: 0.3, height: 0.3 } });
    const middle = (frames) => {
      const { x, y, w, h } = selectionRect(frames, region);
      return frames.P("W", "S2n")([x + w / 2, y + h / 2]);
    };
    expect(selectionRect(after, region)).not.toEqual(selectionRect(before, region));
    for (const frames of [before, after]) {
      const [cx, cy] = middle(frames);
      expect(cx).toBeCloseTo(region.cx, 12);
      expect(cy).toBeCloseTo(region.cy, 12);
    }
  });
});

describe("clampDrag", () => {
  const corners = ({ x, y, w, h }) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  // Inside, in S2: the photo is upright there.
  function outside(frames, rect) {
    const { s2 } = frames;
    return Math.max(...corners(rect).map((corner) => {
      const [x, y] = frames.P("W", "S2")(corner);
      return Math.max(-x, x - s2.w, -y, y - s2.h);
    }));
  }

  it("keeps all four corners of the box in the photo, from anywhere to anywhere", () => {
    const at = random(3);
    for (let i = 0; i < 4000; i += 1) {
      const freeAngle = i % 5 ? at(-45, 45) : 0;
      const way = { quarterTurns: Math.floor(at(0, 4)), flipX: at(0, 1) < 0.5, freeAngle };
      const frames = framesOf(way, { w: 2200, h: Math.round(at(700, 2200)) });
      const reach = affine.bbox(photoQuad(frames));
      const anywhere = () => [at(reach.x - 100, reach.x + reach.w + 100), at(reach.y - 100, reach.y + reach.h + 100)];
      const drag = clampDrag(dragQuad(frames), anywhere(), anywhere());
      expect(outside(frames, dragRect(drag))).toBeLessThan(freeAngle ? -1 + 1e-6 : 1e-6);
      const crop = selectionFromDrag(frames, drag);
      expect(cropFits({ ...geometry(way), crop }, frames.s2, 1e-6)).toBe(true);
    }
  });

  it("is a clamp to the photo, each way, when the photo is not straightened", () => {
    const at = random(4);
    for (const turn of D4) {
      const frames = framesOf(turn);
      const { w, h } = frames.s2;
      const clamp = (value, max) => Math.min(Math.max(value, 0), max);
      for (let i = 0; i < 100; i += 1) {
        const start = [at(0, w), at(0, h)];
        const point = [at(-500, w + 500), at(-500, h + 500)];
        const drag = clampDrag(dragQuad(frames), start, point);
        expect(drag.start).toEqual(start);
        expect(drag.current[0]).toBeCloseTo(clamp(point[0], w), 9);
        expect(drag.current[1]).toBeCloseTo(clamp(point[1], h), 9);
      }
      // All of it can be selected, from corner to corner.
      const all = selectionFromDrag(frames, clampDrag(dragQuad(frames), [-3, -3], [w + 50, h + 50]));
      for (const [side, value] of Object.entries({ cx: 0.5, cy: 0.5, w: 1, h: 1 })) expect(all[side]).toBeCloseTo(value, 12);
    }
  });

  it("stops one pixel inside a straightened photo, and leaves room in one a pixel or two across", () => {
    const inS2 = (frames) => dragQuad(frames).map(frames.P("W", "S2"));
    for (const way of ways.filter(({ freeAngle }) => freeAngle)) {
      const frames = framesOf(way);
      const { w, h } = frames.s2;
      const expected = [[1, 1], [w - 1, 1], [w - 1, h - 1], [1, h - 1]];
      inS2(frames).flat().forEach((value, i) => expect(value).toBeCloseTo(expected.flat()[i], 9));
    }
    for (const s1 of [{ w: 2200, h: 2 }, { w: 2, h: 2200 }, { w: 2200, h: 1 }]) {
      const frames = framesOf({ freeAngle: 2.5 }, s1);
      const [[left, top], , [right, bottom]] = inS2(frames);
      // The right way round, and the photo's own middle still in it.
      expect(right - left).toBeGreaterThanOrEqual(s1.w / 2 - 1e-9);
      expect(bottom - top).toBeGreaterThanOrEqual(s1.h / 2 - 1e-9);
    }
  });

  it("leaves a drag inside the photo alone", () => {
    const frames = framesOf({ freeAngle: 20 });
    const [x, y] = frames.P("S2n", "W")([0.5, 0.5]);
    const start = [x - 100, y - 80];
    const point = [x + 120, y + 60];
    expect(clampDrag(dragQuad(frames), start, point)).toEqual({ start, current: point });
  });

  it("goes along the edge with a pointer that is past it, and does not stop there", () => {
    for (const freeAngle of [0, 2.5, 12.5, -30]) {
      const frames = framesOf({ freeAngle });
      const [x, y] = frames.P("S2n", "W")([0.35, 0.5]);
      const quad = dragQuad(frames);
      // Past the right edge, going down.
      const reach = affine.bbox(quad);
      const steps = [0, 60, 120, 180, 240].map((down) => clampDrag(quad, [x, y], [reach.x + reach.w + 400, y + 40 + down]).current);
      for (let i = 1; i < steps.length; i += 1) expect(steps[i][1]).toBeGreaterThan(steps[i - 1][1] + 1);
      for (const [cx, cy] of steps) {
        expect(cx).toBeGreaterThan(x + 100);
        expect(cy).toBeGreaterThan(y);
      }
    }
  });

  // The drag is on the preview, the picture is made of the photo, whose sizes
  // round apart; and past REGION_MAX_EDGE the picture is made smaller.
  it("leaves nothing of the outside in the picture made of the photo", () => {
    const at = random(5);
    for (let i = 0; i < 1000; i += 1) {
      const s1 = { w: Math.round(at(300, 9000)), h: Math.round(at(300, 9000)) };
      const k = Math.min(1, 2200 / Math.max(s1.w, s1.h));
      const way = { quarterTurns: Math.floor(at(0, 4)), flipX: at(0, 1) < 0.5, freeAngle: i % 4 ? at(-45, 45) : 0 };
      const frames = framesOf(way, { w: Math.round(s1.w * k), h: Math.round(s1.h * k) });
      const reach = affine.bbox(photoQuad(frames));
      const [x, y] = frames.P("S2n", "W")([at(0.2, 0.8), at(0.2, 0.8)]);
      const far = [at(0, 1) < 0.5 ? reach.x - 50 : reach.x + reach.w + 50, at(0, 1) < 0.5 ? reach.y - 50 : reach.y + reach.h + 50];
      const region = selectionFromDrag(frames, clampDrag(dragQuad(frames), [x, y], far));
      const { matrix, size } = planRegion({ geometry: geometry(way), region, s1 });
      for (const [px, py] of affine.quad(affine.invert(matrix), { x: 0, y: 0, ...size })) {
        expect(Math.min(px, s1.w - px, py, s1.h - py)).toBeGreaterThan(-1e-6);
      }
    }
  });

  it("opens from a press on the edge, and from one a hair outside", () => {
    for (const freeAngle of [0, 2.5, -2.5, 12.5, -30]) {
      const frames = framesOf({ freeAngle });
      const quad = dragQuad(frames);
      const [mx, my] = frames.P("S2n", "W")([0.5, 0.5]);
      quad.forEach((a, i) => {
        const b = quad[(i + 1) % 4];
        const on = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        for (const past of [0, 1e-9, 0.4]) {
          const press = [on[0] + (on[0] - mx) * past * 1e-2, on[1] + (on[1] - my) * past * 1e-2];
          // Towards the middle, and to the side the edge opens to.
          const drags = [[mx - 60, my - 60], [mx + 60, my - 60], [mx - 60, my + 60], [mx + 60, my + 60]]
            .map((to) => dragRect(clampDrag(quad, press, to)))
            .filter(({ w, h }) => w > 5 && h > 5);
          expect(drags.length).toBeGreaterThan(0);
        }
      });
    }
  });
});

describe("what the overlay shows", () => {
  const IMAGE = { x: 120, y: 60, width: 1100, height: 733.5 };
  const turned = { quarterTurns: 1, flipX: true, freeAngle: 12.5 };
  const region = { cx: 0.5, cy: 0.5, w: 0.2, h: 0.25 };

  it("knows a cropped photo", () => {
    expect(isCropped(geometry())).toBe(true);
    expect(isCropped(geometry({ normalizedCrop: null }))).toBe(false);
    expect(isCropped(geometry({ normalizedCrop: { x: 1e-15, y: 0, width: 1 - 1e-12, height: 1.0000000000000002 } }))).toBe(false);
    expect(isCropped(geometry({ normalizedCrop: { x: 0, y: 0, width: 1, height: 0.99 } }))).toBe(true);
  });

  it("lights the drag, else the selection, else the crop box of a cropped photo, which is not outlined", () => {
    const frames = framesOf(turned);
    const drag = { start: [400, 900], current: [700, 600] };
    expect(litRect(frames, { region, drag, cropped: true })).toEqual({ rect: { x: 400, y: 600, w: 300, h: 300 }, outlined: true });
    expect(litRect(frames, { region, cropped: true })).toEqual({ rect: selectionRect(frames, region), outlined: true });
    const { cx, cy, w, h } = frames.crop;
    expect(litRect(frames, { cropped: true })).toEqual({ rect: { x: cx - w / 2, y: cy - h / 2, w, h }, outlined: false });
    expect(litRect(frames, { cropped: false })).toBeNull();
  });

  it("takes a press that has not become a drag for no selection: that is what it would leave", () => {
    const frames = framesOf(turned);
    const press = { start: [400, 600], current: [400, 600] };
    expect(litRect(frames, { region, drag: press, cropped: true })).toMatchObject({ outlined: false });
    expect(litRect(frames, { region, drag: press, cropped: false })).toBeNull();
    expect(litRect(frames, { region, drag: { ...press, current: [500, 600] }, cropped: false })).toBeNull(); // no height yet
  });

  it("takes it for a drag from a thousandth of the photo on, both ways", () => {
    for (const quarterTurns of [0, 1]) {
      const frames = framesOf({ quarterTurns });
      const drawn = (u, v) => {
        const drag = { start: [400, 600], current: [400 + u * frames.s2.w, 600 + v * frames.s2.h] };
        return litRect(frames, { region, drag })?.outlined ?? false;
      };
      expect(drawn(0.0011, 0.0011)).toBe(true);
      expect(drawn(0.0009, 0.2)).toBe(false);
      expect(drawn(0.2, 0.0009)).toBe(false);
    }
  });

  it("draws an outline around the drag and the selection, none around the crop box", () => {
    const frames = framesOf(turned);
    const drag = { start: [400, 900], current: [700, 600] };
    expect(overlayLayout(frames, IMAGE, { drag, cropped: true }).outlined).toBe(true);
    expect(overlayLayout(frames, IMAGE, { region, cropped: true }).outlined).toBe(true);
    const crop = overlayLayout(frames, IMAGE, { cropped: true });
    expect(crop.lit).not.toBeNull();
    expect(crop.dim.length).toBeGreaterThan(0);
    expect(crop.outlined).toBe(false);
  });

  it("lights the crop box exactly where the crop tool has it on screen", () => {
    for (const way of ways) {
      const s1 = PREVIEW;
      const frames = framesOf(way, s1);
      const image = { x: 120, y: 60, width: frames.s2.w / 2, height: frames.s2.h / 2 };
      const { box, lit } = overlayLayout(frames, image, { cropped: true });
      expect(lit.x + box.x).toBeCloseTo(image.x + CROP.x * image.width, 9);
      expect(lit.y + box.y).toBeCloseTo(image.y + CROP.y * image.height, 9);
      expect(lit.w).toBeCloseTo(CROP.width * image.width, 9);
      expect(lit.h).toBeCloseTo(CROP.height * image.height, 9);
    }
  });

  it("is the photo's own rect, as it is today, when the photo is not straightened", () => {
    const frames = framesOf({});
    const { box, photo, lit, dim } = overlayLayout(frames, IMAGE, { region });
    for (const [side, value] of Object.entries({ x: IMAGE.x, y: IMAGE.y, w: IMAGE.width, h: IMAGE.height })) expect(box[side]).toBeCloseTo(value, 9);
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => {
      expect(photo[i][0]).toBeCloseTo(u * IMAGE.width, 9);
      expect(photo[i][1]).toBeCloseTo(v * IMAGE.height, 9);
    });
    expect(lit.x).toBeCloseTo(0.4 * IMAGE.width, 9);
    expect(lit.h).toBeCloseTo(0.25 * IMAGE.height, 9);
    expect(dim).toHaveLength(4);
  });

  it("reaches as far as the straightened photo, turned about the crop box's middle", () => {
    const frames = framesOf({ freeAngle: 30 });
    const image = { x: 100, y: 50, width: 1100, height: 733.5 };
    const { box, photo } = overlayLayout(frames, image, {});
    const middle = [image.x + (CROP.x + CROP.width / 2) * image.width, image.y + (CROP.y + CROP.height / 2) * image.height];
    const turn = (px, py) => {
      const [dx, dy] = [px - middle[0], py - middle[1]];
      const [cos, sin] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
      return [middle[0] + dx * cos - dy * sin, middle[1] + dx * sin + dy * cos];
    };
    const expected = [turn(100, 50), turn(1200, 50), turn(1200, 783.5), turn(100, 783.5)];
    expected.forEach(([x, y], i) => {
      expect(photo[i][0] + box.x).toBeCloseTo(x, 9);
      expect(photo[i][1] + box.y).toBeCloseTo(y, 9);
    });
  });

  it("darkens all of the box but the lit rect, each part once", () => {
    const frames = framesOf({ freeAngle: 20 });
    const { box, lit, dim } = overlayLayout(frames, IMAGE, { region });
    const area = dim.reduce((sum, { w, h }) => sum + w * h, 0);
    expect(area).toBeCloseTo(box.w * box.h - lit.w * lit.h, 4);
    const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
      * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    for (const rect of dim) expect(overlap(rect, lit)).toBeCloseTo(0, 6);
    expect(overlayLayout(frames, IMAGE, {})).toMatchObject({ lit: null, outlined: false, dim: [] });
  });

  it("darkens nothing above a crop box that starts at the photo's top", () => {
    const frames = framesOf({ normalizedCrop: { x: 0, y: 0, width: 1, height: 0.5 } });
    const { dim } = overlayLayout(frames, IMAGE, { cropped: true });
    expect(dim).toHaveLength(1);
    expect(dim[0].y).toBeCloseTo(IMAGE.height / 2, 9);
    expect(dim[0].w).toBeCloseTo(IMAGE.width, 9);
  });

  it("reads the pointer where it draws, whatever the view's scale and place", () => {
    for (const way of ways) {
      const frames = framesOf(way);
      for (const k of [0.3, 1.7]) {
        const image = { x: -40, y: 25, width: frames.s2.w * k, height: frames.s2.h * k };
        const { box, lit } = overlayLayout(frames, image, { region });
        const corner = overlayPoint(frames, image, [lit.x / box.w, lit.y / box.h]);
        const rect = selectionRect(frames, region);
        expect(corner[0]).toBeCloseTo(rect.x, 8);
        expect(corner[1]).toBeCloseTo(rect.y, 8);
        // And it is the stage's own map the other way.
        const [sx, sy] = affine.apply(stageMatrix(frames, image), corner);
        expect(sx - box.x).toBeCloseTo(lit.x, 8);
        expect(sy - box.y).toBeCloseTo(lit.y, 8);
      }
    }
  });
});
