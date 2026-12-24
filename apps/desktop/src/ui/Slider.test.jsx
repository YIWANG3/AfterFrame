import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../testing/hookHost";
import NumberInput from "./NumberInput";
import { SliderRow } from "./Slider";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/hookHost")).hooks }));

// The row with a parent that keeps its value and, as the sticker's size does,
// lets the range reach as far as it.
function mount(value, props = {}) {
  const calls = { change: [], commit: [] };
  const ends = (v) => ({ value: v, min: Math.min(2, v), max: Math.max(200, v) });
  const host = hookHost(SliderRow, {
    ...ends(value), ...props,
    onChange: (v) => { calls.change.push(v); host.render(ends(v)); },
    onCommit: (v) => calls.commit.push(v),
  });
  const range = () => elementsOf(host.render()).find((el) => el.props.type === "range").props;
  return {
    calls,
    ends: () => [range().min, range().max, range().value],
    press: () => range().onPointerDown?.({}),
    // The pointer at `at` of the track (0 to 1), as the browser reads it.
    moveTo: (at) => { const r = range(); r.onChange({ target: { value: String(Math.round(r.min + at * (r.max - r.min))) } }); },
    release: () => range().onPointerUp({ currentTarget: { value: String(range().value) } }),
    blur: () => range().onBlur({}),
  };
}

describe("a slider whose range reaches as far as its value", () => {
  it("keeps its ends while it is pressed, so the value follows the pointer", () => {
    const slider = mount(320, { holdRange: true });
    expect(slider.ends()).toEqual([2, 320, 320]);
    slider.press();
    for (const at of [0.95, 0.9, 0.85]) slider.moveTo(at);
    expect(slider.calls.change).toEqual([304, 288, 272]);
    expect(slider.ends()).toEqual([2, 320, 272]);
    slider.release();
    expect(slider.ends()).toEqual([2, 272, 272]);
    expect(slider.calls.commit).toEqual([272]);
  });

  it("the lower end too", () => {
    const slider = mount(1, { holdRange: true });
    slider.press();
    slider.moveTo(0.1);
    expect(slider.ends()).toEqual([1, 200, 21]);
    slider.release();
    expect(slider.ends()).toEqual([2, 200, 21]);
  });

  it("a press that never ended is over once the slider is left", () => {
    const slider = mount(320, { holdRange: true });
    slider.press();
    slider.moveTo(0.5);
    slider.blur();
    expect(slider.ends()).toEqual([2, 200, 161]);
  });

  it("a key takes one step from the value", () => {
    const slider = mount(320, { holdRange: true });
    slider.moveTo(319 / 320);
    expect(slider.ends()).toEqual([2, 319, 319]);
  });
});

describe("a slider over several things whose values differ", () => {
  const parts = (props) => {
    const [onChange, onCommit] = [vi.fn(), vi.fn()];
    const all = elementsOf(hookHost(SliderRow, { label: "Opacity", min: 0, max: 100, value: null, mixed: "Mixed", onChange, onCommit, ...props }).tree);
    return { onChange, onCommit, range: all.find((el) => el.props.type === "range").props, field: all.find((el) => el.type === NumberInput).props };
  };

  it("is at its lower end, says so in place of a number, and gives nothing as it is let go of without having moved", () => {
    const { range, field, onCommit } = parts();
    expect([range.value, range["aria-valuetext"], field.value, field.placeholder]).toEqual([0, "Mixed", null, "Mixed"]);
    range.onPointerUp({ currentTarget: { value: "0" } });
    range.onKeyUp({ currentTarget: { value: "0" } });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("moved, gives the one value for all of them; then it is a slider as any other", () => {
    const { range, onChange } = parts();
    range.onChange({ target: { value: "40" } });
    expect(onChange.mock.calls).toEqual([[40]]);
    const one = parts({ value: 40, mixed: undefined });
    expect([one.range.value, one.range["aria-valuetext"], one.field.value, one.field.placeholder]).toEqual([40, undefined, 40, undefined]);
    one.range.onChange({ target: { value: "50" } });
    one.range.onPointerUp({ currentTarget: { value: "50" } });
    expect(one.onCommit.mock.calls).toEqual([[50]]);
  });
});

it("a slider's range and its number are called by its label, or by what it is given in its place", () => {
  const names = (props) => elementsOf(hookHost(SliderRow, { min: 0, max: 100, value: 40, onChange() {}, ...props }).tree)
    .filter((el) => el.props.type === "range" || el.type === NumberInput).map((el) => el.props["aria-label"] ?? el.props.ariaLabel);
  expect(names({ label: "Corners" })).toEqual(["Corners", "Corners"]);
  expect(names({ label: "Corners", ariaLabel: "The photo's corners" })).toEqual(["The photo's corners", "The photo's corners"]);
  expect(names({})).toEqual([undefined, undefined]);
});

describe("what a slider gives to be kept", () => {
  // A LUT at 45.5 %, over a range of whole ones: the browser has the range at 46.
  const range = () => {
    const [onChange, onCommit] = [vi.fn(), vi.fn()];
    const props = elementsOf(hookHost(SliderRow, { min: 0, max: 100, value: 45.5, onChange, onCommit }).tree).find((el) => el.props.type === "range").props;
    const at = (value) => ({ target: { value }, currentTarget: { value } });
    return { ...props, onChange: (value) => props.onChange(at(value)), up: (value) => props.onPointerUp(at(value)), keyUp: (value) => props.onKeyUp(at(value)), onCommit };
  };

  it("is nothing for a key that came to it, or a press that did not move it", () => {
    const { up, keyUp, onCommit } = range();
    keyUp("46");
    up("46");
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("is one value for each drag or key that moved it", () => {
    const { onChange, up, keyUp, onCommit } = range();
    for (const value of ["50", "60", "70"]) onChange(value);
    up("70");
    up("70");
    expect(onCommit.mock.calls).toEqual([[70]]);
    onChange("71");
    keyUp("71");
    keyUp("71");
    expect(onCommit.mock.calls).toEqual([[70], [71]]);
  });
});

it("a slider that does not ask for it follows its ends at once", () => {
  const slider = mount(320);
  slider.press();
  slider.moveTo(0.5);
  expect(slider.ends()).toEqual([2, 200, 161]);
  slider.release();
  expect(slider.calls.commit).toEqual([161]);
});
