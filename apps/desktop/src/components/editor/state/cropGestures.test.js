import { env } from "node:process";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  constrainCrop, cropFits, d4Dims, d4FromLegacy, d4ToLegacy, geometryFromLegacy, mirrorGeometry, turnGeometry,
} from "../../../../shared/editGeometry.mjs";
import { createCenteredCrop, getAspectRatio, MAX_FREE_ANGLE, MIN_CROP_SIZE, symmetricResize } from "../cropMath";
import { getBasePlacement, getImageRect, MAX_IMAGE_ZOOM, MIN_IMAGE_ZOOM } from "../imageMath";
import {
  aspectCrop, carriedNodes, carryCrop, centredTurnEdit, cropFromScreen, edgeOf, minZoomOf, panCrop, resizeCrop, screenCrop,
  straighten, turnEdit, wheelZoom, zoomCrop,
} from "./cropGestures";
import { centreCrop, clampImagePlacement, getMinZoomForCrop, getNormalizedCrop, transformCrop } from "./cropPixels.reference";
import { BASE_STATE } from "./editorStateModel";

const WINDOWS = [{ width: 1440, height: 860 }, { width: 1100, height: 700 }, { width: 2000, height: 1200 }];
const PHOTO = { width: 2200, height: 1467 };
const PHOTOS = [PHOTO, { width: 1467, height: 2200 }, { width: 2200, height: 1238 }, { width: 900, height: 600 }];
const HANDLES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
const RATIOS = ["free", "original", "1:1", "3:2", "9:16"];
const WHOLE = { cx: 0.5, cy: 0.5, w: 1, h: 1 };
const KEYS = ["cx", "cy", "w", "h"];
const PLACED = getBasePlacement(WINDOWS[0], PHOTO);

// Bounded runs; EDIT_FUZZ_RUNS=60 makes more.
const FUZZ_RUNS = Number(env.EDIT_FUZZ_RUNS) || 2;

function randomFrom(seed) {
  let s = seed;
  const random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  const between = (a, b) => a + (b - a) * random();
  return { random, between, pick: (list) => list[Math.floor(random() * list.length)] };
}

const turnedTo = (orient, source) => {
  const { w, h } = d4Dims(orient, source.width, source.height);
  return { width: w, height: h };
};
const sizeOf = (state, source) => turnedTo(d4FromLegacy(state), source);
const fits = ({ crop, angle }, preview) => cropFits({ crop, angle }, { w: preview.width, h: preview.height });
// The whole geometry of an upright photo that is at this edit.
const upright = ({ crop, angle }) => ({ ...geometryFromLegacy(BASE_STATE), crop, angle });
// The crop panel's four buttons.
const TURNS = [
  (geometry) => turnGeometry(geometry, -1), (geometry) => turnGeometry(geometry, 1),
  (geometry) => mirrorGeometry(geometry, "h"), (geometry) => mirrorGeometry(geometry, "v"),
];
const [, RIGHT, FLIP_H, FLIP_V] = TURNS;
// What the ones in pixels are told of a turn: the orientation and the angle after it.
const patchOf = ({ orient, angle }) => ({ ...d4ToLegacy(orient), freeAngle: angle });
// How far the turned box is from the photo's nearest edge, in the preview's px.
function clearance({ crop, angle }, { width, height }) {
  const rad = (Math.abs(angle) * Math.PI) / 180;
  const [x, y, across, down] = [crop.cx * width, crop.cy * height, crop.w * width, crop.h * height];
  const w = across * Math.cos(rad) + down * Math.sin(rad);
  const h = across * Math.sin(rad) + down * Math.cos(rad);
  return Math.min(x - w / 2, y - h / 2, width - x - w / 2, height - y - h / 2);
}
// The furthest two crops are apart, in the preview's px.
const apart = (a, b, { width, height }) => Math.max(...KEYS.map((key) => Math.abs(a[key] - b[key]) * (key === "cx" || key === "w" ? width : height)));

// A crop inside the photo, at an angle or not.
function someEdit({ random, between }, preview, angled = random() < 0.5) {
  const w = between(0.08, 0.6);
  const h = between(0.08, 0.6);
  const level = { crop: { cx: between(w / 2, 1 - w / 2), cy: between(h / 2, 1 - h / 2), w, h }, zoom: between(1, 3), angle: 0 };
  return angled ? straighten(level, between(-30, 30), preview) : level;
}

describe("a crop on a stage and back", () => {
  it("is where the photo and the box are drawn", () => {
    const edit = { crop: { cx: 0.3, cy: 0.6, w: 0.4, h: 0.5 }, zoom: 1.7, angle: 4 };
    const px = screenCrop(edit, PHOTO, PLACED);
    expect(px.cropRect.x + px.cropRect.width / 2).toBeCloseTo(PLACED.centerX, 9);
    expect(px.cropRect.y + px.cropRect.height / 2).toBeCloseTo(PLACED.centerY, 9);
    const box = getNormalizedCrop(px, getImageRect(px, PHOTO, PLACED));
    expect(box.x + box.width / 2).toBeCloseTo(0.3, 12);
    expect(box.y + box.height / 2).toBeCloseTo(0.6, 12);
    expect(box.width).toBeCloseTo(0.4, 12);
    expect(box.height).toBeCloseTo(0.5, 12);
  });

  it("comes back as it was, on every stage", () => {
    const chance = randomFrom(11);
    for (let i = 0; i < 1000; i += 1) {
      const preview = chance.pick(PHOTOS);
      const placement = getBasePlacement(chance.pick(WINDOWS), preview);
      const edit = someEdit(chance, preview);
      const px = screenCrop(edit, preview, placement);
      const crop = cropFromScreen(px, preview, placement);
      for (const key of KEYS) expect(crop[key]).toBeCloseTo(edit.crop[key], 12);
      const again = screenCrop({ ...edit, crop }, preview, placement);
      for (const side of ["x", "y", "width", "height"]) expect(Math.abs(again.cropRect[side] - px.cropRect[side])).toBeLessThan(1e-9);
      expect(Math.abs(again.imageOffsetX - px.imageOffsetX)).toBeLessThan(1e-9);
      expect(Math.abs(again.imageOffsetY - px.imageOffsetY)).toBeLessThan(1e-9);
    }
  });

  it("the whole photo is exactly that", () => {
    for (const preview of PHOTOS) for (const size of WINDOWS) for (const zoom of [1, 1.37, 7.7]) {
      const placement = getBasePlacement(size, preview);
      expect(cropFromScreen(screenCrop({ crop: WHOLE, zoom }, preview, placement), preview, placement)).toEqual(WHOLE);
    }
    // And one that is made so by zooming out of it, to whatever the pixels come.
    const { between, pick } = randomFrom(3);
    for (let i = 0; i < 300; i += 1) {
      const side = between(0.1, 0.9);
      const start = { crop: { cx: between(side / 2, 1 - side / 2), cy: 0.5, w: side, h: side }, zoom: between(1, 3), angle: 0 };
      expect(zoomCrop(start, 0.1, pick(PHOTOS)).crop).toEqual(WHOLE);
    }
  });
});

