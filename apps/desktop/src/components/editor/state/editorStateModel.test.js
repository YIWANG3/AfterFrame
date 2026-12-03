import { describe, expect, it } from "vitest";
import { BASE_STATE, cloneState, stateEquals, withGeometryOf } from "./editorStateModel";

const HALF = { x: 0.25, y: 0, width: 0.5, height: 1 };
const LEFT = { x: 0, y: 0, width: 0.5, height: 1 };
const withSplit = (patch) => cloneState({ ...BASE_STATE, split: { ...BASE_STATE.split, ...patch } });
const BASIS = { width: 1200, height: 800 };

describe("the split region in the editor state", () => {
  it("starts as the default one, not made yet", () => {
    expect(BASE_STATE.split.rect).toBeNull();
    expect(BASE_STATE.split.auto).toBe(true);
  });

  it("is no edit while it is the default one", () => {
    const made = withSplit({ auto: true, rect: HALF, basis: BASIS });
    expect(stateEquals(made, BASE_STATE)).toBe(true);
    expect(stateEquals(BASE_STATE, made)).toBe(true);
    expect(stateEquals(made, withSplit({ auto: true, rect: LEFT, basis: BASIS }))).toBe(true);
  });

  it("is an edit once it was dragged", () => {
    const dragged = withSplit({ auto: false, rect: LEFT, basis: BASIS });
    expect(stateEquals(dragged, BASE_STATE)).toBe(false);
    expect(stateEquals(BASE_STATE, dragged)).toBe(false);
    expect(stateEquals(dragged, withSplit({ auto: true, rect: HALF, basis: BASIS }))).toBe(false);
    expect(stateEquals(dragged, withSplit({ auto: false, rect: HALF, basis: BASIS }))).toBe(false);
    expect(stateEquals(dragged, withSplit({ auto: false, rect: { ...LEFT }, basis: BASIS }))).toBe(true);
  });

  it("still tells the panel ratio and count apart", () => {
    const made = withSplit({ auto: true, rect: HALF, basis: BASIS });
    expect(stateEquals(made, withSplit({ auto: true, rect: HALF, basis: BASIS, count: 3 }))).toBe(false);
    expect(stateEquals(made, withSplit({ auto: true, rect: HALF, basis: BASIS, aspectKey: "1:1" }))).toBe(false);
  });

  it("keeps who made the region in a clone", () => {
    expect(withSplit({ auto: true, rect: HALF }).split.auto).toBe(true);
    expect(withSplit({ auto: false, rect: HALF }).split.auto).toBe(false);
    expect(cloneState({ ...BASE_STATE, split: undefined }).split.auto).toBe(true);
  });
});

describe("the crop in the editor state", () => {
  const CROP = { cx: 0.4, cy: 0.5, w: 0.3, h: 0.6 };

  // The zoom, a box or a pan in pixels: useEditorView's, and worked out.
  it("is all there is of it: nothing of the window it is looked at in", () => {
    expect(Object.keys(BASE_STATE).sort()).toEqual([
      "aspectKey", "canvas", "crop", "customAspect", "flipX", "flipY", "freeAngle", "lut", "quarterTurns", "split",
    ]);
    expect(Object.keys(cloneState(BASE_STATE)).sort()).toEqual(Object.keys(BASE_STATE).sort());
  });

  it("starts as all of the photo", () => {
    expect(BASE_STATE.crop).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: 1 });
    expect(cloneState(BASE_STATE).crop).not.toBe(BASE_STATE.crop);
  });

  it("is an edit by any of its four numbers, to the last digit", () => {
    const state = cloneState({ ...BASE_STATE, crop: CROP });
    expect(state.crop).not.toBe(CROP);
    expect(stateEquals(state, cloneState(state))).toBe(true);
    for (const key of Object.keys(CROP)) {
      const other = cloneState({ ...state, crop: { ...CROP, [key]: CROP[key] + 2 ** -50 } });
      expect(stateEquals(state, other), key).toBe(false);
      expect(stateEquals(other, state), key).toBe(false);
    }
  });
});

