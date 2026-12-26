import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { validateDoc } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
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
  const textOf = ({ s1, source, slices }) => [
    `{"sources":{"s1":{"assetId":${source ? '"a"' : null},"path":${source ? '"/photos/a.jpg"' : null},"rendition":"original","fingerprint":null,"orientation":1,"s1Aspect":${s1.w / s1.h}}},`,
    `"components":{},"artboards":[{"id":"artboard","name":${source ? '"a.jpg"' : null},"driver":"photo","fill":null,"slices":${JSON.stringify(slices ?? null)},`,
    '"size":{"mode":"hug","target":"photo","pad":{"top":0,"right":0,"bottom":0,"left":0},"aspect":null},',
    '"children":[{"id":"photo","source":{"kind":"source","sid":"s1"},',
    '"geometry":{"orient":{"q":0,"flop":false},"angle":0,"crop":{"cx":0.5,"cy":0.5,"w":1,"h":1},"aspect":"free","customAspect":null,"overflow":false,"warp":null},',
    '"adjustments":[],"masks":[],"style":null,"children":[],"name":null,"visible":true,"locked":false,"opacity":100,"blend":"normal","type":"image","rotation":0,',
    '"sourceVersions":[],"fit":"crop","process":1}],"export":{"scale":{"mode":"native"}}}],',
    '"schema":"afterframe.edit","version":2,"encode":{"format":null,"quality":92}}',
  ].join("");

  it.each(SHAPES)("is this text: %o", (s1) => {
    for (const source of SOURCES) {
      for (const slices of SLICES) {
        const photo = { s1, source, slices };
        expect(JSON.stringify(blankDoc(photo))).toBe(textOf(photo));
        expect(validateDoc(blankDoc(photo))).toEqual([]);
      }
    }
  });
});
