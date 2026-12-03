import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../testing/hookHost";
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

it("a slider that does not ask for it follows its ends at once", () => {
  const slider = mount(320);
  slider.press();
  slider.moveTo(0.5);
  expect(slider.ends()).toEqual([2, 200, 161]);
  slider.release();
  expect(slider.calls.commit).toEqual([161]);
});
