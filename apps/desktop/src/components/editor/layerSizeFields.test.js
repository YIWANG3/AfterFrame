import { describe, expect, it } from "vitest";
import { LAYER_SIZE_FIELDS as DOC_SIZE_FIELDS } from "../../../shared/editDocument.mjs";
import { LAYER_SIZE_FIELDS, scaledSizes, sizeFieldsOf } from "./layerSizeFields";

describe("the size fields", () => {
  it("are the document's own table, not a copy of it", () => {
    expect(LAYER_SIZE_FIELDS.text).toBe(DOC_SIZE_FIELDS.text);
    expect(LAYER_SIZE_FIELDS.sticker).toBe(DOC_SIZE_FIELDS.image);
  });

  it("are what they were before it", () => {
    expect(sizeFieldsOf({ type: "text" })).toEqual(["fontSize", "strokeWidth", "shadowX", "shadowY", "shadowBlur", "glowBlur"]);
    expect(sizeFieldsOf({})).toEqual(sizeFieldsOf({ type: "text" }));
    expect(sizeFieldsOf({ type: "sticker" })).toEqual(["shadowX", "shadowY", "shadowBlur", "glowBlur"]);
    expect(sizeFieldsOf({ type: "overlay" })).toEqual([]);
    expect(scaledSizes({ type: "sticker", scale: 0.2, shadowY: 4 }, 2)).toEqual({ shadowX: 0, shadowY: 8, shadowBlur: 0, glowBlur: 48, scale: 0.4 });
  });
});
