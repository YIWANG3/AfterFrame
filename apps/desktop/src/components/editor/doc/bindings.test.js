import { describe, expect, it } from "vitest";
import { BIND_EXIF_FIELDS, BIND_TOKENS } from "../../../../shared/editDocument.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { tokenSourceOf } from "../frameUserTemplates";
import { formatExif, resolveTokens } from "../render/frameRender";

describe("the names a binding may use", () => {
  const exif = { camera_model: "A", lens_model: "B", capture_time: "2026-12-01T00:00:00Z", focal_length: 35, aperture: 2, shutter_speed: 0.01, iso: 100 };

  it("are all resolved by the frame engine", () => {
    for (const token of BIND_TOKENS) expect(resolveTokens(`{${token}}`, exif, { author: "C" }), token).not.toBe("");
    for (const field of BIND_EXIF_FIELDS) {
      expect(formatExif([field], exif), field).toBeTruthy();
      expect(formatExif([field], exif, { labeled: true }), field).toBeTruthy();
    }
  });

  it("are all the built-in templates use", () => {
    const sources = FRAME_TEMPLATES.flatMap((template) => template.elements.map(tokenSourceOf)).filter(Boolean);
    expect(sources.length).toBeGreaterThan(20);
    for (const { content, exif: row } of sources) {
      for (const [, token] of (content || "").matchAll(/\{(\w+)\}/g)) expect(BIND_TOKENS).toContain(token);
      for (const field of row?.fields || []) expect(BIND_EXIF_FIELDS).toContain(field);
    }
  });
});
