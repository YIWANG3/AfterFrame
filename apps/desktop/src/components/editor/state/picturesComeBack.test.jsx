// What the photo is shown with, through the hooks as the editor puts them together, as it
// goes from one of its pictures to another and back: the LUT (useLutTool) and the colours of
// a palette background (usePlainLayer), in the first render that shows each picture.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLutTool } from "../../../../features/lut/renderer/useLutTool";
import { recorder } from "../render/testing/recordingContext";
import { usePlainLayer } from "./usePlainLayer";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { has: () => false, can: () => false } }));
const work = vi.hoisted(() => ({ grades: [], reads: 0 }));
vi.mock("../../../../features/lut/renderer/lut/lutPool", async (original) => ({
  ...(await original()),
  gradeCanvas: async (source, id) => {
    work.grades.push(`${id} of ${source.name}`);
    return Object.assign(document.createElement("canvas"), { width: source.width, height: source.height });
  },
}));
vi.mock("../render/inMemoryCopy", () => ({
  inMemoryCopy: async (source) => {
    work.reads += 1;
    const copy = Object.assign(document.createElement("canvas"), { width: source.width, height: source.height });
    copy.getContext("2d", { willReadFrequently: true });
    return copy;
  },
}));

const S1 = { w: 6000, h: 4000 };
const TURN = { discreteRotationDeg: 0, flipX: false, flipY: false };
const EDIT = { quarterTurns: 0, flipX: false, flipY: false, freeAngle: 0, normalizedCrop: { x: 0, y: 0, width: 1, height: 1 } };
const LUT = { id: "a", name: "A", strength: 0.7 };

let r;
let root;
let hooks; // what they returned last
const seen = []; // of each render: whether the LUT is seen, and the colours are there
function Host({ picture, lut }) {
  const { preview, turned } = picture;
  const tool = useLutTool({
    open: true, active: false, previewSource: preview, lut, editorStateRef: { current: { lut } }, apply: () => {}, record: () => {}, ...TURN,
  });
  const plain = usePlainLayer({
    open: true, edit: EDIT, paletteWanted: true, strength: tool.strength, gradedRevision: tool.gradedRevision, gradeCurrent: tool.gradeCurrent,
    pictures: {
      preview, transformedPreview: turned, gradedPreview: tool.gradedPreview, gradedTransformed: tool.gradedTransformed,
      gradedId: tool.gradedId, lutShown: tool.shown, s1: S1,
    },
  });
  hooks = { tool, plain };
  seen.push([tool.shown, plain.ready, plain.palette.ready]);
  return null;
}
// Shows a picture: what its first render had.
async function first(picture, lut = LUT) {
  seen.length = 0;
  await act(async () => root.render(<Host picture={picture} lut={lut} />));
  return seen[0];
}
const pictureOf = (name, w, h) => ({ preview: Object.assign(r.picture(name, w, h), { name }), turned: r.picture(`${name} turned`, w, h) });
// What whoever is about to show one asks for, in this order: the colours are of the grade.
const turnedOf = ({ preview, turned }) => ({ base: turned, s1: S1, grade: hooks.tool.gradeOf(preview, LUT, TURN) });
const prepare = (picture) => act(async () => {
  await hooks.tool.prepare(picture.preview, LUT);
  await hooks.plain.prepare(turnedOf(picture), EDIT);
});
const ready = [true, true, true];

beforeEach(() => {
  Object.assign(work, { grades: [], reads: 0 });
  r = recorder();
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: r.document.createElement };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot({ ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("a picture prepared before it is shown has its LUT and its colours from the first render, and there and back nothing is made again", async () => {
  const [original, repaint, flat] = [pictureOf("original", 2200, 1467), pictureOf("repaint", 1536, 1024), pictureOf("flat", 2200, 1467)];
  await first(original);
  for (const next of [repaint, flat]) {
    await prepare(next);
    expect(hooks.tool.isReady(next.preview, LUT) && hooks.plain.isReady(turnedOf(next), EDIT)).toBe(true);
    expect(await first(next)).toEqual(ready);
  }
  for (const back of [repaint, original, repaint, flat, original]) expect(await first(back)).toEqual(ready);
  expect(work.grades).toEqual(["a of original", "a of repaint", "a of flat"]);
  expect(work.reads).toBe(6); // each with the LUT and without
});

it("through a step without the LUT too, whose own colours are there", async () => {
  const [original, flat] = [pictureOf("original", 2200, 1467), pictureOf("flat", 2200, 1467)];
  await first(original);
  await first(flat, null);
  const { reads } = work;
  expect(await first(original)).toEqual(ready);
  expect(await first(flat, null)).toEqual([false, true, true]);
  expect([work.grades, work.reads]).toEqual([["a of original"], reads]);
});