// The gestures as useCropTool made them in the stage's pixels. Without an angle they
// are the same. With one, the room kept at the photo's edge was 2 px of the screen, and
// so another in every window; a small box in a small one lost the most by it.
describe("the gestures against the ones in pixels", () => {
  const inPixels = {
    pan: (px, { dx, dy }, p, pl) => clampImagePlacement({ ...px, imageOffsetX: px.imageOffsetX + dx, imageOffsetY: px.imageOffsetY + dy }, p, pl),
    resize(px, { handle, point, aspectKey }, p, pl) {
      const was = px.cropRect;
      const rect = symmetricResize(was, handle, point, getAspectRatio(aspectKey, was.width / was.height));
      const zoom = Math.min(Math.max(px.imageZoom, getMinZoomForCrop(rect, p, pl, px.freeAngle), MIN_IMAGE_ZOOM), MAX_IMAGE_ZOOM);
      const k = zoom / px.imageZoom;
      let dx = 0;
      let dy = 0;
      if (handle.includes("w")) dx = (rect.width - k * was.width) / 2;
      if (handle.includes("e")) dx = (k * was.width - rect.width) / 2;
      if (handle.includes("n")) dy = (rect.height - k * was.height) / 2;
      if (handle.includes("s")) dy = (k * was.height - rect.height) / 2;
      return clampImagePlacement({ ...px, imageZoom: zoom, cropRect: rect, imageOffsetX: px.imageOffsetX * k + dx, imageOffsetY: px.imageOffsetY * k + dy }, p, pl);
    },
    zoom: (px, { zoom }, p, pl) => clampImagePlacement({ ...px, imageZoom: zoom }, p, pl),
    straighten: (px, { angle }, p, pl) => clampImagePlacement({ ...px, freeAngle: angle }, p, pl),
    aspect(px, { aspectKey }, p, pl) {
      const photo = getImageRect(px, p, pl);
      const aspect = getAspectRatio(aspectKey, photo.width / photo.height);
      return clampImagePlacement({ ...px, cropRect: createCenteredCrop(photo.width, photo.height, aspect, pl.centerX, pl.centerY) }, p, pl);
    },
  };
  const inThePhoto = {
    pan: (edit, { dx, dy }, p, pl) => panCrop(edit, dx, dy, p, pl),
    resize: (edit, { handle, point, aspectKey }, p, pl) => resizeCrop(edit, handle, point, { aspectKey }, p, pl),
    zoom: (edit, { zoom }, p) => zoomCrop(edit, zoom, p),
    straighten: (edit, { angle }, p) => straighten(edit, angle, p),
    aspect: (edit, { aspectKey }, p) => aspectCrop(edit, aspectKey, p),
  };
  const moves = {
    pan: ({ between }) => ({ dx: between(-300, 300), dy: between(-300, 300) }),
    resize: ({ between, pick }, { cropRect }, pl) => ({
      handle: pick(HANDLES), aspectKey: pick(RATIOS),
      point: { x: pl.centerX + between(-0.7, 0.7) * cropRect.width, y: pl.centerY + between(-0.7, 0.7) * cropRect.height },
    }),
    zoom: ({ between }) => ({ zoom: between(0.3, 6) }),
    straighten: ({ between }) => ({ angle: between(-30, 30) }),
    aspect: ({ pick }) => ({ aspectKey: pick(RATIOS) }),
  };
  // How far off `count` of them are: the crops in the preview's px, sorted, and the
  // zoom at worst.
  function compare(name, count, { angled }) {
    const chance = randomFrom(97);
    const crops = [];
    let zoom = 0;
    for (let i = 0; i < count; i += 1) {
      const preview = chance.pick(PHOTOS);
      const placement = getBasePlacement(chance.pick(WINDOWS), preview);
      const edit = someEdit(chance, preview, angled);
      const px = screenCrop(edit, preview, placement);
      const move = moves[name](chance, px, placement);
      const then = inPixels[name](px, move, preview, placement);
      const now = inThePhoto[name](edit, move, preview, placement);
      crops.push(apart(cropFromScreen(then, preview, placement), now.crop, preview));
      // Of one ratio chosen again the zoom is kept.
      if (now !== edit) zoom = Math.max(zoom, Math.abs(then.imageZoom / now.zoom - 1));
    }
    return { crops: crops.sort((a, b) => a - b), zoom };
  }

  // Zoomed out, a handle puts the zoom up to the least the slider had.
  it("resize: the same where the view is zoomed out", () => {
    const { between, pick } = randomFrom(41);
    let raised = 0;
    for (let i = 0; i < 500; i += 1) {
      const preview = pick(PHOTOS);
      const placement = getBasePlacement(pick(WINDOWS), preview);
      const w = between(0.4, 0.9);
      const h = between(0.4, 0.9);
      const edit = { crop: { cx: between(w / 2, 1 - w / 2), cy: between(h / 2, 1 - h / 2), w, h }, zoom: between(0.3, 0.9), angle: 0 };
      const px = screenCrop(edit, preview, placement);
      const move = moves.resize({ between, pick }, px, placement);
      const then = inPixels.resize(px, move, preview, placement);
      const now = inThePhoto.resize(edit, move, preview, placement);
      expect(apart(cropFromScreen(then, preview, placement), now.crop, preview)).toBeLessThan(2200e-12);
      expect(Math.abs(then.imageZoom / now.zoom - 1)).toBeLessThan(1e-12);
      if (now.zoom === MIN_IMAGE_ZOOM) raised += 1;
    }
    expect(raised).toBeGreaterThan(50);
  });

  for (const name of Object.keys(moves)) {
    if (name !== "straighten") {
      it(`${name}: the same without an angle`, () => {
        const { crops, zoom } = compare(name, 2000, { angled: false });
        expect(crops.at(-1)).toBeLessThan(2200e-12);
        expect(zoom).toBeLessThan(1e-12);
      });
    }
    it(`${name}: within 7 px of the preview with one, 99 times of 100`, () => {
      const { crops } = compare(name, 2000, { angled: true });
      expect(crops[0.99 * crops.length]).toBeLessThan(7);
      expect(crops.at(-1)).toBeLessThan(30);
    });
  }
});

