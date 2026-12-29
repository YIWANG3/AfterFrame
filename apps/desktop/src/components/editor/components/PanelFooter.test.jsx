// The foot of a panel: Reset where there is something to reset, what the panel has of its own,
// and Done.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import FooterButton from "./FooterButton";
import PanelFooter from "./PanelFooter";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const buttons = (props) => elementsOf(hookHost(PanelFooter, { onDone() {}, ...props }).tree)
  .filter((el) => el.type === FooterButton).map((el) => el.props);

describe("a panel's foot", () => {
  it("has Done alone, or Reset before it where the panel has one", () => {
    expect(buttons().map(({ testId, label }) => [testId, label])).toEqual([["panel-done", "overlay.done"]]);
    expect(buttons({ onReset() {} }).map(({ testId, label }) => [testId, label])).toEqual([["panel-reset", "overlay.reset"], ["panel-done", "overlay.done"]]);
  });

  it("resets by the one and is done by the other, which gives its button", () => {
    const [onReset, onDone] = [vi.fn(), vi.fn()];
    const [reset, done] = buttons({ onReset, onDone });
    reset.onClick({ currentTarget: "reset" });
    expect([onReset.mock.calls.length, onDone.mock.calls.length]).toEqual([1, 0]);
    done.onClick({ currentTarget: "done" });
    expect([onReset.mock.calls.length, onDone.mock.calls]).toEqual([1, [["done"]]]);
  });

  it("greys each by itself", () => {
    const greyed = (props) => buttons({ onReset() {}, ...props }).map(({ disabled }) => disabled);
    expect([greyed(), greyed({ canReset: false }), greyed({ canDone: false })]).toEqual([[false, false], [true, false], [false, true]]);
  });

  it("has what the panel puts there between the two, and Done by the name the panel gives it", () => {
    const { tree } = hookHost(PanelFooter, { onReset() {}, onDone() {}, doneTestId: "crop-done", children: <i data-testid="own" /> });
    expect(elementsOf(tree).map((el) => el.props.testId ?? el.props["data-testid"]).filter(Boolean)).toEqual(["panel-reset", "own", "crop-done"]);
  });
});
