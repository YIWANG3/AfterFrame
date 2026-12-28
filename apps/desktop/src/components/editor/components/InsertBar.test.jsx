// The add bar: four buttons, in one order; which is off and which is pressed; and the menu of
// the shapes.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { INSERT_BAR_EDGE, INSERT_BAR_HEIGHT } from "../imageMath";
import InsertBar from "./InsertBar";
import ShapeMenu from "./ShapeMenu";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const KEYS = ["text", "sticker", "image", "shape"];
const HINT = "Needs macOS 14 or later";

function bar(props) {
  const on = Object.fromEntries(["onText", "onSticker", "onImage", "onShape"].map((name) => [name, vi.fn()]));
  const host = hookHost(InsertBar, { centerX: 500, isEnabled: true, ...on, ...props });
  const { tree } = host;
  const buttons = elementsOf(tree).filter((el) => el.type === "button").map((el) => el.props);
  const menu = () => elementsOf(host.render()).find((el) => el.type === ShapeMenu)?.props ?? null;
  return { on, tree, buttons, menu, by: (key) => buttons.find((button) => button["data-testid"] === `insert-${key}`) };
}
// What pressing each of them does: the callbacks called, in the bar's order.
function pressed({ on, buttons }) {
  for (const button of buttons) button.onClick({ currentTarget: button["data-testid"] });
  return Object.entries(on).filter(([, fn]) => fn.mock.calls.length).map(([name, fn]) => [name, fn.mock.calls]);
}
const each = (buttons, prop) => buttons.map((button) => button[prop]);
const looksOff = (button) => /\bopacity-50\b/.test(button.className) && !/hover:/.test(button.className);

describe("the add bar", () => {
  it("has text, sticker, image and shape, each but the last given its button when it is pressed", () => {
    const shown = bar();
    expect(each(shown.buttons, "data-testid")).toEqual(KEYS.map((key) => `insert-${key}`));
    expect(shown.buttons.map((button) => elementsOf(button.children).at(-1).props.children)).toEqual(KEYS.map((key) => `insert.${key}`));
    expect(pressed(shown)).toEqual([
      ["onText", [["insert-text"]]], ["onSticker", [["insert-sticker"]]], ["onImage", [["insert-image"]]],
    ]);
    expect(each(shown.buttons, "aria-disabled")).toEqual(Array(4).fill(undefined));
    expect(shown.buttons.some(looksOff)).toBe(false);
    // The words are there to be read: only a locked one has more to say.
    expect(each(shown.buttons, "title")).toEqual(Array(4).fill(undefined));
  });

  it("Shape opens a menu at its button, and closes it pressed again; what is picked there is put in", () => {
    const shown = bar();
    expect([shown.menu(), shown.by("shape")["aria-expanded"], shown.by("shape")["aria-haspopup"]]).toEqual([null, false, "menu"]);
    shown.by("shape").onClick({ currentTarget: "button" });
    expect(shown.menu()).toMatchObject({ anchor: "button", onPick: shown.on.onShape });
    shown.by("shape").onClick({ currentTarget: "button" });
    expect(shown.menu()).toBe(null);
    shown.by("shape").onClick({ currentTarget: "button" });
    shown.menu().onClose();
    expect(shown.menu()).toBe(null);
  });
  it("greyed, Shape opens none", () => {
    const shown = bar({ isEnabled: false });
    shown.by("shape").onClick({ currentTarget: "button" });
    expect(shown.menu()).toBe(null);
  });

  it("has its words in both languages, its own name too", () => {
    for (const { insert } of [en, zh]) expect(["label", ...KEYS].filter((key) => !insert[key])).toEqual([]);
  });

  it("is a named group of tab stops, whose wheel is not the stage's, in the middle it is given at the stage's foot", () => {
    const { tree, buttons } = bar({ centerX: 640 });
    expect(tree.props).toMatchObject({ role: "group", "aria-label": "insert.label", "data-insert-bar": "true", "data-editor-wheel-scope": "insert" });
    expect(tree.props.style).toEqual({ left: 640, bottom: INSERT_BAR_EDGE, height: INSERT_BAR_HEIGHT });
    expect(each(buttons, "tabIndex")).toEqual(Array(4).fill(undefined));
  });

  it("off: all greyed, nothing pressed, and the focus one has stays on it", () => {
    const shown = bar({ isEnabled: false });
    expect(pressed(shown)).toEqual([]);
    expect(each(shown.buttons, "aria-disabled")).toEqual(Array(4).fill(true));
    expect(shown.buttons.every(looksOff)).toBe(true);
    expect(each(shown.buttons, "tabIndex")).toEqual(Array(4).fill(undefined));
    // A `disabled` button would let go of the focus.
    expect(each(shown.buttons, "disabled")).toEqual(Array(4).fill(undefined));
  });

  it("says that the stickers are open, and of no page of the rail's", () => {
    const presses = (page) => Object.fromEntries(KEYS.map((key) => [key, bar({ page }).by(key)["aria-pressed"]]));
    const none = { text: undefined, sticker: false, image: undefined, shape: undefined };
    for (const page of [null, "lut", "cutout", "repaint"]) expect(presses(page), page).toEqual(none);
    expect(presses("stickers")).toEqual({ ...none, sticker: true });
    const lit = (page) => KEYS.filter((key) => /bg-\[var\(--fill-3\)\] text-text/.test(bar({ page }).by(key).className));
    expect([lit(null), lit("lut"), lit("stickers")]).toEqual([[], [], ["sticker"]]);
    // Pressed again it is the editor's to close.
    expect(pressed(bar({ page: "stickers" }))).toHaveLength(3);
  });

  it.each([["sticker", "stickersHint", "onSticker"], ["image", "imageHint", "onImage"]])("where the %s can't be had, that one is locked and says what it takes", (key, hint, name) => {
    const shown = bar({ [hint]: HINT });
    expect(shown.by(key)).toMatchObject({ title: `insert.${key} · ${HINT}`, "aria-disabled": true });
    expect(shown.buttons.filter(looksOff)).toEqual([shown.by(key)]);
    expect(shown.buttons.filter((button) => button["aria-disabled"] || button.title)).toEqual([shown.by(key)]);
    expect(pressed(shown).map(([called]) => called)).toEqual(Object.keys(shown.on).filter((on) => on !== name && on !== "onShape"));
  });
});
