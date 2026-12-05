import { describe, expect, it } from "vitest";
import { submenuPlacement } from "./submenuPlacement";

// A submenu as it opens: to the right of its item, its top at the item's.
const rect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });
const viewport = { width: 1024, height: 720 };

describe("submenuPlacement", () => {
  it("leaves a submenu that fits where it opened", () => {
    expect(submenuPlacement(rect(600, 100, 180, 300), viewport)).toEqual({ top: 0, toLeft: false });
  });

  it("moves one that would pass the window's bottom up by as much, keeping the edge clear", () => {
    // Opened at the menu's last item (a small window): its bottom at 900.
    expect(submenuPlacement(rect(835, 670, 180, 230), viewport).top).toBe(-(900 - 712));
  });

  it("goes no higher than the window's top when it is taller than the room", () => {
    expect(submenuPlacement(rect(600, 300, 180, 800), viewport).top).toBe(-(300 - 8));
  });

  it("opens to the left of the menu when it would pass the window's right edge", () => {
    expect(submenuPlacement(rect(900, 100, 180, 200), viewport).toLeft).toBe(true);
    expect(submenuPlacement(rect(830, 100, 180, 200), viewport).toLeft).toBe(false);
  });
});
