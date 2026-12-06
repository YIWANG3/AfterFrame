// What a document is laid out with, as one value: another, of a higher version, only when
// something of it would answer otherwise.

import { describe, expect, it } from "vitest";
import { createLayoutEnv, samePart } from "./layoutEnv";

// A width as the DOM would have it: 0.5 em a letter.
function dom() {
  const asked = [];
  const measure = (text, { fontPx }) => {
    asked.push(text);
    return text.length * fontPx * 0.5;
  };
  return { asked, measure };
}
const FONT = { fontPx: 20, weight: 400, italic: false, family: "Outfit", tracking: 0 };

describe("the version", () => {
  it("goes up when a part answers otherwise, and not when the same are given again", () => {
    const store = createLayoutEnv({ dom: dom().measure });
    const told = [];
    store.subscribe((env) => told.push(env.version));
    const logoImage = () => null;
    const registry = { byId: new Map() };
    const first = store.envWith({ profile: { author: "Y" }, exif: { s1: { camera_model: "R5" } }, logoImage, registry });
    // The same, made again: plain data by its value, anything else itself.
    expect(store.envWith({ profile: { author: "Y" }, exif: { s1: { camera_model: "R5" } }, logoImage, registry })).toBe(first);
    expect(store.env).toBe(first);
    const versions = [first.version];
    for (const parts of [
      { profile: { author: "Z" }, exif: { s1: { camera_model: "R5" } }, logoImage, registry },
      { profile: { author: "Z" }, exif: { s1: { camera_model: "R5" } }, logoImage: () => null, registry },
      { profile: { author: "Z" }, exif: { s1: { camera_model: "R5" } }, logoImage, registry: { byId: new Map() } },
      { profile: { author: "Z" }, logoImage, registry }, // one left out
    ]) versions.push(store.envWith(parts).version);
    expect(versions).toEqual([1, 2, 3, 4, 5]);
    expect(store.env).toEqual({ profile: { author: "Z" }, logoImage, registry, measure: expect.any(Function), version: 5 });
    // Whoever renders with it asked for it: nobody is told.
    expect(told).toEqual([]);
  });

  it("goes up when what it gives would answer otherwise, and every env is frozen", () => {
    const store = createLayoutEnv({ dom: dom().measure });
    const before = store.env;
    store.touch();
    expect(store.env).not.toBe(before);
    expect([before.version, store.env.version]).toEqual([0, 1]);
    expect(Object.isFrozen(store.env)).toBe(true);
    expect(store.env.measure).toBe(before.measure);
  });

  it("is told no more after the listener is let go of", () => {
    const store = createLayoutEnv({ dom: dom().measure });
    const told = [];
    const unsubscribe = store.subscribe((env) => told.push(env.version));
    store.touch();
    unsubscribe();
    store.touch();
    expect(told).toEqual([1]);
  });
});

describe("the measure", () => {
  it("asks the DOM once for a text in a font, at any size, and counts it", () => {
    const { asked, measure } = dom();
    const store = createLayoutEnv({ dom: measure });
    expect(store.env.measure("Canon", FONT)).toBeCloseTo(50, 9);
    expect(store.env.measure("Canon", { ...FONT, fontPx: 40 })).toBeCloseTo(100, 9);
    store.touch(); // a version of the env: the widths are the same
    store.env.measure("Canon", FONT);
    expect([asked, store.measured]).toEqual([["Canon"], 1]);
  });

  it("measures again once fonts have loaded, which is another version", () => {
    const { asked, measure } = dom();
    const store = createLayoutEnv({ dom: measure });
    store.env.measure("Canon", FONT);
    store.fontsLoaded();
    expect(store.env.version).toBe(1);
    store.env.measure("Canon", FONT);
    expect([asked, store.measured]).toEqual([["Canon", "Canon"], 2]);
  });

  // The same function all the while: what is told by it is told again by how many times.
  it("counts the times fonts have loaded, which nothing else does", () => {
    const { measure } = dom();
    const store = createLayoutEnv({ dom: measure });
    const before = store.env.measure;
    store.touch();
    store.envWith({ exif: {} });
    expect(store.fonts).toBe(0);
    store.fontsLoaded();
    store.fontsLoaded();
    expect([store.fonts, store.env.measure]).toEqual([2, before]);
  });

  it("keeps a width measured in a font that had loaded when others load: another version all the same", () => {
    const { asked, measure } = dom();
    // Leica's font has not loaded: it is measured in another.
    const store = createLayoutEnv({ dom: measure, isLoaded: (text) => text !== "Leica" });
    store.env.measure("Canon", FONT);
    store.env.measure("Leica", FONT);
    store.fontsLoaded();
    expect(store.env.version).toBe(1);
    store.env.measure("Canon", FONT);
    store.env.measure("Leica", FONT);
    expect([asked, store.measured]).toEqual([["Canon", "Leica", "Leica"], 3]);
  });
});

describe("samePart", () => {
  it("is of the value of plain data, and of the very object of anything else", () => {
    const f = () => 1;
    expect(samePart({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(samePart({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toBe(false);
    expect(samePart({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(samePart([1], { 0: 1 })).toBe(false);
    expect(samePart(f, f)).toBe(true);
    expect(samePart(f, () => 1)).toBe(false);
    expect(samePart(new Map(), new Map())).toBe(false);
    expect(samePart(NaN, NaN)).toBe(true);
  });
});
