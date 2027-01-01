// The rail: six tools in one order; a press opens one, a press of the lit one closes it; and what
// one that can't be opened, one this version lacks and one at work say.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { railKeyOf } from "../state/useRightCard";
import PhotoRail from "./PhotoRail";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const KEYS = ["crop", "frame", "lut", "cutout", "repaint", "split"];
const HINT = "Needs macOS 14 or later";

function rail(props) {
  const calls = [];
  const { tree } = hookHost(PhotoRail, {
    at: null, canOpen: true, lockedHint: HINT,
    onOpen: (...args) => calls.push(["open", ...args]), onClose: (...args) => calls.push(["close", ...args]),
    ...props,
  });
  const buttons = elementsOf(tree).filter((el) => el.type === "button").map((el) => el.props);
  const keys = buttons.map((button) => button["data-testid"].replace("tool-", ""));
  const by = (key) => buttons[keys.indexOf(key)];
  const press = (key) => by(key).onClick({ currentTarget: `the ${key} button` });
  return { calls, tree, buttons, keys, by, press };
}
const texts = (button) => elementsOf(button.children).map((el) => el.props.children).filter((child) => typeof child === "string");
const pressedOf = ({ buttons, keys }) => keys.filter((_, i) => buttons[i]["aria-pressed"]);

describe("the rail", () => {
  it("has the photo's tools, each with its word, as a named group whose wheel is not the stage's", () => {
    const { tree, keys, buttons } = rail();
    expect(keys).toEqual(KEYS);
    expect(buttons.map(texts)).toEqual(KEYS.map((key) => [`rail.${key}`]));
    expect(tree.props).toMatchObject({ role: "group", "aria-label": "rail.label", "data-photo-rail": "true", "data-editor-wheel-scope": "rail" });
    for (const strings of [en, zh]) expect(["label", ...KEYS].filter((key) => !strings.rail[key])).toEqual([]);
  });

  it("opens the one pressed, whatever is open: each is one press away from the others", () => {
    for (const at of [null, ...KEYS]) {
      const { calls, press } = rail({ at });
      const others = KEYS.filter((key) => key !== at);
      others.forEach(press);
      expect(calls, at).toEqual(others.map((key) => ["open", key]));
    }
  });

  it("lights the one that is open, and closes it when it is pressed, given its button", () => {
    expect(pressedOf(rail())).toEqual([]);
    for (const at of KEYS) {
      const shown = rail({ at });
      expect(pressedOf(shown)).toEqual([at]);
      shown.press(at);
      expect(shown.calls).toEqual([["close", `the ${at} button`]]);
    }
  });

  it("is lit by its own panels alone: none for a layer's, the artboard's or the stickers'", () => {
    const lit = (panel) => pressedOf(rail({ at: railKeyOf(panel) }));
    for (const panel of KEYS) expect(lit(panel)).toEqual([panel]);
    for (const panel of [null, "artboard", "photo", "layer", "group", "multi", "stickers"]) expect(lit(panel), panel).toEqual([]);
  });

  it("opens and closes nothing until the edit has begun: each greyed in its place, the focus left on it", () => {
    const shown = rail({ canOpen: false, at: "crop" });
    expect(shown.keys).toEqual(KEYS);
    KEYS.forEach(shown.press);
    expect(shown.calls).toEqual([]);
    // Not `disabled`, which would let go of the focus. It says nothing of a version that lacks it.
    for (const button of shown.buttons) expect([button["aria-disabled"], button.disabled, button.title?.includes(HINT) ?? false]).toEqual([true, undefined, false]);
    expect(pressedOf(shown)).toEqual(["crop"]);
    expect(rail().buttons.map((button) => button["aria-disabled"])).toEqual(Array(6).fill(undefined));
  });

  it("has no button of a tool this version lacks and hides", () => {
    expect(rail({ lacking: { lut: "hidden", repaint: "hidden" } }).keys).toEqual(["crop", "frame", "cutout", "split"]);
  });

  it.each([["cutout", "image.cutOut"], ["repaint", "repaint:tool"], ["lut", "rail.lut"]])("keeps one this version lacks and locks (%s): greyed, its name and what it takes the title, and nothing opened", (key, name) => {
    const shown = rail({ lacking: { [key]: "locked" } });
    expect(shown.keys).toEqual(KEYS);
    expect(shown.by(key)).toMatchObject({ title: `${name} · ${HINT}`, "aria-disabled": true });
    expect(shown.by(key).disabled).toBeUndefined();
    shown.press(key);
    expect(shown.calls).toEqual([]);
    expect(shown.buttons.filter((button) => button["aria-disabled"])).toEqual([shown.by(key)]);
  });

  it("keeps one that is not for this picture, greyed, and says why in place of what the version lacks", () => {
    const shown = rail({ unfit: { lut: "Not for RAW" }, lacking: { cutout: "locked" } });
    expect(shown.keys).toEqual(KEYS);
    expect(shown.by("lut")).toMatchObject({ title: "rail.lut · Not for RAW", "aria-disabled": true });
    expect(shown.by("cutout").title).toBe(`image.cutOut · ${HINT}`);
    shown.press("lut");
    expect(shown.calls).toEqual([]);
    expect(rail({ unfit: { lut: "Not for RAW" }, lacking: { lut: "hidden" } }).keys).not.toContain("lut");
    for (const strings of [en, zh]) expect(strings.rail.noLutOnRaw).toBeTruthy();
  });

  it("gives the whole name of a tool whose word is a short one, and nothing of the others", () => {
    const { buttons, keys } = rail();
    expect(Object.fromEntries(keys.map((key, i) => [key, buttons[i].title]))).toEqual({
      crop: undefined, frame: undefined, lut: undefined, cutout: "image.cutOut", repaint: "repaint:tool", split: undefined,
    });
  });

  it("says that a repaint of the photo is being made, and opens the tool all the same", () => {
    const shown = rail({ isRepainting: true });
    expect(shown.by("repaint")).toMatchObject({ "aria-busy": true, title: "image.repainting" });
    expect(shown.by("repaint")["aria-disabled"]).toBeUndefined();
    expect(shown.buttons.filter((button) => button["aria-busy"])).toHaveLength(1);
    // Its icon is another, one that turns.
    const iconOf = ({ by }) => elementsOf(by("repaint").children)[0];
    expect(iconOf(shown).type).not.toBe(iconOf(rail()).type);
    shown.press("repaint");
    expect(shown.calls).toEqual([["open", "repaint"]]);
  });
});
