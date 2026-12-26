import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { d4Dims, makeFrames } from "../../../../shared/editGeometry.mjs";
import { cropOfBox } from "../../../testing/cropOfBox";
import { UPRIGHT } from "../doc/photoDoc";
import { plainCutOf } from "./plainLayer";
import { pictureCutOf } from "./renderPlan";
import { planRoi, roiContentRect, roiPaint } from "./roiRaster";
import { createDraftStore, planDraft } from "./stageDraft";
import { recorder } from "./testing/recordingContext";
import { todaysDraft, todaysPlan } from "./testing/todaysDraft";

const S1 = { w: 6000, h: 4000 };
const PREVIEW = { w: 2200, h: 1467 };
const CROP = { x: 0.55, y: 0.1, width: 0.4, height: 0.6 };
const CROPPED = { ...UPRIGHT, crop: cropOfBox(CROP) };

class Photo {
  constructor({ w, h }) {
    this.naturalWidth = w;
    this.naturalHeight = h;
  }
}

let r;
let sizes;
function fresh() {
  r = recorder();
  sizes = {};
  vi.stubGlobal("document", r.document);
}
beforeEach(() => {
  fresh();
  vi.stubGlobal("HTMLImageElement", Photo);
});
afterEach(() => vi.unstubAllGlobals());

const picture = (name, w, h) => {
  sizes[name] = { w, h };
  return r.picture(name, w, h);
};

// What is on a canvas, as far as its pixels go: the draws on it since it was last sized,
// each with the state set before it and what it drew, as that was then. A canvas that is
// a 1:1 copy of another (one draw at 0, 0 of one its size, nothing set) is that other.
function pixels() {
  const canvases = new Map();
  const canvasOf = (name) => {
    if (!canvases.has(name)) canvases.set(name, { w: 300, h: 150, state: [], ops: [] });
    return canvases.get(name);
  };
  const valueOf = (name) => {
    const c = canvases.get(name);
    if (!c) return { picture: name, ...sizes[name] };
    const [first] = c.ops;
    const copy = c.ops.length === 1 && first.draws && !first.state.length && first.args.join() === "0,0"
      && first.of.w === c.w && first.of.h === c.h;
    return copy ? first.of : { w: c.w, h: c.h, ops: c.ops };
  };
  for (const [on, method, ...args] of r.log) {
    if (/^c\d+$/.test(on)) {
      if (method === "width" || method === "height") Object.assign(canvasOf(on), { [method[0]]: args[0], state: [], ops: [] });
      continue;
    }
    const name = on.replace(/\.ctx$/, "");
    if (!/^c\d+$/.test(name) || method === "getImageData") continue;
    const c = canvasOf(name);
    if (method === "drawImage") {
      const [source, ...at] = args;
      c.ops.push({ draws: true, of: valueOf(source), args: at, state: [...c.state] });
    } else if (["fillRect", "clearRect", "putImageData", "fill", "stroke", "fillText"].includes(method)) {
      c.ops.push({ method, args, state: [...c.state] });
    } else {
      c.state.push([method, ...args]);
    }
  }
  return valueOf;
}

// The pictures of the photo the editor would have: the preview and its turned copy, the
// sharp raster of the crop, and each under a LUT where `lut`.
function picturesOf({ geometry = CROPPED, lut = false, raster = false }) {
  const frames = makeFrames(geometry, { s1: S1 });
  const { w, h } = d4Dims(geometry.orient, PREVIEW.w, PREVIEW.h);
  const turned = [w, h];
  const pictures = {
    preview: picture("preview", PREVIEW.w, PREVIEW.h),
    transformedPreview: picture("turned", ...turned),
    gradedPreview: lut ? picture("graded preview", PREVIEW.w, PREVIEW.h) : null,
    gradedTransformed: lut ? picture("graded turned", ...turned) : null,
    gradedId: lut ? "lut" : null,
    lutShown: lut,
    frames,
    s1: S1,
  };
  if (raster) {
    const plan = planRoi({ source: new Photo(S1), frames, previewScale: PREVIEW.w / S1.w });
    pictures.roi = { ...plan, key: "roi", canvas: picture("roi", plan.size.w, plan.size.h) };
    pictures.gradedRoi = lut ? { id: "lut", canvas: picture("graded roi", plan.size.w, plan.size.h) } : null;
  }
  return { pictures, geometry };
}

const GEOMETRIES = {
  upright: CROPPED,
  straightened: { ...CROPPED, angle: 7.3 },
  "turned, straightened": { ...CROPPED, orient: { q: 1, flop: false }, angle: -3.1 },
  mirrored: { ...CROPPED, orient: { q: 0, flop: true } },
  "mirrored top to bottom": { ...CROPPED, orient: { q: 2, flop: true }, angle: 2 },
};

// A straightened draft without where its picture is drawn on the cut, which is given apart:
// [x, y] of each such draw.
function apart(value, angle) {
  const places = [];
  const without = (v) => {
    if (Array.isArray(v)) return v.map(without);
    if (!v || typeof v !== "object") return v;
    const turned = v.draws && v.state.some(([method]) => method === "rotate");
    if (turned) places.push(v.args);
    return Object.fromEntries(Object.entries(v).map(([key, of]) => [key, turned && key === "args" ? "…" : without(of)]));
  };
  return angle ? { value: without(value), places } : { value, places };
}

