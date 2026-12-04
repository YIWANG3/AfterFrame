import { describe, expect, it } from "vitest";
import {
  cropFits, d4Compose, d4MapNorm, d4SwapsAxes, FLIP_X, FLIP_Y, geometryFromLegacy, makeFrames, mirrorGeometry, rotatedBounds,
  TURN_CCW, TURN_CW, turnGeometry,
} from "../../../../shared/editGeometry.mjs";
import { ASPECT_PRESETS, createCenteredCrop, getAspectRatio, MIN_CROP_SIZE } from "../cropMath";
import { getBasePlacement, getImageRect, getNormalizedCrop, getStageBounds, MAX_IMAGE_ZOOM } from "../imageMath";
import { centredTurnEdit, panCrop, screenCrop, straighten, turnEdit, zoomCrop } from "./cropGestures";
import { BASE_STATE } from "./editorStateModel";

const VIEWPORT = { width: 1440, height: 860 };
const LANDSCAPE = { width: 2200, height: 1467 };
const PHOTOS = { landscape: LANDSCAPE, portrait: { width: 1467, height: 2200 }, square: { width: 1500, height: 1500 } };
const WHOLE = { x: 0, y: 0, width: 1, height: 1 };

// An edit here is { geometry, zoom }, as the turns take and give it.

function sizeOf({ orient }, photo) {
  return d4SwapsAxes(orient) ? { width: photo.height, height: photo.width } : photo;
}

const editOf = ({ geometry: { crop, angle }, zoom }) => ({ crop, zoom, angle });

// Where the edit's box and the photo are on the stage.
function placed(edit, photo, viewport = VIEWPORT) {
  const size = sizeOf(edit.geometry, photo);
  const placement = getBasePlacement(viewport, size);
  const px = screenCrop(editOf(edit), size, placement);
  return { size, placement, ...px, imageRect: getImageRect(px, size, placement) };
}

// What the save, the preview and the split get.
const normalized = ({ geometry: { crop, angle } }) => getNormalizedCrop({ crop, freeAngle: angle });

// The edit whose crop box is `box`, in fractions of the turned photo.
function cropped(box, { zoom = 1, ...over } = {}) {
  const crop = { cx: box.x + box.width / 2, cy: box.y + box.height / 2, w: box.width, h: box.height };
  return { geometry: { ...geometryFromLegacy(BASE_STATE), ...over, crop }, zoom };
}

// The turned box is in the photo, and held in it already: a gesture that moves
// nothing has nothing to clamp.
function expectHeld(edit, photo) {
  const size = sizeOf(edit.geometry, photo);
  expect(cropFits(edit.geometry, { w: size.width, h: size.height })).toBe(true);
  const held = editOf(edit);
  expect(panCrop(held, 0, 0, size, getBasePlacement(VIEWPORT, size))).toBe(held);
}

// The crop panel's four buttons, and what each does on screen, however the photo is
// turned and mirrored already.
const BUTTONS = {
  left: { turn: (geometry) => turnGeometry(geometry, -1), seen: TURN_CCW },
  right: { turn: (geometry) => turnGeometry(geometry, 1), seen: TURN_CW },
  flipH: { turn: (geometry) => mirrorGeometry(geometry, "h"), seen: FLIP_X },
  flipV: { turn: (geometry) => mirrorGeometry(geometry, "v"), seen: FLIP_Y },
};
const MIRRORS = ["flipH", "flipV"];
const press = (name, edit, photo, viewport = VIEWPORT) => (
  turnEdit(edit, BUTTONS[name].turn(edit.geometry), photo, viewport)
);
const pressCentred = (name, { geometry }, photo) => centredTurnEdit(geometry, BUTTONS[name].turn(geometry), photo);

function expectBox(actual, expected, digits = 9) {
  for (const key of ["x", "y", "width", "height"]) expect(actual[key], key).toBeCloseTo(expected[key], digits);
}