describe("what did not change is as it was", () => {
  const starts = (angled) => {
    const chance = randomFrom(5);
    return Array.from({ length: 200 }, () => someEdit(chance, PHOTO, angled));
  };

  for (const angled of [false, true]) {
    it(`a gesture that changes nothing gives its start back${angled ? ", at an angle" : ""}`, () => {
      for (const start of [...starts(angled), { crop: WHOLE, zoom: 1, angle: 0 }, { crop: WHOLE, zoom: 2.2, angle: 0 }]) {
        expect(panCrop(start, 0, 0, PHOTO, PLACED)).toBe(start);
        expect(zoomCrop(start, start.zoom, PHOTO)).toBe(start);
        expect(zoomCrop(start, minZoomOf(start, PHOTO), PHOTO).crop.cx).toBeGreaterThan(0);
        expect(straighten(start, start.angle, PHOTO)).toBe(start);
        // A handle let go of where it is.
        const { cropRect } = screenCrop(start, PHOTO, PLACED);
        const middle = { x: PLACED.centerX, y: PLACED.centerY };
        const at = {
          n: { ...middle, y: cropRect.y }, w: { ...middle, x: cropRect.x }, se: { x: cropRect.x + cropRect.width, y: cropRect.y + cropRect.height },
        };
        for (const [handle, point] of Object.entries(at)) {
          if (Math.min(cropRect.width, cropRect.height) > MIN_CROP_SIZE) expect(resizeCrop(start, handle, point, { aspectKey: "free" }, PHOTO, PLACED)).toBe(start);
        }
      }
    });
  }

  it("the photo moved under the box leaves its size and the zoom, to the bit", () => {
    for (const start of [...starts(false), ...starts(true)]) {
      const { crop, zoom, angle } = panCrop(start, 37, -19, PHOTO, PLACED);
      expect([crop.w, crop.h, zoom, angle]).toEqual([start.crop.w, start.crop.h, start.zoom, start.angle]);
      const before = screenCrop(start, PHOTO, PLACED).cropRect;
      expect(screenCrop({ crop, zoom, angle }, PHOTO, PLACED).cropRect).toEqual(before);
    }
  });

  it("a ratio chosen again, 40 times, at an angle: what it was after the first", () => {
    for (const aspectKey of RATIOS) {
      const first = aspectCrop(straighten({ crop: WHOLE, zoom: 1, angle: 0 }, 5, PHOTO), aspectKey, PHOTO);
      let edit = first;
      for (let i = 0; i < 40; i += 1) edit = aspectCrop(edit, aspectKey, PHOTO);
      expect(edit).toBe(first);
    }
  });

  it("the zoom out and back to where its slider began, from where it has come to", () => {
    for (const start of [...starts(false), ...starts(true)]) {
      let edit = start;
      for (const zoom of [1.3, 2.1, 1.7, 1.1]) edit = zoomCrop(edit, start.zoom * zoom, PHOTO, start);
      expect(edit.crop).not.toEqual(start.crop);
      expect(zoomCrop(edit, start.zoom, PHOTO, start)).toEqual(start);
      // Not to the angle it was at there.
      expect(zoomCrop({ ...edit, angle: start.angle + 1 }, start.zoom, PHOTO, start).angle).toBe(start.angle + 1);
      // Where it is already, what it began at does not count.
      const bit = { ...start, crop: { ...start.crop, w: start.crop.w * (1 - 2 ** -52) } };
      expect(zoomCrop(start, start.zoom, PHOTO, bit)).toBe(start);
    }
  });

  it("a handle of the largest box of its ratio, pulled out, only zooms: the crop is the same one", () => {
    const start = aspectCrop({ crop: WHOLE, zoom: 1, angle: 0 }, "1:1", PHOTO);
    const { cropRect } = screenCrop(start, PHOTO, PLACED);
    const out = resizeCrop(start, "se", { x: cropRect.x + cropRect.width + 60, y: cropRect.y + cropRect.height + 60 }, { aspectKey: "1:1" }, PHOTO, PLACED);
    expect(out.crop).toBe(start.crop);
    expect(out.zoom).toBeGreaterThan(1.1);
  });
});

