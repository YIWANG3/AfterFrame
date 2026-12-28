// The row over a panel: its name, the way to what it is a part of, what the panel has of its own,
// and Done where the panel's foot has none.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import PanelHeader from "./PanelHeader";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const shown = (props) => elementsOf(hookHost(PanelHeader, { title: "LUT", ...props }).tree);
const byId = (elements, id) => elements.find((el) => el.props["data-testid"] === id)?.props;

describe("a panel's header", () => {
  it("names the panel, and has no button of its own: the rail and the panel's foot close it", () => {
    const elements = shown();
    expect(elements.filter((el) => el.type === "h3").map((el) => el.props.children)).toEqual(["LUT"]);
    expect(elements.some((el) => el.type === "button")).toBe(false);
  });

  it("leads back to what it is a part of, before the name, by a button that says where to", () => {
    const onOpen = vi.fn();
    const elements = shown({ parent: { label: "Back to Frame", onOpen } });
    const back = byId(elements, "panel-parent");
    expect(back).toMatchObject({ title: "Back to Frame", "aria-label": "Back to Frame" });
    expect(elements.findIndex((el) => el.type === "button")).toBeLessThan(elements.findIndex((el) => el.type === "h3"));
    back.onClick({});
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("has the panel's own actions after the name, and Done after those, given the button pressed", () => {
    const onDone = vi.fn();
    const elements = shown({ onDone, children: <button type="button" data-testid="own" /> });
    expect(elements.slice(1).map((el) => el.props["data-testid"] ?? el.type)).toEqual(["h3", "own", "panel-done"]);
    const done = byId(elements, "panel-done");
    expect(done.children).toBe("overlay.done");
    done.onClick({ currentTarget: "button" });
    expect(onDone.mock.calls).toEqual([["button"]]);
  });
});
