import { describe, expect, it } from "vitest";
import { customRatio } from "./PanelControls";

describe("a canvas ratio that is none of the presets", () => {
  it("is shown as the smallest whole pair, or where there is none as its number to 1", () => {
    expect([2.35, 6 / 7, 1.91, 1.43].map((ratio) => Object.values(customRatio(ratio)))).toEqual([[47, 20], [6, 7], [1.91, 1], [1.43, 1]]);
    expect(customRatio(1)).toBeNull();
  });
});