// 2.35:1 on its side is no preset, and holds the box all the same.
it("a handle keeps the box in a ratio of its own", () => {
  const ratio = { aspectKey: "custom", customAspect: { w: 1, h: 2.35 } };
  const preview = { width: PHOTO.height, height: PHOTO.width };
  const placement = getBasePlacement(WINDOWS[0], preview);
  const { between, pick } = randomFrom(13);
  const reach = () => pick([-1, 1]) * between(0.3, 0.7);
  for (const handle of HANDLES) {
    for (let i = 0; i < 20; i += 1) {
      // Whatever its shape: a drag makes it one of the ratio's.
      const start = { crop: { cx: 0.5, cy: 0.5, w: between(0.3, 0.7), h: between(0.3, 0.7) }, zoom: between(1, 2), angle: 0 };
      const { cropRect } = screenCrop(start, preview, placement);
      const point = { x: placement.centerX + reach() * cropRect.width, y: placement.centerY + reach() * cropRect.height };
      const { crop } = resizeCrop(start, handle, point, ratio, preview, placement);
      expect((crop.w * preview.width) / (crop.h * preview.height), handle).toBeCloseTo(1 / 2.35, 9);
    }
  }
});

describe("another window", () => {
  it("is no gesture: looked at in any, the crop is the one it was", () => {
    const chance = randomFrom(8);
    for (let i = 0; i < 500; i += 1) {
      const preview = chance.pick(PHOTOS);
      const start = someEdit(chance, preview);
      for (const size of WINDOWS) {
        const placement = getBasePlacement(size, preview);
        expect(panCrop(start, 0, 0, preview, placement)).toBe(start);
        expect(cropFromScreen(screenCrop(start, preview, placement), preview, placement)).toMatchObject(
          Object.fromEntries(KEYS.map((key) => [key, expect.closeTo(start.crop[key], 12)])),
        );
      }
    }
  });

  it("makes no other crop of a pointer moved as far over the photo", () => {
    const chance = randomFrom(21);
    for (let i = 0; i < 300; i += 1) {
      const start = someEdit(chance, PHOTO);
      const [dx, dy] = [chance.between(-400, 400), chance.between(-400, 400)];
      const crops = WINDOWS.map((size) => {
        const placement = getBasePlacement(size, PHOTO);
        return panCrop(start, dx * placement.fitScale, dy * placement.fitScale, PHOTO, placement).crop;
      });
      for (const crop of crops) for (const key of KEYS) expect(crop[key]).toBeCloseTo(crops[0][key], 12);
    }
  });

  it("makes no other crop of a turn or a mirror, to the bit", () => {
    const chance = randomFrom(34);
    for (let i = 0; i < 200; i += 1) {
      const edit = someEdit(chance, PHOTO);
      const geometry = upright(edit);
      for (const turn of TURNS) {
        const crops = WINDOWS.map((size) => turnEdit({ geometry, zoom: edit.zoom }, turn(geometry), PHOTO, size).geometry.crop);
        expect(crops[1]).toEqual(crops[0]);
        expect(crops[2]).toEqual(crops[0]);
      }
    }
  });
});

