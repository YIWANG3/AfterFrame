import { describe, expect, it } from "vitest";
import { BASE_STATE, cloneState, stateEquals } from "./editorStateModel";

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
      "aspectKey", "canvas", "crop", "flipX", "flipY", "freeAngle", "lut", "quarterTurns", "split",
    ]);
    expect(Object.keys(cloneState(BASE_STATE)).sort()).toEqual(Object.keys(BASE_STATE).sort());
  });

  it("starts as all of the photo", () => {
    expect(BASE_STATE.crop).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: 1 });
    expect(cloneState({ ...BASE_STATE, crop: undefined }).crop).toEqual(BASE_STATE.crop);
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
