// The layers panel's menu: its items, which of them can be chosen for the rows it is on, and
// the keys beside them.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";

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
// Of a layer that is on the artboard.
const ACTIONS = { group: null, ungroup: null, attach: null };
const items = (state) => menuItems({ actions: ACTIONS, ...state }, t).flat();
const byKey = (state) => Object.fromEntries(items(state).map((item) => [item.key, item]));

describe("the layers menu", () => {
  it("has Rename, Show or Hide, Lock or Unlock, Bring Forward, Send Backward, Group, Ungroup, Attach, Copy, Paste and Delete, in groups", () => {
    const groups = menuItems({ hides: true, locks: true, can: ALL, actions: ACTIONS }, t);
    expect(groups.map((group) => group.map(({ key }) => key))).toEqual([
      ["rename"], ["toggleVisible", "toggleLock"], ["bringForward", "sendBackward"], ["group", "ungroup"], ["attach"], ["copy", "paste"], ["delete"],
    ]);
    expect(groups.flat().every(({ enabled }) => enabled)).toBe(true);
  });

  it("says the key of each beside it: the six of the editor's as they are set, Copy, Paste and Delete as they are", () => {
    const keys = Object.fromEntries(items({ hides: true, locks: true, can: ALL }).map(({ key, keys: label }) => [key, label]));
    expect(keys).toEqual({
      rename: "",
      toggleVisible: "<editor.toggleVisible>",
      toggleLock: "<editor.toggleLock>",
      bringForward: "<editor.bringForward>",
      sendBackward: "<editor.sendBackward>",
      group: "<editor.group>",
      ungroup: "<editor.ungroup>",
      attach: "",
      copy: "[Mod+KeyC]",
      paste: "[Mod+KeyV]",
      delete: "[Backspace]",
    });
  });

  it("has what is there of Group and Ungroup, Attach or Detach and Detach Frame, after the order", () => {
    const groups = (state) => menuItems(state, t).map((group) => group.map(({ key }) => key));
    const actions = { ...ACTIONS, detachFrame: null };
    expect(groups({ can: ALL, actions }).slice(2, 6)).toEqual([["bringForward", "sendBackward"], ["group", "ungroup"], ["attach", "detachFrame"], ["copy", "paste"]]);
    expect(groups({ can: ALL, actions: { group: null, ungroup: null, detach: null } }).slice(3, 5)).toEqual([["group", "ungroup"], ["detach"]]);
    const of = byKey({ actions });
    expect(["group", "ungroup", "attach", "detachFrame"].map((key) => [of[key].label, of[key].keys, of[key].enabled, of[key].title])).toEqual([
      ["layers.menu.group", "<editor.group>", true, undefined], ["layers.menu.ungroup", "<editor.ungroup>", true, undefined],
      ["layers.menu.attach", "", true, undefined], ["layers.menu.detachFrame", "", true, undefined],
    ]);
  });

  it("greys what can't be done, its title why, in both languages; none where there is nothing to say", () => {
    const word = (strings) => (key) => key.split(".").reduce((now, part) => now?.[part], strings);
    for (const strings of [en, zh]) {
      for (const [reason, says] of Object.entries(strings.layers.menu.reason)) {
        const item = menuItems({ actions: { group: reason } }, word(strings)).flat().find(({ key }) => key === "group");
        expect([item.enabled, item.title], reason).toEqual([false, says]);
      }
    }
    expect(Object.keys(en.layers.menu.reason)).toEqual(["main", "instance", "element", "wash", "noPicture", "camera", "deep"]);
    for (const reason of ["none", "notLaidOut", "there", "noGroup"]) {
      expect(byKey({ actions: { group: reason } }).group, reason).toMatchObject({ enabled: false, title: undefined });
    }
  });

  it("has Save as New Version where it is given it, before Copy, greyed while it can't be saved, its title why", () => {
    const NEW = { disabled: false, reason: null, busy: false };
    const groups = menuItems({ can: ALL, actions: ACTIONS, newVersion: NEW }, t).map((group) => group.map(({ key }) => key));
    expect(groups.slice(4)).toEqual([["attach"], ["newVersion"], ["copy", "paste"], ["delete"]]);
    const said = (newVersion) => {
      const { label, keys, enabled, title } = byKey({ newVersion: { ...NEW, ...newVersion } }).newVersion;
      return [label, keys, enabled, title];
    };
    expect(said()).toEqual(["layers.menu.newVersion", "", true, undefined]);
    expect(said({ busy: true })).toEqual(["layers.menu.newVersion", "", false, undefined]);
    expect(said({ disabled: true, reason: "Nothing to save" })).toEqual(["layers.menu.newVersion", "", false, "Nothing to save"]);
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
    const host = hookHost(LayerMenu, { x: 10, y: 20, state: { hides: null, locks: true, can: ALL, actions: { ...ACTIONS, group: "wash" } }, t, onAction, onClose });
    expect(host.tree.props).toMatchObject({ role: "menu", "data-testid": "layer-menu" });
    expect(host.tree.props.style).toMatchObject({ left: 10, top: 20 });
    const button = (key) => elementsOf(host.tree).find((el) => el.props["data-menu-item"] === key);
    expect(button("toggleVisible").props.disabled).toBe(true);
    expect([button("group").props.disabled, button("group").props.title, button("toggleLock").props.title]).toEqual([true, "layers.menu.reason.wash", undefined]);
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