describe("the box stays inside the photo", () => {
  // Every gesture, turn and mirror, the window another one at every step.
  function run(seed, steps) {
    const chance = randomFrom(seed);
    const { random, between, pick } = chance;
    const source = pick(PHOTOS);
    let geometry = geometryFromLegacy(BASE_STATE);
    let zoom = 1;
    const seen = { zooms: 0, least: Infinity };
    for (let i = 0; i < steps; i += 1) {
      const window = pick(WINDOWS);
      const preview = turnedTo(geometry.orient, source);
      const placement = getBasePlacement(window, preview);
      const edit = { crop: geometry.crop, zoom, angle: geometry.angle };
      const gestures = {
        pan: () => panCrop(edit, between(-150, 150), between(-150, 150), preview, placement),
        resize() {
          const { cropRect } = screenCrop(edit, preview, placement);
          const point = { x: placement.centerX + between(-0.65, 0.65) * cropRect.width, y: placement.centerY + between(-0.65, 0.65) * cropRect.height };
          return resizeCrop(edit, pick(HANDLES), point, { aspectKey: geometry.aspect, customAspect: geometry.customAspect }, preview, placement);
        },
        zoom: () => zoomCrop(edit, between(0.3, 20.3), preview),
        aspect() {
          const aspect = pick([...RATIOS, "2.35:1"]);
          geometry = { ...geometry, aspect, customAspect: null };
          return aspectCrop(edit, aspect, preview);
        },
        angle: () => straighten(edit, between(-30, 30), preview),
        upright: () => straighten(edit, 0, preview),
        wheel: () => ({ ...edit, zoom: wheelZoom(edit, Math.exp(between(-0.5, 0.5)), preview, placement) }),
      };
      const turns = { turn: TURNS.slice(0, 2), flip: TURNS.slice(2) };
      const name = pick([...Object.keys(gestures), ...Object.keys(turns)]);
      if (name in gestures) {
        const out = gestures[name]();
        geometry = { ...geometry, crop: out.crop, angle: out.angle };
        zoom = out.zoom;
      } else {
        const turned = pick(turns[name])(geometry);
        ({ geometry, zoom } = random() < 0.5
          ? centredTurnEdit(geometry, turned, source)
          : turnEdit({ geometry, zoom }, turned, source, window));
      }
      const at = `seed ${seed}, step ${i}, ${name}`;
      const now = turnedTo(geometry.orient, source);
      const then = { crop: geometry.crop, zoom, angle: geometry.angle };
      if (![...KEYS.map((key) => geometry.crop[key]), zoom].every((v) => Number.isFinite(v) && v > 0)) throw new Error(`${at}: not a crop`);
      if (!fits(then, now)) throw new Error(`${at}: out of the photo`);
      if (then.angle) seen.least = Math.min(seen.least, clearance(then, now));
      if (zoom > MAX_IMAGE_ZOOM) throw new Error(`${at}: zoom ${zoom}`);
      if (zoom === MAX_IMAGE_ZOOM) seen.zooms += 1;
    }
    return seen;
  }

  for (let seed = 1; seed <= FUZZ_RUNS; seed += 1) {
    it(`through gestures, turns, mirrors and windows (${seed})`, () => {
      const { least, zooms } = run(seed * 6007, 1000);
      expect(least).toBeGreaterThan(1.5 - 1e-6);
      // Not every seed zooms in all the way; these do.
      if (seed <= 2) expect(zooms).toBeGreaterThan(0);
    });
  }

  it("a small box turned at a large zoom is not refitted past the largest one, not by a bit", () => {
    const geometry = upright({ crop: { cx: 0.5, cy: 0.5, w: 0.005, h: 0.005 }, angle: 0 });
    const zooms = [17.28, 17.35, 17.45, 17.78, 17.85, 17.89]
      .map((zoom) => turnEdit({ geometry, zoom }, RIGHT(geometry), { width: 2200, height: 1467 }, { width: 1440, height: 860 }).zoom);
    expect(zooms).toEqual(zooms.map(() => MAX_IMAGE_ZOOM));
  });

  it("on a photo with layers, straightened and then mirrored", () => {
    for (const angle of [2, 5, 10, 20]) {
      for (const mirror of [FLIP_H, FLIP_V]) {
        const before = straighten({ crop: WHOLE, zoom: 1, angle: 0 }, angle, PHOTO);
        const geometry = upright(before);
        const after = centredTurnEdit(geometry, mirror(geometry), PHOTO);
        const edit = { crop: after.geometry.crop, zoom: after.zoom, angle: after.geometry.angle };
        expect(edit.angle).toBe(-angle);
        expect(fits(edit, PHOTO)).toBe(true);
        expect(clearance(edit, PHOTO)).toBeGreaterThan(1.5 - 1e-6);
        // As large as it was once the crop tool had put it right.
        const px = { ...BASE_STATE, ...screenCrop(before, PHOTO, PLACED) };
        const then = clampImagePlacement(centreCrop(px, patchOf(after.geometry), PHOTO, WINDOWS[0]), PHOTO, PLACED);
        expect(apart(edit.crop, cropFromScreen(then, PHOTO, PLACED), PHOTO)).toBeLessThan(4);
      }
    }
  });

  it("zoomed in as far as it goes: the box gives way", () => {
    const tight = { crop: { cx: 0.06, cy: 0.06, w: 0.1, h: 0.1 }, zoom: MAX_IMAGE_ZOOM, angle: 0 };
    // A box as large as the photo, at 20 times: straightened it would have to be zoomed on.
    const straight = { crop: WHOLE, zoom: MAX_IMAGE_ZOOM, angle: 0 };
    for (const out of [straighten(straight, 12, PHOTO), aspectCrop({ ...straighten(tight, 30, PHOTO) }, "1:1", PHOTO), straighten({ ...straight, zoom: 19 }, MAX_FREE_ANGLE, PHOTO)]) {
      expect(out.zoom).toBe(MAX_IMAGE_ZOOM);
      expect(fits(out, PHOTO)).toBe(true);
      expect(clearance(out, PHOTO)).toBeGreaterThan(1.5 - 1e-6);
    }
  });

  it("however small the photo is", () => {
    for (const size of [1, 2, 3, 8, 16, 64, 150]) {
      for (const angle of [2, 12, 45]) {
        for (const preview of [{ width: size, height: size }, { width: size * 3, height: size }]) {
          const out = straighten({ crop: WHOLE, zoom: 1, angle: 0 }, angle, preview);
          expect(KEYS.every((key) => Number.isFinite(out.crop[key])), `${size}`).toBe(true);
          expect(fits(out, preview), `${size} at ${angle}`).toBe(true);
          expect(edgeOf(preview)).toBeLessThanOrEqual(size * 0.01);
        }
      }
    }
    expect(edgeOf(PHOTO)).toBe(1.5);
  });
});

describe("the wheel in the crop tool", () => {
  it("zooms the view, down to a box of 48 px and up to 20 times", () => {
    const edit = { crop: { cx: 0.5, cy: 0.5, w: 0.2, h: 0.4 }, zoom: 1, angle: 0 };
    expect(wheelZoom(edit, 1.5, PHOTO, PLACED)).toBe(1.5);
    const smallest = wheelZoom(edit, 1e-4, PHOTO, PLACED);
    const { cropRect } = screenCrop({ ...edit, zoom: smallest }, PHOTO, PLACED);
    expect(Math.min(cropRect.width, cropRect.height)).toBeCloseTo(MIN_CROP_SIZE, 9);
    expect(wheelZoom(edit, 1e4, PHOTO, PLACED)).toBe(MAX_IMAGE_ZOOM);
  });

  it("does not jump where a box is smaller than that already", () => {
    const edit = { crop: { cx: 0.5, cy: 0.5, w: 0.01, h: 0.01 }, zoom: 1, angle: 0 };
    expect(wheelZoom(edit, 0.9, PHOTO, PLACED)).toBe(1);
    expect(wheelZoom(edit, 1.1, PHOTO, PLACED)).toBe(1.1);
  });
});

