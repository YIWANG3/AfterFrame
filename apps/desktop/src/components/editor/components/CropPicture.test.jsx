// The added picture that Crop is of: drawn as it is there, and again with its LUT, once that is
// applied and with each version of the LUT's file.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EditedPicture, gradePicturesWith, lutsReplaced } from "../render/editedPicture";
import { recorder } from "../render/testing/recordingContext";
import CropPicture from "./CropPicture";

const inert = Object.fromEntries(
  ["addEventListener", "removeEventListener", "appendChild", "insertBefore", "removeChild", "setAttribute", "removeAttribute"].map((name) => [name, () => {}]),
);
let r;
let root;
let version;
let gradings; // the grades under way, each what ends it
beforeEach(() => {
  r = recorder();
  const node = (tag, document) => ({ nodeType: 1, nodeName: tag, tagName: tag, namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document, style: {}, ...inert });
  const document = { nodeType: 9, ...inert };
  document.createElement = (tag) => Object.assign(r.document.createElement("canvas"), node(tag.toUpperCase(), document));
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, devicePixelRatio: 1, HTMLIFrameElement: class {}, ...inert });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  version = 1;
  gradings = [];
  gradePicturesWith(() => new Promise((resolve) => { gradings.push(() => resolve({})); }), { versionOf: () => version });
  root = createRoot(node("DIV", document));
});
afterEach(async () => {
  await act(async () => root.unmount());
  gradePicturesWith(null);
  vi.unstubAllGlobals();
});

it("is drawn again with its LUT once that is applied, and once the LUT's file is replaced, as it was until then", async () => {
  const picture = new EditedPicture(
    { complete: true, naturalWidth: 900, naturalHeight: 300 }, { geometry: null, lut: { id: "a", strength: 1 }, radius: 0 }, async () => true,
  );
  const draw = vi.spyOn(picture, "draw").mockImplementation(() => {});
  await act(async () => root.render(<CropPicture picture={picture} rect={{ x: 0, y: 0, width: 300, height: 100 }} hit={{ cursor: "grab" }} />));
  expect([draw.mock.calls.length, gradings.length]).toEqual([1, 1]);
  await act(async () => gradings.pop()());
  expect([draw.mock.calls.length, picture.isPending]).toEqual([2, false]);
  await act(async () => lutsReplaced()); // another LUT's
  expect(gradings).toHaveLength(0);
  version = 2;
  await act(async () => lutsReplaced());
  expect([draw.mock.calls.length, gradings.length]).toEqual([2, 1]);
  await act(async () => gradings.pop()());
  expect([draw.mock.calls.length, picture.isPending]).toEqual([3, false]);
});