// Where the box is, as fractions of the photo before and after `g` on screen.
function mapped(box, g) {
  const [cx, cy] = d4MapNorm(g, box.x + box.width / 2, box.y + box.height / 2);
  const [w, h] = d4SwapsAxes(g) ? [box.height, box.width] : [box.width, box.height];
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

const framesOf = ({ geometry }, photo) => makeFrames(geometry, { s1: { w: photo.width, h: photo.height } });

const BOXES = {
  whole: WHOLE,
  "off centre": { x: 0.05, y: 0.1, width: 0.4, height: 0.3 },
  "in a corner": { x: 0.6, y: 0.75, width: 0.4, height: 0.25 },
  "along an edge": { x: 0, y: 0.2, width: 1, height: 0.5 },
  tall: { x: 0.7, y: 0, width: 0.2, height: 1 },
};
const ORIENTATIONS = [0, 1, 2, 3].flatMap((q) => [false, true].map((flop) => ({ q, flop })));

describe("turnEdit", () => {
  for (const [photoName, photo] of Object.entries(PHOTOS)) {
    for (const [boxName, box] of Object.entries(BOXES)) {
      it(`keeps the same part of a ${photoName} photo in the box (${boxName})`, () => {
        for (const orient of ORIENTATIONS) {
          for (const zoom of [1, 1.8]) {
            const before = cropped(box, { orient, zoom });
            for (const [name, { seen }] of Object.entries(BUTTONS)) {
              const after = press(name, before, photo);
              expect(after.geometry.orient).toEqual(d4Compose(seen, orient));
              expectBox(normalized(after), mapped(box, seen));
              // A mark on the photo is at the same place in the content, turned.
              const was = framesOf(before, photo);
              const is = framesOf(after, photo);
              for (const mark of [[0.1, 0.2], [0.8, 0.35], [0.55, 0.9]]) {
                const expected = d4MapNorm(seen, ...was.P("S1n", "S3n")(mark));
                is.P("S1n", "S3n")(mark).forEach((v, i) => expect(v).toBeCloseTo(expected[i], 8));
              }
              // It is centred on the stage, as every crop box is.
              const { cropRect, placement } = placed(after, photo);
              expect(cropRect.x + cropRect.width / 2).toBeCloseTo(placement.centerX, 9);
              expect(cropRect.y + cropRect.height / 2).toBeCloseTo(placement.centerY, 9);
              expectHeld(after, photo);
            }
          }
        }
      });
    }

    it(`four turns of a ${photoName} photo give the box back`, () => {
      for (const name of ["left", "right"]) {
        for (const box of Object.values(BOXES)) {
          const before = cropped(box);
          let edit = before;
          for (let i = 0; i < 4; i++) edit = press(name, edit, photo);
          expectBox(normalized(edit), box);
          // Nothing was refitted on the way, so it is the same on screen too.
          const was = placed(before, photo);
          const is = placed(edit, photo);
          expectBox(is.cropRect, was.cropRect, 6);
          expect(edit.zoom).toBeCloseTo(before.zoom, 9);
          expect(is.imageOffsetX).toBeCloseTo(was.imageOffsetX, 6);
          expect(is.imageOffsetY).toBeCloseTo(was.imageOffsetY, 6);
          expect(edit.geometry.orient).toEqual({ q: 0, flop: false });
        }
      }
    });

    it(`an uncropped ${photoName} photo stays whole, fitted and centred, as it always did`, () => {
      let edit = cropped(WHOLE);
      for (const name of ["right", "flipH", "right", "flipV", "left", "left", "left", "right", "right", "right", "right"]) {
        edit = press(name, edit, photo);
        const { size, placement, cropRect, imageOffsetX, imageOffsetY } = placed(edit, photo);
        const fitted = createCenteredCrop(size.width * placement.fitScale, size.height * placement.fitScale, null, placement.centerX, placement.centerY);
        expect(cropRect).toEqual(fitted);
        expect(edit.zoom).toBe(1);
        expect(Math.abs(imageOffsetX) + Math.abs(imageOffsetY)).toBeLessThan(1e-9);
        expect(normalized(edit)).toEqual(WHOLE);
      }
    });
  }

  it("a mirror pressed twice gives the box back, and its mirror image in between", () => {
    const before = cropped(BOXES["off centre"], { zoom: 1.4 });
    const was = placed(before, LANDSCAPE);
    for (const name of MIRRORS) {
      const once = press(name, before, LANDSCAPE);
      const is = placed(once, LANDSCAPE);
      expect(is.imageOffsetX).toBeCloseTo(was.imageOffsetX * (name === "flipH" ? -1 : 1), 9);
      expect(is.imageOffsetY).toBeCloseTo(was.imageOffsetY * (name === "flipV" ? -1 : 1), 9);
      expectBox(is.cropRect, was.cropRect);
      expectBox(normalized(press(name, once, LANDSCAPE)), BOXES["off centre"]);
    }
  });

  it("keeps the zoom and takes the pan along", () => {
    const before = cropped({ x: 0.5, y: 0.25, width: 0.25, height: 0.25 }, { zoom: 2.5 });
    const after = press("right", before, LANDSCAPE);
    expect(after.zoom).toBe(2.5);
    // The box was right of the middle: turned clockwise it is below it.
    expectBox(normalized(after), { x: 0.5, y: 0.5, width: 0.25, height: 0.25 });
    expect(placed(after, LANDSCAPE).imageOffsetY).toBeLessThan(-50);
    expect(press("flipV", before, LANDSCAPE).zoom).toBe(2.5);
  });

  describe("the ratio", () => {
    it("swaps on a quarter turn, with the box, and comes back on the next", () => {
      for (const { key } of ASPECT_PRESETS) {
        const ratio = getAspectRatio(key, LANDSCAPE.width / LANDSCAPE.height);
        const crop = createCenteredCrop(LANDSCAPE.width * 0.5, LANDSCAPE.height * 0.5, ratio, 0, 0);
        const before = cropped({
          x: 0.1, y: 0.1, width: crop.width / LANDSCAPE.width, height: crop.height / LANDSCAPE.height,
        }, { aspect: key });
        const ratioOf = ({ geometry: { aspect, customAspect } }) => ({ aspect, customAspect });
        const was = placed(before, LANDSCAPE).cropRect;
        for (const name of ["left", "right"]) {
          const after = press(name, before, LANDSCAPE);
          // No preset is 1:2.35: on its side, that one is a ratio of its own.
          const turned = key === "2.35:1"
            ? { aspect: "custom", customAspect: { w: 1, h: 2.35 } }
            : { aspect: key.split(":").reverse().join(":"), customAspect: null };
          expect(ratioOf(after)).toEqual(turned);
          const is = placed(after, LANDSCAPE).cropRect;
          const shape = is.width / is.height;
          expect(shape).toBeCloseTo(was.height / was.width, 9);
          // The constraint holds for the box it is left on: the next handle
          // drag does not jump to another shape.
          const held = getAspectRatio(turned.aspect, LANDSCAPE.height / LANDSCAPE.width, turned.customAspect);
          if (key !== "free") expect(shape).toBeCloseTo(held, 9);
          // On, or back: the ratio there was.
          for (const then of ["left", "right"]) {
            const back = press(then, after, LANDSCAPE);
            expect(ratioOf(back)).toEqual({ aspect: key, customAspect: null });
            if (then !== name) expectBox(placed(back, LANDSCAPE).cropRect, was, 6);
          }
        }
        for (const name of MIRRORS) expect(ratioOf(press(name, before, LANDSCAPE))).toEqual({ aspect: key, customAspect: null });
      }
    });
  });

  describe("a straightened photo", () => {
    // As the crop tool would leave it: the turned box inside the photo.
    const straightened = (box, angle, over) => {
      const { geometry } = cropped(box, over);
      const { crop, zoom } = straighten({ crop: geometry.crop, zoom: 1, angle: 0 }, angle, sizeOf(geometry, LANDSCAPE));
      return { geometry: { ...geometry, angle, crop }, zoom };
    };
    const inside = (edit) => expectHeld(edit, LANDSCAPE);

    it("is mirrored with its angle the other way, the box about the same point of the photo", () => {
      for (const angle of [12, -12, 45, -0.3]) {
        for (const box of Object.values(BOXES)) {
          for (const orient of ORIENTATIONS) {
            const before = straightened(box, angle, { orient });
            for (const name of MIRRORS) {
              const after = press(name, before, LANDSCAPE);
              expect(after.geometry.angle).toBe(-angle);
              expect(after.zoom).toBeCloseTo(before.zoom, 9);
              expectBox(normalized(after), mapped(normalized(before), BUTTONS[name].seen));
              inside(after);
            }
          }
        }
      }
    });

    it("keeps its angle on a turn, and the box", () => {
      for (const angle of [12, -30]) {
        for (const box of [BOXES["off centre"], WHOLE]) {
          const before = straightened(box, angle);
          for (const name of ["left", "right"]) {
            const after = press(name, before, LANDSCAPE);
            expect(after.geometry.angle).toBe(angle);
            expectBox(normalized(after), mapped(normalized(before), BUTTONS[name].seen));
            inside(after);
          }
        }
      }
    });

    // A horizon that is level stays level, and a post upright: whatever is on the box's
    // axes is on them after a turn or a mirror too.
    it("stays straight: a mark is at the same place in the content, turned or mirrored with it", () => {
      for (const angle of [12, -30]) {
        for (const orient of ORIENTATIONS) {
          const before = straightened(BOXES["off centre"], angle, { orient });
          const was = framesOf(before, LANDSCAPE);
          for (const [name, { seen }] of Object.entries(BUTTONS)) {
            const is = framesOf(press(name, before, LANDSCAPE), LANDSCAPE);
            for (const mark of [[0.1, 0.2], [0.8, 0.35], [0.55, 0.9]]) {
              const expected = d4MapNorm(seen, ...was.P("S1n", "S3n")(mark));
              is.P("S1n", "S3n")(mark).forEach((v, i) => expect(v, `${name} at ${angle}`).toBeCloseTo(expected[i], 8));
            }
          }
        }
      }
    });

    it("keeps a box longer than the photo, which only fits it turned", () => {
      const fitted = longBox();
      for (const [name, { seen }] of Object.entries(BUTTONS)) {
        const after = press(name, fitted, LANDSCAPE);
        expectBox(normalized(after), mapped(normalized(fitted), seen));
        inside(after);
      }
    });

    it("a box that does not fit the photo is shrunk about its centre", () => {
      // The long one, the photo upright again: no gesture leaves that.
      const fitted = longBox();
      const out = { ...fitted, geometry: { ...fitted.geometry, angle: 0 } };
      const tall = normalized(fitted);
      const after = press("left", out, LANDSCAPE);
      const box = normalized(after);
      expect(after.geometry.angle).toBe(0);
      expect(box.width).toBeCloseTo(1, 6); // all there is of the photo's height, on its side now
      const [was, is] = [out, after].map((edit) => placed(edit, LANDSCAPE).cropRect);
      expect(is.width / is.height).toBeCloseTo(was.height / was.width, 9);
      expect(box.y + box.height / 2).toBeCloseTo(1 - tall.x - tall.width / 2, 9);
      inside(after);
    });

    // Full height by a fifth of it, at 45°: the upright box is 1.17 times as
    // high as the photo, and only the turned one fits. Left of the middle.
    function longBox() {
      const ratio = LANDSCAPE.height / LANDSCAPE.width;
      const edit = straightened({ x: 0.4 - ratio / 10, y: 0, width: ratio / 5, height: 1 }, 45);
      const { crop, zoom } = zoomCrop(editOf(edit), 0, LANDSCAPE);
      const fitted = { geometry: { ...edit.geometry, crop }, zoom };
      const tall = normalized(fitted);
      expect(tall.height).toBeGreaterThan(1.1);
      expect(tall.x + tall.width / 2).toBeLessThan(0.45);
      return fitted;
    }
  });

  it("a box at the photo's edge stays at it and inside", () => {
    for (const [x, y] of [[0, 0], [0.7, 0], [0, 0.6], [0.7, 0.6]]) {
      let edit = cropped({ x, y, width: 0.3, height: 0.4 }, { zoom: 1.3 });
      for (const name of ["right", "flipH", "left", "flipV", "right", "right"]) {
        const was = normalized(edit);
        edit = press(name, edit, LANDSCAPE);
        expectBox(normalized(edit), mapped(was, BUTTONS[name].seen));
        const { cropRect, imageRect } = placed(edit, LANDSCAPE);
        expect(cropRect.x).toBeGreaterThan(imageRect.x - 1e-9);
        expect(cropRect.y).toBeGreaterThan(imageRect.y - 1e-9);
        expect(cropRect.x + cropRect.width).toBeLessThan(imageRect.x + imageRect.width + 1e-9);
        expect(cropRect.y + cropRect.height).toBeLessThan(imageRect.y + imageRect.height + 1e-9);
      }
    }
  });

  describe("on screen", () => {
    const stage = getStageBounds(VIEWPORT);
    const boxOf = (edit, photo) => placed(edit, photo).cropRect;

    it("a box that would be out of the stage is scaled into it, the photo with it", () => {
      // A wide strip of a portrait photo, its sides dragged out past the photo
      // as it was fitted: on its side it would be higher than the window.
      const photo = PHOTOS.portrait;
      const box = { x: 0, y: 0.4, width: 1, height: 0.3 };
      const before = cropped(box, { zoom: 1.9 });
      expect(boxOf(before, photo).width).toBeGreaterThan(stage.height);
      const after = press("right", before, photo);
      expectBox(normalized(after), mapped(box, TURN_CW));
      expect(boxOf(after, photo).height).toBeCloseTo(stage.height * 0.94, 6);
      expect(after.zoom).toBeLessThan(before.zoom);
      // And stays what it is when turned on: the box on the photo does not move.
      let edit = after;
      for (let i = 0; i < 3; i++) edit = press("right", edit, photo);
      expectBox(normalized(edit), box);
      expect(boxOf(edit, photo).width).toBeLessThanOrEqual(stage.width * 0.94 + 1e-6);
    });

    it("a box only just out of the stage is scaled into it too", () => {
      // The whole width of a portrait photo, which is fitted larger on its side.
      const photo = PHOTOS.portrait;
      const box = { x: 0, y: 0.4, width: 1, height: 0.3 };
      const turnedHeight = placed(cropped(WHOLE, { orient: TURN_CW }), photo).imageRect.height;
      for (const over of [1.05, 1.002]) {
        const before = cropped(box, { zoom: (over * stage.height * 0.94) / turnedHeight });
        const after = press("right", before, photo);
        expect(boxOf(after, photo).height).toBeCloseTo(stage.height * 0.94, 6);
        expect(after.zoom).toBeCloseTo(before.zoom / over, 9);
        expectBox(normalized(after), mapped(box, TURN_CW));
      }
    });

    it("a mirror scales nothing, even a box zoomed past the window", () => {
      const before = cropped({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 }, { zoom: 6 });
      expect(boxOf(before, LANDSCAPE).width).toBeGreaterThan(VIEWPORT.width);
      const after = press("flipH", before, LANDSCAPE);
      expect(after.zoom).toBe(6);
      expectBox(boxOf(after, LANDSCAPE), boxOf(before, LANDSCAPE), 6);
    });

    it("a box at the 48 px minimum stays at it: smaller, there is nothing to take hold of", () => {
      const at = placed(cropped(WHOLE), LANDSCAPE).imageRect;
      for (const box of [
        { x: 0.3, y: 0.2, width: MIN_CROP_SIZE / at.width, height: MIN_CROP_SIZE / at.height },
        { x: 0.3, y: 0, width: MIN_CROP_SIZE / at.width, height: 0.9 },
        { x: 0.3, y: 0.3, width: 0.5, height: MIN_CROP_SIZE / at.height },
      ]) {
        const after = press("left", cropped(box), LANDSCAPE);
        // The portrait photo is fitted smaller, and the box would be with it.
        const { width, height } = boxOf(after, LANDSCAPE);
        expect(Math.min(width, height)).toBeCloseTo(MIN_CROP_SIZE, 6);
        expectBox(normalized(after), mapped(box, TURN_CCW));
        expect(width).toBeLessThan(stage.width);
        expect(height).toBeLessThan(stage.height);
      }
    });

    it("the part of the photo in the box comes before the 48 px minimum", () => {
      const at = placed(cropped(WHOLE, { zoom: MAX_IMAGE_ZOOM }), LANDSCAPE).imageRect;
      const box = { x: 0.3, y: 0.2, width: MIN_CROP_SIZE / at.width, height: MIN_CROP_SIZE / at.height };
      const after = press("left", cropped(box, { zoom: MAX_IMAGE_ZOOM }), LANDSCAPE);
      expect(after.zoom).toBe(MAX_IMAGE_ZOOM); // there is no more to have
      expectBox(normalized(after), mapped(box, TURN_CCW));
    });

    it("an uncropped panorama is fitted whole, though it is narrower than 48 px on its side", () => {
      const photo = { width: 2200, height: 80 };
      const after = press("right", cropped(WHOLE), photo);
      expect(boxOf(after, photo).width).toBeLessThan(MIN_CROP_SIZE);
      expect(after.zoom).toBe(1);
      expect(normalized(after)).toEqual(WHOLE);
    });

    it("a narrow box is scaled up to the stage and no further, though that leaves it under 48 px", () => {
      const photo = { width: 2200, height: 80 };
      const box = { x: 0.05, y: 0, width: 0.8, height: 1 };
      const after = press("right", cropped(box), photo);
      expect(boxOf(after, photo).height).toBeCloseTo(stage.height * 0.94, 6);
      expect(boxOf(after, photo).width).toBeLessThan(MIN_CROP_SIZE);
      expect(after.zoom).toBeCloseTo(1 / 0.8, 9);
      expectBox(normalized(after), mapped(box, TURN_CW));
    });

    it("an uncropped panorama turned there and back is exactly what it was, so the header does not say Edited", () => {
      // Under 48 px, and on its side it fits the stage to within the rounding.
      for (const [width, height, viewport] of [
        [2146, 41, { width: 1146, height: 1274 }],
        [842, 49, { width: 1329, height: 484 }],
        [1964, 36, { width: 1761, height: 847 }],
      ]) {
        const photo = { width, height };
        const before = cropped(WHOLE);
        const back = press("left", press("right", before, photo, viewport), photo, viewport);
        expect(back.geometry).toEqual(before.geometry);
        expect(back.zoom).toBe(1);
        let around = before;
        for (let i = 0; i < 4; i++) around = press("right", around, photo, viewport);
        expect(around.geometry).toEqual(before.geometry);
        expect(around.zoom).toBe(1);
      }
    });
  });

  it("gives the same box in every window", () => {
    for (const box of Object.values(BOXES)) {
      for (const name of Object.keys(BUTTONS)) {
        const before = cropped(box, { orient: TURN_CW, zoom: 1.2 });
        const here = press(name, before, LANDSCAPE);
        for (const other of [{ width: 980, height: 620 }, { width: 2560, height: 1390 }, { width: 700, height: 900 }]) {
          expect(press(name, before, LANDSCAPE, other).geometry).toEqual(here.geometry);
        }
        expectBox(normalized(here), mapped(box, BUTTONS[name].seen));
      }
    }
  });

  it("is the command's geometry itself, where there is nothing to hold", () => {
    for (const orient of ORIENTATIONS) {
      for (const [name, { turn }] of Object.entries(BUTTONS)) {
        const { geometry, zoom } = cropped(BOXES["off centre"], { orient, aspect: "4:3" });
        const turned = turn(geometry);
        expect(turnEdit({ geometry, zoom }, turned, LANDSCAPE, VIEWPORT).geometry, name).toBe(turned);
      }
    }
  });
});

// What a turn does to a photo in a frame, whose layers do not follow it yet.
describe("centredTurnEdit", () => {
  // The size of buildTransformedCanvas's picture, which the crop is of.
  const turnedSize = ({ q }, { width, height }) => {
    const { width: w, height: h } = rotatedBounds(width, height, q * 90);
    return { width: w, height: h };
  };

  it("puts the crop back to a centred one for the ratio, as large as the photo, and the zoom", () => {
    const ratios = [...["free", "1:1", "3:2", "original"].map((aspect) => ({ aspect, customAspect: null })),
      { aspect: "custom", customAspect: { w: 1, h: 2.35 } }];
    for (const photo of Object.values(PHOTOS)) {
      for (const orient of ORIENTATIONS) {
        for (const [name, { seen }] of Object.entries(BUTTONS)) {
          for (const ratio of ratios) {
            const before = cropped({ x: 0.3, y: 0.1, width: 0.4, height: 0.5 }, { orient, ...ratio, zoom: 2 });
            const { geometry: { crop, ...rest }, zoom } = pressCentred(name, before, photo);
            const { crop: _, ...was } = before.geometry;
            const turned = d4Compose(seen, orient);
            const size = turnedSize(turned, photo);
            const box = createCenteredCrop(
              size.width, size.height, getAspectRatio(ratio.aspect, size.width / size.height, ratio.customAspect), 0, 0,
            );
            const label = `${name} ${JSON.stringify(orient)} ${ratio.aspect}`;
            expect(rest, label).toEqual({ ...was, orient: turned });
            expect(zoom, label).toBe(1);
            expect([crop.cx, crop.cy], label).toEqual([0.5, 0.5]);
            expect(crop.w, label).toBeCloseTo(box.width / size.width, 12);
            expect(crop.h, label).toBeCloseTo(box.height / size.height, 12);
          }
        }
      }
    }
  });

  it("puts the angle back on a turn; a mirror has it the other way", () => {
    for (const angle of [12, -30]) {
      for (const orient of ORIENTATIONS) {
        const before = cropped(BOXES["off centre"], { orient, angle });
        for (const name of ["left", "right"]) expect(pressCentred(name, before, LANDSCAPE).geometry.angle).toBe(0);
        for (const name of MIRRORS) expect(pressCentred(name, before, LANDSCAPE).geometry.angle).toBe(-angle);
      }
    }
  });

  // Not held, the entry would have transparent corners: what was seen was clamped
  // a render later, and the entry never.
  it("holds the crop of a straightened photo inside it, mirrored or turned", () => {
    for (const photo of Object.values(PHOTOS)) {
      for (const angle of [2, 5, 10, 20, -5, -45]) {
        for (const orient of ORIENTATIONS) {
          const before = cropped({ x: 0.3, y: 0.1, width: 0.4, height: 0.5 }, { orient, angle, aspect: "3:2", zoom: 2 });
          for (const name of [...MIRRORS, "left"]) expectHeld(pressCentred(name, before, photo), photo);
        }
      }
    }
  });
});
