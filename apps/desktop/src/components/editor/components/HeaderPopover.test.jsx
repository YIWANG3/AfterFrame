// A button of the top bar and the card under it: where the card is, what opens and closes it, and
// whose the focus is then.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import HeaderPopover from "./HeaderPopover";

const effects = vi.hoisted(() => []);
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useLayoutEffect: (run, deps) => { effects.push({ run, deps }); },
}));
vi.mock("react-dom", () => ({ createPortal: (element) => element }));
const layer = vi.hoisted(() => ({ latest: null, byKeys: false }));
vi.mock("../../../ui/useDismiss", () => ({ default: (refs, onClose, options) => { layer.latest = { refs, onClose, ...options }; } }));
vi.mock("../../../ui/layers", () => ({ pressedByKeys: () => layer.byKeys }));

beforeEach(() => {
  effects.length = 0;
  Object.assign(layer, { latest: null, byKeys: false });
  vi.stubGlobal("window", { innerWidth: 1200, innerHeight: 800 });
  vi.stubGlobal("document", { body: {}, activeElement: null });
});
afterEach(() => vi.unstubAllGlobals());

// The button from `left`, 100 wide in a bar of 44; its card with three controls.
function popover({ left = 600, ...props } = {}) {
  const focus = (name) => ({ name, focus() { document.activeElement = this; } });
  const button = { ...focus("button"), getBoundingClientRect: () => ({ left, right: left + 100, top: 8, bottom: 36 }) };
  const controls = ["first", "second", "last"].map(focus);
  let close = null;
  const host = hookHost(HeaderPopover, {
    label: "Original", title: "Export size", testId: "export-menu", width: 200,
    children: (given) => { close = given; return <p>what is in it</p>; }, ...props,
  });
  const buttonOf = () => elementsOf(host.tree).find((el) => el.type === "button").props;
  const card = () => elementsOf(host.tree).find((el) => el.props.role === "dialog")?.props ?? null;
  // Drawn, its effects run, and drawn again as they leave it. What is hidden takes no focus.
  const shownOnes = () => (card().style.visibility === "visible" ? controls : controls.map(() => ({ focus() {} })));
  let ran = []; // what each effect ran for last
  const settle = () => {
    for (let i = 0; i < 3; i += 1) {
      effects.length = 0;
      host.render();
      buttonOf().ref.current = button;
      if (card()) card().ref.current = { contains: () => false, querySelector: () => shownOnes()[0], querySelectorAll: () => shownOnes() };
      const due = effects.map(({ run, deps }, i) => (deps.some((dep, at) => dep !== ran[i]?.[at]) ? run : null));
      ran = effects.map(({ deps }) => deps);
      due.forEach((run) => run?.());
    }
  };
  const press = (byKeys = false) => {
    layer.byKeys = byKeys;
    buttonOf().onClick({ currentTarget: button });
    settle();
  };
  settle();
  return { button, controls, buttonOf, card, press, settle, close: () => { close(); settle(); } };
}
const focused = () => document.activeElement?.name ?? null;

describe("a button of the top bar and its card", () => {
  it("is a button that says what it opens, and whether it is open", () => {
    const { buttonOf, card, press } = popover();
    expect(buttonOf()).toMatchObject({ "data-testid": "export-menu", title: "Export size", children: "Original", "aria-haspopup": "dialog", "aria-expanded": false, disabled: false });
    expect([card(), layer.latest.enabled]).toEqual([null, false]);
    press();
    expect(buttonOf()["aria-expanded"]).toBe(true);
    expect(card()).toMatchObject({ role: "dialog", "aria-label": "Export size", "data-header-popover": "export-menu" });
    expect(card().children.props.children).toBe("what is in it");
    expect(layer.latest.enabled).toBe(true);
    expect(popover({ disabled: true }).buttonOf().disabled).toBe(true);
  });

  it("closes by its button pressed again, by what is in it, and by a press elsewhere or Escape, its button being its own", () => {
    const shown = popover();
    shown.press();
    shown.press();
    expect(shown.card()).toBeNull();
    shown.press();
    shown.close();
    expect(shown.card()).toBeNull();
    shown.press();
    expect(layer.latest.refs.map(({ current }) => current === shown.button)).toEqual([false, true]);
    layer.latest.onClose({ type: "pointerdown" });
    shown.settle();
    expect(shown.card()).toBeNull();
    expect(layer.latest.isOwn).toBe(true);
  });

  it("has a field that is typed in write what it has before a press elsewhere takes it away, but not Escape", () => {
    const shown = popover();
    const field = { blur: vi.fn() };
    const closedBy = (type, contains) => {
      shown.press();
      document.activeElement = field;
      layer.latest.refs[0].current.contains = () => contains;
      layer.latest.onClose({ type });
      shown.settle();
      return [shown.card(), field.blur.mock.calls.length];
    };
    expect([closedBy("keydown", true), closedBy("pointerdown", false), closedBy("pointerdown", true)]).toEqual([[null, 0], [null, 0], [null, 1]]);
  });

  it("is under its button, by its right edge or its middle, and inside the window", () => {
    const at = (props) => {
      const { card, press } = popover(props);
      press();
      const { left, top, width, visibility } = card().style;
      expect([top, width, visibility]).toEqual([42, 200, "visible"]);
      return left;
    };
    expect([at(), at({ align: "center" })]).toEqual([500, 550]);
    expect([at({ left: 40 }), at({ left: 1150, align: "center" })]).toEqual([8, 1200 - 200 - 8]);
  });

  it("opened by the keys has the focus on its first control, and gives it back to its button, unless something else has it", () => {
    const pointed = popover();
    pointed.press();
    expect(focused()).toBeNull();
    document.activeElement = document.body;
    pointed.close();
    expect(document.activeElement).toBe(document.body);

    const { press, close } = popover();
    press(true);
    expect(focused()).toBe("first");
    document.activeElement = document.body;
    close();
    expect(focused()).toBe("button");
    press(true);
    document.activeElement = { name: "elsewhere" };
    close();
    expect(focused()).toBe("elsewhere");
  });

  it("closes as Tab goes past either end, to its button, and not within it", () => {
    for (const [end, shiftKey] of [["last", false], ["first", true]]) {
      const { controls, card, press, settle } = popover();
      const tab = (from) => {
        document.activeElement = controls.find(({ name }) => name === from);
        const event = { key: "Tab", shiftKey, preventDefault: vi.fn() };
        card().onKeyDown(event);
        settle();
        return [event.preventDefault.mock.calls.length, !!card(), focused()];
      };
      press();
      expect(tab("second")).toEqual([0, true, "second"]);
      expect(tab(end)).toEqual([1, false, "button"]);
    }
  });
});
