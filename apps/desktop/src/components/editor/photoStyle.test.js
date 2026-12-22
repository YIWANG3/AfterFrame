// The photo's style: what of the inner border is stored, and when two styles are the same.

import { describe, expect, it } from "vitest";
import { PHOTO_SIDES, clonePhotoStyle, innerBorderOf, patchPhotoStyle, photoStyleEquals } from "./photoStyle";

const SOFT = { radius: 15, shadow: 45 };

describe("the inner border of a style", () => {
  it("is off, black and on every side where the style says nothing of it", () => {
    for (const style of [null, undefined, {}, SOFT]) {
      expect(innerBorderOf(style)).toEqual({ width: 0, color: "#000000", sides: ["top", "right", "bottom", "left"] });
    }
  });

  it("has its sides in one order, and can have none", () => {
    expect(innerBorderOf({ innerBorderSides: ["left", "bottom", "top"] }).sides).toEqual(["top", "bottom", "left"]);
    expect(innerBorderOf({ innerBorderSides: [] }).sides).toEqual([]);
  });
});

describe("a change of the style", () => {
  it("stores of the inner border what is not its default", () => {
    expect(patchPhotoStyle(null, { innerBorderWidth: 20 })).toEqual({ innerBorderWidth: 20 });
    expect(patchPhotoStyle(SOFT, { innerBorderWidth: 20 })).toEqual({ ...SOFT, innerBorderWidth: 20 });
    expect(patchPhotoStyle({ innerBorderWidth: 20 }, { innerBorderColor: "#F5D45B" })).toEqual({ innerBorderWidth: 20, innerBorderColor: "#f5d45b" });
    expect(patchPhotoStyle({ innerBorderWidth: 20 }, { innerBorderSides: ["left", "top"] })).toEqual({ innerBorderWidth: 20, innerBorderSides: ["top", "left"] });
    expect(patchPhotoStyle({ innerBorderWidth: 20 }, { innerBorderSides: [] })).toEqual({ innerBorderWidth: 20, innerBorderSides: [] });
  });

  it("back to the default leaves the style there was before: none for none", () => {
    for (const before of [null, SOFT, { radius: 0, shadow: 0 }]) {
      const wide = patchPhotoStyle(before, { innerBorderWidth: 40 });
      expect(patchPhotoStyle(wide, { innerBorderWidth: 0 })).toEqual(before);
      const gold = patchPhotoStyle(patchPhotoStyle(wide, { innerBorderColor: "#f5d45b" }), { innerBorderSides: ["bottom"] });
      const undone = patchPhotoStyle(patchPhotoStyle(gold, { innerBorderColor: "#000000" }), { innerBorderSides: ["bottom", "left", "right", "top"] });
      expect(patchPhotoStyle(undone, { innerBorderWidth: 0 })).toEqual(before);
    }
  });

  it("keeps the colour and the sides of a line that is off, for when it is on again", () => {
    const line = { innerBorderWidth: 20, innerBorderColor: "#f5d45b", innerBorderSides: ["bottom"] };
    const off = patchPhotoStyle(line, { innerBorderWidth: 0 });
    expect(off).toEqual({ innerBorderColor: "#f5d45b", innerBorderSides: ["bottom"] });
    expect(patchPhotoStyle(off, { innerBorderWidth: 20 })).toEqual(line);
  });

  it("of the corners or the shadow gives both, and keeps the line", () => {
    expect(patchPhotoStyle(null, { radius: 12 })).toEqual({ radius: 12, shadow: 0 });
    expect(patchPhotoStyle(null, { radius: 0 })).toEqual({ radius: 0, shadow: 0 });
    expect(patchPhotoStyle({ innerBorderWidth: 20 }, { shadow: 30 })).toEqual({ radius: 0, shadow: 30, innerBorderWidth: 20 });
  });
});

describe("two styles", () => {
  it("are the same where one leaves out what the other has at its default", () => {
    const full = { ...SOFT, innerBorderWidth: 0, innerBorderColor: "#000000", innerBorderSides: [...PHOTO_SIDES] };
    expect(photoStyleEquals(SOFT, full)).toBe(true);
    expect(photoStyleEquals(full, SOFT)).toBe(true);
    expect(photoStyleEquals({ innerBorderWidth: 20 }, { radius: 0, shadow: 0, innerBorderWidth: 20 })).toBe(true);
    expect(photoStyleEquals({ innerBorderWidth: 20, innerBorderSides: ["left", "top"] }, { innerBorderWidth: 20, innerBorderSides: ["top", "left"] })).toBe(true);
    expect(photoStyleEquals({ innerBorderWidth: 20, innerBorderColor: "#ABCDEF" }, { innerBorderWidth: 20, innerBorderColor: "#abcdef" })).toBe(true);
    expect(photoStyleEquals(null, undefined)).toBe(true);
  });

  it("differ by any one field", () => {
    const line = { ...SOFT, innerBorderWidth: 20 };
    for (const patch of [{ radius: 14 }, { shadow: 0 }, { innerBorderWidth: 21 }, { innerBorderColor: "#ffffff" }, { innerBorderSides: ["top"] }, { innerBorderSides: [] }]) {
      expect(photoStyleEquals(line, { ...line, ...patch }), JSON.stringify(patch)).toBe(false);
    }
    expect(photoStyleEquals(SOFT, null)).toBe(false);
  });
});

describe("a copy of a style", () => {
  it("shares no list with it", () => {
    const line = { innerBorderWidth: 20, innerBorderSides: ["bottom"] };
    const copy = clonePhotoStyle(line);
    expect(copy).toEqual(line);
    expect(copy.innerBorderSides).not.toBe(line.innerBorderSides);
    expect(clonePhotoStyle(null)).toBeNull();
  });
});
