import { describe, expect, it } from "vitest";
import { CLEAR_FILL_MOST, editedLook, fillNearlyClear } from "./editedLook";
import { createDefaultLayer } from "../textState";

// A text with every effect on: a shadow, a glow and a stroke (and a gradient stroke's
// fields), over a solid fill, a background, an underline and a strike-through.
const full = (fields = {}) => createDefaultLayer({
  id: "t", text: "Hello", fontFamily: "Inter", fontSize: 96, x: 0.4, y: 0.55, rotation: 12, opacity: 70,
  fillColor: "#ffffff", fillOpacity: 90, bgMode: "solid", bgColor: "#102030", underline: true, strikethrough: true,
  shadow: true, shadowX: 6, shadowY: 8, shadowBlur: 10, shadowColor: "#00ff00", shadowOpacity: 100,
  glow: true, glowColor: "#0000ff", glowOpacity: 90, glowBlur: 12, glowIntensity: 2,
  strokeEnabled: true, strokeWidth: 6, strokeColor: "#ff00ff", strokeMode: "gradient", strokeGradFrom: "#ff00ff", strokeGradTo: "#00ffff",
  ...fields,
});
// What it is without its shadow, glow and stroke: every field the same but the three.
const without = (layer, off) => Object.fromEntries(Object.entries(layer).filter(([field]) => !off.includes(field)));

describe("editedLook (R5's C5c)", () => {
  it("takes off the shadow, the glow and the stroke, and nothing else: fill, background, decoration, place, turn, opacity", () => {
    const layer = full();
    const look = editedLook(layer);
    expect(look).not.toBe(layer);
    expect([look.shadow, look.glow, look.strokeEnabled]).toEqual([false, false, false]);
    const off = ["shadow", "glow", "strokeEnabled"];
    expect(without(look, off)).toEqual(without(layer, off));
    // The layer given is as it was.
    expect([layer.shadow, layer.glow, layer.strokeEnabled]).toEqual([true, true, true]);
  });

  it("takes off only what is on: a shadow alone, a glow alone, a stroke alone", () => {
    const none = { shadow: false, glow: false, strokeEnabled: false };
    for (const on of ["shadow", "glow", "strokeEnabled"]) {
      const layer = full({ ...none, [on]: true });
      const look = editedLook(layer);
      expect(look, on).toEqual({ ...layer, [on]: false });
    }
  });

  it("gives a text with none of them as it is, the same object; an effect's fields left on a text that has it off change nothing", () => {
    const plain = full({ shadow: false, glow: false, strokeEnabled: false });
    expect(editedLook(plain)).toBe(plain);
    const bare = { id: "b", type: "text", text: "Hi" };
    expect(editedLook(bare)).toBe(bare);
    expect(Object.keys(editedLook(full({ glow: false, strokeEnabled: false })))).toEqual(Object.keys(full()));
  });

  // The fill's highest alpha at most 0.1: the stroke kept, the shadow and the glow off.
  it("keeps the stroke of a solid fill at an opacity of 10 or less, not of 11", () => {
    expect(CLEAR_FILL_MOST).toBe(10);
    for (const [fillOpacity, kept] of [[0, true], [10, true], [11, false], [100, false], [undefined, false]]) {
      const layer = full({ fillOpacity });
      const look = editedLook(layer);
      expect(fillNearlyClear(layer), `fillOpacity ${fillOpacity}`).toBe(kept);
      expect(look.strokeEnabled, `fillOpacity ${fillOpacity}`).toBe(kept);
      expect([look.shadow, look.glow], `fillOpacity ${fillOpacity}`).toEqual([false, false]);
    }
  });

  it("keeps the stroke of a gradient fill whose two ends are each at 10 or less; not where either is 11, or 100 for want of one", () => {
    const cases = [
      [0, 0, true], [10, 10, true], [0, 10, true], [10, 0, true],
      [11, 0, false], [0, 11, false], [11, 11, false], [undefined, 0, false], [0, undefined, false], [undefined, undefined, false],
    ];
    for (const [gradientFromOpacity, gradientToOpacity, kept] of cases) {
      // The solid fill's opacity, clear, is not the gradient's.
      const layer = full({ fillMode: "gradient", fillOpacity: 0, gradientFromOpacity, gradientToOpacity });
      const what = `gradient ${gradientFromOpacity} → ${gradientToOpacity}`;
      expect(fillNearlyClear(layer), what).toBe(kept);
      expect(editedLook(layer).strokeEnabled, what).toBe(kept);
    }
    // A solid fill reads its own opacity, not the gradient's; so does a text with no fill
    // mode, which layerRaster draws solid.
    expect(fillNearlyClear(full({ fillMode: "solid", fillOpacity: 100, gradientFromOpacity: 0, gradientToOpacity: 0 }))).toBe(false);
    const bare = { id: "b", type: "text", text: "Hi", strokeEnabled: true, strokeWidth: 4 };
    expect(fillNearlyClear({ ...bare, fillOpacity: 0 })).toBe(true);
    expect(editedLook({ ...bare, fillOpacity: 0 }).strokeEnabled).toBe(true);
    expect(fillNearlyClear({ ...bare, fillOpacity: 100, gradientFromOpacity: 0, gradientToOpacity: 0 })).toBe(false);
  });

  it("gives a nearly clear text with a stroke and no shadow or glow as it is: nothing taken off", () => {
    const ghost = full({ fillOpacity: 0, shadow: false, glow: false });
    expect(editedLook(ghost)).toBe(ghost);
  });
});