describe("turns and mirrors", () => {
  const ORIENTATIONS = [0, 1, 2, 3].flatMap((q) => [false, true].map((flop) => ({ q, flop })));

  // Worst of `count` against transformCrop, in the preview's px.
  function compare(count, angled) {
    const chance = randomFrom(angled ? 71 : 70);
    let crop = 0;
    let zoomOff = 0;
    for (let i = 0; i < count; i += 1) {
      const source = chance.pick(PHOTOS);
      const orient = chance.pick(ORIENTATIONS);
      const preview = turnedTo(orient, source);
      const edit = someEdit(chance, preview, angled);
      const geometry = { ...upright(edit), orient, aspect: chance.pick(["free", "3:2", "2.35:1", "original"]) };
      const viewport = chance.pick(WINDOWS);
      const turned = chance.pick(TURNS)(geometry);
      const state = { ...BASE_STATE, ...patchOf(geometry), aspectKey: geometry.aspect };
      const then = transformCrop(
        { ...state, ...screenCrop(edit, preview, getBasePlacement(viewport, preview)) }, patchOf(turned), source, viewport,
      );
      const now = turnEdit({ geometry, zoom: edit.zoom }, turned, source, viewport);
      const size = turnedTo(now.geometry.orient, source);
      expect(now.geometry.aspect).toBe(then.aspectKey);
      expect(now.geometry).toMatchObject({ orient: turned.orient, angle: turned.angle });
      crop = Math.max(crop, apart(now.geometry.crop, cropFromScreen(then, size, getBasePlacement(viewport, size)), size));
      if (!angled) zoomOff = Math.max(zoomOff, Math.abs(then.imageZoom / now.zoom - 1));
    }
    return { crop, zoom: zoomOff };
  }

  it("keep the crop as they did in pixels", () => {
    const { crop, zoom } = compare(2000, false);
    expect(crop).toBeLessThan(1e-9);
    expect(zoom).toBeLessThan(1e-12);
  });

  it("at an angle within 3 px of the preview", () => {
    expect(compare(2000, true).crop).toBeLessThan(3);
  });

  // The command's crop is where the part of the photo under the box is: there is nothing
  // to hold it back from, and turned back it is the one there was.
  it("at an angle put the box where the command has it", () => {
    const chance = randomFrom(72);
    for (let i = 0; i < 1000; i += 1) {
      const source = chance.pick(PHOTOS);
      const orient = chance.pick(ORIENTATIONS);
      const edit = someEdit(chance, turnedTo(orient, source), true);
      const geometry = { ...upright(edit), orient };
      const turned = chance.pick(TURNS)(geometry);
      expect(turnEdit({ geometry, zoom: edit.zoom }, turned, source, chance.pick(WINDOWS)).geometry).toBe(turned);
      let round = { geometry, zoom: edit.zoom };
      for (let j = 0; j < 4; j += 1) round = turnEdit(round, RIGHT(round.geometry), source, WINDOWS[0]);
      for (const key of KEYS) expect(Math.abs(round.geometry.crop[key] - geometry.crop[key])).toBeLessThan(1e-15);
      expect(round.geometry.angle).toBe(geometry.angle);
    }
  });

  it("keep clear of the photo's edge at an angle, from a crop that was not", () => {
    for (const angle of [3, 10, 30]) {
      const { crop } = constrainCrop({ angle, crop: WHOLE }, { w: PHOTO.width, h: PHOTO.height });
      expect(clearance({ crop, angle }, PHOTO)).toBeLessThan(0.1);
      const geometry = upright({ crop, angle });
      for (const turn of TURNS) {
        const turned = turnEdit({ geometry, zoom: 1.2 }, turn(geometry), PHOTO, WINDOWS[0]);
        expect(clearance(turned.geometry, turnedTo(turned.geometry.orient, PHOTO))).toBeGreaterThan(1.5 - 1e-6);
      }
      const mirrored = turnEdit({ geometry, zoom: 1.2 }, FLIP_H(geometry), PHOTO, WINDOWS[0]);
      expect(mirrored.zoom).toBeGreaterThan(1.2); // the box as large on screen
    }
  });

  it("with the crop put back at an angle, at the zoom it takes", () => {
    for (const source of PHOTOS) for (const angle of [2, 10, 25]) for (const aspect of ["free", "1:1"]) {
      const geometry = { ...upright({ crop: { cx: 0.4, cy: 0.5, w: 0.3, h: 0.2 }, angle }), aspect };
      const placement = getBasePlacement(WINDOWS[0], source);
      const state = { ...BASE_STATE, ...patchOf(geometry), aspectKey: aspect, cropRect: { x: 1, y: 1, width: 9, height: 9 } };
      const mirrored = centredTurnEdit(geometry, FLIP_H(geometry), source);
      const then = clampImagePlacement(centreCrop(state, patchOf(mirrored.geometry), source, WINDOWS[0]), source, placement);
      // But for the room kept at the edge: 2 px of the screen then, 1.5 of the preview now.
      expect(Math.abs(mirrored.zoom / then.imageZoom - 1)).toBeLessThan(0.02);
      expect(mirrored.zoom).toBeGreaterThan(1.01);
    }
  });

  it("stop at 45°, as the ruler does", () => {
    const start = { crop: WHOLE, zoom: 1, angle: 0 };
    for (const sign of [1, -1]) expect(straighten(start, sign * 60, PHOTO)).toEqual(straighten(start, sign * MAX_FREE_ANGLE, PHOTO));
  });

  it("of an uncropped photo leave it whole, at the zoom it has", () => {
    for (const source of [...PHOTOS, { width: 2200, height: 80 }, { width: 2146, height: 41 }, { width: 842, height: 49 }]) {
      for (const viewport of [...WINDOWS, { width: 1146, height: 1274 }, { width: 1329, height: 484 }]) {
        let edit = { geometry: geometryFromLegacy(BASE_STATE), zoom: 1 };
        for (let i = 0; i < 9; i += 1) {
          edit = turnEdit(edit, TURNS[i % 4](edit.geometry), source, viewport);
          expect(edit.geometry.crop).toEqual(WHOLE);
          expect(edit.zoom).toBe(1);
        }
      }
    }
  });

  it("with the crop put back, as it was in pixels", () => {
    for (const source of PHOTOS) for (const orient of ORIENTATIONS) for (const aspect of RATIOS) for (const turn of TURNS) {
      const geometry = { ...upright({ crop: { cx: 0.4, cy: 0.5, w: 0.3, h: 0.2 }, angle: 0 }), orient, aspect };
      const now = centredTurnEdit(geometry, turn(geometry), source);
      const state = { ...BASE_STATE, ...patchOf(geometry), aspectKey: aspect, cropRect: { x: 1, y: 1, width: 9, height: 9 } };
      const then = centreCrop(state, patchOf(now.geometry), source, WINDOWS[0]);
      const size = turnedTo(now.geometry.orient, source);
      expect(now.zoom).toBe(1);
      expect(now.geometry.aspect).toBe(then.aspectKey);
      expect(apart(now.geometry.crop, cropFromScreen(then, size, getBasePlacement(WINDOWS[0], size)), size)).toBeLessThan(1e-9);
    }
  });
});

