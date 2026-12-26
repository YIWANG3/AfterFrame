import { expect, it, vi } from "vitest";

vi.mock("../render/canvasHelpers", async (original) => ({ ...(await original()), buildTransformedCanvas: (_, w, h, turn) => ({ w, h, turn }) }));

import { setCrop, setLut } from "../doc/canvasCommands";
import { UPRIGHT, blankDoc } from "../doc/photoDoc";
import { colorsOfLook, isLookReady, lookOf, prepareLook } from "./photoLook";
import { turnedPreview } from "./photoPictures";

const PICTURE = { path: "/a.png", preview: { width: 30, height: 20 }, size: { w: 3000, h: 2000 }, rendition: { renditionKey: "k", s1: null } };

const TURNED = { ...UPRIGHT, orient: { q: 1, flop: true }, angle: 3, crop: { cx: 0.5, cy: 0.4, w: 0.5, h: 0.6 } };
const lut = { id: "warm", name: "Warm", strength: 0.7 };
const doc = setLut(setCrop(blankDoc({ s1: { w: 3000, h: 2000 }, source: { assetId: 1, path: "/photo.jpg" } }), TURNED), lut);

it("reads the turns, the crop and the LUT as the tools have them", () => {
  const look = lookOf(doc, { picture: PICTURE, pixelPath: "/a.png", wantsColors: false });
  expect(look.lut).toEqual(lut);
  expect(look.geometry).toEqual(TURNED);
  expect(look).toMatchObject({ sid: "s1", hasDepth: false, hasColors: false });
});

it("asks for the colours of the graded picture, of the canvas the stage turns", async () => {
  let isGraded = false;
  const plain = { isReady: vi.fn(() => false), prepare: vi.fn(async () => {}) };
  const tools = {
    lutTool: { isReady: () => isGraded, prepare: async () => { isGraded = true; }, gradeOf: (preview, { id }, orient) => (isGraded ? { id, orient } : null) },
    plain,
  };
  const look = lookOf(doc, { picture: PICTURE, pixelPath: "/a.png", wantsColors: true });
  expect(isLookReady(look, tools)).toBe(false);
  await prepareLook(look, tools);
  const [{ base, s1, grade }, geometry] = plain.prepare.mock.calls[0];
  expect(base).toBe(turnedPreview(PICTURE.preview, TURNED.orient));
  expect([s1, grade]).toEqual([PICTURE.size, { id: "warm", orient: TURNED.orient }]);
  expect(geometry).toEqual(TURNED);
  expect(isLookReady(look, tools)).toBe(false);
  plain.isReady.mockReturnValue(true);
  expect(isLookReady(look, tools)).toBe(true);
});

it("has a file made in the colours of the look saved: under its LUT, at its strength; none while the LUT's grade is not made", () => {
  const COLORS = { top: "#112233", bottom: "#445566" };
  const plain = { colorsOf: vi.fn(() => COLORS) };
  let isGraded = true;
  const tools = { lutTool: { gradeOf: (preview, chosen, orient) => (chosen && isGraded ? { id: chosen.id, orient } : null) }, plain };
  const colorsAt = (strength) => {
    const saved = setLut(doc, strength === null ? null : { ...lut, strength });
    return colorsOfLook(lookOf(saved, { picture: PICTURE, pixelPath: "/a.png", wantsColors: true }), tools);
  };
  const turned = { base: turnedPreview(PICTURE.preview, TURNED.orient), s1: PICTURE.size };
  expect(colorsAt(0.7)).toBe(COLORS);
  expect(plain.colorsOf.mock.calls).toEqual([[{ ...turned, grade: { id: "warm", orient: TURNED.orient } }, TURNED, 0.7]]);
  isGraded = false;
  expect(colorsAt(0.7)).toBe(null);
  expect(plain.colorsOf).toHaveBeenCalledTimes(1);
  // Without a LUT, or at no strength of it, of the photo as it is.
  for (const strength of [null, 0]) {
    expect(colorsAt(strength)).toBe(COLORS);
    expect(plain.colorsOf).toHaveBeenLastCalledWith({ ...turned, grade: null }, TURNED, 0);
  }
  plain.colorsOf.mockReturnValue(null);
  expect(colorsAt(null)).toBe(null);
  // Nothing is asked for, nor turned, where nothing is made of them.
  plain.colorsOf.mockClear();
  expect(colorsOfLook(lookOf(doc, { picture: PICTURE, pixelPath: "/a.png", wantsColors: false }), tools)).toBe(null);
  expect(plain.colorsOf).not.toHaveBeenCalled();
});
