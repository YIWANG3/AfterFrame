import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  adoptLegacyPref, bool, clearPref, fields, hexColor, intIn, numberIn, oneOf, readPref, recordOf, strings, text, writePref,
} from "./prefs";

describe("remembered choices", () => {
  let store;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("gives the default until something is written, then the written value", () => {
    expect(readPref("collage.gap", 0)).toBe(0);
    writePref("collage.gap", 24);
    expect(readPref("collage.gap", 0)).toBe(24);
    expect(store.get("afterframe.pref.collage.gap")).toBe("24");
  });

  it("adopts a bare legacy key once, and never over a value already kept", () => {
    store.set("afterframe-sidebar-width", "260");
    adoptLegacyPref("afterframe-sidebar-width", "sidebarWidth", Number);
    expect(readPref("sidebarWidth", 240)).toBe(260);
    expect(store.has("afterframe-sidebar-width")).toBe(false);
    store.set("afterframe-sidebar-width", "300");
    adoptLegacyPref("afterframe-sidebar-width", "sidebarWidth", Number);
    expect(readPref("sidebarWidth", 240)).toBe(260);
    expect(store.has("afterframe-sidebar-width")).toBe(false);
    // Nothing stored: nothing written.
    adoptLegacyPref("afterframe-theme", "theme");
    expect(store.has("afterframe.pref.theme")).toBe(false);
  });

  it("keeps the bare key while its value could not be moved, and drops one with nothing in it", () => {
    store.set("tags.sort", "name");
    const setItem = localStorage.setItem;
    localStorage.setItem = () => { throw new Error("the quota is used up"); };
    adoptLegacyPref("tags.sort", "tags.sort");
    expect(store.get("tags.sort")).toBe("name");
    expect(readPref("tags.sort", "usage")).toBe("name");
    localStorage.setItem = setItem;
    adoptLegacyPref("tags.sort", "tags.sort");
    expect(readPref("tags.sort", "usage")).toBe("name");
    expect(store.has("tags.sort")).toBe(false);
    store.set("afterframe.filterBar.hidden", "[not json");
    adoptLegacyPref("afterframe.filterBar.hidden", "filterBar.hidden", JSON.parse);
    expect([...store.keys()]).toEqual(["afterframe.pref.tags.sort"]);
  });

  it("a value that could not be moved gives way to a new choice, and to a clear", () => {
    const setItem = localStorage.setItem;
    const full = () => { throw new Error("the quota is used up"); };
    store.set("tags.sort", "name");
    localStorage.setItem = full;
    adoptLegacyPref("tags.sort", "tags.sort");
    localStorage.setItem = setItem;
    writePref("tags.sort", "newest");
    expect(readPref("tags.sort", "usage")).toBe("newest");
    adoptLegacyPref("tags.sort", "tags.sort");
    expect([...store]).toEqual([["afterframe.pref.tags.sort", '"newest"']]);

    store.set("stats.range", "12m");
    localStorage.setItem = full;
    adoptLegacyPref("stats.range", "stats.range");
    localStorage.setItem = setItem;
    clearPref("stats.range");
    expect(readPref("stats.range", "all")).toBe("all");
    expect(store.has("stats.range")).toBe(false);
  });

  it("of two bare keys for one choice the first keeps it, moved or not", () => {
    const setItem = localStorage.setItem;
    const adopt = () => ["shared", "older"].forEach((key) => adoptLegacyPref(key, "box", (raw) => raw !== "0"));
    store.set("shared", "0");
    store.set("older", "1");
    // Only the first write fails.
    let writes = 0;
    localStorage.setItem = (key, value) => { if (!writes++) throw new Error("the quota is used up"); setItem(key, value); };
    adopt();
    expect(readPref("box", true, bool)).toBe(false);
    adopt();
    expect(readPref("box", true, bool)).toBe(false);
    expect([...store]).toEqual([["afterframe.pref.box", "false"]]);
  });

  it("forgets on clear, so the default comes back", () => {
    writePref("collage.gap", 24);
    clearPref("collage.gap");
    expect(readPref("collage.gap", 0)).toBe(0);
  });

  it("falls back on a value the check rejects, or that is not JSON", () => {
    writePref("collage.width", 1234);
    expect(readPref("collage.width", 3000, oneOf([1080, 2048, 3000, 4096]))).toBe(3000);
    store.set("afterframe.pref.collage.width", "{not json");
    expect(readPref("collage.width", 3000, oneOf([1080, 2048, 3000, 4096]))).toBe(3000);
  });

  it("still works when storage throws (private mode, a blocked origin)", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    });
    expect(() => writePref("a", 1)).not.toThrow();
    expect(() => clearPref("a")).not.toThrow();
    expect(readPref("a", 7)).toBe(7);
  });

  describe("checks", () => {
    it("clamp numbers into range and reject what is not a number", () => {
      expect(numberIn(0, 10)(12)).toBe(10);
      expect(numberIn(0, 10)(-1)).toBe(0);
      expect(numberIn(0, 10)(Number.NaN)).toBeUndefined();
      expect(numberIn(0, 10)("5")).toBeUndefined();
      expect(intIn(2, 12)(4)).toBe(4);
      expect(intIn(2, 12)(4.5)).toBeUndefined();
      expect(intIn(2, 12)(40)).toBe(12);
    });

    it("accept only listed values, booleans, hex colours, strings and lists of them", () => {
      expect(oneOf(["side", "stack"])("stack")).toBe("stack");
      expect(oneOf(["side", "stack"])("diagonal")).toBeUndefined();
      expect(bool(false)).toBe(false);
      expect(bool("false")).toBeUndefined();
      expect(hexColor("#1E3A2F")).toBe("#1E3A2F");
      expect(hexColor("#fff")).toBe("#fff");
      expect(hexColor("red")).toBeUndefined();
      expect(text(5)("collage-prefix")).toBe("colla");
      expect(text(5)(5)).toBeUndefined();
      expect(strings(["a", 2, "b"])).toEqual(["a", "b"]);
      expect(strings("ab")).toBeUndefined();
    });

    it("keep an object's good fields and drop the bad ones", () => {
      const check = fields({ width: intIn(0, 32), color: hexColor });
      expect(check({ width: 8, color: "#ffffff" })).toEqual({ width: 8, color: "#ffffff" });
      expect(check({ width: "wide", color: "#ffffff", extra: 1 })).toEqual({ color: "#ffffff" });
      expect(check([1, 2])).toBeUndefined();
      expect(check(null)).toBeUndefined();
    });

    it("check every entry of a keyed map", () => {
      const check = recordOf(text(40));
      expect(check({ 2: "split-h", 4: 9 })).toEqual({ 2: "split-h" });
      expect(check("nope")).toBeUndefined();
    });
  });
});
