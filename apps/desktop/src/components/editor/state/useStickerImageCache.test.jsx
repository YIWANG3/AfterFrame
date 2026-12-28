// The pictures of the edit's stickers: which are held, and that they are one with those the
// document is laid out with.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_GEOMETRY } from "../../../../shared/editDocument.mjs";
import { editedSrc, gradePicturesWith } from "../render/editedPicture";
import { loadSticker } from "../render/stickerPictures";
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

// More than are kept of a picture (editedPicture.js): a layer whose LUT were let go of would be
// drawn by another's until it is applied again, with each step of its strength.
it("keeps the LUT applied of each that a layer has, at whichever strength, and lets go of the others'", async () => {
  vi.stubGlobal("Image", class { complete = true; naturalWidth = 800; naturalHeight = 600; });
  const create = () => ({ getContext: () => ({ drawImage: () => {} }) });
  Object.assign(globalThis.document, { createElement: create });
  const asked = [];
  gradePicturesWith(async (_canvas, id) => {
    asked.push(id);
    return {};
  });
  try {
    const by = (id, strength = 1) => editedSrc("/stickers/graded cat.png", { geometry: null, lut: { id, strength }, radius: 0 });
    const ids = ["a", "b", "c", "d", "e"];
    await show(...ids.map((id) => by(id)));
    await Promise.all(ids.map((id) => pictures.get(by(id)).ready()));
    expect(asked).toEqual(ids);
    const others = ["b", "c", "d", "e"].map((id) => by(id));
    for (const strength of [0.8, 0.6]) {
      await show(by("a", strength), ...others);
      expect(pictures.get(by("a", strength)).isPending).toBe(false);
    }
    await show(by("b"), by("c"), by("d"));
    expect(ids.map((id) => loadSticker(by(id, 0.5)).isPending)).toEqual([true, false, false, false, false]);
    await show(by("a", 0.5));
    await pictures.get(by("a", 0.5)).ready();
    expect(ids.map((id) => loadSticker(by(id, 0.5)).isPending)).toEqual([false, true, true, false, false]);
    expect(asked).toEqual([...ids, "a"]);
  } finally {
    gradePicturesWith(null);
  }
});
