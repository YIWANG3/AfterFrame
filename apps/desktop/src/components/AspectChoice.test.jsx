// The one choice of a ratio: the chips and which is on, the order they always have, and the two
// fields for any other ratio, as they are typed in and left.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectHost } from "../testing/effectHost";
import { elementsOf } from "../testing/hookHost";
import { Chip } from "../ui";
import { ASPECT_PRESETS } from "./editor/cropMath";
import { CANVAS_ASPECTS } from "./editor/imageMath";
import { SPLIT_ASPECT_KEYS } from "./editor/splitMath";
import AspectChoice, { ASPECTS, RatioInputs, inOrder } from "./AspectChoice";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks }));

describe("the choice of a ratio", () => {
  const chips = (props) => elementsOf(AspectChoice({ options: [{ key: "free", label: "Any" }, { key: "1:1" }, { key: "4:5" }], label: "Ratio", ...props }))
    .filter((el) => el.type === Chip).map((el) => el.props);

  it("has a chip of each, side by side, under its own words or as the ratio reads, in a named group", () => {
    expect(AspectChoice({ options: [], label: "Ratio" }).props).toMatchObject({ role: "group", "aria-label": "Ratio" });
    expect(chips().map((chip) => [chip["data-aspect"], chip.children])).toEqual([["free", "Any"], ["1:1", "1:1"], ["4:5", "4:5"]]);
  });

  it("lights the one there is, and none for one of its own", () => {
    const lit = (value) => chips({ value }).map((chip) => {
      expect(chip["aria-pressed"]).toBe(chip.on);
      return chip.on;
    });
    expect([lit("4:5"), lit("7:3"), lit(null), lit(undefined)]).toEqual([[false, false, true], ...Array(3).fill([false, false, false])]);
  });

  it("gives the one pressed, the one that is on too, and greys all of them at once", () => {
    const onPick = vi.fn();
    for (const chip of chips({ value: "1:1", onPick })) chip.onClick({ currentTarget: "chip" });
    expect(onPick.mock.calls).toEqual([["free"], ["1:1"], ["4:5"]]);
    expect([chips(), chips({ disabled: true })].map((all) => all.map(({ disabled }) => disabled))).toEqual([Array(3).fill(false), Array(3).fill(true)]);
  });
});

describe("the order of the ratios", () => {
  it("is one everywhere: a square, then each upright and lying, and those it does not know last", () => {
    expect(ASPECTS[0]).toBe("1:1");
    for (let i = 1; i < ASPECTS.length; i += 2) {
      const [w, h] = ASPECTS[i].split(":").map(Number);
      expect([w < h, ASPECTS[i + 1]]).toEqual([true, `${h}:${w}`]);
    }
    expect(inOrder(["16:9", "2.35:1", "9:16", "1:1", "1.91:1"])).toEqual(["1:1", "9:16", "16:9", "2.35:1", "1.91:1"]);
    expect(CANVAS_ASPECTS).toEqual(ASPECTS);
    // Crop lacks none of them, and has some of its own; a panel of a split is upright.
    expect(inOrder(ASPECT_PRESETS.map(({ key }) => key)).slice(0, ASPECTS.length)).toEqual([...ASPECTS]);
    expect(inOrder(SPLIT_ASPECT_KEYS)).toEqual(["1:1", "4:5", "3:4", "2:3", "9:16"]);
  });
});

describe("any other ratio", () => {
  beforeEach(() => { vi.stubGlobal("document", { activeElement: null }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const inside = { name: "a field" };
  // The fields as the page has them: `focused` while the hand is in one.
  function fields(props) {
    const onCommit = vi.fn();
    const host = effectHost(RatioInputs, {
      value: null, onCommit, isValid: ({ width, height }) => width >= 1 && width <= 100 && height >= 1 && height <= 100,
      labels: { width: "Width", height: "Height" }, max: 100, testId: "own", ...props,
    });
    host.result.props.ref.current = { contains: (element) => element === inside };
    const of = (side) => elementsOf(host.result).find((el) => el.props["data-testid"] === `own-${side}`).props;
    const type = (side, text) => {
      document.activeElement = inside;
      of(side).onChange({ target: { value: text } });
    };
    const leave = (relatedTarget = null) => {
      if (relatedTarget !== inside) document.activeElement = null;
      host.result.props.onBlur({ currentTarget: host.result.props.ref.current, relatedTarget });
    };
    return { host, onCommit, of, type, leave, shown: () => [of("width").value, of("height").value] };
  }

  it("is two fields, each named, empty while the ratio is one of the others, and of the ratio there is", () => {
    const { of, shown, host } = fields();
    expect(["width", "height"].map((side) => [of(side).type, of(side)["aria-label"], of(side).min, of(side).max])).toEqual([["number", "Width", 1, 100], ["number", "Height", 1, 100]]);
    expect(shown()).toEqual(["", ""]);
    host.render({ value: { width: 7, height: 3 } });
    expect(shown()).toEqual(["7", "3"]);
    host.render({ value: null });
    expect(shown()).toEqual(["", ""]);
  });

  it("is put on as soon as both are typed, and with each number that will do after that", () => {
    const { onCommit, type } = fields();
    type("width", "6");
    expect(onCommit).not.toHaveBeenCalled();
    for (const text of ["8", "", "0", "101", "8.5"]) type("height", text);
    expect(onCommit.mock.calls).toEqual([[{ width: 6, height: 8 }], [{ width: 6, height: 8.5 }]]);
  });

  it("is not written over under the hand that types it", () => {
    const { host, type, shown } = fields({ value: { width: 7, height: 3 } });
    type("width", "1");
    host.render({ value: { width: 1, height: 3 } });
    type("width", "");
    host.render({ value: { width: 5, height: 5 } });
    expect(shown()).toEqual(["", "3"]);
  });

  it("left, keeps what was typed where it is the ratio there is, and else goes back to that", () => {
    const { host, type, leave, shown } = fields({ value: { width: 3, height: 4 } });
    type("width", "6");
    type("height", "8");
    // From one field to the other it is not left.
    leave(inside);
    expect(shown()).toEqual(["6", "8"]);
    leave();
    expect(shown()).toEqual(["6", "8"]);
    type("height", "");
    leave();
    expect(shown()).toEqual(["3", "4"]);
    host.render({ value: null });
    type("width", "6");
    leave();
    expect(shown()).toEqual(["", ""]);
  });

  it("is done with by Return, which leaves the field", () => {
    const { of } = fields();
    const key = (name) => {
      const event = { key: name, preventDefault: vi.fn(), currentTarget: { blur: vi.fn() } };
      of("width").onKeyDown(event);
      return [event.preventDefault, event.currentTarget.blur].map((fn) => fn.mock.calls.length);
    };
    expect([key("Enter"), key("5")]).toEqual([[1, 1], [0, 0]]);
  });
});