describe("the stage's draft in a frame", () => {
  // R4's C6: today's plain.get() (frozen in testing/todaysDraft.js), the same pixels. But a
  // straightened one is turned about the point the file is (RC1's P1-C2, pictureCutOf),
  // where that draft was turned about the middle of the crop on whole pixels of its picture:
  // as many pixels, of the same size, under one of them away, and just where that is.
  for (const [label, geometry] of Object.entries(GEOMETRIES)) {
    for (const raster of [false, true]) {
      for (const strength of [null, 0.4, 1]) {
        const at = `${label}, ${raster ? "the sharp raster" : "the preview"}, ${strength === null ? "no LUT" : `LUT at ${strength}`}`;
        it(`${geometry.angle ? "is today's, turned about the file's own point" : "is today's, pixel for pixel"}: ${at}`, () => {
          const lut = strength !== null;
          const asked = { geometry, lut, raster };
          fresh();
          const { pictures } = picturesOf(asked);
          const today = todaysPlan({
            base: pictures.transformedPreview, graded: pictures.gradedTransformed, gradedId: pictures.gradedId,
            gradedRevision: "1", strength: strength ?? 1, lutShown: lut, crop: CROP, freeAngle: geometry.angle,
            roi: pictures.roi ?? null, gradedRoi: pictures.gradedRoi ?? null, frames: pictures.frames,
          });
          const made = todaysDraft(today);
          const before = pixels()(r.nameOf(made));

          fresh();
          const again = picturesOf(asked);
          const plan = planDraft({ pictures: again.pictures, geometry, strength: strength ?? 1, gradedRevision: "1" });
          expect([plan.tier, plan.lutId], at).toEqual([today.tier, today.lutId]);
          expect(plan.tier, at).toBe(raster ? "roi" : "preview");
          const store = createDraftStore();
          const drawn = store.content(plan);
          const after = pixels()(r.nameOf(drawn));
          const [is, was] = [apart(after, geometry.angle), apart(before, geometry.angle)];
          expect(is.value, at).toEqual(was.value);
          expect(is.places.length > 0, at).toBe(!!geometry.angle);
          // Of the picture drawn: the preview, or the raster of a part of the photo.
          const { roi, frames, transformedPreview: base } = again.pictures;
          const cut = raster
            ? pictureCutOf(geometry, { s1: S1, size: roiPaint(frames, roi).size, whole: roiContentRect(frames, roi, null) })
            : plainCutOf(geometry, { s1: S1, base });
          for (const [i, [x, y]] of is.places.entries()) {
            expect(Math.hypot(x - was.places[i][0], y - was.places[i][1]), at).toBeLessThan(1);
            expect(Math.hypot(x + cut.x + cut.width / 2, y + cut.y + cut.height / 2), at).toBeLessThan(0.002);
          }
          expect(after.picture ?? after.ops?.length, at).toBeTruthy(); // something was drawn
        });
      }
    }
  }

  it("of the preview tier where that is asked, where the stage draws the raster", () => {
    const { pictures, geometry } = picturesOf({ raster: true, lut: true });
    expect(planDraft({ pictures, geometry, strength: 0.5 }).tier).toBe("roi");
    expect(planDraft({ pictures, geometry, strength: 0.5, tier: "preview" }).tier).toBe("preview");
    const without = picturesOf({ lut: true });
    expect(planDraft({ ...without, strength: 0.5, tier: "roi" })).toBe(null);
  });

  it("keeps the cuts: a strength is one mix, the same draft nothing new", () => {
    const { pictures, geometry } = picturesOf({ lut: true });
    const store = createDraftStore();
    const at = (strength) => store.content(planDraft({ pictures, geometry, strength, gradedRevision: "1" }));
    const first = at(0.4);
    const cuts = r.log.filter(([, method]) => method === "rotate" || method === "translate").length;
    expect(at(0.4)).toBe(first);
    at(0.6);
    expect(r.log.filter(([, method]) => method === "rotate" || method === "translate").length).toBe(cuts);
    expect(at(1)).not.toBe(first);
  });

  it("is of the preview where the raster has been let go of since", () => {
    const { pictures, geometry } = picturesOf({ raster: true });
    const plan = planDraft({ pictures, geometry });
    pictures.roi.canvas.width = 0;
    const drawn = createDraftStore().content(plan);
    expect(pixels()(r.nameOf(drawn))).toMatchObject({ ops: [expect.objectContaining({ of: expect.objectContaining({ picture: "turned" }) })] });
  });

  it("has a key that changes with whatever changes the pixels, and only with that", () => {
    const { pictures, geometry } = picturesOf({ lut: true });
    const keyOf = (patch = {}, changes = {}, picturesPatch = {}) => planDraft({
      pictures: { ...pictures, ...picturesPatch }, geometry: { ...geometry, ...changes }, strength: 0.5, gradedRevision: "1", ...patch,
    }).key;
    const key = keyOf();
    const changed = {
      "another picture": keyOf({}, {}, { transformedPreview: picture("turned", PREVIEW.w, PREVIEW.h) }),
      "another crop": keyOf({}, { crop: cropOfBox({ ...CROP, x: 0.5 }) }),
      "another angle": keyOf({}, { angle: 2.5 }),
      "another LUT": keyOf({}, {}, { gradedId: "other" }),
      "the LUT's file replaced": keyOf({ gradedRevision: "2" }),
      "another strength": keyOf({ strength: 0.51 }),
      "no LUT": keyOf({}, {}, { lutShown: false }),
    };
    for (const [label, next] of Object.entries(changed)) expect(next, label).not.toBe(key);
    expect(new Set(Object.values(changed)).size).toBe(Object.keys(changed).length);
    expect(keyOf()).toBe(key);
    for (const d of [1e-9, -1e-9, 1e-7]) {
      expect(keyOf({}, { crop: cropOfBox({ x: CROP.x + d, y: CROP.y - d, width: CROP.width - d, height: CROP.height + d }) })).toBe(key);
    }
  });
});
