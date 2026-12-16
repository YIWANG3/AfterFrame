import { describe, expect, it } from "vitest";
import { tagKeyConflict, tagUsingKey } from "./tagBindings";

describe("tag shortcuts", () => {
  it("respects global, library, gallery, lightbox and implicit advance keys", () => {
    for (const [binding, action] of [
      ["Mod+Comma", "app.settings"], ["KeyT", "photo.addTags"], ["KeyC", "photo.compare"],
      ["KeyI", "lightbox.info"], ["Shift+Digit4", "rating.4"], ["Shift+KeyP", "flag.pick"],
    ]) expect(tagKeyConflict(binding, {}, "darwin")).toEqual({ action });
    expect(tagKeyConflict("KeyJ", { "flag.pick": ["KeyJ"] }, "win32")).toEqual({ action: "flag.pick" });
    expect(tagKeyConflict("KeyJ", {}, "win32")).toBeNull();
  });

  it("does not take fixed navigation, system shortcuts or unusable keys from a different platform", () => {
    for (const key of ["ArrowLeft", "Shift+ArrowLeft", "Home", "Mod+KeyZ", "Ctrl+KeyL", "Bogus"]) {
      expect(tagKeyConflict(key, {}, "win32")).toEqual({ reserved: true });
    }
    expect(tagKeyConflict("Ctrl+KeyL", {}, "darwin")).toBeNull();
  });

  it("checks app rebindings against tags, including auto-advance but excluding editor-only keys", () => {
    const keys = new Map([["Shift+KeyL", "trip"]]);
    expect(tagUsingKey(keys, { scope: "library", advance: true }, "KeyL")).toBe("trip");
    expect(tagUsingKey(keys, { scope: "gallery" }, "Shift+KeyL")).toBe("trip");
    expect(tagUsingKey(keys, { scope: "editor" }, "Shift+KeyL")).toBeNull();
  });
});
