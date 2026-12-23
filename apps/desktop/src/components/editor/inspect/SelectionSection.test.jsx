// What the panels have for a group, or for two and more: the align bar and the opacity they
// share.

import { describe, expect, it, vi } from "vitest";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { elementsOf } from "../../../testing/hookHost";
import { SliderRow } from "../../../ui";
import { aligned } from "../textAlign";
import SelectionSection from "./SelectionSection";

const t = (key) => key;
const ITEMS = [["a", 0.1, 0.2], ["b", 0.3, 0.1], ["c", 0.8, 0.1]].map(([id, x, w]) => ({ id, box: { x, y: x / 2, w, h: w } }));
const shown = (props) => elementsOf(SelectionSection({ t, ...props }));
const buttons = (props) => shown(props).filter((el) => el.type === "button").map((el) => el.props);
const slider = (props) => shown(props).find((el) => el.type === SliderRow)?.props;

describe("what a panel has for several", () => {
  it("is nothing with neither, and each by itself", () => {
    expect(SelectionSection({ t })).toBeNull();
    const align = { items: ITEMS, onAlign() {} };
    const opacity = { value: 40, onChange() {}, onCommit() {} };
    expect([buttons({ align }).length, slider({ align })]).toEqual([8, undefined]);
    expect([buttons({ opacity }).length, slider({ opacity }).value]).toEqual([0, 40]);
    expect([buttons({ align, opacity }).length, slider({ align, opacity }).value]).toEqual([8, 40]);
  });

  it("aligns: each button, named for what it does, gives by how much each moves", () => {
    const onAlign = vi.fn();
    const word = (strings) => (key) => key.split(".").reduce((now, part) => now?.[part], strings);
    const bar = buttons({ align: { items: ITEMS, onAlign } });
    expect(bar.map((button) => button["data-align"])).toEqual(["left", "centerH", "right", "top", "centerV", "bottom", "distributeH", "distributeV"]);
    for (const button of bar) {
      expect([en, zh].map((strings) => typeof word(strings)(button.title)), button.title).toEqual(["string", "string"]);
      button.onClick();
      expect(onAlign.mock.lastCall, button["data-align"]).toEqual([aligned(ITEMS, button["data-align"])]);
    }
  });

  it("does not distribute two", () => {
    const disabled = (items) => buttons({ align: { items, onAlign() {} } }).filter((button) => button.disabled).map((button) => button["data-align"]);
    expect([disabled(ITEMS), disabled(ITEMS.slice(1))]).toEqual([[], ["distributeH", "distributeV"]]);
  });

  it("has the one opacity of all of them, or says that it differs", () => {
    const [onChange, onCommit] = [vi.fn(), vi.fn()];
    const one = slider({ opacity: { value: 0, onChange, onCommit } });
    expect([one.value, one.mixed, one.min, one.max, one.label]).toEqual([0, undefined, 0, 100, "text.opacity"]);
    const mixed = slider({ opacity: { value: null, onChange, onCommit } });
    expect([mixed.value, mixed.mixed]).toEqual([null, "text.mixed"]);
    expect([en.text.mixed, zh.text.mixed]).toEqual(["Mixed", "混合"]);
    mixed.onChange(50);
    mixed.onCommit(50);
    expect([onChange.mock.calls, onCommit.mock.calls]).toEqual([[[50]], [[]]]);
  });
});
