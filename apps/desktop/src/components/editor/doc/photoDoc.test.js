import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { validateDoc } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { BASE_STATE } from "../state/editorStateModel";
import { docFromLegacy } from "./legacy";
import { blankDoc, photoDoc } from "./photoDoc";
import { initialSlices } from "./slices";

const { cropDocument } = createRequire(import.meta.url)("../../../../electron/mcp/cropRecipe.js");

// crop_assets makes its document in the main process, which has no photoDoc.
it("a photo cut by crop_assets is the document the editor makes of the same photo and crop", () => {
  const s1 = { w: 400, h: 300 };
  const source = { assetId: "a", path: "/photos/a.jpg" };
  const cut = { quarterTurns: 1, freeAngle: 0, flipX: true, flipY: false, crop: { x: 0.25, y: 0.5, width: 0.5, height: 0.25 } };
  expect(cropDocument(cut, s1, source)).toEqual(photoDoc({
    s1, source, photo: { geometry: geometryFromLegacy({ ...cut, normalizedCrop: cut.crop }) },
  }));
});

// Every recipe of an edit began as this one, and a recipe is text: the order of its keys too.
describe("the document of a photo nothing is done to", () => {
  const SHAPES = [[6000, 4000], [4000, 6000], [4000, 4000], [2200, 1467], [9504, 6336], [3000, 1000]].map(([w, h]) => ({ w, h }));
  const SOURCES = [undefined, null, { assetId: "a", path: "/photos/a.jpg" }];
  const SLICES = [undefined, null, initialSlices({ aspectKey: "4:5" })];

  it.each(SHAPES)("is, as text, what is read of an editor nothing was done in: %o", (s1) => {
    for (const source of SOURCES) {
      for (const slices of SLICES) {
        const photo = { s1, source, slices };
        const read = docFromLegacy({ editorState: BASE_STATE, layers: [] }, { ...photo, env: { measure: () => 0 } });
        expect(JSON.stringify(blankDoc(photo))).toBe(JSON.stringify(read));
        expect(validateDoc(blankDoc(photo))).toEqual([]);
      }
    }
  });
});
