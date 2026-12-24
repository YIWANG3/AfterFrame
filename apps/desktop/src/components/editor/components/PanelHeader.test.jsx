// The row over a page: its name, the way back, given its button, and what the page has of its own.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import PanelHeader from "./PanelHeader";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const shown = (props) => elementsOf(hookHost(PanelHeader, props).tree);
const backOf = (elements) => elements.find((el) => el.props["data-testid"] === "panel-back").props;

describe("a page's header", () => {
  it("names the page and goes back, given the button pressed", () => {
    const onBack = vi.fn();
    const elements = shown({ title: "LUT", onBack });
    expect(elements.filter((el) => el.type === "h3").map((el) => el.props.children)).toEqual(["LUT"]);
    expect(backOf(elements)).toMatchObject({ title: "panel.back", "aria-label": "panel.back" });
    backOf(elements).onClick({ currentTarget: "button" });
    expect(onBack.mock.calls).toEqual([["button"]]);
  });

  it("has the page's own actions after the name", () => {
    const elements = shown({ title: "LUT", onBack() {}, children: <button type="button" data-testid="own" /> });
    expect(elements.at(-1).props["data-testid"]).toBe("own");
    expect(elements.at(-2).type).toBe("h3");
  });
});
