import { afterEach, describe, expect, it, vi } from "vitest";
import { newText } from "../doc/newNodes";
import { hasFill } from "../textState";
import { rememberedTextStyle, TEXT_STYLE_PREF } from "./textStyleMemory";

vi.mock("../fontFamilies", () => ({ fontFamilyAvailable: () => true }));
vi.mock("../../../utils/prefs", () => ({ readPref: (key, fallback, check) => check(stored[key] ?? fallback), writePref() {} }));

let stored = {};
afterEach(() => { stored = {}; });
const remembered = (style) => {
  stored = { [TEXT_STYLE_PREF]: style };
  return newText(rememberedTextStyle(), { id: "t" });
};

describe("the look a new text starts with", () => {
  it("is hollow where the last one was, with its outline", () => {
    const outlined = { strokeEnabled: true, strokeWidth: 2, strokeColor: "#ffffff" };
    expect(remembered({ fillEnabled: false, ...outlined })).toMatchObject({ fillEnabled: false, ...outlined });
    expect(hasFill(remembered({ fillColor: "transparent", ...outlined }))).toBe(false);
  });

  it("is filled where nothing of its letters would be seen", () => {
    for (const style of [{ fillEnabled: false }, { fillEnabled: false, strokeEnabled: true, strokeWidth: 0 }]) {
      expect(remembered({ fillColor: "#ff0000", ...style })).toMatchObject({ fillEnabled: true, fillColor: "#ff0000" });
    }
    expect(remembered({ fillColor: "transparent" })).toMatchObject({ fillEnabled: true, fillColor: "#ffffff" });
  });

  it("has a colour under its gradient: made solid it is filled still", () => {
    const text = remembered({ fillMode: "gradient", fillColor: "transparent" });
    expect(text).toMatchObject({ fillEnabled: true, fillMode: "gradient", fillColor: "#ffffff" });
    expect(hasFill({ ...text, fillMode: "solid" })).toBe(true);
  });
});
