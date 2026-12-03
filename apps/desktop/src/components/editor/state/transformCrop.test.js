import { describe, expect, it } from "vitest";
import {
  d4Compose, d4FromLegacy, d4MapNorm, d4SwapsAxes, FLIP_X, FLIP_Y, geometryFromLegacy, makeFrames, rotatedBounds,
  TURN_CCW, TURN_CW,
} from "../../../../shared/editGeometry.mjs";
import { ASPECT_PRESETS, createCenteredCrop, getAspectRatio, MIN_CROP_SIZE } from "../cropMath";
import {
  clampImagePlacement, cropExtentForAngle, getBasePlacement, getImageRect, getNormalizedCrop, getStageBounds, MAX_IMAGE_ZOOM,
} from "../imageMath";
import { BASE_STATE, stateEquals } from "./editorStateModel";
import { rebaseViewport } from "./rebaseViewport";
import { centreCrop, transformCrop } from "./transformCrop";

const VIEWPORT = { width: 1440, height: 860 };
const LANDSCAPE = { width: 2200, height: 1467 };
const PHOTOS = { landscape: LANDSCAPE, portrait: { width: 1467, height: 2200 }, square: { width: 1500, height: 1500 } };
const WHOLE = { x: 0, y: 0, width: 1, height: 1 };

function sizeOf(state, photo) {
  return state.quarterTurns % 2 ? { width: photo.height, height: photo.width } : photo;
}

function placed(state, photo, viewport = VIEWPORT) {
  const size = sizeOf(state, photo);
  const placement = getBasePlacement(viewport, size);
  return { size, placement, imageRect: getImageRect(state, size, placement) };
}

// What the save, the preview and the split get.
function normalized(state, photo, viewport) {
  return getNormalizedCrop(state, placed(state, photo, viewport).imageRect);
}

// The state whose crop box is `box`, in fractions of the turned photo.
function cropped(photo, box, over = {}, viewport = VIEWPORT) {
  const state = { ...BASE_STATE, ...over };
  const { size, placement } = placed(state, photo, viewport);
  const width = size.width * placement.fitScale * state.imageZoom;
  const height = size.height * placement.fitScale * state.imageZoom;
  return {
    ...state,
    cropRect: {
      x: placement.centerX - (box.width * width) / 2,
      y: placement.centerY - (box.height * height) / 2,
      width: box.width * width,
      height: box.height * height,
    },
    imageOffsetX: (0.5 - box.x - box.width / 2) * width,
    imageOffsetY: (0.5 - box.y - box.height / 2) * height,
  };
}

// The crop panel's four buttons, and what each does on screen: the mirrors are
// of the photo before its turns, so after an odd number of them the horizontal
// one is seen top to bottom.
const BUTTONS = {
  left: (s) => ({ patch: { quarterTurns: ((s.quarterTurns - 1) % 4 + 4) % 4, freeAngle: 0 }, seen: TURN_CCW }),
  right: (s) => ({ patch: { quarterTurns: (s.quarterTurns + 1) % 4, freeAngle: 0 }, seen: TURN_CW }),
  flipH: (s) => ({ patch: { flipX: !s.flipX }, seen: s.quarterTurns % 2 ? FLIP_Y : FLIP_X }),
  flipV: (s) => ({ patch: { flipY: !s.flipY }, seen: s.quarterTurns % 2 ? FLIP_X : FLIP_Y }),
};
const press = (name, state, photo, viewport = VIEWPORT) => (
  transformCrop(state, BUTTONS[name](state).patch, photo, viewport)
);

function expectBox(actual, expected, digits = 9) {
  for (const key of ["x", "y", "width", "height"]) expect(actual[key], key).toBeCloseTo(expected[key], digits);
}

