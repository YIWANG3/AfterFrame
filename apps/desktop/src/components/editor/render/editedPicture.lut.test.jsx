// The pictures put on the photo, graded by the LUT tool there is: by which version of a LUT's
// file, and with how many workers.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLutTool } from "../../../../features/lut/renderer/useLutTool";
import { adjustmentsOf } from "../doc/canvasCommands";
import { blankDoc } from "../doc/photoDoc";
import { EditedPicture, lookOfPicture, onLutsReplaced } from "./editedPicture";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
const library = vi.hoisted(() => ({ luts: [] }));
vi.mock("../../../api", () => ({ default: { has: (name) => name === "listLuts", listLuts: async () => ({ luts: library.luts }) } }));
const pool = vi.hoisted(() => ({ gradeCanvas: null }));
vi.mock("../../../../features/lut/renderer/lut/lutPool", () => ({
  gradeCanvas: (...args) => pool.gradeCanvas(...args),
  onLutReplaced: () => () => {},
  thumbnailConcurrency: () => 2,
  fullSizeParallelism: () => 3,
  releaseLutWorkers: () => {},
  forgetLut: () => {},
  isLutFault: () => false,
  LutError: class LutError extends Error {},
  lutPoolInfo: () => ({}),
}));

let root;
let tool;
function Host() {
  tool = useLutTool({
    open: true, active: true, previewSource: null, lut: null, editRef: { current: { doc: blankDoc({ s1: { w: 600, h: 400 } }) } },
    apply: () => {}, record: () => {},
  });
  return null;
}

beforeEach(async () => {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = {
    ...on, nodeType: 9,
    createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => {} }) }),
  };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  pool.gradeCanvas = vi.fn(async (canvas) => ({ ...canvas }));
  root = createRoot({ ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document });
  await act(async () => root.render(<Host />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

// The folders read again, with this version of the LUT's file in them.
const listed = (revision) => act(async () => {
  library.luts = [{ id: "a", name: "a", group: "Pack", source: "user", root: "", recent: -1, revision }];
  await tool.refresh();
});
const picture = (width, height) => new EditedPicture(
  { complete: true, naturalWidth: width, naturalHeight: height, width, height },
  lookOfPicture({ adjustments: adjustmentsOf({ id: "a", name: "a", strength: 0.5 }) }), async () => true,
);
const gradedBy = () => pool.gradeCanvas.mock.calls.map(([, id, strength, options]) => ({ id, strength, ...options }));

it("a picture is graded in full, by its LUT's file as it is, and for a file by as many workers as the photo", async () => {
  await listed("v1");
  const it = picture(3000, 2000);
  await it.ready();
  await it.ready({ full: true });
  expect(gradedBy()).toEqual([
    { id: "a", strength: 1, revision: "v1" },
    { id: "a", strength: 1, revision: "v1", parallel: 3, save: true },
  ]);
});

// A grade is kept by its LUT's id, which one replaced in place keeps.
it("a picture is graded again once the file of its LUT is replaced", async () => {
  await listed("v1");
  const it = picture(900, 300);
  await it.ready();
  await listed("v2");
  await it.ready({ full: true });
  expect(gradedBy().map(({ revision }) => revision)).toEqual(["v1", "v2"]);
});

it("who shows a picture is told of a replaced file as the library has been read again, and of no other reading of it", async () => {
  await listed("v1");
  const it = picture(900, 300);
  await it.ready();
  const pending = [];
  const stop = onLutsReplaced(() => { pending.push(it.isPending); });
  await listed("v1");
  expect(pending).toEqual([]);
  await listed("v2");
  expect(pending).toEqual([true]);
  stop();
});