describe("a ratio of its own in the editor state", () => {
  const CUSTOM = cloneState({ ...BASE_STATE, aspectKey: "custom", customAspect: { w: 1, h: 2.35 } });

  it("is none to begin with, and in a state that does not say", () => {
    expect(BASE_STATE.customAspect).toBe(null);
    const { customAspect: _none, ...older } = BASE_STATE;
    expect(cloneState(older).customAspect).toBe(null);
    expect(stateEquals(older, BASE_STATE)).toBe(true);
  });

  it("is copied with the state", () => {
    const copy = cloneState(CUSTOM);
    expect(copy.customAspect).toEqual({ w: 1, h: 2.35 });
    expect(copy.customAspect).not.toBe(CUSTOM.customAspect);
    expect(stateEquals(copy, CUSTOM)).toBe(true);
  });

  it("is an edit by either of its numbers", () => {
    for (const customAspect of [{ w: 1, h: 2.4 }, { w: 2, h: 2.35 }, null]) {
      const other = cloneState({ ...CUSTOM, customAspect });
      expect(stateEquals(CUSTOM, other)).toBe(false);
      expect(stateEquals(other, CUSTOM)).toBe(false);
    }
  });
});

describe("the geometry of another state", () => {
  const OPENED = cloneState({ ...BASE_STATE, split: { ...BASE_STATE.split, aspectKey: "4:5" } });
  // What Reset is not of, all of it other than what the photo was opened with.
  const KEPT = {
    canvas: {
      pad: { top: 0.1, right: 0.1, bottom: 0.3, left: 0.1 },
      bg: { mode: "gradient", gradient: { from: "#000000", to: "#ffffff", fromOpacity: 1, toOpacity: 1, angle: 90 } },
      scrim: { mode: "solid", color: "#000000", opacity: 0.5, edge: "bottom", coverage: 0.4 },
      aspect: "9:16",
      photo: { radius: 15, shadow: 45 },
      mockup: { id: "camera", fit: "cover", rotation: 0 },
    },
    split: { aspectKey: "1:1", custom: { width: 2, height: 1 }, count: 3, rect: LEFT, basis: BASIS, auto: false },
    lut: { id: "L", name: "Warm", strength: 0.5 },
  };
  const GEOMETRY = {
    aspectKey: "custom", customAspect: { w: 1, h: 2.35 }, freeAngle: 12, quarterTurns: 1, flipX: true, flipY: true,
    crop: { cx: 0.4, cy: 0.5, w: 0.3, h: 0.6 },
  };

  it("is every slot of the state with the rest of it", () => {
    expect([...Object.keys(GEOMETRY), ...Object.keys(KEPT)].sort()).toEqual(Object.keys(BASE_STATE).sort());
  });

  it("replaces the geometry and leaves the rest the same objects", () => {
    const edited = { ...OPENED, ...GEOMETRY, ...KEPT };
    const reset = withGeometryOf(edited, OPENED);
    expect(reset).toEqual({ ...OPENED, ...KEPT });
    for (const slot of Object.keys(KEPT)) expect(reset[slot], slot).toBe(KEPT[slot]);
    expect(edited).toEqual({ ...OPENED, ...GEOMETRY, ...KEPT });
  });

  it("is a change by any one of its slots", () => {
    for (const [slot, value] of Object.entries(GEOMETRY)) {
      const edited = { ...OPENED, ...KEPT, [slot]: value };
      const reset = withGeometryOf(edited, OPENED);
      expect(reset, slot).not.toBe(edited);
      expect(reset, slot).toEqual({ ...OPENED, ...KEPT });
    }
  });

  it("gives back the state where it is that geometry already, whatever the rest", () => {
    const edited = { ...OPENED, ...KEPT, crop: { ...OPENED.crop } };
    expect(withGeometryOf(edited, OPENED)).toBe(edited);
    expect(withGeometryOf(OPENED, OPENED)).toBe(OPENED);
  });

  // A RAW's other rendition can be of another shape: what the photo was opened with is
  // its crop carried over then (useCarriedCrop), and no longer all of the picture.
  it("is of the crop it was opened with, not of a whole one", () => {
    const carried = { ...OPENED, crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.96 } };
    expect(withGeometryOf({ ...OPENED, ...GEOMETRY }, carried).crop).toEqual(carried.crop);
    expect(withGeometryOf(OPENED, carried)).not.toBe(OPENED);
  });
});