// Where the box is, as fractions of the photo before and after `g` on screen.
function mapped(box, g) {
  const [cx, cy] = d4MapNorm(g, box.x + box.width / 2, box.y + box.height / 2);
  const [w, h] = d4SwapsAxes(g) ? [box.height, box.width] : [box.width, box.height];
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

function framesOf(state, photo) {
  return makeFrames(
    geometryFromLegacy({ ...state, normalizedCrop: normalized(state, photo) }),
    { s1: { w: photo.width, h: photo.height } },
  );
}

const BOXES = {
  whole: WHOLE,
  "off centre": { x: 0.05, y: 0.1, width: 0.4, height: 0.3 },
  "in a corner": { x: 0.6, y: 0.75, width: 0.4, height: 0.25 },
  "along an edge": { x: 0, y: 0.2, width: 1, height: 0.5 },
  tall: { x: 0.7, y: 0, width: 0.2, height: 1 },
};
const ORIENTATIONS = [0, 1, 2, 3].flatMap((quarterTurns) => [[false, false], [true, false], [false, true], [true, true]]
  .map(([flipX, flipY]) => ({ quarterTurns, flipX, flipY })));

describe("transformCrop", () => {
  for (const [photoName, photo] of Object.entries(PHOTOS)) {
    for (const [boxName, box] of Object.entries(BOXES)) {
      it(`keeps the same part of a ${photoName} photo in the box (${boxName})`, () => {
        for (const orientation of ORIENTATIONS) {
          for (const imageZoom of [1, 1.8]) {
            const before = cropped(photo, box, { ...orientation, imageZoom });
            for (const name of Object.keys(BUTTONS)) {
              const { patch, seen } = BUTTONS[name](before);
              const after = transformCrop(before, patch, photo, VIEWPORT);
              // The patch, and nothing of it made into something else.
              expect(after).toMatchObject({ ...orientation, ...patch });
              expectBox(normalized(after, photo), mapped(box, seen));
              // A mark on the photo is at the same place in the content, turned.
              const was = framesOf(before, photo);
              const is = framesOf(after, photo);
              for (const mark of [[0.1, 0.2], [0.8, 0.35], [0.55, 0.9]]) {
                const expected = d4MapNorm(seen, ...was.P("S1n", "S3n")(mark));
                is.P("S1n", "S3n")(mark).forEach((v, i) => expect(v).toBeCloseTo(expected[i], 8));
              }
              // It is centred on the stage, as every crop box is, and the clamp
              // the crop tool runs on the new picture has nothing to change.
              const { size, placement } = placed(after, photo);
              expect(after.cropRect.x + after.cropRect.width / 2).toBeCloseTo(placement.centerX, 9);
              expect(after.cropRect.y + after.cropRect.height / 2).toBeCloseTo(placement.centerY, 9);
              expect(stateEquals(clampImagePlacement(after, size, placement), after)).toBe(true);
            }
          }
        }
      });
    }

    it(`four turns of a ${photoName} photo give the box back`, () => {
      for (const name of ["left", "right"]) {
        for (const box of Object.values(BOXES)) {
          const before = cropped(photo, box, { aspectKey: "free" });
          let state = before;
          for (let i = 0; i < 4; i++) state = press(name, state, photo);
          expectBox(normalized(state, photo), box);
          // Nothing was refitted on the way, so it is the same on screen too.
          expectBox(state.cropRect, before.cropRect, 6);
          expect(state.imageZoom).toBeCloseTo(before.imageZoom, 9);
          expect(state.imageOffsetX).toBeCloseTo(before.imageOffsetX, 6);
          expect(state.imageOffsetY).toBeCloseTo(before.imageOffsetY, 6);
          expect(state.quarterTurns).toBe(0);
        }
      }
    });

    it(`an uncropped ${photoName} photo stays whole, fitted and centred, as it always did`, () => {
      let state = cropped(photo, WHOLE);
      for (const name of ["right", "flipH", "right", "flipV", "left", "left", "left", "right", "right", "right", "right"]) {
        state = press(name, state, photo);
        const { size, placement, imageRect } = placed(state, photo);
        const fitted = createCenteredCrop(size.width * placement.fitScale, size.height * placement.fitScale, null, placement.centerX, placement.centerY);
        expect(state.cropRect).toEqual(fitted);
        expect(state.imageZoom).toBe(1);
        expect(Math.abs(state.imageOffsetX) + Math.abs(state.imageOffsetY)).toBeLessThan(1e-9);
        expect(getNormalizedCrop(state, imageRect)).toEqual(WHOLE);
      }
    });
  }

  it("a mirror pressed twice gives the box back, and its mirror image in between", () => {
    const before = cropped(LANDSCAPE, BOXES["off centre"], { imageZoom: 1.4 });
    for (const name of ["flipH", "flipV"]) {
      const once = press(name, before, LANDSCAPE);
      expect(once.imageOffsetX).toBeCloseTo(before.imageOffsetX * (name === "flipH" ? -1 : 1), 9);
      expect(once.imageOffsetY).toBeCloseTo(before.imageOffsetY * (name === "flipV" ? -1 : 1), 9);
      expectBox(once.cropRect, before.cropRect);
      expectBox(normalized(press(name, once, LANDSCAPE), LANDSCAPE), BOXES["off centre"]);
    }
  });

  it("keeps the zoom and takes the pan along", () => {
    const before = cropped(LANDSCAPE, { x: 0.5, y: 0.25, width: 0.25, height: 0.25 }, { imageZoom: 2.5 });
    const after = press("right", before, LANDSCAPE);
    expect(after.imageZoom).toBe(2.5);
    // The box was right of the middle: turned clockwise it is below it.
    expectBox(normalized(after, LANDSCAPE), { x: 0.5, y: 0.5, width: 0.25, height: 0.25 });
    expect(after.imageOffsetY).toBeLessThan(-50);
    expect(press("flipV", before, LANDSCAPE).imageZoom).toBe(2.5);
  });

  describe("the ratio", () => {
    it("swaps on a quarter turn, with the box, and comes back on the next", () => {
      for (const { key } of ASPECT_PRESETS) {
        const ratio = getAspectRatio(key, LANDSCAPE.width / LANDSCAPE.height);
        const crop = createCenteredCrop(LANDSCAPE.width * 0.5, LANDSCAPE.height * 0.5, ratio, 0, 0);
        const before = cropped(LANDSCAPE, {
          x: 0.1, y: 0.1, width: crop.width / LANDSCAPE.width, height: crop.height / LANDSCAPE.height,
        }, { aspectKey: key });
        for (const name of ["left", "right"]) {
          const after = press(name, before, LANDSCAPE);
          // No preset is 1:2.35, and the state holds no other ratio.
          const turnedKey = key === "2.35:1" ? "free" : key.split(":").reverse().join(":");
          expect(after.aspectKey).toBe(turnedKey);
          const shape = after.cropRect.width / after.cropRect.height;
          expect(shape).toBeCloseTo(before.cropRect.height / before.cropRect.width, 9);
          // The constraint holds for the box it is left on: the next handle
          // drag does not jump to another shape.
          const held = getAspectRatio(turnedKey, LANDSCAPE.height / LANDSCAPE.width);
          if (held) expect(shape).toBeCloseTo(held, 9);
          const back = press(name === "left" ? "right" : "left", after, LANDSCAPE);
          expect(back.aspectKey).toBe(key === "2.35:1" ? "free" : key);
          expectBox(back.cropRect, before.cropRect, 6);
        }
        for (const name of ["flipH", "flipV"]) expect(press(name, before, LANDSCAPE).aspectKey).toBe(key);
      }
    });
  });

  describe("a straightened photo", () => {
    // As the crop tool would leave it: the turned box inside the photo.
    const straightened = (box, freeAngle, over = {}) => {
      const state = cropped(LANDSCAPE, box, { ...over, freeAngle });
      const { size, placement } = placed(state, LANDSCAPE);
      return clampImagePlacement(state, size, placement);
    };
    const inside = (state) => {
      const { imageRect } = placed(state, LANDSCAPE);
      const box = cropExtentForAngle(state.cropRect, state.freeAngle);
      expect(box.x).toBeGreaterThan(imageRect.x - 1e-6);
      expect(box.y).toBeGreaterThan(imageRect.y - 1e-6);
      expect(box.x + box.width).toBeLessThan(imageRect.x + imageRect.width + 1e-6);
      expect(box.y + box.height).toBeLessThan(imageRect.y + imageRect.height + 1e-6);
    };

    it("is mirrored with its angle as it is, the box about the same point of the photo", () => {
      for (const freeAngle of [12, -12, 45, -0.3]) {
        for (const box of Object.values(BOXES)) {
          const before = straightened(box, freeAngle);
          for (const name of ["flipH", "flipV"]) {
            const { seen } = BUTTONS[name](before);
            const after = press(name, before, LANDSCAPE);
            expect(after.freeAngle).toBe(freeAngle);
            expect(after.imageZoom).toBeCloseTo(before.imageZoom, 9);
            expectBox(normalized(after, LANDSCAPE), mapped(normalized(before, LANDSCAPE), seen));
            inside(after);
          }
        }
      }
    });

    it("loses its angle on a turn, as before, and keeps the box", () => {
      for (const freeAngle of [12, -30]) {
        for (const box of [BOXES["off centre"], WHOLE]) {
          const before = straightened(box, freeAngle);
          const after = press("right", before, LANDSCAPE);
          expect(after.freeAngle).toBe(0);
          expectBox(normalized(after, LANDSCAPE), mapped(normalized(before, LANDSCAPE), TURN_CW));
          inside(after);
        }
      }
    });

    it("shrinks a box longer than the photo, about its centre, when the turn drops the angle", () => {
      // Full height by a fifth of it, at 45°: the upright box is 1.17 times as
      // high as the photo, and only the turned one fits. Left of the middle.
      const ratio = LANDSCAPE.height / LANDSCAPE.width;
      const before = straightened({ x: 0.4 - ratio / 10, y: 0, width: ratio / 5, height: 1 }, 45);
      const { size, placement } = placed(before, LANDSCAPE);
      const fitted = clampImagePlacement({ ...before, imageZoom: 0 }, size, placement);
      const tall = normalized(fitted, LANDSCAPE);
      expect(tall.height).toBeGreaterThan(1.1);
      expect(tall.x + tall.width / 2).toBeLessThan(0.45);
      // A mirror keeps the angle, so the long box still fits and is kept whole.
      for (const name of ["flipH", "flipV"]) {
        const flipped = press(name, fitted, LANDSCAPE);
        expectBox(normalized(flipped, LANDSCAPE), mapped(tall, BUTTONS[name](fitted).seen));
        inside(flipped);
      }
      const after = press("left", fitted, LANDSCAPE);
      const box = normalized(after, LANDSCAPE);
      expect(after.freeAngle).toBe(0);
      expect(box.width).toBeCloseTo(1, 6); // all there is of the photo's height, on its side now
      expect(after.cropRect.width / after.cropRect.height).toBeCloseTo(fitted.cropRect.height / fitted.cropRect.width, 9);
      expect(box.y + box.height / 2).toBeCloseTo(1 - tall.x - tall.width / 2, 9);
      inside(after);
    });
  });

  it("a box at the photo's edge stays at it and inside", () => {
    for (const [x, y] of [[0, 0], [0.7, 0], [0, 0.6], [0.7, 0.6]]) {
      const box = { x, y, width: 0.3, height: 0.4 };
      let state = cropped(LANDSCAPE, box, { imageZoom: 1.3 });
      for (const name of ["right", "flipH", "left", "flipV", "right", "right"]) {
        const { seen } = BUTTONS[name](state);
        const was = normalized(state, LANDSCAPE);
        state = press(name, state, LANDSCAPE);
        expectBox(normalized(state, LANDSCAPE), mapped(was, seen));
        const { imageRect } = placed(state, LANDSCAPE);
        expect(state.cropRect.x).toBeGreaterThan(imageRect.x - 1e-9);
        expect(state.cropRect.y).toBeGreaterThan(imageRect.y - 1e-9);
        expect(state.cropRect.x + state.cropRect.width).toBeLessThan(imageRect.x + imageRect.width + 1e-9);
        expect(state.cropRect.y + state.cropRect.height).toBeLessThan(imageRect.y + imageRect.height + 1e-9);
      }
    }
  });

  describe("on screen", () => {
    const stage = getStageBounds(VIEWPORT);

    it("a box that would be out of the stage is scaled into it, the photo with it", () => {
      // A wide strip of a portrait photo, its sides dragged out past the photo
      // as it was fitted: on its side it would be higher than the window.
      const photo = PHOTOS.portrait;
      const box = { x: 0, y: 0.4, width: 1, height: 0.3 };
      const before = cropped(photo, box, { imageZoom: 1.9 });
      expect(before.cropRect.width).toBeGreaterThan(stage.height);
      const after = press("right", before, photo);
      expectBox(normalized(after, photo), mapped(box, TURN_CW));
      expect(after.cropRect.height).toBeCloseTo(stage.height * 0.94, 6);
      expect(after.imageZoom).toBeLessThan(before.imageZoom);
      // And stays what it is when turned on: the box on the photo does not move.
      let state = after;
      for (let i = 0; i < 3; i++) state = press("right", state, photo);
      expectBox(normalized(state, photo), box);
      expect(state.cropRect.width).toBeLessThanOrEqual(stage.width * 0.94 + 1e-6);
    });

    it("a box only just out of the stage is scaled into it too", () => {
      // The whole width of a portrait photo, which is fitted larger on its side.
      const photo = PHOTOS.portrait;
      const box = { x: 0, y: 0.4, width: 1, height: 0.3 };
      const turnedHeight = placed({ ...BASE_STATE, quarterTurns: 1 }, photo).imageRect.height;
      for (const over of [1.05, 1.002]) {
        const before = cropped(photo, box, { imageZoom: (over * stage.height * 0.94) / turnedHeight });
        const after = press("right", before, photo);
        expect(after.cropRect.height).toBeCloseTo(stage.height * 0.94, 6);
        expect(after.imageZoom).toBeCloseTo(before.imageZoom / over, 9);
        expectBox(normalized(after, photo), mapped(box, TURN_CW));
      }
    });

    it("a mirror scales nothing, even a box zoomed past the window", () => {
      const before = cropped(LANDSCAPE, { x: 0.1, y: 0.1, width: 0.5, height: 0.5 }, { imageZoom: 6 });
      expect(before.cropRect.width).toBeGreaterThan(VIEWPORT.width);
      const after = press("flipH", before, LANDSCAPE);
      expect(after.imageZoom).toBe(6);
      expectBox(after.cropRect, before.cropRect, 6);
    });

    it("a box at the 48 px minimum stays at it: smaller, the wheel could not zoom it", () => {
      const at = placed({ ...BASE_STATE }, LANDSCAPE).imageRect;
      for (const box of [
        { x: 0.3, y: 0.2, width: MIN_CROP_SIZE / at.width, height: MIN_CROP_SIZE / at.height },
        { x: 0.3, y: 0, width: MIN_CROP_SIZE / at.width, height: 0.9 },
        { x: 0.3, y: 0.3, width: 0.5, height: MIN_CROP_SIZE / at.height },
      ]) {
        const before = cropped(LANDSCAPE, box);
        const after = press("left", before, LANDSCAPE);
        // The portrait photo is fitted smaller, and the box would be with it.
        expect(Math.min(after.cropRect.width, after.cropRect.height)).toBeCloseTo(MIN_CROP_SIZE, 6);
        expectBox(normalized(after, LANDSCAPE), mapped(box, TURN_CCW));
        expect(after.cropRect.width).toBeLessThan(stage.width);
        expect(after.cropRect.height).toBeLessThan(stage.height);
      }
    });

    it("the part of the photo in the box comes before the 48 px minimum", () => {
      const at = placed({ ...BASE_STATE, imageZoom: MAX_IMAGE_ZOOM }, LANDSCAPE).imageRect;
      const box = { x: 0.3, y: 0.2, width: MIN_CROP_SIZE / at.width, height: MIN_CROP_SIZE / at.height };
      const after = press("left", cropped(LANDSCAPE, box, { imageZoom: MAX_IMAGE_ZOOM }), LANDSCAPE);
      expect(after.imageZoom).toBe(MAX_IMAGE_ZOOM); // there is no more to have
      expectBox(normalized(after, LANDSCAPE), mapped(box, TURN_CCW));
    });

    it("an uncropped panorama is fitted whole, though it is narrower than 48 px on its side", () => {
      const photo = { width: 2200, height: 80 };
      const after = press("right", cropped(photo, WHOLE), photo);
      expect(after.cropRect.width).toBeLessThan(MIN_CROP_SIZE);
      expect(after.imageZoom).toBe(1);
      expect(normalized(after, photo)).toEqual(WHOLE);
    });

    it("a narrow box is scaled up to the stage and no further, though that leaves it under 48 px", () => {
      const photo = { width: 2200, height: 80 };
      const box = { x: 0.05, y: 0, width: 0.8, height: 1 };
      const after = press("right", cropped(photo, box), photo);
      expect(after.cropRect.height).toBeCloseTo(stage.height * 0.94, 6);
      expect(after.cropRect.width).toBeLessThan(MIN_CROP_SIZE);
      expect(after.imageZoom).toBeCloseTo(1 / 0.8, 9);
      expectBox(normalized(after, photo), mapped(box, TURN_CW));
    });

    it("an uncropped panorama turned there and back is exactly what it was, so the header does not say Edited", () => {
      // Under 48 px, and on its side it fits the stage to within the rounding.
      for (const [width, height, viewport] of [
        [2146, 41, { width: 1146, height: 1274 }],
        [842, 49, { width: 1329, height: 484 }],
        [1964, 36, { width: 1761, height: 847 }],
      ]) {
        const photo = { width, height };
        const { fitScale, centerX, centerY } = getBasePlacement(viewport, photo);
        const before = { ...BASE_STATE, cropRect: createCenteredCrop(width * fitScale, height * fitScale, null, centerX, centerY) };
        const back = press("left", press("right", before, photo, viewport), photo, viewport);
        expect(stateEquals(back, before)).toBe(true);
        let around = before;
        for (let i = 0; i < 4; i++) around = press("right", around, photo, viewport);
        expect(stateEquals(around, before)).toBe(true);
      }
    });
  });

  it("gives the same box whether the window is resized before or after", () => {
    const other = { width: 980, height: 620 };
    for (const box of Object.values(BOXES)) {
      for (const name of Object.keys(BUTTONS)) {
        const before = cropped(LANDSCAPE, box, { quarterTurns: 1, imageZoom: 1.2 });
        const later = rebaseViewport(press(name, before, LANDSCAPE), LANDSCAPE, VIEWPORT, other);
        const first = press(name, rebaseViewport(before, LANDSCAPE, VIEWPORT, other), LANDSCAPE, other);
        expectBox(normalized(later, LANDSCAPE, other), normalized(first, LANDSCAPE, other));
        expectBox(normalized(first, LANDSCAPE, other), mapped(box, BUTTONS[name](before).seen));
      }
    }
  });

  it("a state with no crop box yet gets the whole photo, and other edits are left alone", () => {
    const state = { ...BASE_STATE, lut: { id: "a", name: "A", strength: 0.5 } };
    const after = press("right", state, LANDSCAPE);
    expect(normalized(after, LANDSCAPE)).toEqual(WHOLE);
    expect(after.lut).toBe(state.lut);
    expect(after.canvas).toBe(state.canvas);
    expect(after.split).toBe(state.split);
    expect(d4Compose(TURN_CW, d4FromLegacy(state))).toEqual(d4FromLegacy(after));
  });
});

// What commitTransform did before it kept the crop, and still does for a photo
// that has layers (they do not follow a turn yet).
describe("centreCrop", () => {
  // The size of buildTransformedCanvas's picture, which the old code measured.
  const turnedSize = ({ quarterTurns }, { width, height }) => {
    const { width: w, height: h } = rotatedBounds(width, height, quarterTurns * 90);
    return { width: w, height: h };
  };

  it("puts the crop back to a centred one for the ratio, as large as the photo, with zoom and pan", () => {
    for (const photo of Object.values(PHOTOS)) {
      for (const start of ORIENTATIONS) {
        for (const [name, button] of Object.entries(BUTTONS)) {
          for (const aspectKey of ["free", "1:1", "3:2", "original"]) {
            const before = cropped(photo, { x: 0.3, y: 0.1, width: 0.4, height: 0.5 }, { ...start, aspectKey, imageZoom: 2, imageOffsetX: 40, imageOffsetY: -30 });
            const patch = button(before).patch;
            const after = centreCrop(before, patch, photo, VIEWPORT);
            const candidate = { ...before, ...patch, imageZoom: 1, imageOffsetX: 0, imageOffsetY: 0 };
            const size = turnedSize(candidate, photo);
            const placement = getBasePlacement(VIEWPORT, size);
            const rect = getImageRect(candidate, size, placement);
            const ratio = getAspectRatio(aspectKey, rect.width / rect.height);
            const label = `${name} ${JSON.stringify(start)} ${aspectKey}`;
            expect(after, label).toEqual({
              ...candidate,
              cropRect: createCenteredCrop(rect.width, rect.height, ratio, placement.centerX, placement.centerY),
            });
          }
        }
      }
    }
  });
});
