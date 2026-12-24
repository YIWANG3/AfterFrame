// The looks a text can be given: a strip, and all of them once it is opened.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { PRESETS } from "../textState";
import { Section } from "./controls";
import PresetStrip from "./PresetStrip";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const opened = (props) => hookHost(PresetStrip, { onPick() {}, ...props });
const chips = (host) => elementsOf(host.tree).filter((el) => el.props["data-text-preset"]);
const isOn = ({ props }) => props.className.includes("bg-[rgb(var(--accent-color)/0.08)]");

describe("the looks of a text", () => {
  it("are all of the presets, the one it was given last lit, and each gives itself", () => {
    const onPick = vi.fn();
    const all = chips(opened({ value: PRESETS[2].name, onPick }));
    expect(all.map((el) => el.props["data-text-preset"])).toEqual(PRESETS.map(({ name }) => name));
    expect(all.filter(isOn).map((el) => el.props["data-text-preset"])).toEqual([PRESETS[2].name]);
    all[1].props.onClick();
    expect(onPick.mock.calls).toEqual([[PRESETS[1]]]);
    expect(chips(opened()).filter(isOn)).toEqual([]);
  });

  it("are a strip to scroll, and a grid once opened", () => {
    const host = opened();
    const { props: { "data-testid": testId, children: section } } = host.tree;
    expect([testId, section.type, section.props.label]).toEqual(["text-presets", Section, "text.presets"]);
    const look = () => [host.tree.props.children.props.children.props.className.includes("grid"), host.tree.props.children.props.action.props.title];
    expect(look()).toEqual([false, "border.expand"]);
    section.props.action.props.onClick();
    host.render();
    expect(look()).toEqual([true, "border.collapse"]);
    expect(chips(host)).toHaveLength(PRESETS.length);
  });
});
