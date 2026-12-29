// The photo's style: what of the inner border is stored, and when two styles are the same.

import { describe, expect, it } from "vitest";
import { clonePhotoStyle, innerBorderOf, patchPhotoStyle, photoStyleEquals } from "./photoStyle";

const SOFT = { radius: 15, shadow: 45 };
const all = (width) => ({ top: width, right: width, bottom: width, left: width });

describe("the inner border of a style", () => {
  it("is off and black where the style says nothing of it", () => {
    for (const style of [null, undefined, {}, SOFT]) expect(innerBorderOf(style)).toEqual({ widths: all(0), color: "#000000" });
  });

  it("has a width on each side: one for all, each its own, or one on the sides a template names", () => {
    expect(innerBorderOf({ innerBorderWidth: 20 }).widths).toEqual(all(20));
    expect(innerBorderOf({ innerBorderWidths: { ...all(5), bottom: 30 } }).widths).toEqual({ ...all(5), bottom: 30 });
    expect(innerBorderOf({ innerBorderWidth: 20, innerBorderSides: ["left", "top"] }).widths).toEqual({ ...all(0), left: 20, top: 20 });
    expect(innerBorderOf({ innerBorderWidth: 20, innerBorderSides: [] }).widths).toEqual(all(0));
  });
});

describe("a change of the style", () => {
  it("stores one width where all are one, else each side's, and a colour that is not black", () => {
    expect(patchPhotoStyle(null, { innerBorderWidths: all(20) })).toEqual({ innerBorderWidth: 20 });
    expect(patchPhotoStyle(SOFT, { innerBorderWidths: all(20) })).toEqual({ ...SOFT, innerBorderWidth: 20 });
    expect(patchPhotoStyle({ innerBorderWidth: 20 }, { innerBorderColor: "#F5D45B" })).toEqual({ innerBorderWidth: 20, innerBorderColor: "#f5d45b" });
    expect(patchPhotoStyle({ innerBorderWidth: 20 }, { innerBorderWidths: { bottom: 30 } })).toEqual({ innerBorderWidths: { ...all(20), bottom: 30 } });
    expect(patchPhotoStyle({ innerBorderWidths: { ...all(20), bottom: 30 } }, { innerBorderWidths: { bottom: 20 } })).toEqual({ innerBorderWidth: 20 });
  });

  it("goes on from the sides a template names", () => {
    const gold = { innerBorderWidth: 18, innerBorderColor: "#f5d45b", innerBorderSides: ["bottom"] };
    expect(patchPhotoStyle(gold, { innerBorderWidths: { top: 4 } }))
      .toEqual({ innerBorderWidths: { ...all(0), bottom: 18, top: 4 }, innerBorderColor: "#f5d45b" });
    expect(photoStyleEquals(patchPhotoStyle(gold, { shadow: 0 }), gold)).toBe(true);
  });

  it("back to the default leaves the style there was before: none for none", () => {
    for (const before of [null, SOFT, { radius: 0, shadow: 0 }]) {
      const wide = patchPhotoStyle(before, { innerBorderWidths: { top: 40 } });
      const gold = patchPhotoStyle(wide, { innerBorderColor: "#f5d45b" });
      expect(patchPhotoStyle(patchPhotoStyle(gold, { innerBorderColor: "#000000" }), { innerBorderWidths: { top: 0 } })).toEqual(before);
    }
  });

  it("keeps the colour of a line that is off, for when it is on again", () => {
    expect(patchPhotoStyle({ innerBorderWidth: 20, innerBorderColor: "#f5d45b" }, { innerBorderWidths: all(0) })).toEqual({ innerBorderColor: "#f5d45b" });
  });

  it("of the corners or the shadow gives both, and keeps the line", () => {
    expect(patchPhotoStyle(null, { radius: 12 })).toEqual({ radius: 12, shadow: 0 });
    expect(patchPhotoStyle(null, { radius: 0 })).toEqual({ radius: 0, shadow: 0 });
    expect(patchPhotoStyle({ innerBorderWidth: 20 }, { shadow: 30 })).toEqual({ radius: 0, shadow: 30, innerBorderWidth: 20 });
  });
});

describe("two styles", () => {
  it("are the same where one leaves out what the other has at its default", () => {
    const full = { ...SOFT, innerBorderWidth: 0, innerBorderColor: "#000000", innerBorderWidths: all(0) };
    expect(photoStyleEquals(SOFT, full)).toBe(true);
    expect(photoStyleEquals(full, SOFT)).toBe(true);
    expect(photoStyleEquals({ innerBorderWidth: 20 }, { radius: 0, shadow: 0, innerBorderWidth: 20 })).toBe(true);
    expect(photoStyleEquals({ innerBorderWidth: 20, innerBorderSides: ["left", "top"] }, { innerBorderWidth: 20, innerBorderSides: ["top", "left"] })).toBe(true);
    expect(photoStyleEquals({ innerBorderWidth: 20, innerBorderColor: "#ABCDEF" }, { innerBorderWidth: 20, innerBorderColor: "#abcdef" })).toBe(true);
    expect(photoStyleEquals(null, undefined)).toBe(true);
  });

  it("differ by any one field", () => {
    const line = { ...SOFT, innerBorderWidth: 20 };
    for (const patch of [{ radius: 14 }, { shadow: 0 }, { innerBorderWidth: 21 }, { innerBorderColor: "#ffffff" }, { innerBorderWidths: { ...all(20), top: 0 } }, { innerBorderSides: [] }]) {
      expect(photoStyleEquals(line, { ...line, ...patch }), JSON.stringify(patch)).toBe(false);
    }
    expect(photoStyleEquals(SOFT, null)).toBe(false);
  });
});

describe("a copy of a style", () => {
  it("shares no list with it", () => {
    const line = { innerBorderWidth: 20, innerBorderSides: ["bottom"], innerBorderWidths: all(3) };
    const copy = clonePhotoStyle(line);
    expect(copy).toEqual(line);
    for (const list of ["innerBorderSides", "innerBorderWidths"]) expect(copy[list]).not.toBe(line[list]);
    expect(clonePhotoStyle(null)).toBeNull();
  });
});
