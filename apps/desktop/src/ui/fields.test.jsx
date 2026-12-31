// A chip: a choice among a few. One that can't be chosen says why in its title, which it
// can only show while it still takes the pointer.

import { describe, expect, it, vi } from "vitest";

const keys = vi.hoisted(() => ({ pressed: false }));
vi.mock("./layers", () => ({ pressedByKeys: () => keys.pressed }));

import { Chip, TextArea, TextInput } from "./fields";

const chip = (props) => Chip({ children: "2048", onClick() {}, ...props });

describe("a chip", () => {
  it("is a button that is chosen or not", () => {
    const on = chip({ on: true, variant: "option" });
    expect(on.type).toBe("button");
    expect(on.props["aria-pressed"]).toBe(true);
    const off = chip({ variant: "option" });
    expect(off.props["aria-pressed"]).toBe(false);
    expect(on.props.className).toContain("bg-[var(--fill-3)]");
    expect(off.props.className).toContain("hover:bg-[var(--fill-2)]");
    expect(on.props.disabled).toBe(false);
  });

  it("that can't be chosen is dimmed, lights up under no pointer, and has its title", () => {
    const { props } = chip({ variant: "option", disabled: true, title: "Larger than the photo" });
    expect(props.disabled).toBe(true);
    expect(props.title).toBe("Larger than the photo");
    expect(props.className).toContain("opacity-40");
    expect(props.className).not.toContain("hover:");
    expect(props.className).not.toContain("pointer-events-none");
  });

  it("that can't be chosen but is the one chosen is shown chosen", () => {
    expect(chip({ variant: "option", on: true, disabled: true }).props.className).not.toContain("opacity-40");
  });

  it("passes on what else it is given", () => {
    const { props } = chip({ "data-export-size": "native", "aria-pressed": true });
    expect([props["data-export-size"], props["aria-pressed"]]).toEqual(["native", true]);
  });
});

describe("a field with an icon in it", () => {
  it("takes the caret for a press beside its text, and leaves the text's own to the browser", () => {
    const input = { tagName: "INPUT", focus: vi.fn() };
    const { onMouseDown } = TextInput({ value: "", leading: "#" }).props;
    const press = (target) => {
      const event = { target, currentTarget: { querySelector: () => input }, preventDefault: vi.fn() };
      onMouseDown(event);
      return [input.focus.mock.calls.length, event.preventDefault.mock.calls.length];
    };
    expect(press(input)).toEqual([0, 0]);
    expect(press({ tagName: "svg" })).toEqual([1, 1]);
  });
});

describe("a field of several lines", () => {
  it("is all in sight where the keys come to it; under the pointer it stays put", () => {
    const field = { scrollIntoView: vi.fn() };
    const onFocus = vi.fn();
    const come = (byKeys) => {
      keys.pressed = byKeys;
      TextArea({ value: "", onFocus }).props.onFocus({ currentTarget: field });
      return field.scrollIntoView.mock.calls.length;
    };
    expect([come(false), come(true), onFocus.mock.calls.length]).toEqual([0, 1, 2]);
    expect(field.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  });
});
