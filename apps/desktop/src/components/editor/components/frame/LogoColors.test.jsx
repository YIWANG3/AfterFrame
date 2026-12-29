// A logo's colour: by itself, white, black or any; which is lit, and what a drag in the picker
// gives.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectHost } from "../../../../testing/effectHost";
import { elementsOf } from "../../../../testing/hookHost";
import ColorPickerPopover from "../../../collage/ColorPickerPopover";
import LogoColors from "./LogoColors";
import Swatch from "./Swatch";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/effectHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function colors(value, props) {
  const onPick = vi.fn();
  const host = effectHost(LogoColors, { value: { chosen: null, color: "#141414", keepsOwn: false, ...value }, onPick, ...props });
  const elements = () => elementsOf(host.result);
  const by = (name) => elements().find((el) => el.props["data-logo-color"] === name).props;
  const lit = () => elements().filter((el) => el.props["data-logo-color"]).filter(({ props }) => props.isOn ?? props["aria-pressed"]).map(({ props }) => props["data-logo-color"]);
  const picker = () => elements().find((el) => el.type === ColorPickerPopover)?.props ?? null;
  const picked = () => onPick.mock.calls.map(([color]) => color);
  return { host, by, lit, picker, picked, elements };
}

describe("a logo's colour", () => {
  it("is by itself, white, black or any, one of them lit", () => {
    expect(colors().elements().filter((el) => el.props["data-logo-color"]).map(({ props }) => props["data-logo-color"])).toEqual(["auto", "white", "black", "custom"]);
    expect([null, "#FFFFFF", "#141414", "#c8102e"].map((chosen) => colors({ chosen }).lit())).toEqual([["auto"], ["white"], ["black"], ["custom"]]);
    expect(colors().elements().filter((el) => el.type === Swatch).map(({ props }) => props.label)).toEqual(["border.bg.white", "border.bg.black"]);
  });

  it("by itself is called what it is then: chosen by what is behind it, or the mark's own colours", () => {
    expect([colors().by("auto").children, colors({ keepsOwn: true }).by("auto").children]).toEqual(["split.auto", "frame.logoDefault"]);
  });

  it("gives the one pressed, and by itself only where it is not so yet", () => {
    const chosen = colors({ chosen: "#c8102e" });
    for (const name of ["white", "black", "auto"]) chosen.by(name).onClick();
    expect(chosen.picked()).toEqual(["#ffffff", "#141414", null]);
    const auto = colors();
    auto.by("auto").onClick();
    expect(auto.picked()).toEqual([]);
  });

  it("opens the picker on the colour it has, chosen or not, and closes it pressed again", () => {
    const { by, picker } = colors({ color: "#ffffff" });
    expect([picker(), by("custom").style.background]).toEqual([null, "#ffffff"]);
    by("custom").onClick();
    expect(picker()).toMatchObject({ color: "#ffffff", showOpacity: false });
    by("custom").onClick();
    expect(picker()).toBeNull();
    const chosen = colors({ chosen: "#c8102e" });
    chosen.by("custom").onClick();
    expect(chosen.picker().color).toBe("#c8102e");
  });

  // Each is a new picture of the logo.
  it("in a drag gives the first at once and then no more than one in a while, the last of them always", () => {
    const { by, picker, picked } = colors();
    by("custom").onClick();
    for (const color of ["#100000", "#200000", "#300000"]) picker().onChange(color);
    expect(picked()).toEqual(["#100000"]);
    vi.advanceTimersByTime(100);
    expect(picked()).toEqual(["#100000", "#300000"]);
    vi.advanceTimersByTime(1000);
    expect(picked()).toHaveLength(2);
    // Rested, the next is at once again.
    picker().onChange("#400000");
    expect(picked()).toHaveLength(3);
  });

  it("closed in the middle of a drag keeps what it had come to", () => {
    const { by, picker, picked } = colors();
    by("custom").onClick();
    for (const color of ["#100000", "#200000"]) picker().onChange(color);
    picker().onClose();
    expect([picked(), picker()]).toEqual([["#100000", "#200000"], null]);
    vi.advanceTimersByTime(1000);
    expect(picked()).toHaveLength(2);
  });

  it("gives what waits to who shows it by then, and nothing once it is gone", () => {
    const { host, by, picker, picked } = colors();
    const later = vi.fn();
    by("custom").onClick();
    for (const color of ["#100000", "#200000"]) picker().onChange(color);
    host.render({ onPick: later });
    vi.advanceTimersByTime(100);
    expect([picked(), later.mock.calls]).toEqual([["#100000"], [["#200000"]]]);
    picker().onChange("#300000");
    host.unmount();
    vi.advanceTimersByTime(1000);
    expect(later).toHaveBeenCalledTimes(1);
  });
});
