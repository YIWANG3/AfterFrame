// The layers panel's menu: its items, which of them can be chosen for the rows it is on, and
// the keys beside them.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-dom", () => ({ createPortal: (element) => element }));
vi.mock("../../../ui/useDismiss", () => ({ default: vi.fn() }));
vi.mock("../../../shortcuts/store", () => ({
  useShortcuts: () => 0,
  shortcutPlatform: () => "darwin",
  shortcutLabel: (id) => `<${id}>`,
  formatKeys: (binding) => `[${binding}]`,
}));

const { default: LayerMenu, menuItems } = await import("./LayerMenu");

const t = (key) => key;
const ALL = { rename: true, forward: true, backward: true, copy: true, paste: true, delete: true };
const items = (state) => menuItems(state, t).flat();
const byKey = (state) => Object.fromEntries(items(state).map((item) => [item.key, item]));

describe("the layers menu", () => {
  it("has Rename, Show or Hide, Lock or Unlock, Bring Forward, Send Backward, Copy, Paste and Delete, in groups", () => {
    const groups = menuItems({ hides: true, locks: true, can: ALL }, t);
    expect(groups.map((group) => group.map(({ key }) => key))).toEqual([
      ["rename"], ["toggleVisible", "toggleLock"], ["bringForward", "sendBackward"], ["copy", "paste"], ["delete"],
    ]);
    expect(groups.flat().every(({ enabled }) => enabled)).toBe(true);
  });

  it("says the key of each beside it: the four of the editor's as they are set, Copy, Paste and Delete as they are", () => {
    const keys = Object.fromEntries(items({ hides: true, locks: true, can: ALL }).map(({ key, keys: label }) => [key, label]));
    expect(keys).toEqual({
      rename: "",
      toggleVisible: "<editor.toggleVisible>",
      toggleLock: "<editor.toggleLock>",
      bringForward: "<editor.bringForward>",
      sendBackward: "<editor.sendBackward>",
      copy: "[Mod+KeyC]",
      paste: "[Mod+KeyV]",
      delete: "[Backspace]",
    });
  });

  it("says Show and Unlock where that is what they do", () => {
    expect([byKey({ hides: true, locks: true }).toggleVisible.label, byKey({ hides: true, locks: true }).toggleLock.label])
      .toEqual(["layers.menu.hide", "layers.menu.lock"]);
    expect([byKey({ hides: false, locks: false }).toggleVisible.label, byKey({ hides: false, locks: false }).toggleLock.label])
      .toEqual(["layers.menu.show", "layers.menu.unlock"]);
  });

  it("on the photo's or the artboard's row, Show or Hide and Lock or Unlock can't be chosen; nor what can't be done", () => {
    const of = byKey({ hides: null, locks: null, can: { rename: true } });
    expect([of.toggleVisible.enabled, of.toggleLock.enabled, of.rename.enabled]).toEqual([false, false, true]);
    expect(["bringForward", "sendBackward", "copy", "paste", "delete"].map((key) => of[key].enabled)).toEqual([false, false, false, false, false]);
  });

  it("an item chosen closes it first; one that can't be chosen does nothing", () => {
    const [onAction, onClose] = [vi.fn(), vi.fn()];
    vi.stubGlobal("document", { body: {} });
    const host = hookHost(LayerMenu, { x: 10, y: 20, state: { hides: null, locks: true, can: ALL }, t, onAction, onClose });
    expect(host.tree.props).toMatchObject({ role: "menu", "data-testid": "layer-menu" });
    expect(host.tree.props.style).toMatchObject({ left: 10, top: 20 });
    const button = (key) => elementsOf(host.tree).find((el) => el.props["data-menu-item"] === key);
    expect(button("toggleVisible").props.disabled).toBe(true);
    button("toggleVisible").props.onClick();
    expect([onAction.mock.calls.length, onClose.mock.calls.length]).toEqual([0, 0]);
    const order = [];
    onClose.mockImplementation(() => order.push("close"));
    onAction.mockImplementation((key) => order.push(key));
    button("toggleLock").props.onClick();
    expect(order).toEqual(["close", "toggleLock"]);
    vi.unstubAllGlobals();
  });
});
