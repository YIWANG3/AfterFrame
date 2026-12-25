// What is graded, and for how long it is kept, is useLutTool.test.jsx's. Here: a grade lies as
// the photo does.

import { afterEach, expect, it, vi } from "vitest";
import { recorder } from "../../../../src/components/editor/render/testing/recordingContext";
import { turnedPreview } from "../../../../src/components/editor/state/photoPictures";
import { createGradedPreviews } from "./gradedPreviews";

const ORIENTS = [0, 1, 2, 3].flatMap((q) => [false, true].map((flop) => ({ q, flop })));

afterEach(() => vi.unstubAllGlobals());

// All that is drawn to turn a picture.
function drawnBy(turn) {
  const { document, picture, log } = recorder();
  vi.stubGlobal("document", document);
  turn(picture("the picture", 30, 20));
  return log;
}

it("is turned and mirrored as the photo's preview is, and no two ways are one", () => {
  const { turned } = createGradedPreviews();
  const grades = ORIENTS.map((orient) => drawnBy((canvas) => turned({ canvas, turns: new Map() }, orient)));
  expect(grades).toEqual(ORIENTS.map((orient) => drawnBy((preview) => turnedPreview(preview, orient))));
  expect(new Set(grades.map((log) => JSON.stringify(log))).size).toBe(ORIENTS.length);
});

it("is the same canvas for the same way, and another for its mirror image", () => {
  drawnBy((canvas) => {
    const grade = { canvas, turns: new Map() };
    const { turned } = createGradedPreviews();
    for (const q of [0, 1, 2, 3]) {
      const [plain, mirrored] = [false, true].map((flop) => turned(grade, { q, flop }));
      expect(mirrored).not.toBe(plain);
      expect([turned(grade, { q, flop: false }), turned(grade, { q, flop: true })]).toEqual([plain, mirrored]);
      expect(turned(grade, { q, flop: false })).toBe(plain);
    }
  });
});
