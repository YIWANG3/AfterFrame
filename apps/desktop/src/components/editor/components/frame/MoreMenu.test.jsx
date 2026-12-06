// The "⋯" of a template or a logo of mine: always there, and the menu it opens and closes.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../../testing/hookHost";
import MoreMenu from "./MoreMenu";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/hookHost")).hooks }));
vi.mock("react-dom", () => ({ createPortal: (element) => element }));
const dismissed = vi.hoisted(() => ({ enabled: [] }));
vi.mock("../../../../ui/useDismiss", () => ({ default: (refs, onClose, { enabled }) => { dismissed.enabled.push(enabled); } }));

// The menu is portaled to the body.
beforeEach(() => { vi.stubGlobal("document", { body: {} }); });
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
});
