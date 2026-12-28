// The pictures of the edit's stickers: which are held, and that they are one with those the
// document is laid out with.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_GEOMETRY } from "../../../../shared/editDocument.mjs";
import { editedSrc } from "../render/editedPicture";
import { useStickerImageCache } from "./useStickerImageCache";

class Picture {
  complete = true;
  naturalWidth = 8;
  naturalHeight = 6;
}

function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let pictures; // what the hook returned last
function Host({ layers }) {
  pictures = useStickerImageCache(layers);
  return null;
}
const show = (...paths) => {
  const layers = [{ type: "text", text: "a" }, ...paths.map((src) => ({ type: "image", src }))];
  return act(async () => root.render(<StrictMode><Host layers={layers} /></StrictMode>));
};

beforeEach(() => {
  vi.stubGlobal("Image", Picture);
  root = createRoot(stubDocument());
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("has each layer's, loaded once, the same as the layout asks for", async () => {
  await show("/stickers/cat.png", "data:a", "data:a");
  const first = pictures;
  expect([...pictures.keys()]).toEqual(["/stickers/cat.png", "data:a"]);
  const cat = pictures.get("/stickers/cat.png");
  expect(await pictures.ready("/stickers/cat.png")).toBe(cat);
  // Asked for by the layout before its layer is there.
  const dog = await pictures.ready("data:dog");
  await show("/stickers/cat.png", "data:a", "data:dog");
  expect(pictures).toBe(first);
  expect(pictures.get("/stickers/cat.png")).toBe(cat);
  expect(pictures.get("data:dog")).toBe(dog);
});

it("lets go of pixels no layer has any more, and keeps a file's", async () => {
  await show("/stickers/cat.png", "data:a", "data:b");
  await show("data:b");
  expect([...pictures.keys()]).toEqual(["/stickers/cat.png", "data:b"]);
});

// Every step of a crop's drag is another to draw by.
it("lets go of a picture's edits none has any more, and loads the picture once for all of them", async () => {
  const cut = (w) => editedSrc("/stickers/edited cat.png", { geometry: { ...DEFAULT_GEOMETRY, crop: { cx: 0.5, cy: 0.5, w, h: 1 } }, lut: null, radius: 0 });
  await show(cut(0.9), cut(0.5));
  const [first, second] = [cut(0.9), cut(0.5)].map((src) => pictures.get(src));
  expect(second.picture).toBe(first.picture);
  expect([first.naturalWidth, second.naturalWidth]).toEqual([7.2, 4]);
  await show(cut(0.4));
  expect([...pictures.keys()]).toEqual([cut(0.4)]);
  expect(pictures.get(cut(0.4)).picture).toBe(first.picture);
});
