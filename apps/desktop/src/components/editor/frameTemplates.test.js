import { describe, expect, it } from "vitest";
import { FRAME_TEMPLATES } from "./frameTemplates";
import tables from "./fixtures/frameTemplates.json";

// Every template's elements by key, in order. A key is never renamed or given
// to another element: what is kept by key (an instance's overrides and hidden
// ones, a v1 layer's presetKey) would come apart. Adding or taking one out is a
// new version of the template.
const KEYS = {
  "bar-id": ["model", "lens", "logo"],
  "bar-dark": ["model", "lens", "logo"],
  "bar-exif": ["logo", "exif"],
  "bar-full": ["model", "lens", "logo", "exif"],
  "border-inner-white": ["model", "lens", "exif"],
  "bar-inner-gold": ["model", "lens", "logo"],
  "camera-screen": ["model", "exif"],
  "camera-screen-plain": [],
  "camera-screen-stack": ["model", "exif"],
  "camera-screen-stack-plain": [],
  "blur-card": ["logo", "exif"],
  "palette-card": ["model", "exif"],
  "blur-story": ["logo", "exif"],
  "palette-45": ["logo", "model"],
  "margin-logo": ["logo", "exif"],
  "margin-gold": ["logo"],
  "border-stack": ["logo", "model", "lens"],
  "gallery-split": ["model", "lens", "exif"],
  "margin-tb": ["logo", "exif"],
  "text-margin": ["model", "exif"],
  "mag-cover": ["model", "exif", "logo"],
  "overlay-exif": ["logo", "exif"],
  "overlay-stack": ["logo", "model", "exif"],
  "overlay-corners": ["date", "logo", "model", "exif"],
  "overlay-top": ["logo"],
  "overlay-min": ["exif"],
  "corner-logo": ["logo"],
  "dual-stack": ["symbol", "wordmark"],
  "dual-bar": ["wordmark", "symbol", "exif"],
  "vbar-right": ["logo", "exif"],
  "vbar-left": ["logo", "model"],
  "corner-vert": ["logo", "exif"],
};

describe("built-in frame templates", () => {
  it("name each element by a key of its own, and never change it", () => {
    expect(Object.fromEntries(FRAME_TEMPLATES.map((t) => [t.id, t.elements.map((el) => el.key)]))).toEqual(KEYS);
    for (const t of FRAME_TEMPLATES) {
      const keys = t.elements.map((el) => el.key);
      expect(new Set(keys).size, t.id).toBe(keys.length);
      for (const key of keys) {
        expect(key, t.id).toMatch(/^[a-z]+$/);
        // The canvas scrim's layer has this one.
        expect(key, t.id).not.toBe("scrim");
      }
    }
  });

  it("lay out as their version's table says: a change of layout is a new version", () => {
    expect(new Set(FRAME_TEMPLATES.map((t) => t.id)).size).toBe(FRAME_TEMPLATES.length);
    for (const { version, ...t } of FRAME_TEMPLATES) {
      expect(Number.isInteger(version) && version > 0, t.id).toBe(true);
      // Not there, or not the same: raise the template's version and add its
      // table under the new id (the old ones stay). Only its name: edit the entry.
      const id = `${t.id}@${version}`;
      const table = tables[id];
      expect(table, `${id} in fixtures/frameTemplates.json`).toBeDefined();
      expect({ ...t, elements: t.elements.map(({ key: _key, ...el }) => el) }, id).toEqual(table);
    }
  });
});
