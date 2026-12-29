// The menu of the shapes: what is in it, in what order, and what a press and the keys do.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHAPE_KINDS } from "../../../../shared/editDocument.mjs";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import ShapeMenu from "./ShapeMenu";

const effects = vi.hoisted(() => []);
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useLayoutEffect: (run) => { effects.push(run); },
}));
vi.mock("react-dom", () => ({ createPortal: (element) => element }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
const layer = vi.hoisted(() => ({ dismissed: [], byKeys: false }));
vi.mock("../../../ui/useDismiss", () => ({ default: (refs, onClose) => { layer.dismissed.push([refs, onClose]); } }));
vi.mock("../../../ui/layers", () => ({ pressedByKeys: () => layer.byKeys }));

const ORDER = ["rect", "ellipse", "triangle", "polygon", "star", "line", "arrow", "wash"];
beforeEach(() => {
  effects.length = 0;
  Object.assign(layer, { dismissed: [], byKeys: false });
  vi.stubGlobal("window", { innerWidth: 1200, innerHeight: 800 });
  vi.stubGlobal("document", { body: {}, activeElement: null });
});
afterEach(() => vi.unstubAllGlobals());

// The menu open from a button that is here, 53 × 44; as a browser has it, 140 × 300.
function menu({ left = 1000, top = 60, byKeys = false } = {}) {
  layer.byKeys = byKeys;
  const log = [];
  const focus = (name) => ({ name, focus() { document.activeElement = this; } });
  const anchor = { ...focus("button"), isConnected: true, getBoundingClientRect: () => ({ left, top, bottom: top + 44, width: 53 }) };
  const items = ORDER.map(focus);
  const host = hookHost(ShapeMenu, { anchor, onPick: (kind) => log.push(kind), onClose: () => log.push("closed") });
  host.tree.props.ref.current = { getBoundingClientRect: () => ({ width: 140, height: 300 }), querySelectorAll: () => items };
  effects.splice(0).forEach((run) => run()); // placed
  host.render();
  const ran = effects.splice(0).map((run) => run()); // shown
  const key = (name) => {
    const event = { key: name, preventDefault: vi.fn() };
    host.tree.props.onKeyDown(event);
    return [document.activeElement?.name, event.preventDefault.mock.calls.length > 0];
  };
  const close = () => ran.forEach((undo) => undo?.());
  return { host, log, key, close, anchor, style: host.tree.props.style, all: elementsOf(host.tree) };
}

describe("the menu of the shapes", () => {
  it("has each kind there is, the lines and the wash apart, named in both languages", () => {
    const { all } = menu();
    const rows = all.filter(({ props }) => ["menuitem", "separator"].includes(props.role)).map(({ props }) => props["data-testid"]?.replace("shape-", "") ?? "|");
    expect(rows).toEqual(["rect", "ellipse", "triangle", "polygon", "star", "|", "line", "arrow", "|", "wash"]);
    expect([...ORDER].sort()).toEqual([...SHAPE_KINDS].sort());
    for (const { shape } of [en, zh]) expect(ORDER.filter((kind) => !shape[kind])).toEqual([]);
  });

  it("closes, and says which was picked", () => {
    const { all, log } = menu();
    all.find(({ props }) => props["data-testid"] === "shape-star").props.onClick();
    expect(log).toEqual(["closed", "star"]);
  });

  it("is a layer, whose button is its own: that closes it, not a press beside it", () => {
    const { anchor, log } = menu();
    const [refs, onClose] = layer.dismissed[0];
    expect(refs[1].current).toBe(anchor);
    onClose();
    expect(log).toEqual(["closed"]);
  });

  it("is under its button, over it where there is no room, and inside the window", () => {
    expect(menu({ left: 500 }).style).toMatchObject({ left: 500 + (53 - 140) / 2, top: 110, visibility: "visible" });
    expect(menu({ left: 1140 }).style).toMatchObject({ left: 1200 - 140 - 8 });
    expect(menu({ left: 0 }).style).toMatchObject({ left: 8 });
    expect(menu({ top: 740 }).style).toMatchObject({ top: 740 - 300 - 6 });
  });
});

describe("the menu by the keys", () => {
  it("has the focus on its first where it was opened by them, and nowhere else", () => {
    menu();
    expect(document.activeElement).toBe(null);
    menu({ byKeys: true });
    expect(document.activeElement.name).toBe("rect");
  });

  it("goes round by the arrows, to its ends by Home and End, and leaves other keys", () => {
    const { key, log } = menu({ byKeys: true });
    const steps = ["ArrowDown", "ArrowUp", "ArrowUp", "ArrowDown", "End", "Home"].map(key);
    expect(steps).toEqual(["ellipse", "rect", "wash", "rect", "wash", "rect"].map((name) => [name, true]));
    expect(key("Enter")).toEqual(["rect", false]);
    expect(log).toEqual([]);
    expect(key("Tab")[1]).toBe(true);
    expect(log).toEqual(["closed"]);
  });

  it("gives its button the focus back, unless something else has it by then", () => {
    const kept = menu({ byKeys: true });
    document.activeElement = document.body;
    kept.close();
    expect(document.activeElement).toBe(kept.anchor);
    const taken = menu({ byKeys: true });
    const other = { closest: () => null };
    document.activeElement = other;
    taken.close();
    expect(document.activeElement).toBe(other);
    // Opened by the pointer, it had none to give.
    const pointed = menu();
    document.activeElement = document.body;
    pointed.close();
    expect(document.activeElement).toBe(document.body);
  });
});
