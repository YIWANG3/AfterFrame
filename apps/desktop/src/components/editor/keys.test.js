import { describe, expect, it } from "vitest";
import { enterAction } from "./keys";

describe("Return", () => {
  it("is Done in Crop and exports in Split; in the other tools it does nothing", () => {
    const actions = ["crop", "lut", "split", "text", "frame", "sticker", "ai"].map((tool) => [tool, enterAction(tool, { repeat: false })]);
    expect(actions.filter(([, action]) => action !== null)).toEqual([["crop", "done"], ["split", "export"]]);
  });

  it("held down does nothing more: the split that Done comes back to is not exported", () => {
    for (const tool of ["crop", "split", "text"]) expect(enterAction(tool, { repeat: true })).toBe(null);
  });
});
