// Whether the layers panel is open: as it was left, but where the window is too narrow for it,
// which its button overrules for the photo that is open.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hookHost } from "../../../testing/hookHost";
import { readPref } from "../../../utils/prefs";
import { layersInset } from "../imageMath";
import { useLayersPanel } from "./useLayersPanel";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));

const WIDE = { width: 1440, height: 860 };
const NARROW = { width: 800, height: 600 };
const OPEN = layersInset(true);

let stored;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

const remembered = () => readPref("editor.layersPanel", null);
function shown(owner = "a photo") {
  const host = hookHost(({ owner: of }) => useLayersPanel(of), { owner });
  return {
    insets: () => [WIDE, NARROW].map((viewport) => host.tree.insetOf(viewport)),
    isOpen: () => host.tree.isOpen,
    does(name, ...args) {
      host.tree[name](...args);
      host.render();
    },
    opens(next) {
      host.render({ owner: next }); // set while rendering, so rendered once more
      host.render();
    },
  };
}

describe("the layers panel", () => {
  it("is open where there is room for it, till it is collapsed, and that is remembered", () => {
    const panel = shown();
    expect([panel.isOpen(), panel.insets(), remembered()]).toEqual([true, [OPEN, 0], null]);
    panel.does("collapse", WIDE);
    expect([panel.isOpen(), panel.insets(), remembered()]).toEqual([false, [0, 0], "collapsed"]);
    expect(shown().isOpen()).toBe(false);
    panel.does("open", WIDE);
    expect([panel.isOpen(), panel.insets(), remembered()]).toEqual([true, [OPEN, 0], "open"]);
  });

  it("opened in a narrow window is open for this photo only, and nothing of it is remembered", () => {
    const panel = shown();
    panel.does("open", NARROW);
    expect([panel.insets(), remembered()]).toEqual([[OPEN, OPEN], null]);
    panel.does("collapse", NARROW);
    expect([panel.insets(), panel.isOpen(), remembered()]).toEqual([[OPEN, 0], true, null]);
    panel.does("open", NARROW);
    panel.opens("another photo");
    expect([panel.insets(), remembered()]).toEqual([[OPEN, 0], null]);
  });

  it("is as it was left by the time the next photo opens", () => {
    const panel = shown(null);
    stored.set("afterframe.pref.editor.layersPanel", JSON.stringify("collapsed"));
    expect(panel.isOpen()).toBe(true);
    panel.opens("a photo");
    expect(panel.isOpen()).toBe(false);
  });

  it("set from outside is as if it was left so", () => {
    const panel = shown();
    panel.does("open", NARROW);
    panel.does("set", true);
    expect([panel.insets(), remembered()]).toEqual([[OPEN, 0], "open"]);
    panel.does("set", false);
    expect([panel.insets(), remembered()]).toEqual([[0, 0], "collapsed"]);
  });
});
