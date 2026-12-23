import { createRequire } from "node:module";
import { expect, it } from "vitest";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { photoDoc } from "./photoDoc";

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
