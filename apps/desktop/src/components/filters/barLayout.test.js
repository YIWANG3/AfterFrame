import { describe, expect, it } from "vitest";
import { DEFAULT_SHOWN, FACET_GROUPS, SLOT_ORDER, barOrder, checkShown, moveShown, shownFromHidden, toggleShown } from "./barLayout";
import { FACET_SLOTS } from "./FacetChooser";

describe("filter bar layout", () => {
  it("groups every facet once, and the default names only known facets", () => {
    expect([...SLOT_ORDER].sort()).toEqual(FACET_SLOTS.map((slot) => slot.id).sort());
    expect(new Set(SLOT_ORDER).size).toBe(SLOT_ORDER.length);
    expect(DEFAULT_SHOWN.every((id) => SLOT_ORDER.includes(id))).toBe(true);
    expect(FACET_GROUPS.map((group) => group.id)).toEqual(["organize", "capture", "content", "place", "library"]);
  });

  it("a stored list keeps its order, drops unknown facets and repeats", () => {
    expect(checkShown(["camera", "gone", "rating", "camera"])).toEqual(["camera", "rating"]);
    expect(checkShown("camera")).toBeUndefined();
  });

  it("someone who never hid a facet gets the default; someone who did keeps the rest, in the groups' order", () => {
    expect(shownFromHidden(undefined)).toEqual(DEFAULT_SHOWN);
    expect(shownFromHidden([])).toEqual(DEFAULT_SHOWN);
    const kept = shownFromHidden(["camera", "lens"]);
    // Migration keeps the same set as before the three size chips were added.
    expect(kept).toEqual(SLOT_ORDER.filter((id) => !["camera", "lens", "dimensions", "aspect_ratio", "file_size"].includes(id)));
    expect(toggleShown(kept, "dimensions")).toEqual([...kept, "dimensions"]);
  });

  it("facets filtering without being on the bar come first", () => {
    expect(barOrder(["rating", "camera"], ["camera", "missing", "location_source"])).toEqual(["missing", "location_source", "rating", "camera"]);
  });

  it("ticking appends, unticking removes", () => {
    expect(toggleShown(["rating"], "iso")).toEqual(["rating", "iso"]);
    expect(toggleShown(["rating", "iso"], "rating")).toEqual(["iso"]);
  });

  it("a dragged facet lands before the one it was dropped on, or at the end", () => {
    expect(moveShown(["a", "b", "c", "d"], "d", "b")).toEqual(["a", "d", "b", "c"]);
    expect(moveShown(["a", "b", "c", "d"], "a", "d")).toEqual(["b", "c", "a", "d"]);
    expect(moveShown(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(moveShown(["a", "b"], "b", "b")).toEqual(["a", "b"]);
    expect(moveShown(["a", "b"], "x", "a")).toEqual(["a", "b"]);
  });
});
