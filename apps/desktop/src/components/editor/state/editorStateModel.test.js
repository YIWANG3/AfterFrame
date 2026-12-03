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
