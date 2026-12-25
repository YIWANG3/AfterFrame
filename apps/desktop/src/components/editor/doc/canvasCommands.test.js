import { describe, expect, it } from "vitest";
import { deepFreeze } from "../../../../shared/editDocument.mjs";
import { backgroundMode, isOfPhoto, lutOf } from "./canvasCommands";

const lut = (patch, file) => ({ id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength: 0.8, lut: { id: "a", name: "A", hash: null, input: "display", ...file }, ...patch });

describe("lutOf", () => {
  it("is what the photo is graded with", () => {
    expect(lutOf([lut()])).toStrictEqual({ id: "a", name: "A", strength: 0.8 });
    expect(lutOf([lut({}, { hash: "h" })])).toStrictEqual({ id: "a", name: "A", strength: 0.8, hash: "h" });
  });

  it("is the first that is on, whatever else there is", () => {
    const others = [{ id: "x", kind: "levels", enabled: true, strength: 1 }, lut({ enabled: false }), lut({ lut: undefined })];
    expect(lutOf([...others, lut({}, { id: "b", name: "B" }), lut()])).toStrictEqual({ id: "b", name: "B", strength: 0.8 });
    expect(lutOf(others)).toBe(null);
    expect(lutOf([])).toBe(null);
  });

  it("is the same object for the same adjustments", () => {
    const adjustments = deepFreeze([lut()]);
    expect(lutOf(adjustments)).toBe(lutOf(adjustments));
    expect(lutOf([...adjustments])).not.toBe(lutOf(adjustments));
  });
});

describe("a background", () => {
  it.each([
    ["none", null, null, false],
    ["none said", undefined, null, false],
    ["a colour", { color: "#ffffff", kind: "solid" }, "solid", false],
    ["a gradient", { gradient: {}, kind: "gradient" }, "gradient", false],
    ["the photo's colours", { kind: "derived", from: "photo", mode: "palette" }, "palette", true],
    ["the photo, soft", { blur: 40, kind: "derived", from: "photo", mode: "blur" }, "blur", true],
    // What a colour keeps of what it was before says nothing of what it is.
    ["a colour that was a gradient", { gradient: {}, color: "#ffffff", kind: "solid" }, "solid", false],
  ])("%s", (_what, fill, mode, ofPhoto) => {
    expect(backgroundMode(fill)).toBe(mode);
    expect(isOfPhoto(fill)).toBe(ofPhoto);
  });
});
