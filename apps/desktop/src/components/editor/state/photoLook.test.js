import { expect, it, vi } from "vitest";

vi.mock("../render/canvasHelpers", async (original) => ({ ...(await original()), buildTransformedCanvas: (_, w, h, turn) => ({ w, h, turn }) }));

import { createEditHistory } from "../doc/editHistory";
import { BASE_STATE } from "../doc/testing/v1Edit";
import { isLookReady, lookOf, prepareLook } from "./photoLook";
import { turnedPreview } from "./photoPictures";

const PICTURE = { path: "/a.png", preview: { width: 30, height: 20 }, size: { w: 3000, h: 2000 }, rendition: { renditionKey: "k", s1: null } };

function documentOf(patch) {
  let zoom = { zoom: 1 };
  const edits = createEditHistory({ get: () => zoom, set: (next) => { zoom = next; } }, { env: () => null });
  edits.setPhoto({ s1: { w: 3000, h: 2000 }, source: { assetId: 1, path: "/photo.jpg" } });
  edits.record({ ...BASE_STATE, ...patch }, { zoom: 1 });
  return [edits.live.doc, edits.state];
}

const TURNED = { quarterTurns: 1, flipX: true, freeAngle: 3, crop: { cx: 0.5, cy: 0.4, w: 0.5, h: 0.6 } };
const lut = { id: "warm", strength: 0.7 };

it("reads the turns, the crop and the LUT as the tools have them", () => {
  const [doc, state] = documentOf({ ...TURNED, lut });
  const look = lookOf(doc, { picture: PICTURE, pixelPath: "/a.png", wantsColors: false });
  expect(look.lut).toEqual(state.lut);
  for (const key of ["quarterTurns", "flipX", "flipY", "freeAngle", "crop"]) expect(look.turns[key]).toEqual(state[key]);
  expect(look).toMatchObject({ sid: "s1", hasDepth: false, hasColors: false });
});

it("asks for the colours of the graded picture, of the canvas the stage turns", async () => {
  const [doc] = documentOf({ ...TURNED, lut });
  let isGraded = false;
  const plain = { isReady: vi.fn(() => false), prepare: vi.fn(async () => {}) };
  const tools = {
    lutTool: { isReady: () => isGraded, prepare: async () => { isGraded = true; }, gradeOf: (preview, { id }, turn) => (isGraded ? { id, turn } : null) },
    plain,
  };
  const look = lookOf(doc, { picture: PICTURE, pixelPath: "/a.png", wantsColors: true });
  expect(isLookReady(look, tools)).toBe(false);
  await prepareLook(look, tools);
  const [{ base, s1, grade }, turns] = plain.prepare.mock.calls[0];
  expect(base).toBe(turnedPreview(PICTURE.preview, { quarterTurns: 1, flipX: true, flipY: false }));
  expect([s1, grade]).toEqual([PICTURE.size, { id: "warm", turn: { discreteRotationDeg: 90, flipX: true, flipY: false } }]);
  expect(turns).toMatchObject({ freeAngle: 3, crop: TURNED.crop });
  expect(isLookReady(look, tools)).toBe(false);
  plain.isReady.mockReturnValue(true);
  expect(isLookReady(look, tools)).toBe(true);
});
