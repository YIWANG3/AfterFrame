// The "⋯" of a template or a logo of mine: always there, and the menu it opens and closes.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../../testing/hookHost";
import MoreMenu from "./MoreMenu";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/hookHost")).hooks }));
vi.mock("react-dom", () => ({ createPortal: (element) => element }));
const dismissed = vi.hoisted(() => ({ enabled: [] }));
vi.mock("../../../../ui/useDismiss", () => ({ default: (refs, onClose, { enabled }) => { dismissed.enabled.push(enabled); } }));

// The menu is portaled to the body; what has the focus is an element of the page.
class Element {
  focus() { document.activeElement = this; }
}
beforeEach(() => {
  vi.stubGlobal("Element", Element);
  vi.stubGlobal("document", { body: {}, activeElement: null });
});
afterEach(() => { vi.unstubAllGlobals(); });

const BOX = { left: 10, right: 26, top: 40, bottom: 56 };
const press = { currentTarget: { getBoundingClientRect: () => BOX } };
const Icon = () => null;

function menu() {
  const chosen = [];
  const host = hookHost(MoreMenu, {
    title: "border.more",
    data: { "data-my-logo-more": "logo-1" },
    items: [
      { key: "rename", icon: Icon, label: "Rename", onSelect: () => chosen.push("rename") },
      { key: "delete", icon: Icon, label: "Delete", onSelect: () => chosen.push("delete") },
    ],
  });
  const elements = () => elementsOf(host.tree);
  const button = () => elements().find((el) => el.type === "button" && el.props["aria-haspopup"]);
  const items = () => elements().filter((el) => el.props?.role === "menuitem");
  return { host, chosen, button, items };
}

describe("the ⋯ menu", () => {
  it("is a button with its name and its attributes, the menu closed", () => {
    const { button, items } = menu();
    expect(button().props).toMatchObject({ title: "border.more", "aria-label": "border.more", "aria-expanded": false, "data-my-logo-more": "logo-1" });
    expect(items()).toEqual([]);
  });

  it("opens its items under the button, as a layer, and closes when one is chosen, which then runs", () => {
    const { host, chosen, button, items } = menu();
    button().props.onClick(press);
    host.render();
    expect(button().props["aria-expanded"]).toBe(true);
    expect(items().map((el) => [el.props["data-menu-item"], el.props.children[1].props.children])).toEqual([["rename", "Rename"], ["delete", "Delete"]]);
    expect(dismissed.enabled.at(-1)).toBe(true);
    items()[1].props.onClick({});
    host.render();
    expect([chosen, items(), dismissed.enabled.at(-1)]).toEqual([["delete"], [], false]);
  });

  it("closes again when its button is pressed while it is open", () => {
    const { host, chosen, button, items } = menu();
    button().props.onClick(press);
    host.render();
    button().props.onClick(press);
    host.render();
    expect([items(), chosen]).toEqual([[], []]);
  });

  // The template's deleted elements: another button, items of no icon with attributes of
  // their own, each given the click it was chosen with.
  it("is another button where it is given one, its items' own attributes on them", () => {
    const chosen = [];
    const host = hookHost(MoreMenu, {
      title: "Removed",
      className: "removed",
      children: "Removed 2",
      items: [{ key: "model", label: "EOS R5", data: { "data-instance-removed": "model" }, onSelect: (event) => chosen.push(event) }],
    });
    const elements = () => elementsOf(host.tree);
    const button = elements().find((el) => el.type === "button" && el.props["aria-haspopup"]);
    expect(button.props).toMatchObject({ className: "removed", children: "Removed 2" });
    button.props.onClick(press);
    host.render();
    const [item] = elements().filter((el) => el.props?.role === "menuitem");
    expect(item.props).toMatchObject({ "data-menu-item": "model", "data-instance-removed": "model" });
    expect(item.props.children[0]).toBeFalsy();
    const event = { currentTarget: item };
    item.props.onClick(event);
    expect(chosen).toEqual([event]);
  });

  it("keeps one that can't be chosen in its place, greyed, its title why, and stays open under a press of it", () => {
    const onSelect = vi.fn();
    const host = hookHost(MoreMenu, { title: "border.more", items: [{ key: "detach", label: "Detach", disabled: true, title: "Around a camera", onSelect }] });
    const byRole = (role) => elementsOf(host.tree).filter((el) => el.props?.role === role);
    elementsOf(host.tree).find((el) => el.props["aria-haspopup"]).props.onClick(press);
    host.render();
    const [{ props }] = byRole("menuitem");
    // Not `disabled`: it is still one of those the arrows go through, and its title shows.
    expect([props["aria-disabled"], props.disabled, props.title]).toEqual([true, undefined, "Around a camera"]);
    props.onClick({});
    host.render();
    expect([onSelect.mock.calls, byRole("menuitem").length]).toEqual([[], 1]);
  });

  // Opened from the keys, its items are gone through with the arrows, Home and End, round;
  // Tab closes it (and its button has the focus again, which only the page can show).
  it("goes through its items with the arrows, Home and End, round, and Tab closes it", () => {
    const { host, button, items } = menu();
    button().props.onClick(press);
    host.render();
    const shown = [new Element(), new Element()];
    const panel = () => elementsOf(host.tree).find((el) => el.props?.role === "menu");
    panel().props.ref.current = { querySelectorAll: (query) => (query === '[role="menuitem"]' ? shown : []) };
    const key = (name) => {
      const event = { key: name, prevented: false, preventDefault() { this.prevented = true; } };
      panel().props.onKeyDown(event);
      return [shown.indexOf(document.activeElement), event.prevented];
    };
    expect(key("ArrowDown")).toEqual([0, true]);
    expect(key("ArrowDown")).toEqual([1, true]);
    expect(key("ArrowDown")).toEqual([0, true]);
    expect(key("ArrowUp")).toEqual([1, true]);
    expect(key("Home")).toEqual([0, true]);
    expect(key("End")).toEqual([1, true]);
    expect(key("a")).toEqual([1, false]);
    expect(key("Tab")).toEqual([1, true]);
    host.render();
    expect([items(), button().props["aria-expanded"]]).toEqual([[], false]);
  });
});
