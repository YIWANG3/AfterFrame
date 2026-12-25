import { describe, expect, it } from "vitest";
import { near, sameCrop, sameFill, sameGradient, sameLut, whole } from "./same";

// Both ways round.
const expectSame = (same, a, b, expected, what) => {
  expect(same(a, b), what).toBe(expected);
  expect(same(b, a), what).toBe(expected);
};

describe("near", () => {
  it("is the same but for the last digits, of a small number and a large one", () => {
    expectSame(near, 0.1 + 0.2, 0.3, true);
    expectSame(near, 0.3, 0.3 + 1e-8, false);
    expectSame(near, 1e6, 1e6 + 1e-4, true);
    expectSame(near, 1e6, 1e6 + 1e-2, false);
  });

  it("is so of all there is in it, and one left out is the same as none", () => {
    const pin = { h: { edge: "left", d: 0.1 + 0.2 }, of: "parent" };
    expectSame(near, pin, { h: { edge: "left", d: 0.3 }, v: undefined, of: "parent" }, true);
    expectSame(near, pin, { ...pin, v: null }, true);
    expectSame(near, pin, { ...pin, h: { edge: "right", d: 0.3 } }, false);
    expectSame(near, pin, null, false);
    expectSame(near, undefined, null, true);
  });
});

describe("whole", () => {
  it("is the whole number one was asked for as, and any other as it is", () => {
    expect(whole(96.99999999999999)).toBe(97);
    expect(whole(1920.0000000001)).toBe(1920);
    expect(whole(96.9999)).toBe(96.9999);
    expect(whole(0.5)).toBe(0.5);
  });

  it("is no -0, which is another number to a recipe", () => {
    expect(Object.is(whole(-1e-12), 0)).toBe(true);
    expect(Object.is(whole(-0), 0)).toBe(true);
  });
});

describe("sameCrop", () => {
  const CROP = { cx: 0.4, cy: 0.5, w: 0.3, h: 0.6 };

  it("is by its four numbers, to the last digit", () => {
    expectSame(sameCrop, CROP, { ...CROP }, true);
    for (const key of Object.keys(CROP)) expectSame(sameCrop, CROP, { ...CROP, [key]: CROP[key] + 2 ** -50 }, false, key);
  });
});

describe("sameLut", () => {
  const LUT = { id: "a", name: "A", strength: 0.8, hash: "h" };

  it("is by which it is and how strong", () => {
    expectSame(sameLut, LUT, { id: "a", name: "Another name", strength: 0.8 }, true);
    expectSame(sameLut, LUT, { ...LUT, strength: 0.7 }, false);
    expectSame(sameLut, LUT, { ...LUT, id: "b" }, false);
  });

  it("is of none and none, however that is said", () => {
    expectSame(sameLut, null, undefined, true);
    expectSame(sameLut, LUT, null, false);
  });
});

const GRADIENT = { from: "#000000", to: "#ffffff", fromOpacity: 100, toOpacity: 50, angle: 90, stops: [{ pos: 0, color: "#000000", opacity: 100 }, { pos: 1, color: "#ffffff", opacity: 50 }] };

describe("sameGradient", () => {
  it("is by each of its fields, and of its stops'", () => {
    expectSame(sameGradient, GRADIENT, structuredClone(GRADIENT), true);
    for (const [key, value] of Object.entries({ from: "#111111", to: "#111111", fromOpacity: 1, toOpacity: 1, angle: 1 })) {
      expectSame(sameGradient, GRADIENT, { ...GRADIENT, [key]: value }, false, key);
    }
    for (const [key, value] of Object.entries({ pos: 0.5, color: "#111111", opacity: 1 })) {
      expectSame(sameGradient, GRADIENT, { ...GRADIENT, stops: [GRADIENT.stops[0], { ...GRADIENT.stops[1], [key]: value }] }, false, key);
    }
    expectSame(sameGradient, GRADIENT, { ...GRADIENT, stops: GRADIENT.stops.slice(1) }, false, "fewer stops");
  });

  it("one with no stops says so by null or by nothing", () => {
    const { stops: _stops, ...plain } = GRADIENT;
    expectSame(sameGradient, plain, { ...plain, stops: null }, true);
    expectSame(sameGradient, plain, GRADIENT, false);
    expectSame(sameGradient, null, undefined, true);
    expectSame(sameGradient, plain, null, false);
  });
});

describe("sameFill", () => {
  const SOLID = { color: "#ffffff", kind: "solid" };
  const PALETTE = { color: "#ffffff", kind: "derived", from: "photo", mode: "palette" };

  it("is by what it is, and by all it keeps", () => {
    expectSame(sameFill, SOLID, { ...SOLID }, true);
    const others = { kind: "gradient", color: "#000000", blur: 20, angle: 45, gradient: GRADIENT };
    for (const [key, value] of Object.entries(others)) expectSame(sameFill, SOLID, { ...SOLID, [key]: value }, false, key);
    expectSame(sameFill, { ...SOLID, gradient: GRADIENT }, { ...SOLID, gradient: structuredClone(GRADIENT) }, true);
  });

  it("made of the photo is by what is made of it, whichever photo it says", () => {
    expectSame(sameFill, PALETTE, { ...PALETTE, from: "another" }, true);
    expectSame(sameFill, PALETTE, { ...PALETTE, mode: "blur" }, false);
    expectSame(sameFill, PALETTE, SOLID, false);
  });

  it("is of none and none, and of nothing else", () => {
    expectSame(sameFill, null, undefined, true);
    expectSame(sameFill, SOLID, null, false);
  });
});