describe("another rendition of the photo", () => {
  const JPEG = { width: 2200, height: 1467 };
  const RENDER = { width: 2200, height: 1650 };
  const shapeOn = (state, source) => {
    const { width, height } = sizeOf(state, source);
    return (state.crop.w * width) / (state.crop.h * height);
  };
  const square = { ...BASE_STATE, crop: { cx: 0.5, cy: 0.5, w: 1467 / 2200, h: 1 } };
  const states = {
    "a square": square,
    "a square of the photo on its side": { ...BASE_STATE, quarterTurns: 1, crop: { cx: 0.5, cy: 0.5, w: 1, h: 1467 / 2200 } },
    "off centre": { ...BASE_STATE, crop: { cx: 0.3, cy: 0.45, w: 0.2, h: 0.5 } },
    "off centre, turned and mirrored": { ...BASE_STATE, quarterTurns: 3, flipY: true, crop: { cx: 0.4, cy: 0.3, w: 0.5, h: 0.2 } },
    straightened: { ...BASE_STATE, quarterTurns: 1, freeAngle: 5, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } },
    "the whole of it": BASE_STATE,
  };

  for (const [what, state] of Object.entries(states)) {
    it(`${what}: over the same of the picture, and back`, () => {
      const carried = carryCrop(state, JPEG, RENDER, true);
      expect(shapeOn(carried, RENDER)).toBeCloseTo(shapeOn(state, JPEG), 9);
      // As many px across of each, as they are as wide.
      const [was, is] = [sizeOf(state, JPEG), sizeOf(carried, RENDER)];
      expect(carried.crop.w * is.width).toBeCloseTo(state.crop.w * was.width, 6);
      expect((carried.crop.cx - 0.5) * is.width).toBeCloseTo((state.crop.cx - 0.5) * was.width, 6);
      expect((carried.crop.cy - 0.5) * is.height).toBeCloseTo((state.crop.cy - 0.5) * was.height, 6);
      const back = carryCrop(carried, RENDER, JPEG, false);
      for (const key of KEYS) expect(back.crop[key]).toBeCloseTo(state.crop[key], 14);
    });
  }

  it("of the same shape, to half a percent, leaves the state as it is", () => {
    expect(carryCrop(square, JPEG, { width: 4400, height: 2934 }, true)).toBe(square);
    expect(carryCrop(square, JPEG, { width: 2200, height: 1462 }, true)).toBe(square);
    expect(carryCrop(square, JPEG, { width: 2200, height: 1450 }, true)).not.toBe(square);
  });

  // Straightened, it reaches as far as 1.5 px to the edge of the one it was made on.
  it("of the same shape, to half a percent, holds a straightened crop inside it", () => {
    const pairs = [
      [{ width: 2200, height: 1474 }, { width: 2200, height: 1467 }], [JPEG, { width: 2200, height: 1465 }],
      [JPEG, { width: 2200, height: 1460 }], [{ width: 2200, height: 1650 }, { width: 2200, height: 1643 }],
    ];
    for (const [from, to] of pairs) for (const angle of [2, 5, 30, 45]) for (const aspectKey of ["free", "16:9", "2.35:1", "1:1"]) {
      const start = aspectCrop(straighten({ crop: WHOLE, zoom: 1, angle: 0 }, angle, from), aspectKey, from);
      const state = { ...BASE_STATE, aspectKey, freeAngle: angle, crop: start.crop };
      const carried = carryCrop(state, from, to, true);
      const edit = { crop: carried.crop, zoom: 1, angle };
      const at = `${from.height} to ${to.height}, ${aspectKey} at ${angle}`;
      expect(clearance(edit, to), at).toBeGreaterThan(1.5 - 1e-6);
      expect(panCrop(edit, 0, 0, to, PLACED), at).toBe(edit);
      expect(apart(carried.crop, state.crop, to), at).toBeLessThan(12);
      // And one that fits there is as it was.
      const back = carryCrop(carried, to, to, true);
      expect(back).toBe(carried);
    }
  });

  it("the photo turned is not another one", () => {
    const turned = { ...square, quarterTurns: 1 };
    expect(carryCrop(turned, JPEG, JPEG, true)).toBe(turned);
  });

  describe("and what is attached to the photo", () => {
    const text = { id: "t", type: "text", text: "a", anchor: { u: 0.3, v: 0.9 }, fontSize: 90, shadowX: -3, rotation: 20, opacity: 50 };
    const picture = { id: "p", type: "image", anchor: { u: 0.6, v: 0.5 }, scale: 0.2 };

    it("stays over the same of the picture, as large, and comes back", () => {
      for (const [from, to] of [[JPEG, RENDER], [RENDER, JPEG], [{ width: 1467, height: 2200 }, { width: 1650, height: 2200 }]]) {
        for (const node of [text, picture]) {
          const now = carriedNodes(from, to, true)(node);
          const px = Math.min(to.width / from.width, to.height / from.height);
          expect((now.anchor.u - 0.5) * to.width).toBeCloseTo((node.anchor.u - 0.5) * from.width * px, 9);
          expect((now.anchor.v - 0.5) * to.height).toBeCloseTo((node.anchor.v - 0.5) * from.height * px, 9);
          for (const size of ["fontSize", "shadowX", "scale"]) {
            if (size in node) expect(now[size] * to.width, size).toBeCloseTo(node[size] * from.width * px, 9);
          }
          expect({ ...now, anchor: 0, fontSize: 0, shadowX: 0, scale: 0 }).toEqual({ ...now, ...node, anchor: 0, fontSize: 0, shadowX: 0, scale: 0 });
          const back = carriedNodes(to, from, false)(now);
          for (const key of ["u", "v"]) expect(back.anchor[key]).toBeCloseTo(node.anchor[key], 14);
        }
      }
    });

    it("goes with the crop: what was in its middle still is", () => {
      const state = { ...BASE_STATE, crop: { cx: 0.45, cy: 0.55, w: 0.2, h: 0.2 } };
      for (const to of [RENDER, { width: 2200, height: 1450 }, { width: 2200, height: 1462 }, { width: 4400, height: 2934 }, { width: 1100, height: 900 }]) {
        for (const first of [true, false]) {
          const { cx, cy } = carryCrop(state, JPEG, to, first).crop;
          const { u, v } = carriedNodes(JPEG, to, first)({ ...text, anchor: { u: 0.45, v: 0.55 } }).anchor;
          expect(u).toBeCloseTo(cx, 12);
          expect(v).toBeCloseTo(cy, 12);
        }
      }
    });

    it("is another node once, so that the steps go on sharing it, and none where nothing is carried", () => {
      const carry = carriedNodes(JPEG, RENDER, true);
      expect(carry(text)).not.toBe(text);
      expect(carry(text)).toBe(carry(text));
      const wash = { id: "w", type: "shape", edge: "left", coverage: 0.4 };
      expect(carry(wash)).toBe(wash);
      expect(carriedNodes(JPEG, { width: 2200, height: 1462 }, true)(text)).toBe(text);
      expect(carriedNodes(JPEG, { width: 4400, height: 2934 }, true)(text)).toBe(text);
    });

    // The crop is of the turned photo, the nodes are of the photo, and the shapes of the two
    // renditions are as far apart on their side.
    it("is carried wherever the crop is, however the photo is turned", () => {
      const LARGE = { width: 100000, height: 100000 };
      const pairs = [
        ...Array.from({ length: 36 }, (_, i) => [JPEG, { width: 2200, height: 1450 + i }]),
        ...[99490, 99501, 99510].flatMap((height) => [[LARGE, { width: 100000, height }], [{ width: 100000, height }, LARGE]]),
      ];
      const carried = pairs.map(([from, to]) => {
        const [upright, turned] = [0, 1].map((quarterTurns) => {
          const state = { ...BASE_STATE, quarterTurns, crop: { cx: 0.45, cy: 0.45, w: 0.2, h: 0.2 } };
          return carryCrop(state, from, to, true) !== state;
        });
        expect(turned, `${to.width} × ${to.height}`).toBe(upright);
        expect(carriedNodes(from, to, true)(text) !== text).toBe(upright);
        return upright;
      });
      expect(new Set(carried).size).toBe(2);
    });
  });

  it("holds a crop that reaches past the other inside it", () => {
    const low = { ...BASE_STATE, crop: { cx: 0.2, cy: 0.9, w: 0.3, h: 0.2 } };
    const carried = carryCrop(low, RENDER, JPEG, false);
    expect(fits({ crop: carried.crop, angle: 0 }, JPEG)).toBe(true);
    const tilted = carryCrop({ ...low, ...{ freeAngle: 10, crop: straighten({ crop: low.crop, zoom: 1, angle: 0 }, 10, RENDER).crop } }, RENDER, JPEG, false);
    expect(clearance({ crop: tilted.crop, angle: 10 }, JPEG)).toBeGreaterThan(1.5 - 1e-6);
  });
});

