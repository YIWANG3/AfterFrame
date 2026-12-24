// The LUT that is on, under its row in the photo's panel: its strength, one step a drag, what
// takes it off, and what is wrong with it in the list's words.

import { expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../src/testing/hookHost";
import { Button, SliderRow } from "../../../src/ui";
import LutRow, { LutFault, LutStrength } from "./LutRow";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../src/testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: (ns) => ({ t: (key, { defaultValue } = {}) => (key === "errors.new_one" ? defaultValue : `${ns}:${key}`) }) }));

const drawn = (Component, props) => elementsOf(hookHost(Component, props).tree);
const of = (elements, type) => elements.find((el) => el.type === type)?.props;

it("has the strength in per cent, live while it is dragged and a step as it is let go of", () => {
  const onStrength = vi.fn();
  const row = of(drawn(LutRow, { strength: 0.454, onStrength, onRemove() {} }), LutStrength);
  const slider = of(drawn(LutStrength, row), SliderRow);
  expect(slider).toMatchObject({ label: "lut:strength", value: 45, min: 0, max: 100, resetValue: 100, testId: "lut-strength", compact: true });
  slider.onChange(30);
  slider.onCommit(20);
  expect(onStrength.mock.calls).toEqual([[0.3], [0.2, { commit: true }]]);
});

it("takes the LUT off by a button that says so", () => {
  const onRemove = vi.fn();
  const button = of(drawn(LutRow, { strength: 1, onStrength() {}, onRemove }), Button);
  expect(button).toMatchObject({ "data-testid": "lut-clear", title: "lut:remove", "aria-label": "lut:remove" });
  button.onClick({ type: "click" });
  expect(onRemove.mock.calls).toEqual([[]]);
});

it("says why the LUT can't be applied, and nothing where it can", () => {
  const said = (fault) => {
    const { fault: given } = of(drawn(LutRow, { strength: 1, fault, onStrength() {}, onRemove() {} }), LutFault);
    return drawn(LutFault, { fault: given }).find((el) => el.props["data-testid"] === "lut-selected-error")?.props.children ?? null;
  };
  // As the list says one whose file is gone; a code there are no words for yet is shown itself.
  expect(["missing", "unreadable", "new_one", null, undefined].map(said)).toEqual(["lut:selectedMissing", "lut:errors.unreadable", "new_one", null, null]);
});
