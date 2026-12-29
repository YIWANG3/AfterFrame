// Of the LUT that is on: its strength, one step a drag, and what is wrong with it in the list's
// words.

import { expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../src/testing/hookHost";
import { SliderRow } from "../../../src/ui";
import { LutFault, LutStrength } from "./LutRow";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../src/testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: (ns) => ({ t: (key, { defaultValue } = {}) => (key === "errors.new_one" ? defaultValue : `${ns}:${key}`) }) }));

const drawn = (Component, props) => elementsOf(hookHost(Component, props).tree);

it("has the strength in per cent, live while it is dragged and a step as it is let go of", () => {
  const onStrength = vi.fn();
  const slider = drawn(LutStrength, { strength: 0.454, onStrength }).find((el) => el.type === SliderRow).props;
  expect(slider).toMatchObject({ label: "lut:strength", value: 45, min: 0, max: 100, resetValue: 100, testId: "lut-strength" });
  slider.onChange(30);
  slider.onCommit(20);
  expect(onStrength.mock.calls).toEqual([[0.3], [0.2, { commit: true }]]);
});

it("says why the LUT can't be applied, and nothing where it can", () => {
  const said = (fault) => drawn(LutFault, { fault }).find((el) => el.props["data-testid"] === "lut-selected-error")?.props.children ?? null;
  // As the list says one whose file is gone; a code there are no words for yet is shown itself.
  expect(["missing", "unreadable", "new_one", null, undefined].map(said)).toEqual(["lut:selectedMissing", "lut:errors.unreadable", "new_one", null, null]);
});
