import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectHost } from "../testing/effectHost";
import { elementsOf } from "../testing/hookHost";
import NumberInput from "./NumberInput";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks }));

// The field with a parent that keeps its value: focus, type, blur and drag as
// the browser reports them. `calls` is what reached the parent.
function mount(props) {
  const calls = { change: [], commit: [] };
  const host = effectHost(NumberInput, {
    ...props,
    onChange: (value) => { calls.change.push(value); host.render({ value }); },
    onCommit: (value) => calls.commit.push(value),
  });
  const input = () => elementsOf(host.render()).find((el) => el.type === "input").props;
  input().ref.current = { focus: () => field.focus() };
  const field = {
    calls,
    set: (patch) => host.render(patch),
    unmount: () => host.unmount(),
    shown: () => input().value,
    focus: () => input().onFocus({ target: { select() {} } }),
    type: (text) => { for (let i = 1; i <= text.length; i++) input().onChange({ target: { value: text.slice(0, i) } }); },
    blur: () => input().onBlur({ target: { value: input().value } }),
    press: () => {
      const listeners = {};
      document.addEventListener = (name, fn) => { listeners[name] = fn; };
      document.removeEventListener = (name, fn) => { if (listeners[name] === fn) delete listeners[name]; };
      input().onMouseDown({ button: 0, clientX: 0, preventDefault() {} });
      return listeners;
    },
    // Presses on the field, moves by each dx in turn and lets go.
    drag: (...moves) => {
      const listeners = field.press();
      for (const clientX of moves) listeners.mousemove({ clientX });
      listeners.mouseup({});
    },
  };
  return field;
}

beforeEach(() => vi.stubGlobal("document", { activeElement: null, addEventListener() {}, removeEventListener() {} }));
afterEach(() => vi.unstubAllGlobals());

describe("a number field that is clicked into and out of", () => {
  // 72 shown in a basis 0.37 as wide: the field has room for 194.59.
  const value = 72 / 0.37;

  it("keeps the value's decimals past the two it shows", () => {
    const field = mount({ value });
    expect(field.shown()).toBe("194.59");
    field.focus();
    field.blur();
    expect(field.calls).toEqual({ change: [], commit: [] });
  });

  it("keeps a value past its range", () => {
    const field = mount({ value: 64, min: 0, max: 50 });
    field.focus();
    field.blur();
    expect(field.calls).toEqual({ change: [], commit: [] });
  });

  it("the same when the click was one on a scrubber", () => {
    const field = mount({ value, drag: true });
    field.drag(1);
    field.blur();
    expect(field.calls).toEqual({ change: [], commit: [] });
  });

  it("keeps the value when what was typed is cleared again", () => {
    const field = mount({ value });
    field.focus();
    field.type("x"); // a number input reports text that is no number as ""
    field.blur();
    expect(field.calls).toEqual({ change: [], commit: [] });
  });
});

describe("a number field with no value, of several things that differ", () => {
  const mixed = { value: null, min: 0, max: 100, placeholder: "Mixed", drag: true };

  it("is empty, and stays so clicked into and out of", () => {
    const field = mount(mixed);
    expect(field.shown()).toBe("");
    field.focus();
    field.blur();
    expect(field.calls).toEqual({ change: [], commit: [] });
  });

  it("typed into gives the number for all of them, 0 too, once; scrubbed, it starts from 0", () => {
    const typed = mount(mixed);
    typed.focus();
    typed.type("50");
    typed.blur();
    expect(typed.calls).toEqual({ change: [5, 50], commit: [50] });
    const none = mount(mixed);
    none.focus();
    none.type("0");
    none.blur();
    expect(none.calls).toEqual({ change: [0], commit: [0] });
    const scrubbed = mount(mixed);
    scrubbed.drag(10, 30);
    expect(scrubbed.calls).toEqual({ change: [10, 30], commit: [30] });
  });
});

describe("a number field that is edited", () => {
  it("applies what is in range as it is typed, and commits it once", () => {
    const field = mount({ value: 194.5946, min: 8, max: 2000 });
    field.focus();
    field.type("96");
    field.blur();
    expect(field.calls).toEqual({ change: [9, 96], commit: [96] });
    expect(field.shown()).toBe("96");
  });

  it("clamps what is out of range when it is left", () => {
    const field = mount({ value: 10, min: 0, max: 50 });
    field.focus();
    field.type("80");
    field.blur();
    expect(field.calls).toEqual({ change: [8, 50], commit: [50] });
  });

  it("the typed number is checked against the range the edit began with", () => {
    // A range that reaches as far as the value, as the size fields' do: "62"
    // passes through 6, where the range is back to its usual 50.
    const range = (value) => ({ value, min: 0, max: Math.max(50, value) });
    const field = mount(range(64));
    field.focus();
    field.set({ ...range(64), onChange: (value) => { field.calls.change.push(value); field.set(range(value)); } });
    field.type("62");
    field.blur();
    expect(field.calls).toEqual({ change: [6, 62], commit: [62] });
  });

  it("a drag starts at a value past the usual range, not at the range's end", () => {
    const value = 64.4;
    const field = mount({ value, min: 0, max: Math.max(50, value), drag: true });
    field.drag(-4, -5);
    expect(field.calls).toEqual({ change: [60, 59], commit: [59] });
  });

  it("a drag ends with the field: what is moved after that, and the release, are nothing of its", () => {
    const field = mount({ value: 10, drag: true });
    const listeners = field.press();
    listeners.mousemove({ clientX: 20 });
    field.unmount();
    expect([Object.keys(listeners), field.calls]).toEqual([[], { change: [30], commit: [] }]);
  });

  it("a drag stops at the range's end", () => {
    const field = mount({ value: 48, min: 0, max: 50, drag: true });
    field.drag(4, 40);
    expect(field.calls).toEqual({ change: [50, 50], commit: [50] });
  });
});
