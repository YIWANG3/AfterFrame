import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_QUALITY, layerError, qualityOf, recipeError, turnsError } from "./saveQuality.mjs";

test("a save's quality is the one asked for, 92 where none is, and only a whole number from 1 to 100", () => {
  assert.equal(DEFAULT_QUALITY, 92);
  // What the page's encoders take: the 0.92 the editor has always encoded at, to the bit.
  assert.equal(DEFAULT_QUALITY / 100, 0.92);
  assert.deepEqual([undefined, null, 1, 40, 100].map(qualityOf), [92, 92, 1, 40, 100]);
  for (const [asked, said] of [[0, "0"], [101, "101"], [-1, "-1"], [92.5, "92.5"], ["92", '"92"'], [NaN, "null"], [true, "true"]]) {
    assert.throws(() => qualityOf(asked), { message: `quality is a whole number from 1 to 100, not ${said}.` });
  }
});

test("a recipe is refused by the first thing in it that no edit has", () => {
  assert.equal(recipeError({}), null);
  assert.equal(recipeError({ geometry: { quarter_turns: -3 }, layers: [{ type: "text", text: "x" }, { type: "sticker", path: "/a.png" }] }), null);
  // As the renderer reads it: what is no number is no turn.
  assert.equal(recipeError({ geometry: { quarter_turns: "x" }, layers: null }), null);
  assert.equal(turnsError(0.5), "quarter_turns must be a whole number: 0.5");
  assert.equal(recipeError({ geometry: { quarter_turns: 0.5 }, layers: [{ type: "video" }] }), turnsError(0.5));

  const refused = [
    [{ type: "video" }, "unsupported layer type: video (supported: text, sticker)"],
    [null, "unsupported layer type: undefined (supported: text, sticker)"],
    [{ type: "text" }, "text layer requires text"],
    [{ type: "sticker" }, "sticker layer requires path (absolute file path of a PNG)"],
  ];
  for (const [layer, why] of refused) {
    assert.equal(layerError(layer), why);
    assert.equal(recipeError({ layers: [{ type: "text", text: "x" }, layer, { type: "none" }] }), why);
  }
});
