import { describe, expect, it } from "vitest";
import { enterAction } from "./keys";

const actions = (event) => ["crop", "split", "properties"].map((mode) => enterAction(mode, event));

describe("Return", () => {
  it("is Done in Crop and exports in Split; in Properties, whatever its page, it does nothing", () => {
    expect(actions({ repeat: false })).toEqual(["done", "export", null]);
  });

  it("held down does nothing more", () => {
    expect(actions({ repeat: true })).toEqual([null, null, null]);
  });
});