// What the room kept at the photo's edge is for. The main process's own cut
// (electron/ipc/saveFile.js), of a white photo: where the crop reaches past it, the
// file is part transparent.
describe("the corners of a straightened crop pushed to the photo's edge", () => {
  const require = createRequire(import.meta.url);
  const SMALL = { width: 450, height: 300 };
  beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => {}); }); // a line for every file
  afterEach(() => { vi.restoreAllMocks(); });

  let cut;
  function saveFile() {
    if (cut) return cut;
    const handlers = {};
    let written;
    require("../../../../electron/ipc/saveFile.js").register({
      ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } },
      dialogs: {}, rootDir: "", media: {}, t: () => (key) => key,
      writeImageWithSourceMetadata: async (_path, buffer) => { written = buffer; },
    });
    const sharp = require("../../../../electron/sharp.js");
    const photo = sharp({ create: { ...SMALL, channels: 4, background: "#ffffffff" } }).png().toBuffer();
    // As one panel: that is handed over, not written to the disk.
    cut = async (region, freeAngle) => {
      await handlers["workspace:process-and-save-panels"](null, { sourcePath: await photo, savePaths: ["out.png"], region, freeAngle });
      const { data } = await sharp(written).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      let least = 255;
      for (let i = 3; i < data.length; i += 4) least = Math.min(least, data[i]);
      return least;
    };
    return cut;
  }

  for (let group = 0; group < 12; group += 1) {
    it(`are opaque in the file (${group + 1})`, async () => {
      const { between, pick } = randomFrom(4100 + group);
      for (let i = 0; i < 10; i += 1) {
        const placement = getBasePlacement(WINDOWS[0], SMALL);
        const start = { crop: { cx: 0.5, cy: 0.5, w: between(0.3, 1), h: between(0.3, 1) }, zoom: 1, angle: 0 };
        const angle = between(0.3, 44) * pick([1, -1]);
        const { crop } = panCrop(straighten(start, angle, SMALL), pick([-9999, 0, 9999]), pick([-9999, 0, 9999]), SMALL, placement);
        const least = await saveFile()({ x: crop.cx - crop.w / 2, y: crop.cy - crop.h / 2, width: crop.w, height: crop.h }, angle);
        expect(least, `at ${angle}, ${JSON.stringify(crop)}`).toBeGreaterThanOrEqual(250);
      }
    });
  }
});
