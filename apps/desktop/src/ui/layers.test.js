import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks, useContext: () => null }));

import { effectHost } from "../testing/effectHost";
import { POINTER_FOCUS_ATTR } from "./buttonLike";
import { pressedByKeys, useLayer, watchLayers } from "./layers";

const layer = (open = true, options = {}) => effectHost(({ open: isOpen }) => useLayer(isOpen, { kind: "popover", ...options }), { open });

class Control {
  constructor(attributes = {}) { this.attributes = attributes; }
  hasAttribute(name) { return name in this.attributes; }
}
let listeners; // the document's, capture and not, in the order they were added
const tell = (type, event = {}) => {
  const given = { key: "a", target: null, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...event };
  for (const [what, listener] of listeners) if (what === type) listener(given);
  return [given.preventDefault.mock.calls.length, given.stopPropagation.mock.calls.length];
};
beforeEach(() => {
  listeners = [];
  vi.stubGlobal("Element", Control);
  vi.stubGlobal("HTMLElement", Control);
  vi.stubGlobal("document", { activeElement: null, addEventListener: (type, listener) => listeners.push([type, listener]) });
});
afterEach(() => vi.unstubAllGlobals());

describe("Escape", () => {
  it("is the top layer's; held down it is one press, and goes to nothing under it", () => {
    const log = [];
    const editor = layer(true, { kind: "surface", onEscape: () => log.push("editor") });
    const menu = layer(true, { onEscape: () => { log.push("menu"); menu.render({ open: false }); } });
    expect(tell("keydown", { key: "Escape" })).toEqual([1, 1]);
    // Taken all the same: a listener that is no layer's is not to have it either.
    for (let i = 0; i < 3; i += 1) expect(tell("keydown", { key: "Escape", repeat: true })).toEqual([1, 1]);
    expect(log).toEqual(["menu"]);
    tell("keydown", { key: "Escape" });
    expect(log).toEqual(["menu", "editor"]);
    editor.unmount();
    menu.unmount();
  });
});

describe("a press of a control", () => {
  it("is the keys' where they have the focus on it, and no pointer was pressed since", () => {
    const open = layer();
    const button = new Control();
    const isKeys = () => pressedByKeys(button);
    tell("keydown", { key: "Tab" });
    expect(isKeys()).toBe(false); // the focus is elsewhere
    document.activeElement = button;
    expect(isKeys()).toBe(true);
    // The mouse on the button the keys had pressed: it keeps their focus (ui/pointerFocus.js).
    tell("pointerdown");
    expect(isKeys()).toBe(false);
    tell("keydown", { key: "Enter" });
    expect(isKeys()).toBe(true);
    button.attributes[POINTER_FOCUS_ATTR] = "";
    expect(isKeys()).toBe(false);
    open.unmount();
  });
});

describe("watchLayers", () => {
  it("tells whether anything has opened over the app since", () => {
    const [menu, settings] = [layer(), layer(false)];
    const hasOpened = watchLayers();
    expect(hasOpened()).toBe(false);
    menu.render({ open: false }); // the menu the command was chosen from
    expect(hasOpened()).toBe(false);
    settings.render({ open: true });
    expect(hasOpened()).toBe(true);
    settings.unmount();
    expect(hasOpened()).toBe(false);
  });
});
