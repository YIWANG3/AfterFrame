import { describe, expect, it } from "vitest";
import { sectionCaps, sectionFloors } from "./sidebarSectionFloors";

describe("sidebar section floors", () => {
  it("gives each open section its first rows when they fit", () => {
    expect(sectionFloors(600, [120, 190, 150])).toEqual([120, 190, 150]);
  });

  it("holds each to an even split when the window is short, so they all fit", () => {
    expect(sectionFloors(300, [190, 190, 190])).toEqual([100, 100, 100]);
    expect(sectionFloors(300, [190, 190, 90]).reduce((sum, floor) => sum + floor, 0)).toBeLessThanOrEqual(300);
  });

  it("leaves what a short section doesn't need to the others", () => {
    // The folders want 55 of a 145 split: the other two share the rest.
    expect(sectionFloors(436, [184, 400, 55])).toEqual([184, 197, 55]);
    expect(sectionFloors(300, [190, 190, 90])).toEqual([105, 105, 90]);
  });

  it("has nothing to give when nothing is open or there is no room", () => {
    expect(sectionFloors(400, [])).toEqual([]);
    expect(sectionFloors(-20, [120])).toEqual([0]);
  });
});

describe("sidebar section caps", () => {
  it("leaves every section uncapped when they all fit, including fractional heights", () => {
    expect(sectionCaps(800, [115.6, 115, 115], [115.6, 180.4, 200])).toEqual([null, null, null]);
  });

  it("lets a lone long section expand into all the space short sections leave", () => {
    // Short smart collections and collections take 55 each; folders take all 890 left.
    expect(sectionCaps(1000, [55, 55, 115], [55, 55, 1500])).toEqual([null, null, 890]);
    // Alone (other sections folded or hidden), it fills the whole shared space.
    expect(sectionCaps(1000, [115], [1500])).toEqual([1000]);
    // Fractional height on a short section stays uncapped without clipping.
    expect(sectionCaps(600, [115.6, 115], [115.6, 1500])).toEqual([null, 484]);
  });

  it("splits remaining space evenly among competing long sections", () => {
    // One short section (55) leaves 945 to split evenly between two overflowing ones.
    expect(sectionCaps(1000, [55, 115, 115], [55, 1200, 1500])).toEqual([null, 472, 472]);
    // A section with far more rows does not squeeze a smaller overflowing section to its floor.
    expect(sectionCaps(800, [115, 115], [450, 3000])).toEqual([400, 400]);
    // Slightly different floors (e.g. list padding or covers vs compact rows) still equalize total height.
    expect(sectionCaps(500, [127, 115], [1200, 750])).toEqual([250, 250]);
    expect(sectionCaps(900, [184, 190, 115], [660, 2100, 200])).toEqual([350, 350, null]);
    // A medium section that fits inside its share stays uncapped and leaves its surplus to the tall one.
    expect(sectionCaps(900, [115, 115, 115], [115, 350, 2000])).toEqual([null, null, 435]);
  });

  it("never caps below a section's floor in a short window", () => {
    expect(sectionCaps(300, [190, 190, 55.4], [600, 1200, 55.4])).toEqual([122, 122, null]);
    const floors = sectionFloors(480, [184, 190, 115]);
    const caps = sectionCaps(480, [184, 190, 115], [660, 2100, 200]);
    expect(caps).toEqual([182, 182, 115]);
    caps.forEach((cap, index) => { if (cap !== null) expect(cap).toBeGreaterThanOrEqual(floors[index]); });
  });

  it("handles empty and zero-room inputs", () => {
    expect(sectionCaps(400, [], [])).toEqual([]);
    expect(sectionCaps(-20, [120], [500])).toEqual([0]);
  });
});
